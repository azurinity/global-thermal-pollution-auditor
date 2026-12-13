import {
  ALL_CLASSIFICATIONS,
  ALL_SECTORS,
  CLASSIFICATION_META,
  SECTOR_META,
} from "../../config/audit";
import { useTheme } from "../../context/theme";
import type { AuditSummary, MapColorMetric } from "../../types/audit";

interface MapHudProps {
  summary: AuditSummary | null;
  error: string | null;
  shownCount: number;
  matchedCount: number;
  viewportOnly: boolean;
  mapColorBy: MapColorMetric;
  showFacilitiesLayer: boolean;
  showVolcanoesLayer: boolean;
  onToggleViewportOnly: () => void;
}

export function MapHud({
  summary,
  error,
  shownCount,
  matchedCount,
  viewportOnly,
  mapColorBy,
  showFacilitiesLayer,
  showVolcanoesLayer,
  onToggleViewportOnly,
}: MapHudProps) {
  const { theme } = useTheme();

  if (error) {
    return (
      <div className="map-hud map-hud--error" role="status">
        {error}
      </div>
    );
  }

  if (!summary) return null;

  return (
    <div className="map-hud-stack">
      <div className="map-hud" aria-label="Global audit telemetry">
        <div className="map-hud__item">
          <span className="map-hud__label">VIIRS Detections</span>
          <strong className="map-hud__value">
            {summary.total_detections_processed.toLocaleString()}
          </strong>
        </div>
        <div className="map-hud__item map-hud__item--divider">
          <span className="map-hud__label">Persistent Clusters</span>
          <strong className="map-hud__value">
            {summary.total_persistent_clusters.toLocaleString()}
          </strong>
        </div>
        <div className="map-hud__item map-hud__item--divider">
          <span className="map-hud__label">Uninventoried</span>
          <strong className="map-hud__value" style={{ color: "#ef4444" }}>
            {(
              summary.classification_counts.UNINVENTORIED_CANDIDATE ?? 0
            ).toLocaleString()}
          </strong>
        </div>
        <div className="map-hud__item map-hud__item--divider">
          <span className="map-hud__label">&ldquo;After Headlines&rdquo;</span>
          <strong
            className="map-hud__value"
            style={{ color: theme.brand.primary }}
          >
            {summary.after_the_headlines_chronic_count.toLocaleString()}
          </strong>
        </div>
        <div className="map-hud__item map-hud__item--divider">
          <span className="map-hud__label">
            {viewportOnly ? "Viewport Match" : "Active Query"}
          </span>
          <strong className="map-hud__value">
            {shownCount.toLocaleString()}
            {matchedCount > shownCount
              ? ` / ${matchedCount.toLocaleString()}`
              : ""}
          </strong>
        </div>
        <div className="map-hud__item map-hud__item--divider">
          <span className="map-hud__label">Query Scope</span>
          <button
            type="button"
            onClick={onToggleViewportOnly}
            className={`hud-pill-btn ${viewportOnly ? "is-active" : ""}`}
            title="Toggle between global top-N and current map viewport bounding box"
          >
            {viewportOnly ? "Viewport (bbox)" : "Global Top-N"}
          </button>
        </div>
      </div>

      {/* Dynamic Color & Reference Overlay Legend */}
      <div className="map-legend" aria-label="Active color legend">
        {mapColorBy === "classification" &&
          ALL_CLASSIFICATIONS.map((cls) => (
            <span key={cls} className="map-legend__item">
              <span
                className="classification-item__dot"
                style={{ background: CLASSIFICATION_META[cls].color }}
              />
              <span>{CLASSIFICATION_META[cls].shortLabel}</span>
            </span>
          ))}

        {mapColorBy === "sector" &&
          ALL_SECTORS.map((sec) => (
            <span key={sec} className="map-legend__item">
              <span
                className="classification-item__dot"
                style={{ background: SECTOR_META[sec].color }}
              />
              <span>{SECTOR_META[sec].label}</span>
            </span>
          ))}

        {mapColorBy === "ath_score" && (
          <div className="map-legend__gradient-row">
            <span>ATH 5</span>
            <span
              className="map-legend__gradient-bar"
              style={{
                background:
                  "linear-gradient(90deg, #38bdf8 0%, #f59e0b 50%, #ef4444 100%)",
              }}
            />
            <span>45+</span>
          </div>
        )}

        {mapColorBy === "night_ratio" && (
          <div className="map-legend__gradient-row">
            <span>0% Day</span>
            <span
              className="map-legend__gradient-bar"
              style={{
                background:
                  "linear-gradient(90deg, #fbbf24 0%, #a855f7 50%, #38bdf8 100%)",
              }}
            />
            <span>100% Night</span>
          </div>
        )}

        {mapColorBy === "mean_frp_mw" && (
          <div className="map-legend__gradient-row">
            <span>1 MW</span>
            <span
              className="map-legend__gradient-bar"
              style={{
                background:
                  "linear-gradient(90deg, #fde047 0%, #f97316 50%, #dc2626 100%)",
              }}
            />
            <span>50+ MW</span>
          </div>
        )}

        {showFacilitiesLayer && (
          <span className="map-legend__item map-legend__item--divider">
            <span
              className="classification-item__dot"
              style={{ background: "#06b6d4" }}
            />
            <span>Climate TRACE</span>
          </span>
        )}

        {showVolcanoesLayer && (
          <span className="map-legend__item map-legend__item--divider">
            <span
              className="classification-item__dot"
              style={{ background: "#a78bfa" }}
            />
            <span>GVP Volcano</span>
          </span>
        )}
      </div>
    </div>
  );
}
