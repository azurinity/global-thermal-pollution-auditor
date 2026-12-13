import {
  Activity,
  ExternalLink,
  Factory,
  Flame,
  Mountain,
  Satellite,
  X,
} from "lucide-react";
import { CLASSIFICATION_META } from "../../config/audit";
import { ExternalLinkBadge } from "../../components/ExternalLinkBadge";
import { MetricCard } from "../../components/MetricCard";
import type { ClusterDetail } from "../../types/audit";
import { OverpassTimeline } from "./OverpassTimeline";

interface ClusterDrawerProps {
  cluster: ClusterDetail | null;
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

export function ClusterDrawer({ cluster, onClose }: ClusterDrawerProps) {
  if (!cluster) return null;

  const classMeta = CLASSIFICATION_META[cluster.classification];
  const badgeColor = classMeta.color;
  const satellites = Array.from(
    new Set(cluster.detections.map((d) => d.satellite).filter(Boolean)),
  );
  const isDualSat = satellites.includes("N20") && satellites.includes("N21");

  const googleSatUrl = `https://www.google.com/maps/@${cluster.lat},${cluster.lon},16z/data=!3m1!1e3`;
  const osmUrl = `https://www.openstreetmap.org/?mlat=${cluster.lat}&mlon=${cluster.lon}#map=16/${cluster.lat}/${cluster.lon}`;
  const sentinelUrl = `https://browser.dataspace.copernicus.eu/?zoom=15&lat=${cluster.lat}&lng=${cluster.lon}`;

  return (
    <aside className="cluster-drawer" aria-label="Cluster Inspection Drawer">
      <div className="cluster-drawer__header">
        <div>
          <div className="cluster-drawer__id-row">
            <h2 className="cluster-drawer__title">{cluster.cluster_id}</h2>
            <span className="cluster-drawer__iso">{cluster.iso3_country}</span>
          </div>
          <p className="cluster-drawer__coords">
            {cluster.lat.toFixed(5)}°, {cluster.lon.toFixed(5)}°
          </p>
        </div>

        <button
          type="button"
          className="icon-btn"
          onClick={onClose}
          aria-label="Close inspection drawer"
        >
          <X size={18} />
        </button>
      </div>

      <div className="cluster-drawer__badges">
        <span
          className="status-pill"
          style={{
            backgroundColor: `${badgeColor}22`,
            color: badgeColor,
            borderColor: `${badgeColor}55`,
          }}
        >
          {classMeta.label}
        </span>

        {cluster.after_the_headlines_chronic && (
          <span className="status-pill status-pill--ath">
            After the Headlines
          </span>
        )}

        <span
          className={`status-pill ${
            isDualSat ? "status-pill--dual" : "status-pill--single"
          }`}
        >
          <Satellite size={12} />
          {isDualSat
            ? "N20 + N21 Confirmed"
            : `Sensor: ${satellites.join(", ") || "VIIRS"}`}
        </span>
      </div>

      <div className="signature-callout">
        <Activity size={15} />
        <p>{deriveSignatureSummary(cluster)}</p>
      </div>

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
          <span className="clearance-distance">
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
                  <span className="facility-card__dist">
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
