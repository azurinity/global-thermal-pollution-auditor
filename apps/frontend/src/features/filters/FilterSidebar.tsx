import { useState, type KeyboardEvent } from "react";
import {
  ChevronDown,
  ChevronRight,
  Compass,
  Download,
  Eye,
  Flame,
  Gauge,
  Layers,
  MapPin,
  Mountain,
  RotateCcw,
  Satellite,
  ScanSearch,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { ThemeToggle } from "../../components/ThemeToggle";
import {
  ALL_CLASSIFICATIONS,
  ALL_SECTORS,
  CLASSIFICATION_META,
  DISPLAY_LIMIT_OPTIONS,
  INVESTIGATIVE_PRESETS,
  MAP_COLOR_OPTIONS,
  MAP_SIZE_OPTIONS,
  RECENCY_OPTIONS,
  REGION_PRESETS,
  SECTOR_META,
  SORT_OPTIONS,
} from "../../config/audit";
import { buildExportUrl } from "../../services/auditApi";
import type {
  AuditFilterState,
  AuditSummary,
  Classification,
  ClusterFeature,
  DiurnalProfile,
  FacilitySector,
  LatitudeBandMode,
  MapBoundsTuple,
  MapColorMetric,
  MapSizeMetric,
  RegionPreset,
  SortField,
} from "../../types/audit";
import {
  detectDiurnalProfile,
  triggerClientGeoJsonDownload,
} from "../../utils/clusterFilter";

interface FilterSidebarProps {
  summary: AuditSummary | null;
  filters: AuditFilterState;
  activePresetId: string | null;
  viewportBounds: MapBoundsTuple | null;
  shownCount: number;
  matchedCount: number;
  visibleFeatures: ClusterFeature[];
  facilitiesInViewCount: number;
  facilitiesTotalInView: number;
  volcanoesCount: number;
  isLoading: boolean;
  onUpdateFilter: <K extends keyof AuditFilterState>(
    key: K,
    value: AuditFilterState[K],
  ) => void;
  onPatchFilters: (patch: Partial<AuditFilterState>) => void;
  onToggleClassification: (cls: Classification) => void;
  onToggleCountry: (isoCode: string) => void;
  onApplyRegionPreset: (region: RegionPreset) => void;
  onToggleSector: (sector: FacilitySector) => void;
  onApplyInvestigativePreset: (presetId: string) => void;
  onResetFilters: () => void;
}

function clampLatitude(val: number): number {
  return Math.max(-90, Math.min(90, val));
}

export function FilterSidebar({
  summary,
  filters,
  activePresetId,
  viewportBounds,
  shownCount,
  matchedCount,
  visibleFeatures,
  facilitiesInViewCount,
  facilitiesTotalInView,
  volcanoesCount,
  isLoading,
  onUpdateFilter,
  onPatchFilters,
  onToggleClassification,
  onToggleCountry,
  onApplyRegionPreset,
  onToggleSector,
  onApplyInvestigativePreset,
  onResetFilters,
}: FilterSidebarProps) {
  const [countryDraft, setCountryDraft] = useState("");
  const [minLatDraft, setMinLatDraft] = useState<string | null>(null);
  const [maxLatDraft, setMaxLatDraft] = useState<string | null>(null);
  const [openSections, setOpenSections] = useState({
    geo: true,
    thermal: true,
    visuals: true,
  });

  const toggleSection = (key: keyof typeof openSections) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const topCountries = summary
    ? Object.entries(summary.top_countries_uninventoried).slice(0, 6)
    : [];

  const handleCountryKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      const tokens = countryDraft
        .split(/[\s,]+/)
        .map((t) => t.trim().toUpperCase())
        .filter((t) => t.length === 3);
      tokens.forEach((code) => {
        if (!filters.selectedCountries.includes(code)) {
          onToggleCountry(code);
        }
      });
      setCountryDraft("");
    }
  };

  const handleLatitudeBandChange = (mode: LatitudeBandMode) => {
    setMinLatDraft(null);
    setMaxLatDraft(null);
    if (mode === "all") {
      onPatchFilters({ latitudeBand: "all", minLat: -90, maxLat: 90 });
    } else if (mode === "non_polar") {
      onPatchFilters({ latitudeBand: "non_polar", minLat: -55, maxLat: 55 });
    } else if (mode === "exclude_arctic") {
      onPatchFilters({
        latitudeBand: "exclude_arctic",
        minLat: -90,
        maxLat: 60,
      });
    } else {
      onUpdateFilter("latitudeBand", "custom");
    }
  };

  const handleCustomLatChange = (field: "minLat" | "maxLat", raw: string) => {
    if (field === "minLat") {
      setMinLatDraft(raw);
    } else {
      setMaxLatDraft(raw);
    }
    const trimmed = raw.trim();
    if (!/^-?\d+(\.\d+)?$/.test(trimmed)) return;
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed)) {
      onUpdateFilter(field, clampLatitude(parsed));
    }
  };

  const activeDiurnal = detectDiurnalProfile(
    filters.minNightRatio,
    filters.maxNightRatio,
  );

  const handleDiurnalSelect = (profile: DiurnalProfile) => {
    if (profile === "all") {
      onPatchFilters({ minNightRatio: 0, maxNightRatio: 1 });
    } else if (profile === "continuous_24_7") {
      onPatchFilters({ minNightRatio: 0.35, maxNightRatio: 0.85 });
    } else if (profile === "nocturnal") {
      onPatchFilters({ minNightRatio: 0.85, maxNightRatio: 1 });
    } else if (profile === "daytime") {
      onPatchFilters({ minNightRatio: 0, maxNightRatio: 0.15 });
    }
  };

  const activePresetMeta = INVESTIGATIVE_PRESETS.find(
    (p) => p.id === activePresetId,
  );

  return (
    <aside className="sidebar">
      <header className="sidebar__header">
        <div className="sidebar__brand">
          <Flame size={20} color="#ef4444" />
          <div>
            <h1 className="sidebar__title">Thermal Pollution Auditor</h1>
            {summary && (
              <span className="sidebar__subtitle">
                VIIRS Window: {summary.date_range_utc.start} &rarr;{" "}
                {summary.date_range_utc.end}
              </span>
            )}
          </div>
        </div>
        <ThemeToggle />
      </header>

      {/* One-Click Investigative Presets */}
      <section className="filter-group">
        <div className="filter-group__header">
          <span className="filter-group__label">
            <Sparkles size={13} />
            <span>Investigative Presets</span>
          </span>
          <button
            type="button"
            className="text-action-btn"
            onClick={() => {
              setMinLatDraft(null);
              setMaxLatDraft(null);
              onResetFilters();
            }}
            title="Reset all filters & settings"
          >
            <RotateCcw size={11} />
            <span>Reset All</span>
          </button>
        </div>

        <div className="chip-grid">
          {INVESTIGATIVE_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => {
                setMinLatDraft(null);
                setMaxLatDraft(null);
                onApplyInvestigativePreset(preset.id);
              }}
              title={preset.description}
              className={`hotspot-chip ${
                activePresetId === preset.id ? "is-active" : ""
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>
        {activePresetMeta && (
          <p className="preset-hint">{activePresetMeta.description}</p>
        )}
      </section>

      {/* Kickoff Phrase Analytical Lens */}
      <label
        className={`lens-card ${filters.afterHeadlinesOnly ? "is-active" : ""}`}
      >
        <input
          type="checkbox"
          checked={filters.afterHeadlinesOnly}
          onChange={(e) =>
            onUpdateFilter("afterHeadlinesOnly", e.target.checked)
          }
        />
        <div>
          <div className="lens-card__title">
            &ldquo;After the Headlines&rdquo; Lens
          </div>
          <div className="lens-card__desc">
            Isolate chronic nocturnal emitters (&ge;3d, &ge;35% night, &sigma;
            &le;250m)
          </div>
        </div>
      </label>

      {/* Classification Toggles */}
      <section className="filter-group">
        <div className="filter-group__header">
          <span className="filter-group__label">
            <Layers size={14} />
            <span>
              Classifications (
              {isLoading
                ? "..."
                : `${shownCount.toLocaleString()}${
                    matchedCount > shownCount
                      ? ` / ${matchedCount.toLocaleString()} matched`
                      : " shown"
                  }`}
              )
            </span>
          </span>
        </div>

        <div className="classification-list">
          {ALL_CLASSIFICATIONS.map((cls) => {
            const meta = CLASSIFICATION_META[cls];
            const totalForClass = summary?.classification_counts?.[cls];
            return (
              <label key={cls} className="classification-item">
                <span className="classification-item__left">
                  <input
                    type="checkbox"
                    checked={filters.selectedClasses.includes(cls)}
                    onChange={() => onToggleClassification(cls)}
                  />
                  <span
                    className="classification-item__dot"
                    style={{ background: meta.color }}
                  />
                  <span>{meta.label}</span>
                </span>
                {totalForClass !== undefined && (
                  <span className="classification-item__count">
                    {totalForClass.toLocaleString()}
                  </span>
                )}
              </label>
            );
          })}
        </div>
      </section>

      {/* Keyword Search */}
      <section className="filter-group">
        <label htmlFor="search-input" className="filter-group__label">
          <Search size={12} />
          <span>Search Cluster / Facility / Volcano</span>
        </label>
        <input
          id="search-input"
          className="text-input"
          value={filters.searchQuery}
          onChange={(e) => onUpdateFilter("searchQuery", e.target.value)}
          placeholder="e.g. CLU-000123, cement, refinery"
        />
      </section>

      {/* Geography, Viewport & Inventory Clearance */}
      <section className="accordion-section">
        <button
          type="button"
          className="accordion-trigger"
          onClick={() => toggleSection("geo")}
        >
          <span className="accordion-trigger__title">
            <Compass size={13} />
            <span>Geography, Viewport &amp; Clearance</span>
          </span>
          {openSections.geo ? (
            <ChevronDown size={14} />
          ) : (
            <ChevronRight size={14} />
          )}
        </button>

        {openSections.geo && (
          <div className="accordion-body">
            {/* Viewport bbox loading mode */}
            <label
              className={`toggle-banner ${filters.viewportOnly ? "is-active" : ""}`}
            >
              <input
                type="checkbox"
                checked={filters.viewportOnly}
                onChange={(e) =>
                  onUpdateFilter("viewportOnly", e.target.checked)
                }
              />
              <ScanSearch size={14} />
              <div className="toggle-banner__text">
                <strong>Load Clusters in Current Viewport (bbox)</strong>
                <span>
                  Query all{" "}
                  {summary
                    ? summary.total_persistent_clusters.toLocaleString()
                    : "persistent"}{" "}
                  clusters inside active map bounds on pan/zoom
                </span>
              </div>
            </label>

            {/* Multi-Country ISO3 Tag Input */}
            <div className="filter-group">
              <label htmlFor="iso3-input" className="filter-group__label">
                Countries (ISO3 — press Enter to add)
              </label>
              <input
                id="iso3-input"
                className="text-input"
                value={countryDraft}
                onChange={(e) => setCountryDraft(e.target.value)}
                onKeyDown={handleCountryKeyDown}
                placeholder="Add ISO3 code (e.g. IND, IDN, IRQ)"
              />

              {filters.selectedCountries.length > 0 && (
                <div className="chip-grid">
                  {filters.selectedCountries.map((code) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => onToggleCountry(code)}
                      className="hotspot-chip is-active"
                      title="Remove country"
                    >
                      {code} <X size={10} style={{ verticalAlign: "middle" }} />
                    </button>
                  ))}
                </div>
              )}

              {/* Regional Presets */}
              <div className="chip-grid">
                {REGION_PRESETS.map((reg) => {
                  const isActive =
                    reg.countries.length > 0 &&
                    reg.countries.length === filters.selectedCountries.length &&
                    reg.countries.every((c) =>
                      filters.selectedCountries.includes(c),
                    );
                  return (
                    <button
                      key={reg.id}
                      type="button"
                      onClick={() => {
                        setMinLatDraft(null);
                        setMaxLatDraft(null);
                        onApplyRegionPreset(reg);
                      }}
                      className={`hotspot-chip ${isActive ? "is-active" : ""}`}
                    >
                      {reg.label}
                    </button>
                  );
                })}
              </div>

              {/* Top Uninventoried Countries */}
              {topCountries.length > 0 && (
                <div className="chip-grid">
                  {topCountries.map(([code, count]) => {
                    const active = filters.selectedCountries.includes(code);
                    return (
                      <button
                        key={code}
                        type="button"
                        onClick={() => onToggleCountry(code)}
                        className={`hotspot-chip ${active ? "is-active" : ""}`}
                      >
                        {code} ({count})
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Latitude Band / Polar Zenith Filter */}
            <div className="filter-group">
              <span className="filter-group__label">
                Latitude Band (Solar Zenith Control)
              </span>
              <div className="chip-grid">
                {(
                  [
                    ["all", "All Latitudes"],
                    ["non_polar", "|lat| < 55°"],
                    ["exclude_arctic", "No Arctic >60°N"],
                    ["custom", "Custom"],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => handleLatitudeBandChange(mode)}
                    className={`hotspot-chip ${
                      filters.latitudeBand === mode ? "is-active" : ""
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {filters.latitudeBand === "custom" && (
                <div className="dual-input-row">
                  <label className="compact-field">
                    <span>Min Lat</span>
                    <input
                      type="number"
                      className="text-input"
                      min={-90}
                      max={90}
                      value={minLatDraft ?? String(filters.minLat)}
                      onChange={(e) =>
                        handleCustomLatChange("minLat", e.target.value)
                      }
                      onBlur={() => setMinLatDraft(null)}
                    />
                  </label>
                  <label className="compact-field">
                    <span>Max Lat</span>
                    <input
                      type="number"
                      className="text-input"
                      min={-90}
                      max={90}
                      value={maxLatDraft ?? String(filters.maxLat)}
                      onChange={(e) =>
                        handleCustomLatChange("maxLat", e.target.value)
                      }
                      onBlur={() => setMaxLatDraft(null)}
                    />
                  </label>
                </div>
              )}
            </div>

            {/* Nearest Cataloged Facility Distance */}
            <div className="filter-group">
              <span className="filter-group__label">
                Facility Distance:{" "}
                <strong>
                  {filters.minFacilityKm} km &ndash;{" "}
                  {filters.maxFacilityKm >= 250
                    ? "250+ km"
                    : `${filters.maxFacilityKm} km`}
                </strong>
              </span>
              <div className="dual-input-row">
                <input
                  type="range"
                  className="range-input"
                  aria-label="Minimum facility distance km"
                  min={0}
                  max={50}
                  step={0.5}
                  value={filters.minFacilityKm}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    onPatchFilters({
                      minFacilityKm: next,
                      maxFacilityKm: Math.max(next, filters.maxFacilityKm),
                    });
                  }}
                />
                <input
                  type="range"
                  className="range-input"
                  aria-label="Maximum facility distance km"
                  min={5}
                  max={250}
                  step={5}
                  value={filters.maxFacilityKm}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    onPatchFilters({
                      maxFacilityKm: next,
                      minFacilityKm: Math.min(next, filters.minFacilityKm),
                    });
                  }}
                />
              </div>
            </div>

            {/* Nearest Facility Sector Multi-Select */}
            <div className="filter-group">
              <span className="filter-group__label">
                Nearest Facility Sector{" "}
                {filters.selectedSectors.length === 0
                  ? "(All)"
                  : `(${filters.selectedSectors.length})`}
              </span>
              <div className="chip-grid">
                {ALL_SECTORS.map((sec) => {
                  const active = filters.selectedSectors.includes(sec);
                  return (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => onToggleSector(sec)}
                      className={`hotspot-chip ${active ? "is-active" : ""}`}
                    >
                      {SECTOR_META[sec].label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Volcano Clearance */}
            <div className="filter-group">
              <label htmlFor="volcano-slider" className="filter-group__label">
                Min Volcano Clearance:{" "}
                <strong>
                  {filters.minVolcanoKm === 0
                    ? "Pipeline Default (5 km)"
                    : `${filters.minVolcanoKm} km`}
                </strong>
              </label>
              <input
                id="volcano-slider"
                type="range"
                className="range-input"
                min={0}
                max={25}
                step={0.5}
                value={filters.minVolcanoKm}
                onChange={(e) =>
                  onUpdateFilter("minVolcanoKm", Number(e.target.value))
                }
              />
            </div>
          </div>
        )}
      </section>

      {/* Thermal, Persistence & Satellite Provenance Controls */}
      <section className="accordion-section">
        <button
          type="button"
          className="accordion-trigger"
          onClick={() => toggleSection("thermal")}
        >
          <span className="accordion-trigger__title">
            <Gauge size={13} />
            <span>Thermal &amp; Satellite Signatures</span>
          </span>
          {openSections.thermal ? (
            <ChevronDown size={14} />
          ) : (
            <ChevronRight size={14} />
          )}
        </button>

        {openSections.thermal && (
          <div className="accordion-body">
            {/* Dual-Satellite Confirmation */}
            <label
              className={`toggle-banner ${filters.dualSatelliteOnly ? "is-active" : ""}`}
            >
              <input
                type="checkbox"
                checked={filters.dualSatelliteOnly}
                onChange={(e) =>
                  onUpdateFilter("dualSatelliteOnly", e.target.checked)
                }
              />
              <Satellite size={14} />
              <div className="toggle-banner__text">
                <strong>
                  Dual-Satellite Confirmed (N20 + N21)
                  {summary?.dual_satellite_confirmed_count !== undefined
                    ? ` (${summary.dual_satellite_confirmed_count.toLocaleString()})`
                    : ""}
                </strong>
                <span>
                  Observed independently by both NOAA-20 &amp; NOAA-21
                </span>
              </div>
            </label>

            {/* Active Days Dual-Range */}
            <div className="filter-group">
              <span className="filter-group__label">
                Active Days Range:{" "}
                <strong>
                  {filters.minDays}d &ndash;{" "}
                  {filters.maxDays >= 8 ? "8d+" : `${filters.maxDays}d`}
                </strong>
              </span>
              <div className="dual-input-row">
                <input
                  type="range"
                  className="range-input"
                  aria-label="Minimum active days"
                  min={2}
                  max={8}
                  value={filters.minDays}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    onPatchFilters({
                      minDays: next,
                      maxDays: Math.max(next, filters.maxDays),
                    });
                  }}
                />
                <input
                  type="range"
                  className="range-input"
                  aria-label="Maximum active days"
                  min={2}
                  max={8}
                  value={filters.maxDays}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    onPatchFilters({
                      maxDays: next,
                      minDays: Math.min(next, filters.minDays),
                    });
                  }}
                />
              </div>
            </div>

            {/* Spatial Compactness (Spread Sigma) */}
            <div className="filter-group">
              <label htmlFor="spread-slider" className="filter-group__label">
                Max Spatial Spread (&sigma;):{" "}
                <strong>
                  {filters.maxSpreadM >= 500
                    ? "Any (<= 500 m)"
                    : `<= ${filters.maxSpreadM} m`}
                </strong>
              </label>
              <input
                id="spread-slider"
                type="range"
                className="range-input"
                min={25}
                max={500}
                step={25}
                value={filters.maxSpreadM}
                onChange={(e) =>
                  onUpdateFilter("maxSpreadM", Number(e.target.value))
                }
              />
            </div>

            {/* Mean FRP Range */}
            <div className="filter-group">
              <span className="filter-group__label">
                Mean FRP:{" "}
                <strong>
                  {filters.minMeanFrp} MW &ndash;{" "}
                  {filters.maxMeanFrp >= 200
                    ? "200+ MW"
                    : `${filters.maxMeanFrp} MW`}
                </strong>
              </span>
              <div className="dual-input-row">
                <input
                  type="range"
                  className="range-input"
                  aria-label="Minimum mean FRP MW"
                  min={0}
                  max={50}
                  step={0.5}
                  value={filters.minMeanFrp}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    onPatchFilters({
                      minMeanFrp: next,
                      maxMeanFrp: Math.max(next, filters.maxMeanFrp),
                    });
                  }}
                />
                <input
                  type="range"
                  className="range-input"
                  aria-label="Maximum mean FRP MW"
                  min={5}
                  max={200}
                  step={5}
                  value={filters.maxMeanFrp}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    onPatchFilters({
                      maxMeanFrp: next,
                      minMeanFrp: Math.min(next, filters.minMeanFrp),
                    });
                  }}
                />
              </div>
            </div>

            {/* Thermal Steadiness Ratio */}
            <div className="filter-group">
              <label
                htmlFor="steadiness-slider"
                className="filter-group__label"
              >
                Min Thermal Steadiness (Mean/Max FRP):{" "}
                <strong>
                  {filters.minSteadiness <= 0.1
                    ? "Any"
                    : `${Math.round(filters.minSteadiness * 100)}%`}
                </strong>
              </label>
              <input
                id="steadiness-slider"
                type="range"
                className="range-input"
                min={0.1}
                max={1}
                step={0.05}
                value={filters.minSteadiness}
                onChange={(e) =>
                  onUpdateFilter("minSteadiness", Number(e.target.value))
                }
              />
            </div>

            {/* Minimum Detection Count */}
            <div className="filter-group">
              <label
                htmlFor="detections-slider"
                className="filter-group__label"
              >
                Min Overpass Detections:{" "}
                <strong>
                  {filters.minDetections <= 3
                    ? "3+ hits"
                    : `${filters.minDetections}+ hits`}
                </strong>
              </label>
              <input
                id="detections-slider"
                type="range"
                className="range-input"
                min={3}
                max={50}
                step={1}
                value={filters.minDetections}
                onChange={(e) =>
                  onUpdateFilter("minDetections", Number(e.target.value))
                }
              />
            </div>

            {/* Diurnal Burn Profile Presets + Nighttime Ratio Range */}
            <div className="filter-group">
              <span className="filter-group__label">
                Diurnal Profile &amp; Night Ratio:{" "}
                <strong>
                  {Math.round(filters.minNightRatio * 100)}% &ndash;{" "}
                  {Math.round(filters.maxNightRatio * 100)}%
                </strong>
              </span>
              <div className="chip-grid">
                {(
                  [
                    ["all", "All"],
                    ["continuous_24_7", "24/7 (35–85%)"],
                    ["nocturnal", "Night (>85%)"],
                    ["daytime", "Day (<15%)"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleDiurnalSelect(id)}
                    className={`hotspot-chip ${
                      activeDiurnal === id ? "is-active" : ""
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="dual-input-row">
                <input
                  type="range"
                  className="range-input"
                  aria-label="Minimum nighttime ratio"
                  min={0}
                  max={1}
                  step={0.05}
                  value={filters.minNightRatio}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    onPatchFilters({
                      minNightRatio: next,
                      maxNightRatio: Math.max(next, filters.maxNightRatio),
                    });
                  }}
                />
                <input
                  type="range"
                  className="range-input"
                  aria-label="Maximum nighttime ratio"
                  min={0}
                  max={1}
                  step={0.05}
                  value={filters.maxNightRatio}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    onPatchFilters({
                      maxNightRatio: next,
                      minNightRatio: Math.min(next, filters.minNightRatio),
                    });
                  }}
                />
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Temporal, Ranking, Reference Overlays & Map Encodings */}
      <section className="accordion-section">
        <button
          type="button"
          className="accordion-trigger"
          onClick={() => toggleSection("visuals")}
        >
          <span className="accordion-trigger__title">
            <Eye size={13} />
            <span>Ranking, Overlays &amp; Map Encodings</span>
          </span>
          {openSections.visuals ? (
            <ChevronDown size={14} />
          ) : (
            <ChevronRight size={14} />
          )}
        </button>

        {openSections.visuals && (
          <div className="accordion-body">
            {/* Reference Overlays */}
            <div className="filter-group">
              <span className="filter-group__label">
                Reference Catalog Overlays
              </span>
              <div className="dual-input-row">
                <label className="heatmap-toggle">
                  <input
                    type="checkbox"
                    checked={filters.showFacilitiesLayer}
                    onChange={(e) =>
                      onUpdateFilter("showFacilitiesLayer", e.target.checked)
                    }
                  />
                  <MapPin size={12} color="#38bdf8" />
                  <span>
                    Facilities
                    {filters.showFacilitiesLayer
                      ? ` (${facilitiesInViewCount}${
                          facilitiesTotalInView > facilitiesInViewCount
                            ? `/${facilitiesTotalInView}`
                            : ""
                        })`
                      : ""}
                  </span>
                </label>

                <label className="heatmap-toggle">
                  <input
                    type="checkbox"
                    checked={filters.showVolcanoesLayer}
                    onChange={(e) =>
                      onUpdateFilter("showVolcanoesLayer", e.target.checked)
                    }
                  />
                  <Mountain size={12} color="#a78bfa" />
                  <span>
                    Volcanoes
                    {filters.showVolcanoesLayer && volcanoesCount > 0
                      ? ` (${volcanoesCount.toLocaleString()})`
                      : ""}
                  </span>
                </label>
              </div>
            </div>

            {/* Recency Window */}
            <div className="filter-group">
              <span className="filter-group__label">Recency (Last Seen)</span>
              <div className="chip-grid">
                {RECENCY_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onUpdateFilter("recencyWindow", opt.value)}
                    className={`hotspot-chip ${
                      filters.recencyWindow === opt.value ? "is-active" : ""
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Sort By */}
            <div className="filter-group">
              <label htmlFor="sort-select" className="filter-group__label">
                Rank / Sort Clusters By
              </label>
              <select
                id="sort-select"
                className="text-input"
                value={filters.sortBy}
                onChange={(e) =>
                  onUpdateFilter("sortBy", e.target.value as SortField)
                }
              >
                {SORT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Map Circle Size & Color Encodings */}
            <div className="dual-input-row">
              <label className="compact-field">
                <span>Circle Size</span>
                <select
                  className="text-input"
                  value={filters.mapSizeBy}
                  onChange={(e) =>
                    onUpdateFilter("mapSizeBy", e.target.value as MapSizeMetric)
                  }
                >
                  {MAP_SIZE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="compact-field">
                <span>Circle Color</span>
                <select
                  className="text-input"
                  value={filters.mapColorBy}
                  onChange={(e) =>
                    onUpdateFilter(
                      "mapColorBy",
                      e.target.value as MapColorMetric,
                    )
                  }
                >
                  {MAP_COLOR_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* Display Limit & Heatmap Toggle */}
            <div className="dual-input-row">
              <label className="compact-field">
                <span>Server Fetch Cap</span>
                <select
                  className="text-input"
                  value={filters.displayLimit}
                  onChange={(e) =>
                    onUpdateFilter("displayLimit", Number(e.target.value))
                  }
                >
                  {DISPLAY_LIMIT_OPTIONS.map((cap) => (
                    <option key={cap} value={cap}>
                      {cap === 0
                        ? "All Matching"
                        : `Top ${cap.toLocaleString()}`}
                    </option>
                  ))}
                </select>
              </label>

              <label className="heatmap-toggle">
                <input
                  type="checkbox"
                  checked={filters.showHeatmap}
                  onChange={(e) =>
                    onUpdateFilter("showHeatmap", e.target.checked)
                  }
                />
                <span>Density Heatmap</span>
              </label>
            </div>
          </div>
        )}
      </section>

      {/* Evidence Package Exports */}
      <footer className="sidebar__footer">
        <a
          href={buildExportUrl("csv", filters, viewportBounds)}
          className="export-btn"
          download
          title="Download full server-matched CSV"
        >
          <Download size={13} />
          <span>CSV ({matchedCount.toLocaleString()})</span>
        </a>
        <a
          href={buildExportUrl("geojson", filters, viewportBounds)}
          className="export-btn"
          download
          title="Download full server-matched GeoJSON"
        >
          <Download size={13} />
          <span>GeoJSON</span>
        </a>
        <button
          type="button"
          className="export-btn"
          onClick={() => triggerClientGeoJsonDownload(visibleFeatures)}
          title="Download currently rendered map pins as GeoJSON"
        >
          <Download size={13} />
          <span>Rendered ({visibleFeatures.length})</span>
        </button>
      </footer>
    </aside>
  );
}
