import { Radio } from "lucide-react";
import type { ClusterDetail } from "../../types/audit";

interface OverpassTimelineProps {
  detections: ClusterDetail["detections"];
  detectionCount: number;
  maxFrpMw: number;
}

export function OverpassTimeline({
  detections,
  detectionCount,
  maxFrpMw,
}: OverpassTimelineProps) {
  const safeMaxFrp = Math.max(maxFrpMw, 1);

  return (
    <section className="inspector-section">
      <div className="overpass-header">
        <span className="overpass-header__title">
          <Radio size={13} />
          <span>VIIRS Overpasses ({detectionCount})</span>
        </span>
        <span className="overpass-header__legend">
          <span className="legend-night">&#9632; Night</span>
          <span className="legend-day">&#9632; Day</span>
        </span>
      </div>

      <div className="overpass-list">
        {detections.map((d, idx) => {
          const pct = Math.min(100, Math.round((d.frp / safeMaxFrp) * 100));
          const isNight = d.daynight === "N";
          return (
            <div
              key={`${d.acq_date}-${d.acq_time}-${idx}`}
              className="overpass-row"
            >
              <div className="overpass-row__meta">
                <span>
                  {d.acq_date} {d.acq_time}Z ({d.satellite}/{d.daynight})
                </span>
                <strong>{d.frp} MW</strong>
              </div>
              <div className="overpass-bar">
                <div
                  className={`overpass-bar__fill ${
                    isNight ? "is-night" : "is-day"
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
