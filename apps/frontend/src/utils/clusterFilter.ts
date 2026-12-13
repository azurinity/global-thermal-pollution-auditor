import type {
  AuditFilterState,
  ClusterFeature,
  ClusterFeatureCollection,
  DiurnalProfile,
  FacilitySector,
} from "../types/audit";

const MS_PER_DAY = 86_400_000;

export function computeSteadinessRatio(
  meanFrpMw: number,
  maxFrpMw: number,
): number {
  if (maxFrpMw <= 0) return 1;
  return Math.min(1, Math.max(0, meanFrpMw / maxFrpMw));
}

export function detectDiurnalProfile(
  minNight: number,
  maxNight: number,
): DiurnalProfile {
  if (minNight <= 0.01 && maxNight >= 0.99) return "all";
  if (Math.abs(minNight - 0.35) < 0.02 && Math.abs(maxNight - 0.85) < 0.02) {
    return "continuous_24_7";
  }
  if (minNight >= 0.84 && maxNight >= 0.99) return "nocturnal";
  if (minNight <= 0.01 && maxNight <= 0.16) return "daytime";
  return "all";
}

function parseDateFloorMs(dateStr: string): number {
  const isoDay = dateStr.slice(0, 10);
  const parsed = Date.parse(`${isoDay}T00:00:00Z`);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function getEffectiveLatBounds(filters: AuditFilterState): [number, number] {
  if (filters.latitudeBand === "non_polar") return [-55, 55];
  if (filters.latitudeBand === "exclude_arctic") return [-90, 60];
  if (filters.latitudeBand === "custom") {
    return [
      Math.min(filters.minLat, filters.maxLat),
      Math.max(filters.minLat, filters.maxLat),
    ];
  }
  return [-90, 90];
}

export interface ClientFilterResult {
  matchedFeatures: ClusterFeature[];
  visibleCollection: ClusterFeatureCollection;
}

export function applyClientFiltersAndSort(
  source: ClusterFeatureCollection,
  filters: AuditFilterState,
  referenceEndDate?: string,
): ClientFilterResult {
  const allowedClasses = new Set(filters.selectedClasses);
  const countrySet = new Set(
    filters.selectedCountries
      .map((c) => c.trim().toUpperCase())
      .filter(Boolean),
  );
  const sectorSet = new Set<string>(filters.selectedSectors);
  const [effMinLat, effMaxLat] = getEffectiveLatBounds(filters);

  const maxAllowedDays =
    filters.maxDays >= 8 ? Number.POSITIVE_INFINITY : filters.maxDays;
  const maxAllowedSpread =
    filters.maxSpreadM >= 500 ? Number.POSITIVE_INFINITY : filters.maxSpreadM;
  const maxAllowedFrp =
    filters.maxMeanFrp >= 200 ? Number.POSITIVE_INFINITY : filters.maxMeanFrp;
  const maxAllowedFacilityKm =
    filters.maxFacilityKm >= 250
      ? Number.POSITIVE_INFINITY
      : filters.maxFacilityKm;
  const minAllowedDetections =
    filters.minDetections <= 3 ? 0 : filters.minDetections;

  // Resolve reference end timestamp for recency filtering
  let refEndMs = referenceEndDate ? parseDateFloorMs(referenceEndDate) : 0;
  if (refEndMs === 0 && source.features.length > 0) {
    for (const feat of source.features) {
      const ms = parseDateFloorMs(feat.properties.last_seen_utc);
      if (ms > refEndMs) refEndMs = ms;
    }
  }

  const maxAgeDays =
    filters.recencyWindow === "24h"
      ? 1
      : filters.recencyWindow === "48h"
        ? 2
        : filters.recencyWindow === "72h"
          ? 3
          : Number.POSITIVE_INFINITY;

  const q = filters.searchQuery.trim().toLowerCase();

  const matched = source.features.filter((feat) => {
    const p = feat.properties;
    const lat = feat.geometry.coordinates[1];

    if (!allowedClasses.has(p.classification)) return false;
    if (filters.afterHeadlinesOnly && !p.after_the_headlines_chronic) {
      return false;
    }

    if (countrySet.size > 0 && !countrySet.has(p.iso3_country.toUpperCase())) {
      return false;
    }

    if (lat < effMinLat || lat > effMaxLat) return false;

    if (p.distinct_days < filters.minDays || p.distinct_days > maxAllowedDays) {
      return false;
    }

    if (p.detection_count < minAllowedDetections) return false;

    if (
      p.night_ratio < filters.minNightRatio - 1e-6 ||
      p.night_ratio > filters.maxNightRatio + 1e-6
    ) {
      return false;
    }

    if (p.spatial_spread_m > maxAllowedSpread) return false;

    if (p.mean_frp_mw < filters.minMeanFrp || p.mean_frp_mw > maxAllowedFrp) {
      return false;
    }

    if (filters.minSteadiness > 0.101) {
      const steadiness = computeSteadinessRatio(p.mean_frp_mw, p.max_frp_mw);
      if (steadiness + 1e-6 < filters.minSteadiness) return false;
    }

    const facDist = p.nearest_facility.distance_km;
    if (facDist < filters.minFacilityKm || facDist > maxAllowedFacilityKm) {
      return false;
    }

    if (
      sectorSet.size > 0 &&
      !sectorSet.has(p.nearest_facility.sector as FacilitySector)
    ) {
      return false;
    }

    if (p.nearest_volcano.distance_km < filters.minVolcanoKm) {
      return false;
    }

    if (Number.isFinite(maxAgeDays) && refEndMs > 0) {
      const lastMs = parseDateFloorMs(p.last_seen_utc);
      const ageDays = Math.max(0, Math.round((refEndMs - lastMs) / MS_PER_DAY));
      if (ageDays > maxAgeDays) return false;
    }

    if (q) {
      const haystack =
        `${p.cluster_id} ${p.iso3_country} ${p.nearest_facility.source_name} ${p.nearest_facility.subsector} ${p.nearest_volcano.name}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    return true;
  });

  const sorted = [...matched].sort((a, b) => {
    const pa = a.properties;
    const pb = b.properties;

    switch (filters.sortBy) {
      case "ath_score":
        return pb.ath_score - pa.ath_score;
      case "priority_score":
        return pb.priority_score - pa.priority_score;
      case "mean_frp_mw":
        return pb.mean_frp_mw - pa.mean_frp_mw;
      case "max_frp_mw":
        return pb.max_frp_mw - pa.max_frp_mw;
      case "distinct_days":
        return (
          pb.distinct_days - pa.distinct_days || pb.ath_score - pa.ath_score
        );
      case "detection_count":
        return pb.detection_count - pa.detection_count;
      case "spatial_spread_m":
        return pa.spatial_spread_m - pb.spatial_spread_m;
      case "nearest_facility_km":
        return (
          pb.nearest_facility.distance_km - pa.nearest_facility.distance_km
        );
      case "last_seen_utc":
        return (
          pb.last_seen_utc.localeCompare(pa.last_seen_utc) ||
          pb.ath_score - pa.ath_score
        );
      default:
        return pb.priority_score - pa.priority_score;
    }
  });

  return {
    matchedFeatures: sorted,
    visibleCollection: {
      type: "FeatureCollection",
      features: sorted.slice(0, filters.displayLimit),
    },
  };
}

export function triggerClientGeoJsonDownload(
  features: ClusterFeature[],
  filename = "thermal_audit_filtered.geojson",
): void {
  const payload = JSON.stringify(
    {
      type: "FeatureCollection",
      features,
    },
    null,
    2,
  );
  const blob = new Blob([payload], { type: "application/geo+json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
