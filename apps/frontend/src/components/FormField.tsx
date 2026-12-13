import { useId, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { ChevronDown, X } from "lucide-react";

export interface TextInputProps extends Omit<
  ComponentPropsWithoutRef<"input">,
  "size"
> {
  label?: ReactNode;
  compactLabel?: ReactNode;
  leadingIcon?: ReactNode;
  clearable?: boolean;
  onClear?: () => void;
}

export function TextInput({
  id,
  label,
  compactLabel,
  leadingIcon,
  clearable = false,
  onClear,
  className = "",
  value,
  ...rest
}: TextInputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const hasValue =
    typeof value === "string" ? value.length > 0 : Boolean(value);

  const control = (
    <div className="ui-input-wrap">
      {leadingIcon && (
        <span className="ui-input__icon" aria-hidden="true">
          {leadingIcon}
        </span>
      )}
      <input
        id={inputId}
        className={`ui-input ${leadingIcon ? "has-leading-icon" : ""} ${
          clearable && hasValue ? "has-clear-btn" : ""
        } ${className}`.trim()}
        value={value}
        {...rest}
      />
      {clearable && hasValue && onClear && (
        <button
          type="button"
          className="ui-input__clear"
          onClick={onClear}
          aria-label="Clear input"
        >
          <X size={12} />
        </button>
      )}
    </div>
  );

  if (compactLabel) {
    return (
      <label htmlFor={inputId} className="compact-field">
        <span>{compactLabel}</span>
        {control}
      </label>
    );
  }

  if (label) {
    return (
      <div className="filter-group">
        <label htmlFor={inputId} className="filter-group__label">
          {label}
        </label>
        {control}
      </div>
    );
  }

  return control;
}

export interface SelectOption<T extends string | number = string> {
  value: T;
  label: string;
}

export interface SelectFieldProps<
  T extends string | number = string,
> extends Omit<
  ComponentPropsWithoutRef<"select">,
  "value" | "onChange" | "size"
> {
  label?: ReactNode;
  compactLabel?: ReactNode;
  value: T;
  options: ReadonlyArray<SelectOption<T>>;
  onChange: (value: string) => void;
}

export function SelectField<T extends string | number = string>({
  id,
  label,
  compactLabel,
  value,
  options,
  onChange,
  className = "",
  ...rest
}: SelectFieldProps<T>) {
  const generatedId = useId();
  const selectId = id ?? generatedId;

  const control = (
    <div className="ui-select-wrap">
      <select
        id={selectId}
        className={`ui-select ${className}`.trim()}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        {...rest}
      >
        {options.map((opt) => (
          <option key={String(opt.value)} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
      <ChevronDown
        size={13}
        className="ui-select__chevron"
        aria-hidden="true"
      />
    </div>
  );

  if (compactLabel) {
    return (
      <label htmlFor={selectId} className="compact-field">
        <span>{compactLabel}</span>
        {control}
      </label>
    );
  }

  if (label) {
    return (
      <div className="filter-group">
        <label htmlFor={selectId} className="filter-group__label">
          {label}
        </label>
        {control}
      </div>
    );
  }

  return control;
}
