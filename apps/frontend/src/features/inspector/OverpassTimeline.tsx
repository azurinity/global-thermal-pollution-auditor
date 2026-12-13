import { useState } from "react";
import { Flame } from "lucide-react";
import { EmptyState } from "../../components";

interface DetectionPoint {
  acq_date: string;
  acq_time: string;
  satellite: string;
  frp: number;
  daynight: "D" | "N";
  bright_ti4: number;
}

interface OverpassTimelineProps {
  detections: DetectionPoint[];
}

export function OverpassTimeline({ detections }: OverpassTimelineProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (!detections || detections.length === 0) {
    return (
      <EmptyState
        compact
        icon={<Flame size={15} />}
        title="No overpass records"
        description="No individual VIIRS overpass timestamps were stored for this cluster."
      />
    );
  }

  const maxFrp = Math.max(...detections.map((d) => d.frp), 1);
  const satellitesPresent = Array.from(
    new Set(detections.map((d) => d.satellite).filter(Boolean)),
  );
  const isDense = detections.length > 35;

  const activeDetection =
    hoveredIdx !== null && detections[hoveredIdx]
      ? detections[hoveredIdx]
      : null;

  return (
    <div className="overpass-timeline">
      <div className="overpass-timeline__legend">
        <span>
          <i className="legend-swatch legend-swatch--night" /> Night ("N")
        </span>
        <span>
          <i className="legend-swatch legend-swatch--day" /> Day ("D")
        </span>
        <span className="overpass-timeline__sats">
          Sensors: {satellitesPresent.join(" + ") || "VIIRS"}
        </span>
      </div>

      <div
        className={`overpass-bars ${isDense ? "overpass-bars--dense" : ""}`}
        role="img"
        aria-label="VIIRS FRP Overpass Timeline"
        onMouseLeave={() => setHoveredIdx(null)}
      >
        {detections.map((det, idx) => {
          const heightPct = Math.max(10, Math.round((det.frp / maxFrp) * 100));
          const isNight = det.daynight === "N";
          const isActive = hoveredIdx === idx;
          const hhmm = `${det.acq_time.slice(0, 2)}:${det.acq_time.slice(2, 4)}`;
          const label = `${det.acq_date} ${hhmm} UTC · ${det.satellite} · ${
            isNight ? "Night" : "Day"
          } · ${det.frp.toFixed(1)} MW · TI4 ${det.bright_ti4.toFixed(1)} K`;

          return (
            <div
              key={`${det.acq_date}-${det.acq_time}-${det.satellite}-${idx}`}
              className={`overpass-bar-col ${isActive ? "is-active" : ""}`}
              tabIndex={0}
              aria-label={label}
              title={label}
              onMouseEnter={() => setHoveredIdx(idx)}
              onFocus={() => setHoveredIdx(idx)}
              onBlur={() => setHoveredIdx(null)}
            >
              <div
                className={`overpass-bar ${
                  isNight ? "overpass-bar--night" : "overpass-bar--day"
                }`}
                style={{ height: `${heightPct}%` }}
              />
            </div>
          );
        })}
      </div>

      <div className="overpass-timeline__readout tabular-nums">
        {activeDetection ? (
          <span>
            <strong>
              {activeDetection.acq_date} {activeDetection.acq_time.slice(0, 2)}:
              {activeDetection.acq_time.slice(2, 4)} UTC
            </strong>{" "}
            &middot; {activeDetection.satellite} (
            {activeDetection.daynight === "N" ? "Night" : "Day"}) &middot;{" "}
            <strong>{activeDetection.frp.toFixed(1)} MW</strong> &middot;{" "}
            {activeDetection.bright_ti4.toFixed(1)} K
          </span>
        ) : (
          <span>
            Hover or focus any bar to inspect individual VIIRS overpass
          </span>
        )}
      </div>

      <div className="overpass-timeline__axis tabular-nums">
        <span>{detections[0]?.acq_date}</span>
        <span>{detections.length} VIIRS overpasses</span>
        <span>{detections[detections.length - 1]?.acq_date}</span>
      </div>
    </div>
  );
}
