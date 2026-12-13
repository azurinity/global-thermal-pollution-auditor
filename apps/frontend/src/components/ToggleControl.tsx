import type { ReactNode } from "react";
import { Check } from "lucide-react";

export interface ToggleSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel?: string;
}

export function ToggleSwitch({
  checked,
  onChange,
  ariaLabel,
}: ToggleSwitchProps) {
  return (
    <span className="ui-switch">
      <input
        type="checkbox"
        className="ui-switch__input"
        checked={checked}
        aria-label={ariaLabel}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="ui-switch__track" aria-hidden="true">
        <span className="ui-switch__thumb" />
      </span>
    </span>
  );
}

export interface ToggleCardProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  variant?: "lens" | "banner" | "compact";
}

export function ToggleCard({
  checked,
  onChange,
  title,
  description,
  icon,
  variant = "banner",
}: ToggleCardProps) {
  return (
    <label
      className={`ui-toggle-card ui-toggle-card--${variant} ${
        checked ? "is-active" : ""
      }`}
    >
      <ToggleSwitch checked={checked} onChange={onChange} />
      {icon && <span className="ui-toggle-card__icon">{icon}</span>}
      <span className="ui-toggle-card__body">
        <strong className="ui-toggle-card__title">{title}</strong>
        {description && (
          <span className="ui-toggle-card__desc">{description}</span>
        )}
      </span>
    </label>
  );
}

export interface CheckboxRowProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  dotColor?: string;
  count?: number;
}

export function CheckboxRow({
  checked,
  onChange,
  label,
  dotColor,
  count,
}: CheckboxRowProps) {
  return (
    <label className="ui-checkbox-row">
      <span className="ui-checkbox-row__left">
        <span className="ui-checkbox">
          <input
            type="checkbox"
            className="ui-checkbox__input"
            checked={checked}
            onChange={(e) => onChange(e.target.checked)}
          />
          <span className="ui-checkbox__box" aria-hidden="true">
            {checked && <Check size={10} strokeWidth={3} />}
          </span>
        </span>
        {dotColor && (
          <span
            className="classification-item__dot"
            style={{ background: dotColor }}
          />
        )}
        <span>{label}</span>
      </span>
      {count !== undefined && (
        <span className="ui-checkbox-row__count tabular-nums">
          {count.toLocaleString()}
        </span>
      )}
    </label>
  );
}
