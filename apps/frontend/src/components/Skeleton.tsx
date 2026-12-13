import type { CSSProperties } from "react";

export type SkeletonVariant = "text" | "rect" | "circle" | "pill";

export interface SkeletonProps {
  variant?: SkeletonVariant;
  width?: number | string;
  height?: number | string;
  className?: string;
  style?: CSSProperties;
}

export function Skeleton({
  variant = "rect",
  width,
  height,
  className = "",
  style,
}: SkeletonProps) {
  const inlineStyle: CSSProperties = {
    ...(width !== undefined
      ? { width: typeof width === "number" ? `${width}px` : width }
      : {}),
    ...(height !== undefined
      ? { height: typeof height === "number" ? `${height}px` : height }
      : {}),
    ...style,
  };

  return (
    <span
      className={`ui-skeleton ui-skeleton--${variant} ${className}`.trim()}
      style={inlineStyle}
      aria-hidden="true"
    />
  );
}

export interface SkeletonTextProps {
  lines?: number;
  lastLineWidth?: string;
  className?: string;
}

export function SkeletonText({
  lines = 2,
  lastLineWidth = "68%",
  className = "",
}: SkeletonTextProps) {
  return (
    <div className={`ui-skeleton-text ${className}`.trim()} aria-hidden="true">
      {Array.from({ length: lines }, (_, idx) => (
        <Skeleton
          key={idx}
          variant="text"
          width={idx === lines - 1 && lines > 1 ? lastLineWidth : "100%"}
        />
      ))}
    </div>
  );
}
