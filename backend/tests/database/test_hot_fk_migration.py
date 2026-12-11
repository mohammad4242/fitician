from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import inspect

from app.database.base import Base


def test_hot_foreign_key_indexes_round_trip(db, monkeypatch):
    path = (
        Path(__file__).resolve().parents[2]
        / "alembic/versions/20261210_190_index_hot_foreign_keys.py"
    )
    spec = spec_from_file_location("hot_fk_migration", path)
    migration = module_from_spec(spec)
    spec.loader.exec_module(migration)

    connection = db.connection()
    tables = {table for table, _ in migration._INDEX_COLUMNS}

    def index_names():
        inspector = inspect(connection)
        return {
            (table, index["name"]) for table in tables for index in inspector.get_indexes(table)
        }

    expected = {(table, f"ix_{table}_{column}") for table, column in migration._INDEX_COLUMNS}
    context = MigrationContext.configure(connection)
    monkeypatch.setattr(migration, "op", Operations(context))

    transaction = connection.begin_nested()
    try:
        assert expected <= index_names()
        migration.downgrade()
        assert expected.isdisjoint(index_names())
        migration.upgrade()
        assert expected <= index_names()
        context = MigrationContext.configure(
            connection,
            opts={
                "include_object": lambda obj, name, type_, reflected, compare_to: (
                    type_ != "table" or name in tables
                )
            },
        )
        diffs = compare_metadata(context, Base.metadata)
        # Compare the new indexes on these tables. Earlier migrations own any other differences.
        index_diffs = [
            diff[1]
            for diff in diffs
            if isinstance(diff, tuple) and diff[0] in {"add_index", "remove_index"}
        ]
        assert not [index for index in index_diffs if (index.table.name, index.name) in expected]
    finally:
        transaction.rollback()
