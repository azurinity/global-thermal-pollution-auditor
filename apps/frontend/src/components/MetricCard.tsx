interface MetricCardProps {
  label: string;
  value: string | number;
  accentColor?: string;
}

export function MetricCard({ label, value, accentColor }: MetricCardProps) {
  return (
    <div className="metric-card">
      <span className="metric-card__label">{label}</span>
      <strong
        className="metric-card__value tabular-nums"
        style={accentColor ? { color: accentColor } : undefined}
      >
        {value}
      </strong>
    </div>
  );
}
