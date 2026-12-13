import type { ReactNode } from "react";
import { Loader2 } from "lucide-react";

export type SpinnerSize = "xs" | "sm" | "md" | "lg";
export type SpinnerTone = "brand" | "current" | "muted";

const SIZE_PX: Record<SpinnerSize, number> = {
  xs: 12,
  sm: 14,
  md: 18,
  lg: 24,
};

export interface SpinnerProps {
  size?: SpinnerSize;
  tone?: SpinnerTone;
  label?: string;
  className?: string;
}

export function Spinner({
  size = "sm",
  tone = "brand",
  label,
  className = "",
}: SpinnerProps) {
  return (
    <span
      className={`ui-spinner ui-spinner--${tone} ${className}`.trim()}
      role={label ? "status" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <Loader2 size={SIZE_PX[size]} className="ui-spinner__icon" />
      {label && <span className="ui-spinner__label">{label}</span>}
    </span>
  );
}

export interface LoadingPillProps {
  label: ReactNode;
  className?: string;
}

export function LoadingPill({ label, className = "" }: LoadingPillProps) {
  return (
    <div
      className={`ui-loading-pill ${className}`.trim()}
      role="status"
      aria-live="polite"
    >
      <Spinner size="xs" tone="brand" />
      <span>{label}</span>
    </div>
  );
}
