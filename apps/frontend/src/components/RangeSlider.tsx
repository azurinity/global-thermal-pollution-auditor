import { useId, type CSSProperties, type ReactNode } from "react";

function computePercent(value: number, min: number, max: number): number {
  if (max <= min) return 0;
  return Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
}

export interface RangeSliderProps {
  id?: string;
  label: ReactNode;
  valueText: ReactNode;
  min: number;
  max: number;
  step?: number;
  value: number;
  ariaLabel?: string;
  onChange: (value: number) => void;
}

export function RangeSlider({
  id,
  label,
  valueText,
  min,
  max,
  step = 1,
  value,
  ariaLabel,
  onChange,
}: RangeSliderProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const pct = computePercent(value, min, max);

  return (
    <div className="ui-slider-field">
      <div className="ui-slider-field__header">
        <label htmlFor={inputId} className="ui-slider-field__label">
          {label}
        </label>
        <strong className="ui-slider-field__value tabular-nums">
          {valueText}
        </strong>
      </div>
      <input
        id={inputId}
        type="range"
        className="ui-range"
        style={{ "--range-pct": `${pct}%` } as CSSProperties}
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={ariaLabel}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  );
}

export interface DualRangeSliderProps {
  label: ReactNode;
  valueText: ReactNode;
  minValue: number;
  maxValue: number;
  lowerMin: number;
  lowerMax: number;
  lowerStep?: number;
  upperMin: number;
  upperMax: number;
  upperStep?: number;
  lowerAriaLabel: string;
  upperAriaLabel: string;
  onChange: (nextMin: number, nextMax: number) => void;
}

export function DualRangeSlider({
  label,
  valueText,
  minValue,
  maxValue,
  lowerMin,
  lowerMax,
  lowerStep = 1,
  upperMin,
  upperMax,
  upperStep = 1,
  lowerAriaLabel,
  upperAriaLabel,
  onChange,
}: DualRangeSliderProps) {
  const lowerPct = computePercent(minValue, lowerMin, lowerMax);
  const upperPct = computePercent(maxValue, upperMin, upperMax);

  return (
    <div className="ui-slider-field">
      <div className="ui-slider-field__header">
        <span className="ui-slider-field__label">{label}</span>
        <strong className="ui-slider-field__value tabular-nums">
          {valueText}
        </strong>
      </div>
      <div className="dual-input-row">
        <input
          type="range"
          className="ui-range"
          style={{ "--range-pct": `${lowerPct}%` } as CSSProperties}
          aria-label={lowerAriaLabel}
          min={lowerMin}
          max={lowerMax}
          step={lowerStep}
          value={minValue}
          onChange={(e) => {
            const next = Number(e.target.value);
            const snappedUpper = Math.min(
              upperMax,
              Math.ceil(Math.max(next, maxValue) / upperStep) * upperStep,
            );
            onChange(next, snappedUpper);
          }}
        />
        <input
          type="range"
          className="ui-range"
          style={{ "--range-pct": `${upperPct}%` } as CSSProperties}
          aria-label={upperAriaLabel}
          min={upperMin}
          max={upperMax}
          step={upperStep}
          value={maxValue}
          onChange={(e) => {
            const next = Number(e.target.value);
            const snappedLower = Math.max(
              lowerMin,
              Math.floor(Math.min(next, minValue) / lowerStep) * lowerStep,
            );
            onChange(snappedLower, next);
          }}
        />
      </div>
    </div>
  );
}
