import type { ReactNode } from "react";

export type StatusBadgeTone = "brand" | "info" | "neutral" | "custom";

export interface StatusBadgeProps {
  tone?: StatusBadgeTone;
  customColor?: string;
  icon?: ReactNode;
  children: ReactNode;
}

export function StatusBadge({
  tone = "neutral",
  customColor,
  icon,
  children,
}: StatusBadgeProps) {
  const customStyle =
    tone === "custom" && customColor
      ? {
          backgroundColor: `${customColor}22`,
          color: customColor,
          borderColor: `${customColor}55`,
        }
      : undefined;

  return (
    <span className={`status-pill status-pill--${tone}`} style={customStyle}>
      {icon}
      <span>{children}</span>
    </span>
  );
}
