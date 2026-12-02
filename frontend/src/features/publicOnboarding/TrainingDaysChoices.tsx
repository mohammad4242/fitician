import type { CSSProperties } from "react";

import artwork from "../../../../onboarding/F-days.webp";
import {
  trainingDayChoices,
  trainingDaysCalendarDots,
  trainingDaysCalendarPath,
  trainingDaysCheckPath,
} from "../../../../onboarding/trainingDaysPresentation";
import "./trainingDays.css";

type Props = {
  language: "fa" | "en";
  selected: string;
  onSelect: (value: string) => void;
};

const persianNumber = new Intl.NumberFormat("fa-IR");

export function TrainingDaysChoices({ language, selected, onSelect }: Props) {
  return (
    <div className="training-days">
      <div className="training-days__hero">
        <img alt="" data-testid="training-days-artwork" decoding="async" height="1402" src={artwork} width="1122" />
      </div>
      <div className="training-days__choices">
        {trainingDayChoices.map(({ value, color }) => {
          const optionValue = String(value);
          const isSelected = selected === optionValue;
          return (
            <button
              aria-pressed={isSelected}
              className="training-days__choice"
              key={optionValue}
              onClick={() => onSelect(optionValue)}
              style={{ "--training-days-icon": color } as CSSProperties}
              type="button"
            >
              <span className="training-days__calendar" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                  <path d={trainingDaysCalendarPath} strokeOpacity=".26" strokeWidth="3.8" />
                  <path d={trainingDaysCalendarPath} strokeWidth="1.65" />
                  {trainingDaysCalendarDots.map((dot) => (
                    <circle
                      cx={dot.cx}
                      cy={dot.cy}
                      fill="currentColor"
                      key={`${dot.cx}-${dot.cy}`}
                      r={dot.r}
                      stroke="none"
                    />
                  ))}
                </svg>
              </span>
              <span dir={language === "fa" ? "rtl" : "ltr"} className="training-days__label">
                {language === "en" ? `${value} days per week` : `${persianNumber.format(value)} روز در هفته`}
              </span>
              {isSelected && (
                <span className="training-days__check" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                    <path d={trainingDaysCheckPath} strokeWidth="2.75" />
                  </svg>
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
