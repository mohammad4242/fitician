import { useTranslation } from "react-i18next";

type LanguageSwitcherProps = {
  icon?: "globe";
};

export function LanguageSwitcher({ icon }: LanguageSwitcherProps) {
  const { i18n, t } = useTranslation();
  const isPersian = i18n.resolvedLanguage !== "en";
  const label = isPersian
    ? t("common.switchToEnglish")
    : t("common.switchToPersian");

  return (
    <button
      className="language-switcher"
      type="button"
      onClick={() => void i18n.changeLanguage(isPersian ? "en" : "fa")}
      aria-label={label}
    >
      {icon === "globe" ? (
        <span className="language-switcher__globe" aria-hidden="true" />
      ) : (
        <span aria-hidden="true">◎</span>
      )}
      {label}
    </button>
  );
}
