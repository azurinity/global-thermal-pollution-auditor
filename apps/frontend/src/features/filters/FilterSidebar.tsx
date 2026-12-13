import { useState, type KeyboardEvent } from "react";
import {
  Compass,
  Download,
  Eye,
  Gauge,
  Layers,
  MapPin,
  Mountain,
  PanelLeftClose,
  RotateCcw,
  Satellite,
  ScanSearch,
  Search,
  SearchX,
  Sparkles,
} from "lucide-react";
import {
  AccordionSection,
  Button,
  CheckboxRow,
  ChipGroup,
  DualRangeSlider,
  EmptyState,
  FilterChip,
  RangeSlider,
  SelectField,
  Skeleton,
  Spinner,
  TextInput,
  ThemeToggle,
  ToggleCard,
} from "../../components";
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
import { useToast } from "../../context/toast";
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
  isLoadingSummary: boolean;
  isLoading: boolean;
  onCollapseSidebar?: () => void;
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

const DISPLAY_LIMIT_SELECT_OPTIONS = DISPLAY_LIMIT_OPTIONS.map((cap) => ({
  value: cap,
  label: cap === 0 ? "All Matching" : `Top ${cap.toLocaleString()}`,
}));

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
  isLoadingSummary,
  isLoading,
  onCollapseSidebar,
  onUpdateFilter,
  onPatchFilters,
  onToggleClassification,
  onToggleCountry,
  onApplyRegionPreset,
  onToggleSector,
  onApplyInvestigativePreset,
  onResetFilters,
}: FilterSidebarProps) {
  const toast = useToast();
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

  const commitCountryDraft = (notifyInvalid = false) => {
    const rawTokens = countryDraft
      .split(/[\s,]+/)
      .map((t) => t.trim().toUpperCase())
      .filter(Boolean);
    if (rawTokens.length === 0) return;

    const validCodes = rawTokens.filter((t) => /^[A-Z]{3}$/.test(t));
    if (validCodes.length === 0) {
      if (notifyInvalid) {
        toast.warning(
          "Enter 3-letter ISO3 country codes (e.g. IND, IDN, IRQ).",
        );
      }
      return;
    }

    validCodes.forEach((code) => {
      if (!filters.selectedCountries.includes(code)) {
        onToggleCountry(code);
      }
    });
    setCountryDraft("");
  };

  const handleCountryKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      commitCountryDraft(true);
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

  const geoActiveCount =
    (filters.viewportOnly ? 1 : 0) +
    (filters.selectedCountries.length > 0 ? 1 : 0) +
    (filters.latitudeBand !== "all" ? 1 : 0) +
    (filters.minFacilityKm > 0 || filters.maxFacilityKm < 250 ? 1 : 0) +
    (filters.selectedSectors.length > 0 ? 1 : 0) +
    (filters.minVolcanoKm > 0 ? 1 : 0);

  const thermalActiveCount =
    (filters.dualSatelliteOnly ? 1 : 0) +
    (filters.minDays > 2 || filters.maxDays < 8 ? 1 : 0) +
    (filters.maxSpreadM < 500 ? 1 : 0) +
    (filters.minMeanFrp > 0 || filters.maxMeanFrp < 200 ? 1 : 0) +
    (filters.minSteadiness > 0.1 ? 1 : 0) +
    (filters.minDetections > 3 ? 1 : 0) +
    (filters.minNightRatio > 0 || filters.maxNightRatio < 1 ? 1 : 0);

  const visualsActiveCount =
    (filters.showFacilitiesLayer ? 1 : 0) +
    (filters.showVolcanoesLayer ? 1 : 0) +
    (filters.recencyWindow !== "all" ? 1 : 0) +
    (filters.showHeatmap ? 1 : 0);

  const handleResetAll = () => {
    setMinLatDraft(null);
    setMaxLatDraft(null);
    onResetFilters();
    toast.info("All filters reset to defaults.");
  };

  return (
    <aside className="sidebar" aria-label="Audit Filters Sidebar">
      <header className="sidebar__header">
        <div className="sidebar__top-row">
          <div className="sidebar__brand">
            <img
              src="/favicon.png"
              alt=""
              aria-hidden="true"
              className="sidebar__brand-icon"
            />
            <div>
              <h1 className="sidebar__title">Thermal Pollution Auditor</h1>
              {summary ? (
                <span className="sidebar__subtitle">
                  VIIRS Window: {summary.date_range_utc.start} &rarr;{" "}
                  {summary.date_range_utc.end}
                </span>
              ) : isLoadingSummary ? (
                <Skeleton width={178} height={11} />
              ) : null}
            </div>
          </div>

          {onCollapseSidebar && (
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={onCollapseSidebar}
              title="Collapse sidebar for full-screen map"
              aria-label="Collapse sidebar"
            >
              <PanelLeftClose size={15} />
            </Button>
          )}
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
          <Button
            variant="ghost"
            size="xs"
            leftIcon={<RotateCcw size={11} />}
            onClick={handleResetAll}
            title="Reset all filters & settings"
          >
            Reset All
          </Button>
        </div>

        <ChipGroup ariaLabel="Investigative presets">
          {INVESTIGATIVE_PRESETS.map((preset) => (
            <FilterChip
              key={preset.id}
              label={preset.label}
              active={activePresetId === preset.id}
              title={preset.description}
              onClick={() => {
                setMinLatDraft(null);
                setMaxLatDraft(null);
                onApplyInvestigativePreset(preset.id);
                toast.info(`Preset active: ${preset.label}`);
              }}
            />
          ))}
        </ChipGroup>
        {activePresetMeta && (
          <p className="preset-hint">{activePresetMeta.description}</p>
        )}
      </section>

      {/* Kickoff Phrase Analytical Lens */}
      <ToggleCard
        variant="lens"
        checked={filters.afterHeadlinesOnly}
        onChange={(checked) => onUpdateFilter("afterHeadlinesOnly", checked)}
        title={<>&ldquo;After the Headlines&rdquo; Lens</>}
        description={
          <>
            Isolate chronic nocturnal emitters (&ge;3d, &ge;35% night, &sigma;
            &le;250m)
          </>
        }
      />

      {/* Classification Toggles */}
      <section className="filter-group">
        <div className="filter-group__header">
          <span className="filter-group__label">
            <Layers size={14} />
            <span>
              Classifications (
              {isLoading ? (
                <Spinner size="xs" tone="brand" label="Syncing..." />
              ) : (
                `${shownCount.toLocaleString()}${
                  matchedCount > shownCount
                    ? ` / ${matchedCount.toLocaleString()} matched`
                    : " shown"
                }`
              )}
              )
            </span>
          </span>
        </div>

        <div className="classification-list">
          {ALL_CLASSIFICATIONS.map((cls) => {
            const meta = CLASSIFICATION_META[cls];
            const totalForClass = summary?.classification_counts?.[cls];
            return (
              <div key={cls} className="classification-row-wrap">
                <CheckboxRow
                  checked={filters.selectedClasses.includes(cls)}
                  onChange={() => onToggleClassification(cls)}
                  dotColor={meta.color}
                  label={meta.label}
                  count={totalForClass}
                />
                {totalForClass === undefined && isLoadingSummary && (
                  <Skeleton width={40} height={11} />
                )}
              </div>
            );
          })}
        </div>

        {!isLoading && matchedCount === 0 && (
          <EmptyState
            compact
            icon={<SearchX size={16} />}
            title="No matching clusters"
            description="Widen your thermal, geographic, or classification filters to view candidates."
            action={
              <Button
                variant="secondary"
                size="xs"
                leftIcon={<RotateCcw size={11} />}
                onClick={handleResetAll}
              >
                Reset Filters
              </Button>
            }
          />
        )}
      </section>

      {/* Keyword Search */}
      <TextInput
        id="search-input"
        label={
          <>
            <Search size={12} />
            <span>Search Cluster / Facility / Volcano</span>
            <kbd className="kbd-hint" title="Press / or Ctrl+K to focus">
              /
            </kbd>
          </>
        }
        leadingIcon={<Search size={12} />}
        value={filters.searchQuery}
        onChange={(e) => onUpdateFilter("searchQuery", e.target.value)}
        clearable
        onClear={() => onUpdateFilter("searchQuery", "")}
        placeholder="e.g. CLU-000123, cement, refinery"
      />

      {/* Geography, Viewport & Inventory Clearance */}
      <AccordionSection
        title="Geography, Viewport & Clearance"
        icon={<Compass size={13} />}
        open={openSections.geo}
        onToggle={() => toggleSection("geo")}
        badge={geoActiveCount > 0 ? geoActiveCount : undefined}
      >
        <ToggleCard
          checked={filters.viewportOnly}
          onChange={(checked) => onUpdateFilter("viewportOnly", checked)}
          icon={<ScanSearch size={14} />}
          title="Load Clusters in Current Viewport (bbox)"
          description={
            <>
              Query all{" "}
              {summary
                ? summary.total_persistent_clusters.toLocaleString()
                : "persistent"}{" "}
              clusters inside active map bounds on pan/zoom
            </>
          }
        />

        <div className="filter-group">
          <TextInput
            id="iso3-input"
            label="Countries (ISO3 — press Enter to add)"
            value={countryDraft}
            onChange={(e) => setCountryDraft(e.target.value)}
            onKeyDown={handleCountryKeyDown}
            onBlur={() => commitCountryDraft(false)}
            placeholder="Add ISO3 code (e.g. IND, IDN, IRQ)"
          />

          {filters.selectedCountries.length > 0 && (
            <ChipGroup ariaLabel="Selected countries">
              {filters.selectedCountries.map((code) => (
                <FilterChip
                  key={code}
                  label={code}
                  active
                  removable
                  title="Remove country"
                  onClick={() => onToggleCountry(code)}
                />
              ))}
            </ChipGroup>
          )}

          <ChipGroup ariaLabel="Regional presets">
            {REGION_PRESETS.map((reg) => {
              const isActive =
                reg.countries.length > 0
                  ? reg.countries.length === filters.selectedCountries.length &&
                    reg.countries.every((c) =>
                      filters.selectedCountries.includes(c),
                    )
                  : filters.selectedCountries.length === 0 &&
                    reg.latitudeBand === filters.latitudeBand &&
                    reg.minLat === filters.minLat &&
                    reg.maxLat === filters.maxLat;
              return (
                <FilterChip
                  key={reg.id}
                  label={reg.label}
                  active={isActive}
                  onClick={() => {
                    setMinLatDraft(null);
                    setMaxLatDraft(null);
                    onApplyRegionPreset(reg);
                  }}
                />
              );
            })}
          </ChipGroup>

          {isLoadingSummary ? (
            <ChipGroup ariaLabel="Loading top uninventoried countries">
              {Array.from({ length: 5 }, (_, idx) => (
                <Skeleton key={idx} variant="pill" width={58} height={20} />
              ))}
            </ChipGroup>
          ) : (
            topCountries.length > 0 && (
              <ChipGroup ariaLabel="Top uninventoried countries">
                {topCountries.map(([code, count]) => (
                  <FilterChip
                    key={code}
                    label={`${code} (${count})`}
                    active={filters.selectedCountries.includes(code)}
                    onClick={() => onToggleCountry(code)}
                  />
                ))}
              </ChipGroup>
            )
          )}
        </div>

        <div className="filter-group">
          <span className="filter-group__label">
            Latitude Band (Solar Zenith Control)
          </span>
          <ChipGroup ariaLabel="Latitude band">
            {(
              [
                ["all", "All Latitudes"],
                ["non_polar", "|lat| < 55°"],
                ["exclude_arctic", "No Arctic >60°N"],
                ["custom", "Custom"],
              ] as const
            ).map(([mode, label]) => (
              <FilterChip
                key={mode}
                label={label}
                active={filters.latitudeBand === mode}
                onClick={() => handleLatitudeBandChange(mode)}
              />
            ))}
          </ChipGroup>

          {filters.latitudeBand === "custom" && (
            <div className="dual-input-row">
              <TextInput
                type="number"
                compactLabel="Min Lat"
                min={-90}
                max={90}
                value={minLatDraft ?? String(filters.minLat)}
                onChange={(e) =>
                  handleCustomLatChange("minLat", e.target.value)
                }
                onBlur={() => setMinLatDraft(null)}
              />
              <TextInput
                type="number"
                compactLabel="Max Lat"
                min={-90}
                max={90}
                value={maxLatDraft ?? String(filters.maxLat)}
                onChange={(e) =>
                  handleCustomLatChange("maxLat", e.target.value)
                }
                onBlur={() => setMaxLatDraft(null)}
              />
            </div>
          )}
        </div>

        <DualRangeSlider
          label="Facility Distance:"
          valueText={
            <>
              {filters.minFacilityKm} km &ndash;{" "}
              {filters.maxFacilityKm >= 250
                ? "250+ km"
                : `${filters.maxFacilityKm} km`}
            </>
          }
          minValue={filters.minFacilityKm}
          maxValue={filters.maxFacilityKm}
          lowerMin={0}
          lowerMax={50}
          lowerStep={0.5}
          upperMin={5}
          upperMax={250}
          upperStep={5}
          lowerAriaLabel="Minimum facility distance km"
          upperAriaLabel="Maximum facility distance km"
          onChange={(minFacilityKm, maxFacilityKm) =>
            onPatchFilters({ minFacilityKm, maxFacilityKm })
          }
        />

        <div className="filter-group">
          <span className="filter-group__label">
            Nearest Facility Sector{" "}
            {filters.selectedSectors.length === 0
              ? "(All)"
              : `(${filters.selectedSectors.length})`}
          </span>
          <ChipGroup ariaLabel="Facility sectors">
            {ALL_SECTORS.map((sec) => (
              <FilterChip
                key={sec}
                label={SECTOR_META[sec].label}
                active={filters.selectedSectors.includes(sec)}
                onClick={() => onToggleSector(sec)}
              />
            ))}
          </ChipGroup>
        </div>

        <RangeSlider
          id="volcano-slider"
          label="Min Volcano Clearance:"
          valueText={
            filters.minVolcanoKm === 0
              ? "Pipeline Default (5 km)"
              : `${filters.minVolcanoKm} km`
          }
          min={0}
          max={25}
          step={0.5}
          value={filters.minVolcanoKm}
          onChange={(val) => onUpdateFilter("minVolcanoKm", val)}
        />
      </AccordionSection>

      {/* Thermal, Persistence & Satellite Provenance Controls */}
      <AccordionSection
        title="Thermal & Satellite Signatures"
        icon={<Gauge size={13} />}
        open={openSections.thermal}
        onToggle={() => toggleSection("thermal")}
        badge={thermalActiveCount > 0 ? thermalActiveCount : undefined}
      >
        <ToggleCard
          checked={filters.dualSatelliteOnly}
          onChange={(checked) => onUpdateFilter("dualSatelliteOnly", checked)}
          icon={<Satellite size={14} />}
          title={
            <>
              Dual-Satellite Confirmed (N20 + N21)
              {summary?.dual_satellite_confirmed_count !== undefined
                ? ` (${summary.dual_satellite_confirmed_count.toLocaleString()})`
                : ""}
            </>
          }
          description="Observed independently by both NOAA-20 & NOAA-21"
        />

        <DualRangeSlider
          label="Active Days Range:"
          valueText={
            <>
              {filters.minDays}d &ndash;{" "}
              {filters.maxDays >= 8 ? "8d+" : `${filters.maxDays}d`}
            </>
          }
          minValue={filters.minDays}
          maxValue={filters.maxDays}
          lowerMin={2}
          lowerMax={8}
          upperMin={2}
          upperMax={8}
          lowerAriaLabel="Minimum active days"
          upperAriaLabel="Maximum active days"
          onChange={(minDays, maxDays) => onPatchFilters({ minDays, maxDays })}
        />

        <RangeSlider
          id="spread-slider"
          label={<>Max Spatial Spread (&sigma;):</>}
          valueText={
            filters.maxSpreadM >= 500
              ? "Any (<= 500 m)"
              : `<= ${filters.maxSpreadM} m`
          }
          min={25}
          max={500}
          step={25}
          value={filters.maxSpreadM}
          onChange={(val) => onUpdateFilter("maxSpreadM", val)}
        />

        <DualRangeSlider
          label="Mean FRP:"
          valueText={
            <>
              {filters.minMeanFrp} MW &ndash;{" "}
              {filters.maxMeanFrp >= 200
                ? "200+ MW"
                : `${filters.maxMeanFrp} MW`}
            </>
          }
          minValue={filters.minMeanFrp}
          maxValue={filters.maxMeanFrp}
          lowerMin={0}
          lowerMax={50}
          lowerStep={0.5}
          upperMin={5}
          upperMax={200}
          upperStep={5}
          lowerAriaLabel="Minimum mean FRP MW"
          upperAriaLabel="Maximum mean FRP MW"
          onChange={(minMeanFrp, maxMeanFrp) =>
            onPatchFilters({ minMeanFrp, maxMeanFrp })
          }
        />

        <RangeSlider
          id="steadiness-slider"
          label="Min Thermal Steadiness (Mean/Max FRP):"
          valueText={
            filters.minSteadiness <= 0.1
              ? "Any"
              : `${Math.round(filters.minSteadiness * 100)}%`
          }
          min={0.1}
          max={1}
          step={0.05}
          value={filters.minSteadiness}
          onChange={(val) => onUpdateFilter("minSteadiness", val)}
        />

        <RangeSlider
          id="detections-slider"
          label="Min Overpass Detections:"
          valueText={
            filters.minDetections <= 3
              ? "3+ hits"
              : `${filters.minDetections}+ hits`
          }
          min={3}
          max={50}
          step={1}
          value={filters.minDetections}
          onChange={(val) => onUpdateFilter("minDetections", val)}
        />

        <div className="filter-group">
          <ChipGroup ariaLabel="Diurnal burn profile">
            {(
              [
                ["all", "All"],
                ["continuous_24_7", "24/7 (35–85%)"],
                ["nocturnal", "Night (>85%)"],
                ["daytime", "Day (<15%)"],
              ] as const
            ).map(([id, label]) => (
              <FilterChip
                key={id}
                label={label}
                active={activeDiurnal === id}
                onClick={() => handleDiurnalSelect(id)}
              />
            ))}
          </ChipGroup>

          <DualRangeSlider
            label="Nighttime Ratio:"
            valueText={
              <>
                {Math.round(filters.minNightRatio * 100)}% &ndash;{" "}
                {Math.round(filters.maxNightRatio * 100)}%
              </>
            }
            minValue={filters.minNightRatio}
            maxValue={filters.maxNightRatio}
            lowerMin={0}
            lowerMax={1}
            lowerStep={0.05}
            upperMin={0}
            upperMax={1}
            upperStep={0.05}
            lowerAriaLabel="Minimum nighttime ratio"
            upperAriaLabel="Maximum nighttime ratio"
            onChange={(minNightRatio, maxNightRatio) =>
              onPatchFilters({ minNightRatio, maxNightRatio })
            }
          />
        </div>
      </AccordionSection>

      {/* Temporal, Ranking, Reference Overlays & Map Encodings */}
      <AccordionSection
        title="Ranking, Overlays & Map Encodings"
        icon={<Eye size={13} />}
        open={openSections.visuals}
        onToggle={() => toggleSection("visuals")}
        badge={visualsActiveCount > 0 ? visualsActiveCount : undefined}
      >
        <div className="filter-group">
          <span className="filter-group__label">
            Reference Catalog Overlays
          </span>
          <div className="dual-input-row">
            <ToggleCard
              variant="compact"
              checked={filters.showFacilitiesLayer}
              onChange={(checked) =>
                onUpdateFilter("showFacilitiesLayer", checked)
              }
              icon={<MapPin size={12} color="#38bdf8" />}
              title={
                <>
                  Facilities
                  {filters.showFacilitiesLayer
                    ? ` (${facilitiesInViewCount}${
                        facilitiesTotalInView > facilitiesInViewCount
                          ? `/${facilitiesTotalInView}`
                          : ""
                      })`
                    : ""}
                </>
              }
            />

            <ToggleCard
              variant="compact"
              checked={filters.showVolcanoesLayer}
              onChange={(checked) =>
                onUpdateFilter("showVolcanoesLayer", checked)
              }
              icon={<Mountain size={12} color="#a78bfa" />}
              title={
                <>
                  Volcanoes
                  {filters.showVolcanoesLayer && volcanoesCount > 0
                    ? ` (${volcanoesCount.toLocaleString()})`
                    : ""}
                </>
              }
            />
          </div>
        </div>

        <div className="filter-group">
          <span className="filter-group__label">Recency (Last Seen)</span>
          <ChipGroup ariaLabel="Recency window">
            {RECENCY_OPTIONS.map((opt) => (
              <FilterChip
                key={opt.value}
                label={opt.label}
                active={filters.recencyWindow === opt.value}
                onClick={() => onUpdateFilter("recencyWindow", opt.value)}
              />
            ))}
          </ChipGroup>
        </div>

        <SelectField
          id="sort-select"
          label="Rank / Sort Clusters By"
          value={filters.sortBy}
          options={SORT_OPTIONS}
          onChange={(val) => onUpdateFilter("sortBy", val as SortField)}
        />

        <div className="dual-input-row">
          <SelectField
            compactLabel="Circle Size"
            value={filters.mapSizeBy}
            options={MAP_SIZE_OPTIONS}
            onChange={(val) =>
              onUpdateFilter("mapSizeBy", val as MapSizeMetric)
            }
          />

          <SelectField
            compactLabel="Circle Color"
            value={filters.mapColorBy}
            options={MAP_COLOR_OPTIONS}
            onChange={(val) =>
              onUpdateFilter("mapColorBy", val as MapColorMetric)
            }
          />
        </div>

        <div className="dual-input-row">
          <SelectField
            compactLabel="Server Fetch Cap"
            value={filters.displayLimit}
            options={DISPLAY_LIMIT_SELECT_OPTIONS}
            onChange={(val) => onUpdateFilter("displayLimit", Number(val))}
          />

          <ToggleCard
            variant="compact"
            checked={filters.showHeatmap}
            onChange={(checked) => onUpdateFilter("showHeatmap", checked)}
            title="Density Heatmap"
          />
        </div>
      </AccordionSection>

      {/* Evidence Package Exports */}
      <footer className="sidebar__footer">
        <Button
          href={buildExportUrl("csv", filters, viewportBounds)}
          download
          className="ui-btn--flex"
          leftIcon={<Download size={13} />}
          onClick={() =>
            toast.info(
              `Downloading CSV (${matchedCount.toLocaleString()} matched clusters)...`,
            )
          }
          title="Download full server-matched CSV"
        >
          CSV ({matchedCount.toLocaleString()})
        </Button>
        <Button
          href={buildExportUrl("geojson", filters, viewportBounds)}
          download
          className="ui-btn--flex"
          leftIcon={<Download size={13} />}
          onClick={() =>
            toast.info("Downloading server-matched GeoJSON package...")
          }
          title="Download full server-matched GeoJSON"
        >
          GeoJSON
        </Button>
        <Button
          className="ui-btn--flex"
          leftIcon={<Download size={13} />}
          disabled={visibleFeatures.length === 0}
          onClick={() => {
            triggerClientGeoJsonDownload(visibleFeatures);
            toast.success(
              `Exported ${visibleFeatures.length.toLocaleString()} rendered clusters as GeoJSON.`,
            );
          }}
          title="Download currently rendered map pins as GeoJSON"
        >
          Rendered ({visibleFeatures.length})
        </Button>
      </footer>
    </aside>
  );
}
