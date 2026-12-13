export type Classification =
  | "UNINVENTORIED_CANDIDATE"
  | "PERIPHERAL_ANOMALY"
  | "CATALOGED_MATCH"
  | "VOLCANIC_ACTIVITY";

export type FacilitySector =
  | "power"
  | "manufacturing"
  | "fossil-fuel-operations"
  | "waste"
  | "mineral-extraction";

export type SortField =
  | "ath_score"
  | "priority_score"
  | "mean_frp_mw"
  | "max_frp_mw"
  | "distinct_days"
  | "detection_count"
  | "spatial_spread_m"
  | "nearest_facility_km"
  | "last_seen_utc";

export type RecencyWindow = "all" | "72h" | "48h" | "24h";

export type LatitudeBandMode =
  | "all"
  | "non_polar"
  | "exclude_arctic"
  | "custom";

export type DiurnalProfile =
  | "all"
  | "continuous_24_7"
  | "nocturnal"
  | "daytime";

export type MapSizeMetric =
  | "distinct_days"
  | "mean_frp_mw"
  | "ath_score"
  | "detection_count"
  | "fixed";

export type MapColorMetric =
  | "classification"
  | "ath_score"
  | "night_ratio"
  | "mean_frp_mw"
  | "sector";

export type MapBoundsTuple = [number, number, number, number];

export interface NearestFacility {
  source_id: string;
  source_name: string;
  sector: string;
  subsector: string;
  iso3_country: string;
  distance_km: number;
  lat: number;
  lon: number;
}

export interface ClusterProperties {
  cluster_id: string;
  iso3_country: string;
  classification: Classification;
  priority_score: number;
  ath_score: number;
  after_the_headlines_chronic: boolean;
  distinct_days: number;
  detection_count: number;
  night_ratio: number;
  mean_frp_mw: number;
  max_frp_mw: number;
  spatial_spread_m: number;
  first_seen_utc: string;
  last_seen_utc: string;
  last_seen_ts_utc?: string;
  nearest_facility: NearestFacility;
  nearest_volcano: {
    name: string;
    distance_km: number;
  };
}

export interface ClusterFeature {
  type: "Feature";
  geometry: {
    type: "Point";
    coordinates: [number, number];
  };
  properties: ClusterProperties;
}

export interface ClusterFeatureCollection {
  type: "FeatureCollection";
  total_matched?: number;
  returned_count?: number;
  features: ClusterFeature[];
}

export interface ReferenceFacilityProperties {
  source_id: string;
  source_name: string;
  iso3_country: string;
  sector: string;
  subsector: string;
  source_type: string;
  annual_co2e_tonnes: number;
}

export interface ReferenceFacilityCollection {
  type: "FeatureCollection";
  total_matched: number;
  features: Array<{
    type: "Feature";
    geometry: { type: "Point"; coordinates: [number, number] };
    properties: ReferenceFacilityProperties;
  }>;
}

export interface ReferenceVolcanoProperties {
  volcano_number: string;
  volcano_name: string;
  country: string;
  volcano_type: string;
}

export interface ReferenceVolcanoCollection {
  type: "FeatureCollection";
  total_matched: number;
  features: Array<{
    type: "Feature";
    geometry: { type: "Point"; coordinates: [number, number] };
    properties: ReferenceVolcanoProperties;
  }>;
}

export interface ClusterDetail extends ClusterProperties {
  lat: number;
  lon: number;
  nearest_facilities: NearestFacility[];
  detections: Array<{
    acq_date: string;
    acq_time: string;
    satellite: string;
    frp: number;
    daynight: "D" | "N";
    bright_ti4: number;
  }>;
}

export interface AuditSummary {
  generated_at_utc: string;
  total_detections_processed: number;
  total_persistent_clusters: number;
  classification_counts: Partial<Record<Classification, number>>;
  after_the_headlines_chronic_count: number;
  dual_satellite_confirmed_count?: number;
  top_countries_uninventoried: Record<string, number>;
  date_range_utc: {
    start: string;
    end: string;
  };
}

export interface AuditFilterState {
  // Core lens & classifications
  selectedClasses: Classification[];
  afterHeadlinesOnly: boolean;
  searchQuery: string;

  // Geography, viewport & inventory clearance
  viewportOnly: boolean;
  selectedCountries: string[];
  latitudeBand: LatitudeBandMode;
  minLat: number;
  maxLat: number;
  minFacilityKm: number;
  maxFacilityKm: number;
  selectedSectors: FacilitySector[];
  minVolcanoKm: number;

  // Physical, thermal & satellite provenance signatures
  minDays: number;
  maxDays: number;
  maxSpreadM: number;
  minMeanFrp: number;
  maxMeanFrp: number;
  minSteadiness: number;
  minDetections: number;
  dualSatelliteOnly: boolean;
  minNightRatio: number;
  maxNightRatio: number;

  // Temporal, ranking, reference overlays & visual encodings
  recencyWindow: RecencyWindow;
  sortBy: SortField;
  displayLimit: number;
  mapSizeBy: MapSizeMetric;
  mapColorBy: MapColorMetric;
  showHeatmap: boolean;
  showFacilitiesLayer: boolean;
  showVolcanoesLayer: boolean;
}

export interface InvestigativePreset {
  id: string;
  label: string;
  description: string;
  patch: Partial<AuditFilterState>;
}

export interface RegionPreset {
  id: string;
  label: string;
  countries: string[];
  latitudeBand?: LatitudeBandMode;
  minLat?: number;
  maxLat?: number;
}
