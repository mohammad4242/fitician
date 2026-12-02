import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";

import {
  BIRTH_DATE_WHEEL_COLUMNS,
  getBirthDateWheelRows,
  getBirthDateWheelValues,
  PERSIAN_MONTH_NAMES_FA,
  type BirthDateWheelPart,
  type JalaliDateParts,
} from "@fitician/core/iran-calendar";

import { formatPersianNumber } from "./datePickerUtils";

const ROW_HEIGHT = 42;
const SCROLL_SETTLE_MS = 140;

type BirthDateWheelProps = {
  label: string;
  parts: JalaliDateParts;
  years: readonly number[];
  onPreview: (part: BirthDateWheelPart, value: number) => void;
  onSelect: (part: BirthDateWheelPart, value: number) => void;
};

export function BirthDateWheel({ label, parts, years, onPreview, onSelect }: BirthDateWheelProps) {
  return (
    <div className="fitician-birth-wheel" dir="ltr" style={{ "--birth-wheel-row": `${ROW_HEIGHT}px` } as CSSProperties}>
      {BIRTH_DATE_WHEEL_COLUMNS.map(({ part, label: title }) => (
        <WheelColumn
          key={part}
          label={`${label} - ${title}`}
          onPreview={(value) => onPreview(part, value)}
          onSelect={(value) => onSelect(part, value)}
          part={part}
          title={title}
          value={parts[part]}
          values={getBirthDateWheelValues(part, parts, years)}
        />
      ))}
    </div>
  );
}

function WheelColumn({ label, onPreview, onSelect, part, title, value, values }: {
  label: string;
  onPreview: (value: number) => void;
  onSelect: (value: number) => void;
  part: BirthDateWheelPart;
  title: string;
  value: number;
  values: readonly number[];
}) {
  const id = useId();
  const railRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointerId: number; y: number; top: number; moved: boolean } | null>(null);
  const target = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const { rows, edgeCount } = getBirthDateWheelRows(values);
  const selectedIndex = values.indexOf(value) + edgeCount;
  const [center, setCenter] = useState(selectedIndex);

  useLayoutEffect(() => {
    const rail = railRef.current;
    if (rail && target.current !== selectedIndex) {
      clearTimeout(timer.current);
      target.current = null;
      rail.scrollTop = selectedIndex * ROW_HEIGHT;
      setCenter(selectedIndex);
    }
  }, [selectedIndex, rows.length]);

  useEffect(() => () => clearTimeout(timer.current), []);

  function indexAt(top: number) {
    return Math.max(0, Math.min(rows.length - 1, Math.round(top / ROW_HEIGHT)));
  }

  function select(index: number, animate = false) {
    const rail = railRef.current;
    const next = rows[index];
    if (!rail || next === undefined) return;
    clearTimeout(timer.current);
    const canonical = values.indexOf(next) + edgeCount;
    const top = canonical * ROW_HEIGHT;
    setCenter(canonical);
    if (animate && index === canonical && rail.scrollTo && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      target.current = rail.scrollTop === top ? null : canonical;
      rail.scrollTo({ top, behavior: "smooth" });
    } else {
      target.current = null;
      rail.scrollTop = top;
    }
    onSelect(next);
  }

  function settle() {
    const rail = railRef.current;
    if (rail && !drag.current?.moved && target.current === null) {
      select(indexAt(rail.scrollTop));
    }
  }

  function trackScroll(rail: HTMLDivElement) {
    const index = indexAt(rail.scrollTop);
    if (target.current !== null) {
      if (rail.scrollTop === target.current * ROW_HEIGHT) target.current = null;
      return;
    }
    const next = rows[index];
    if (next === undefined) return;
    setCenter(index);
    onPreview(next);
    clearTimeout(timer.current);
    if (!drag.current?.moved) timer.current = setTimeout(settle, SCROLL_SETTLE_MS);
  }

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    target.current = null;
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    drag.current = {
      pointerId: event.pointerId,
      top: event.currentTarget.scrollTop,
      y: event.clientY,
      moved: false,
    };
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const rail = event.currentTarget;
    const distance = current.y - event.clientY;
    if (!current.moved) {
      if (Math.abs(distance) < 4) return;
      current.moved = true;
      clearTimeout(timer.current);
      rail.dataset.dragging = "true";
      rail.setPointerCapture(event.pointerId);
    }
    rail.scrollTop = current.top + distance;
  }

  function finishDrag(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    drag.current = null;
    if (!current.moved) return;
    const rail = event.currentTarget;
    const index = indexAt(rail.scrollTop);
    delete rail.dataset.dragging;
    select(index, true);
    if (rail.hasPointerCapture(event.pointerId)) rail.releasePointerCapture(event.pointerId);
  }

  return (
    <div className="fitician-birth-wheel__column">
      <span className="fitician-birth-wheel__label" dir="rtl">{title}</span>
      <div className="fitician-birth-wheel__window">
        <div aria-hidden="true" className="fitician-birth-wheel__selection" />
        <div
          aria-activedescendant={`${id}-${value}`}
          aria-label={label}
          className="fitician-birth-wheel__rail"
          onKeyDown={(event) => {
            const next = { ArrowUp: selectedIndex - 1, ArrowDown: selectedIndex + 1, Home: edgeCount, End: edgeCount + values.length - 1 }[event.key];
            if (next === undefined) return;
            event.preventDefault();
            select(Math.max(0, Math.min(rows.length - 1, next)), true);
          }}
          onLostPointerCapture={finishDrag}
          onPointerCancel={finishDrag}
          onPointerDown={startDrag}
          onPointerLeave={(event) => { if (!drag.current?.moved) finishDrag(event); }}
          onPointerMove={moveDrag}
          onPointerUp={finishDrag}
          onScroll={(event) => trackScroll(event.currentTarget)}
          onScrollEnd={settle}
          onWheel={() => { target.current = null; }}
          ref={railRef}
          role="listbox"
          tabIndex={0}
        >
          {rows.map((option, index) => {
            const duplicate = index < edgeCount || index >= edgeCount + values.length;
            return (
              <div
                aria-hidden={duplicate || undefined}
                aria-selected={duplicate ? undefined : value === option}
                className="fitician-birth-wheel__option"
                data-centered={center === index || undefined}
                data-value={option}
                dir="rtl"
                id={duplicate ? undefined : `${id}-${option}`}
                key={`${index}-${option}`}
                onClick={() => select(index, true)}
                role={duplicate ? undefined : "option"}
              >
                {part === "month" ? PERSIAN_MONTH_NAMES_FA[option - 1] : formatPersianNumber(option)}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
