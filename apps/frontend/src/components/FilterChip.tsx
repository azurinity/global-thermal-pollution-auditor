import type { ReactNode } from "react";
import { X } from "lucide-react";

export interface FilterChipProps {
  label: ReactNode;
  active?: boolean;
  removable?: boolean;
  onClick?: () => void;
  title?: string;
  className?: string;
}

export function FilterChip({
  label,
  active = false,
  removable = false,
  onClick,
  title,
  className = "",
}: FilterChipProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-pressed={active}
      className={`ui-chip ${active ? "is-active" : ""} ${className}`.trim()}
    >
      <span>{label}</span>
      {removable && (
        <X size={10} className="ui-chip__remove" aria-hidden="true" />
      )}
    </button>
  );
}

export interface ChipGroupProps {
  children: ReactNode;
  ariaLabel?: string;
  className?: string;
}

export function ChipGroup({
  children,
  ariaLabel,
  className = "",
}: ChipGroupProps) {
  return (
    <div
      className={`ui-chip-group ${className}`.trim()}
      role={ariaLabel ? "group" : undefined}
      aria-label={ariaLabel}
    >
      {children}
    </div>
  );
}
