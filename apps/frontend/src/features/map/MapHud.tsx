import { AlertBanner, Button, LoadingPill, Skeleton } from "../../components";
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
  isLoadingSummary: boolean;
  isLoadingClusters: boolean;
  shownCount: number;
  matchedCount: number;
  viewportOnly: boolean;
  mapColorBy: MapColorMetric;
  showFacilitiesLayer: boolean;
  showVolcanoesLayer: boolean;
  onToggleViewportOnly: () => void;
  onRetry: () => void;
}

export function MapHud({
  summary,
  error,
  isLoadingSummary,
  isLoadingClusters,
  shownCount,
  matchedCount,
  viewportOnly,
  mapColorBy,
  showFacilitiesLayer,
  showVolcanoesLayer,
  onToggleViewportOnly,
  onRetry,
}: MapHudProps) {
  const { theme } = useTheme();

  if (error) {
    return (
      <div className="map-hud-stack">
        <AlertBanner
          tone="error"
          title="Audit Feed Unavailable"
          onRetry={onRetry}
        >
          {error}
        </AlertBanner>
      </div>
    );
  }

  if (isLoadingSummary || !summary) {
    return (
      <div className="map-hud-stack">
        <div className="map-hud" aria-label="Loading global audit telemetry">
          <div className="map-hud__item">
            <span className="map-hud__label">VIIRS Detections</span>
            <Skeleton width={68} height={16} />
          </div>
          <div className="map-hud__item map-hud__item--divider">
            <span className="map-hud__label">Persistent Clusters</span>
            <Skeleton width={56} height={16} />
          </div>
          <div className="map-hud__item map-hud__item--divider">
            <span className="map-hud__label">Uninventoried</span>
            <Skeleton width={56} height={16} />
          </div>
          <div className="map-hud__item map-hud__item--divider">
            <span className="map-hud__label">
              &ldquo;After Headlines&rdquo;
            </span>
            <Skeleton width={48} height={16} />
          </div>
          <div className="map-hud__item map-hud__item--divider">
            <span className="map-hud__label">Active Query</span>
            <Skeleton width={76} height={16} />
          </div>
        </div>
        <LoadingPill label="Connecting to thermal audit engine..." />
      </div>
    );
  }

  return (
    <div className="map-hud-stack">
      <div className="map-hud" aria-label="Global audit telemetry">
        <div className="map-hud__item">
          <span className="map-hud__label">VIIRS Detections</span>
          <strong className="map-hud__value tabular-nums">
            {summary.total_detections_processed.toLocaleString()}
          </strong>
        </div>
        <div className="map-hud__item map-hud__item--divider">
          <span className="map-hud__label">Persistent Clusters</span>
          <strong className="map-hud__value tabular-nums">
            {summary.total_persistent_clusters.toLocaleString()}
          </strong>
        </div>
        <div className="map-hud__item map-hud__item--divider">
          <span className="map-hud__label">Uninventoried</span>
          <strong
            className="map-hud__value tabular-nums"
            style={{ color: "#ef4444" }}
          >
            {(
              summary.classification_counts.UNINVENTORIED_CANDIDATE ?? 0
            ).toLocaleString()}
          </strong>
        </div>
        <div className="map-hud__item map-hud__item--divider">
          <span className="map-hud__label">&ldquo;After Headlines&rdquo;</span>
          <strong
            className="map-hud__value tabular-nums"
            style={{ color: theme.brand.primary }}
          >
            {summary.after_the_headlines_chronic_count.toLocaleString()}
          </strong>
        </div>
        <div className="map-hud__item map-hud__item--divider">
          <span className="map-hud__label">
            {viewportOnly ? "Viewport Match" : "Active Query"}
          </span>
          <strong className="map-hud__value tabular-nums">
            {shownCount.toLocaleString()}
            {matchedCount > shownCount
              ? ` / ${matchedCount.toLocaleString()}`
              : ""}
          </strong>
        </div>
        <div className="map-hud__item map-hud__item--divider">
          <span className="map-hud__label">Query Scope</span>
          <Button
            variant="pill"
            size="xs"
            active={viewportOnly}
            onClick={onToggleViewportOnly}
            title="Toggle between global top-N and current map viewport bounding box"
          >
            {viewportOnly ? "Viewport (bbox)" : "Global Top-N"}
          </Button>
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
          <div className="map-legend__gradient-row tabular-nums">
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
          <div className="map-legend__gradient-row tabular-nums">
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
          <div className="map-legend__gradient-row tabular-nums">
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

      {isLoadingClusters && (
        <LoadingPill
          label={
            viewportOnly
              ? "Querying clusters in viewport..."
              : "Updating cluster query..."
          }
        />
      )}

      {!isLoadingClusters && matchedCount === 0 && (
        <AlertBanner tone="info" compact>
          No persistent thermal clusters match the active filter combination.
        </AlertBanner>
      )}
    </div>
  );
}
