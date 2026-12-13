import {
  Activity,
  Copy,
  ExternalLink,
  Factory,
  FileText,
  Flame,
  Mountain,
  Satellite,
  X,
} from "lucide-react";
import {
  AlertBanner,
  Button,
  CalloutBanner,
  ExternalLinkBadge,
  MetricCard,
  Skeleton,
  SkeletonText,
  StatusBadge,
} from "../../components";
import { CLASSIFICATION_META } from "../../config/audit";
import { useToast } from "../../context/toast";
import type { ClusterDetail } from "../../types/audit";
import { OverpassTimeline } from "./OverpassTimeline";

interface ClusterDrawerProps {
  cluster: ClusterDetail | null;
  selectedClusterId?: string | null;
  isLoading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  onClose: () => void;
}

function deriveSignatureSummary(cluster: ClusterDetail): string {
  const {
    distinct_days,
    night_ratio,
    spatial_spread_m,
    mean_frp_mw,
    classification,
  } = cluster;

  if (classification === "VOLCANIC_ACTIVITY") {
    return "Collocated within 5 km of a Smithsonian GVP Holocene volcanic center; excluded from anthropogenic blind-spot ranking.";
  }
  if (
    distinct_days >= 3 &&
    night_ratio >= 0.35 &&
    spatial_spread_m <= 250 &&
    mean_frp_mw >= 15
  ) {
    return "High-intensity stationary nocturnal emitter (σ ≤ 250 m) — consistent with continuous industrial flaring, smelting, or cement/lime kiln operations.";
  }
  if (distinct_days >= 3 && night_ratio >= 0.35 && spatial_spread_m <= 250) {
    return "Compact multi-night point source (σ ≤ 250 m) — consistent with brick/charcoal kilns, off-grid waste incineration, or small-scale metal processing.";
  }
  if (night_ratio < 0.25) {
    return "Predominantly daytime thermal detections — inspect optical imagery to distinguish daytime-shift industrial activity from recurring agricultural residue burning.";
  }
  return "Multi-day persistent thermal anomaly — cross-check optical satellite imagery against cataloged facility boundaries.";
}

function formatEvidenceBrief(
  cluster: ClusterDetail,
  classLabel: string,
  satellites: string[],
  googleSatUrl: string,
): string {
  const fac = cluster.nearest_facility;
  const vol = cluster.nearest_volcano;
  return [
    `[GUTPA Thermal Audit Brief] ${cluster.cluster_id} (${cluster.iso3_country})`,
    `Classification: ${classLabel}${
      cluster.after_the_headlines_chronic
        ? " [After the Headlines Chronic]"
        : ""
    }`,
    `Coordinates: ${cluster.lat.toFixed(5)}, ${cluster.lon.toFixed(5)}`,
    `Scores: ATH=${cluster.ath_score.toFixed(2)} | Priority=${cluster.priority_score.toFixed(2)}`,
    `Persistence: ${cluster.distinct_days}d (${cluster.detection_count} hits) | Night Ratio: ${Math.round(
      cluster.night_ratio * 100,
    )}% | Spread: ${Math.round(cluster.spatial_spread_m)} m`,
    `Radiative Power: Mean ${cluster.mean_frp_mw.toFixed(1)} MW / Max ${cluster.max_frp_mw.toFixed(
      1,
    )} MW | Sensors: ${satellites.join("+") || "VIIRS"}`,
    `Window (UTC): ${cluster.first_seen_utc} -> ${cluster.last_seen_utc}`,
    fac
      ? `Nearest Cataloged Facility: ${fac.source_name || "Unnamed"} (${fac.sector} / ${
          fac.subsector
        }) at ${fac.distance_km.toFixed(2)} km`
      : `Nearest Cataloged Facility: None within search radius`,
    vol
      ? `Nearest GVP Volcano: ${vol.name} at ${vol.distance_km.toFixed(2)} km`
      : `Nearest GVP Volcano: None within range`,
    `Satellite Imagery: ${googleSatUrl}`,
  ].join("\n");
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }
}

export function ClusterDrawer({
  cluster,
  selectedClusterId = null,
  isLoading = false,
  error = null,
  onRetry,
  onClose,
}: ClusterDrawerProps) {
  const toast = useToast();

  if (!cluster && !isLoading && !error) return null;

  if (error) {
    return (
      <aside className="cluster-drawer" aria-label="Cluster Inspection Drawer">
        <div className="cluster-drawer__header">
          <div>
            <div className="cluster-drawer__id-row">
              <h2 className="cluster-drawer__title">
                {selectedClusterId ?? "Cluster Inspection"}
              </h2>
            </div>
            <p className="cluster-drawer__coords">Inspection Error</p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            onClick={onClose}
            aria-label="Close inspection drawer"
            title="Close (Esc)"
          >
            <X size={18} />
          </Button>
        </div>

        <AlertBanner
          tone="error"
          title="Telemetry Load Failed"
          onRetry={onRetry}
        >
          {error}
        </AlertBanner>
      </aside>
    );
  }

  if (isLoading || !cluster) {
    return (
      <aside
        className="cluster-drawer"
        aria-label="Loading cluster inspection details"
        aria-busy="true"
      >
        <div className="cluster-drawer__header">
          <div>
            <div className="cluster-drawer__id-row">
              <h2 className="cluster-drawer__title">
                {selectedClusterId ?? <Skeleton width={104} height={18} />}
              </h2>
              <Skeleton width={36} height={18} />
            </div>
            <div className="cluster-drawer__coords">
              <Skeleton width={132} height={12} />
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            onClick={onClose}
            aria-label="Close inspection drawer"
            title="Close (Esc)"
          >
            <X size={18} />
          </Button>
        </div>

        <div className="cluster-drawer__badges">
          <Skeleton variant="pill" width={136} height={22} />
          <Skeleton variant="pill" width={112} height={22} />
        </div>

        <div className="signature-callout">
          <SkeletonText lines={2} />
        </div>

        <div className="metric-grid">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="metric-card">
              <Skeleton width="62%" height={11} />
              <Skeleton width="48%" height={15} />
            </div>
          ))}
        </div>

        <section className="drawer-section">
          <Skeleton width={160} height={13} />
          <div className="clearance-card">
            <SkeletonText lines={2} lastLineWidth="55%" />
          </div>
        </section>

        <section className="drawer-section">
          <Skeleton width={180} height={13} />
          <div className="facility-list">
            <div className="facility-card">
              <SkeletonText lines={2} lastLineWidth="72%" />
            </div>
            <div className="facility-card">
              <SkeletonText lines={2} lastLineWidth="64%" />
            </div>
          </div>
        </section>

        <section className="drawer-section">
          <Skeleton width={175} height={13} />
          <div className="overpass-timeline">
            <Skeleton width="100%" height={76} />
          </div>
        </section>
      </aside>
    );
  }

  const classMeta = CLASSIFICATION_META[cluster.classification];
  const satellites = Array.from(
    new Set(cluster.detections.map((d) => d.satellite).filter(Boolean)),
  );
  const isDualSat = satellites.includes("N20") && satellites.includes("N21");

  const googleSatUrl = `https://www.google.com/maps/@${cluster.lat},${cluster.lon},16z/data=!3m1!1e3`;
  const osmUrl = `https://www.openstreetmap.org/?mlat=${cluster.lat}&mlon=${cluster.lon}#map=16/${cluster.lat}/${cluster.lon}`;
  const sentinelUrl = `https://browser.dataspace.copernicus.eu/?zoom=15&lat=${cluster.lat}&lng=${cluster.lon}`;

  const handleCopyCoords = async () => {
    const coords = `${cluster.lat.toFixed(5)}, ${cluster.lon.toFixed(5)}`;
    const ok = await copyTextToClipboard(coords);
    if (ok) {
      toast.success(`Copied coordinates: ${coords}`);
    } else {
      toast.error("Unable to access clipboard.");
    }
  };

  const handleCopyBrief = async () => {
    const brief = formatEvidenceBrief(
      cluster,
      classMeta.label,
      satellites,
      googleSatUrl,
    );
    const ok = await copyTextToClipboard(brief);
    if (ok) {
      toast.success(
        `Copied ${cluster.cluster_id} evidence brief to clipboard.`,
      );
    } else {
      toast.error("Unable to access clipboard.");
    }
  };

  return (
    <aside className="cluster-drawer" aria-label="Cluster Inspection Drawer">
      <div className="cluster-drawer__header">
        <div>
          <div className="cluster-drawer__id-row">
            <h2 className="cluster-drawer__title">{cluster.cluster_id}</h2>
            <span className="cluster-drawer__iso">{cluster.iso3_country}</span>
          </div>
          <p className="cluster-drawer__coords tabular-nums">
            {cluster.lat.toFixed(5)}°, {cluster.lon.toFixed(5)}°
          </p>
        </div>

        <Button
          variant="ghost"
          size="sm"
          iconOnly
          onClick={onClose}
          aria-label="Close inspection drawer"
          title="Close inspection drawer (Esc)"
        >
          <X size={18} />
        </Button>
      </div>

      <div className="cluster-drawer__badges">
        <StatusBadge tone="custom" customColor={classMeta.color}>
          {classMeta.label}
        </StatusBadge>

        {cluster.after_the_headlines_chronic && (
          <StatusBadge tone="brand">After the Headlines</StatusBadge>
        )}

        <StatusBadge
          tone={isDualSat ? "info" : "neutral"}
          icon={<Satellite size={12} />}
        >
          {isDualSat
            ? "N20 + N21 Confirmed"
            : `Sensor: ${satellites.join(", ") || "VIIRS"}`}
        </StatusBadge>
      </div>

      <div className="cluster-drawer__actions">
        <Button
          variant="secondary"
          size="xs"
          className="ui-btn--flex"
          leftIcon={<Copy size={11} />}
          onClick={() => void handleCopyCoords()}
        >
          Copy Coords
        </Button>
        <Button
          variant="secondary"
          size="xs"
          className="ui-btn--flex"
          leftIcon={<FileText size={11} />}
          onClick={() => void handleCopyBrief()}
        >
          Copy Evidence Brief
        </Button>
      </div>

      <CalloutBanner icon={<Activity size={15} />}>
        {deriveSignatureSummary(cluster)}
      </CalloutBanner>

      <div className="metric-grid">
        <MetricCard
          label="Blind-Spot Score"
          value={cluster.priority_score.toFixed(2)}
        />
        <MetricCard
          label="ATH Chronic Score"
          value={cluster.ath_score.toFixed(2)}
        />
        <MetricCard
          label="Active Days"
          value={`${cluster.distinct_days}d (${cluster.detection_count} hits)`}
        />
        <MetricCard
          label="Nighttime Ratio"
          value={`${Math.round(cluster.night_ratio * 100)}%`}
        />
        <MetricCard
          label="Mean / Max FRP"
          value={`${cluster.mean_frp_mw.toFixed(1)} / ${cluster.max_frp_mw.toFixed(1)} MW`}
        />
        <MetricCard
          label="Spatial Spread (σ)"
          value={`${Math.round(cluster.spatial_spread_m)} m`}
        />
      </div>

      <section className="drawer-section">
        <h3 className="drawer-section__title">
          <ExternalLink size={14} /> Optical &amp; Registry Verification
        </h3>
        <div className="verification-links">
          <ExternalLinkBadge href={googleSatUrl} label="Google Satellite" />
          <ExternalLinkBadge href={osmUrl} label="OpenStreetMap" />
          <ExternalLinkBadge href={sentinelUrl} label="Sentinel-2" />
        </div>
      </section>

      <section className="drawer-section">
        <h3 className="drawer-section__title">
          <Mountain size={14} /> Nearest Holocene Volcano (GVP)
        </h3>
        <div className="clearance-card">
          <div>
            <strong>
              {cluster.nearest_volcano?.name || "None within range"}
            </strong>
            <span>Exclusion threshold: 5.0 km</span>
          </div>
          <span className="clearance-distance tabular-nums">
            {cluster.nearest_volcano
              ? `${cluster.nearest_volcano.distance_km.toFixed(2)} km`
              : "—"}
          </span>
        </div>
      </section>

      <section className="drawer-section">
        <h3 className="drawer-section__title">
          <Factory size={14} /> Nearest Climate TRACE Facilities
        </h3>
        <div className="facility-list">
          {(cluster.nearest_facilities ?? [cluster.nearest_facility])
            .filter(Boolean)
            .map((fac, index) => (
              <div
                key={`${fac.source_id}-${index}`}
                className={`facility-card ${
                  index === 0 ? "facility-card--primary" : ""
                }`}
              >
                <div className="facility-card__top">
                  <strong>{fac.source_name || "Unnamed Facility"}</strong>
                  <span className="facility-card__dist tabular-nums">
                    {fac.distance_km.toFixed(2)} km
                  </span>
                </div>
                <div className="facility-card__meta">
                  {fac.sector} · {fac.subsector} ({fac.iso3_country})
                </div>
              </div>
            ))}
        </div>
      </section>

      <section className="drawer-section">
        <h3 className="drawer-section__title">
          <Flame size={14} /> VIIRS Overpass Radiative Power
        </h3>
        <OverpassTimeline detections={cluster.detections} />
      </section>
    </aside>
  );
}
