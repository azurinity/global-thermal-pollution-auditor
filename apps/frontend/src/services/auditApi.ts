import { API_BASE } from "../config/audit";
import type {
  AuditFilterState,
  AuditSummary,
  ClusterDetail,
  ClusterFeatureCollection,
  MapBoundsTuple,
  ReferenceFacilityCollection,
  ReferenceVolcanoCollection,
} from "../types/audit";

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

function getRecencyHours(
  window: AuditFilterState["recencyWindow"],
): number | null {
  if (window === "24h") return 24;
  if (window === "48h") return 48;
  if (window === "72h") return 72;
  return null;
}

export function formatBboxParam(bounds: MapBoundsTuple): string {
  return bounds.map((v) => v.toFixed(5)).join(",");
}

export function buildClusterSearchParams(
  filters: AuditFilterState,
  viewportBounds: MapBoundsTuple | null,
  includeLimit: boolean,
): URLSearchParams {
  const [effMinLat, effMaxLat] = getEffectiveLatBounds(filters);
  const recencyHours = getRecencyHours(filters.recencyWindow);

  const params = new URLSearchParams({
    classification: filters.selectedClasses.join(","),
    after_headlines_only: String(filters.afterHeadlinesOnly),
    min_lat: String(effMinLat),
    max_lat: String(effMaxLat),
    min_days: String(filters.minDays),
    max_days: String(filters.maxDays),
    min_night_ratio: String(filters.minNightRatio),
    max_night_ratio: String(filters.maxNightRatio),
    min_frp: String(filters.minMeanFrp),
    max_frp: String(filters.maxMeanFrp),
    min_steadiness: String(filters.minSteadiness),
    max_spread_m: String(filters.maxSpreadM),
    min_detections: String(filters.minDetections),
    min_facility_km: String(filters.minFacilityKm),
    max_facility_km: String(filters.maxFacilityKm),
    min_volcano_km: String(filters.minVolcanoKm),
    dual_satellite_only: String(filters.dualSatelliteOnly),
    sort_by: filters.sortBy,
  });

  if (filters.selectedCountries.length > 0) {
    params.set(
      "iso3",
      filters.selectedCountries.map((c) => c.trim().toUpperCase()).join(","),
    );
  }

  if (filters.selectedSectors.length > 0) {
    params.set("sectors", filters.selectedSectors.join(","));
  }

  if (recencyHours !== null) {
    params.set("recency_hours", String(recencyHours));
  }

  if (filters.viewportOnly && viewportBounds) {
    params.set("bbox", formatBboxParam(viewportBounds));
  }

  if (filters.searchQuery.trim()) {
    params.set("search", filters.searchQuery.trim());
  }

  if (includeLimit) {
    params.set("limit", String(filters.displayLimit));
  }

  return params;
}

export async function fetchAuditSummary(
  signal?: AbortSignal,
): Promise<AuditSummary> {
  const res = await fetch(`${API_BASE}/api/summary`, { signal });
  if (!res.ok) {
    throw new Error(`Failed to fetch audit summary (${res.status})`);
  }
  return res.json();
}

export async function fetchClusterCollection(
  filters: AuditFilterState,
  viewportBounds: MapBoundsTuple | null,
  signal?: AbortSignal,
): Promise<ClusterFeatureCollection> {
  const params = buildClusterSearchParams(filters, viewportBounds, true);
  const res = await fetch(`${API_BASE}/api/clusters?${params.toString()}`, {
    signal,
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch clusters (${res.status})`);
  }
  return res.json();
}

export async function fetchClusterDetail(
  clusterId: string,
  signal?: AbortSignal,
): Promise<ClusterDetail> {
  const res = await fetch(`${API_BASE}/api/clusters/${clusterId}`, { signal });
  if (!res.ok) {
    throw new Error(`Cluster ${clusterId} not found (${res.status})`);
  }
  return res.json();
}

export async function fetchViewportFacilities(
  bounds: MapBoundsTuple,
  sectors: string[],
  countries: string[],
  signal?: AbortSignal,
): Promise<ReferenceFacilityCollection> {
  const params = new URLSearchParams({
    bbox: formatBboxParam(bounds),
    limit: "1500",
  });
  if (sectors.length > 0) {
    params.set("sectors", sectors.join(","));
  }
  if (countries.length > 0) {
    params.set("iso3", countries.join(","));
  }
  const res = await fetch(`${API_BASE}/api/facilities?${params.toString()}`, {
    signal,
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch reference facilities (${res.status})`);
  }
  return res.json();
}

export async function fetchAllVolcanoes(
  signal?: AbortSignal,
): Promise<ReferenceVolcanoCollection> {
  const res = await fetch(`${API_BASE}/api/volcanoes?limit=2000`, { signal });
  if (!res.ok) {
    throw new Error(`Failed to fetch volcanoes (${res.status})`);
  }
  return res.json();
}

export function buildExportUrl(
  format: "csv" | "geojson",
  filters: AuditFilterState,
  viewportBounds: MapBoundsTuple | null,
): string {
  const params = buildClusterSearchParams(filters, viewportBounds, false);
  return `${API_BASE}/api/export.${format}?${params.toString()}`;
}
