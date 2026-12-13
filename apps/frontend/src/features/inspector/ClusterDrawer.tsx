import { MapPin, Mountain, X } from "lucide-react";
import { ExternalLinkBadge } from "../../components/ExternalLinkBadge";
import { MetricCard } from "../../components/MetricCard";
import { CLASSIFICATION_META } from "../../config/audit";
import type { ClusterDetail } from "../../types/audit";
import { OverpassTimeline } from "./OverpassTimeline";

interface ClusterDrawerProps {
  cluster: ClusterDetail;
  onClose: () => void;
}

export function ClusterDrawer({ cluster, onClose }: ClusterDrawerProps) {
  const classMeta = CLASSIFICATION_META[cluster.classification];
  const facilities = cluster.nearest_facilities ?? [cluster.nearest_facility];

  return (
    <aside className="inspector-drawer" aria-label="Cluster inspection details">
      <div className="inspector-drawer__top">
        <span
          className="inspector-drawer__badge"
          style={{ color: classMeta.color }}
        >
          {cluster.classification}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="icon-close-btn"
          aria-label="Close cluster details"
        >
          <X size={15} />
        </button>
      </div>

      <h2 className="inspector-drawer__title">
        {cluster.cluster_id} ({cluster.iso3_country})
      </h2>
      <p className="inspector-drawer__coords">
        {cluster.lat.toFixed(5)}, {cluster.lon.toFixed(5)} &bull; Spread
        &sigma;: {cluster.spatial_spread_m}m
      </p>

      <div className="metric-grid">
        <MetricCard
          label="Priority / ATH Score"
          value={`${cluster.priority_score} / ${cluster.ath_score}`}
        />
        <MetricCard
          label="Active Days / Night %"
          value={`${cluster.distinct_days}d / ${Math.round(
            cluster.night_ratio * 100,
          )}%`}
        />
      </div>

      {/* Nearest GVP Volcano Clearance */}
      <div className="volcano-banner">
        <Mountain size={13} color="#a78bfa" />
        <span>
          Nearest GVP Volcano: <strong>{cluster.nearest_volcano.name}</strong> (
          {cluster.nearest_volcano.distance_km} km)
        </span>
      </div>

      {/* Nearest Climate TRACE Assets */}
      <section className="inspector-section">
        <div className="inspector-section__label">
          <MapPin size={12} color="#38bdf8" />
          <span>Nearest Climate TRACE Assets</span>
        </div>

        <div className="facility-list">
          {facilities.map((fac, idx) => (
            <div
              key={`${fac.source_id}-${idx}`}
              className={`facility-card ${idx === 0 ? "is-nearest" : ""}`}
            >
              <div className="facility-card__row">
                <strong className="facility-card__name">
                  {fac.source_name}
                </strong>
                <span className="facility-card__dist">
                  {fac.distance_km} km
                </span>
              </div>
              <div className="facility-card__subsector">
                {fac.sector} / {fac.subsector}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* External Satellite Verification Links */}
      <div className="verification-links">
        <ExternalLinkBadge
          href={`https://www.google.com/maps/@${cluster.lat},${cluster.lon},16z/data=!3m1!1e3`}
          label="Google Satellite"
        />
        <ExternalLinkBadge
          href={`https://www.openstreetmap.org/#map=16/${cluster.lat}/${cluster.lon}`}
          label="OpenStreetMap"
        />
        <ExternalLinkBadge
          href={`https://browser.dataspace.copernicus.eu/?zoom=15&lat=${cluster.lat}&lng=${cluster.lon}`}
          label="Sentinel-2"
        />
      </div>

      <OverpassTimeline
        detections={cluster.detections}
        detectionCount={cluster.detection_count}
        maxFrpMw={cluster.max_frp_mw}
      />
    </aside>
  );
}
