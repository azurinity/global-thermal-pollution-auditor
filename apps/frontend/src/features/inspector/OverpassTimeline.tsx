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
  if (!detections || detections.length === 0) {
    return (
      <p className="drawer-empty-note">
        No individual overpass records available for this cluster.
      </p>
    );
  }

  const maxFrp = Math.max(...detections.map((d) => d.frp), 1);
  const satellitesPresent = Array.from(
    new Set(detections.map((d) => d.satellite).filter(Boolean)),
  );
  const isDense = detections.length > 35;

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
      >
        {detections.map((det, idx) => {
          const heightPct = Math.max(10, Math.round((det.frp / maxFrp) * 100));
          const isNight = det.daynight === "N";
          const hhmm = `${det.acq_time.slice(0, 2)}:${det.acq_time.slice(2, 4)}`;
          return (
            <div
              key={`${det.acq_date}-${det.acq_time}-${det.satellite}-${idx}`}
              className="overpass-bar-col"
              title={`${det.acq_date} ${hhmm} UTC · ${det.satellite} · ${isNight ? "Night" : "Day"} · ${det.frp.toFixed(1)} MW · TI4 ${det.bright_ti4.toFixed(1)} K`}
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

      <div className="overpass-timeline__axis">
        <span>{detections[0]?.acq_date}</span>
        <span>{detections.length} VIIRS overpasses</span>
        <span>{detections[detections.length - 1]?.acq_date}</span>
      </div>
    </div>
  );
}
