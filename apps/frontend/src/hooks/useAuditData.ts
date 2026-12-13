import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DEFAULT_FILTERS, INVESTIGATIVE_PRESETS } from "../config/audit";
import {
  fetchAllVolcanoes,
  fetchAuditSummary,
  fetchClusterCollection,
  fetchClusterDetail,
  fetchViewportFacilities,
} from "../services/auditApi";
import type {
  AuditFilterState,
  AuditSummary,
  Classification,
  ClusterDetail,
  ClusterFeatureCollection,
  FacilitySector,
  MapBoundsTuple,
  ReferenceFacilityCollection,
  ReferenceVolcanoCollection,
  RegionPreset,
} from "../types/audit";

const EMPTY_CLUSTER_COLLECTION: ClusterFeatureCollection = {
  type: "FeatureCollection",
  total_matched: 0,
  returned_count: 0,
  features: [],
};

const EMPTY_FACILITY_COLLECTION: ReferenceFacilityCollection = {
  type: "FeatureCollection",
  total_matched: 0,
  features: [],
};

const EMPTY_VOLCANO_COLLECTION: ReferenceVolcanoCollection = {
  type: "FeatureCollection",
  total_matched: 0,
  features: [],
};

interface ClusterQueryState {
  filterKey: string;
  featureCollection: ClusterFeatureCollection;
  error: string | null;
}

interface DetailQueryState {
  requestedId: string | null;
  cluster: ClusterDetail | null;
  error: string | null;
}

export function useAuditData() {
  const [summary, setSummary] = useState<AuditSummary | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  const [filters, setFilters] = useState<AuditFilterState>(DEFAULT_FILTERS);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [liveBounds, setLiveBounds] = useState<MapBoundsTuple | null>(null);
  const [debouncedBounds, setDebouncedBounds] = useState<MapBoundsTuple | null>(
    null,
  );

  const [queryState, setQueryState] = useState<ClusterQueryState>({
    filterKey: "",
    featureCollection: EMPTY_CLUSTER_COLLECTION,
    error: null,
  });

  const [facilitiesCollection, setFacilitiesCollection] =
    useState<ReferenceFacilityCollection>(EMPTY_FACILITY_COLLECTION);
  const [volcanoesCollection, setVolcanoesCollection] =
    useState<ReferenceVolcanoCollection>(EMPTY_VOLCANO_COLLECTION);

  const [detailState, setDetailState] = useState<DetailQueryState>({
    requestedId: null,
    cluster: null,
    error: null,
  });
  const detailAbortRef = useRef<AbortController | null>(null);

  // Debounce free-text search
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(filters.searchQuery);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [filters.searchQuery]);

  // Debounce map pan/zoom bounds for bbox queries
  useEffect(() => {
    if (!liveBounds) return;
    const timer = window.setTimeout(() => {
      setDebouncedBounds(liveBounds);
    }, 280);
    return () => window.clearTimeout(timer);
  }, [liveBounds]);

  // Fetch global summary once on mount (or manual retry)
  useEffect(() => {
    const controller = new AbortController();
    fetchAuditSummary(controller.signal)
      .then((data) => {
        setSummary(data);
        setSummaryError(null);
      })
      .catch((err: unknown) => {
        if ((err as Error).name !== "AbortError") {
          setSummaryError(
            "Backend summary unavailable. Ensure FastAPI is running on :8000.",
          );
        }
      });
    return () => controller.abort();
  }, [retryToken]);

  const activeQueryFilters = useMemo<AuditFilterState>(
    () => ({
      ...filters,
      searchQuery: debouncedSearch,
    }),
    [filters, debouncedSearch],
  );

  const activeBbox = filters.viewportOnly ? debouncedBounds : null;

  const queryKey = useMemo(
    () =>
      JSON.stringify({
        retryToken,
        selectedClasses: activeQueryFilters.selectedClasses,
        afterHeadlinesOnly: activeQueryFilters.afterHeadlinesOnly,
        searchQuery: activeQueryFilters.searchQuery,
        viewportOnly: activeQueryFilters.viewportOnly,
        activeBbox,
        selectedCountries: activeQueryFilters.selectedCountries,
        latitudeBand: activeQueryFilters.latitudeBand,
        minLat: activeQueryFilters.minLat,
        maxLat: activeQueryFilters.maxLat,
        minFacilityKm: activeQueryFilters.minFacilityKm,
        maxFacilityKm: activeQueryFilters.maxFacilityKm,
        selectedSectors: activeQueryFilters.selectedSectors,
        minVolcanoKm: activeQueryFilters.minVolcanoKm,
        minDays: activeQueryFilters.minDays,
        maxDays: activeQueryFilters.maxDays,
        maxSpreadM: activeQueryFilters.maxSpreadM,
        minMeanFrp: activeQueryFilters.minMeanFrp,
        maxMeanFrp: activeQueryFilters.maxMeanFrp,
        minSteadiness: activeQueryFilters.minSteadiness,
        minDetections: activeQueryFilters.minDetections,
        dualSatelliteOnly: activeQueryFilters.dualSatelliteOnly,
        minNightRatio: activeQueryFilters.minNightRatio,
        maxNightRatio: activeQueryFilters.maxNightRatio,
        recencyWindow: activeQueryFilters.recencyWindow,
        sortBy: activeQueryFilters.sortBy,
        displayLimit: activeQueryFilters.displayLimit,
      }),
    [activeQueryFilters, activeBbox, retryToken],
  );

  // Fetch server-filtered & sorted clusters
  useEffect(() => {
    const controller = new AbortController();

    fetchClusterCollection(activeQueryFilters, activeBbox, controller.signal)
      .then((fc) => {
        setQueryState({
          filterKey: queryKey,
          featureCollection: fc,
          error: null,
        });
      })
      .catch((err: unknown) => {
        if ((err as Error).name !== "AbortError") {
          setQueryState((prev) => ({
            ...prev,
            filterKey: queryKey,
            error: "Unable to load thermal clusters from backend API.",
          }));
        }
      });

    return () => controller.abort();
  }, [activeQueryFilters, activeBbox, queryKey]);

  // Fetch Climate TRACE reference facilities in active viewport when overlay is enabled
  useEffect(() => {
    if (!filters.showFacilitiesLayer || !debouncedBounds) {
      return;
    }
    const controller = new AbortController();
    fetchViewportFacilities(
      debouncedBounds,
      filters.selectedSectors,
      filters.selectedCountries,
      controller.signal,
    )
      .then((fc) => {
        setFacilitiesCollection(fc);
      })
      .catch((err: unknown) => {
        if ((err as Error).name !== "AbortError") {
          setFacilitiesCollection(EMPTY_FACILITY_COLLECTION);
          console.error(err);
        }
      });
    return () => controller.abort();
  }, [
    filters.showFacilitiesLayer,
    debouncedBounds,
    filters.selectedSectors,
    filters.selectedCountries,
  ]);

  // Fetch Smithsonian GVP Holocene volcanoes once when overlay is toggled ON
  useEffect(() => {
    if (
      !filters.showVolcanoesLayer ||
      volcanoesCollection.features.length > 0
    ) {
      return;
    }
    const controller = new AbortController();
    fetchAllVolcanoes(controller.signal)
      .then((fc) => {
        setVolcanoesCollection(fc);
      })
      .catch((err: unknown) => {
        if ((err as Error).name !== "AbortError") {
          console.error(err);
        }
      });
    return () => controller.abort();
  }, [filters.showVolcanoesLayer, volcanoesCollection.features.length]);

  const handleViewportChange = useCallback((bounds: MapBoundsTuple) => {
    setLiveBounds(bounds);
  }, []);

  const updateFilter = useCallback(
    <K extends keyof AuditFilterState>(key: K, value: AuditFilterState[K]) => {
      setActivePresetId(null);
      setFilters((prev) => ({ ...prev, [key]: value }));
    },
    [],
  );

  const patchFilters = useCallback((patch: Partial<AuditFilterState>) => {
    setActivePresetId(null);
    setFilters((prev) => ({ ...prev, ...patch }));
  }, []);

  const toggleClassification = useCallback((cls: Classification) => {
    setActivePresetId(null);
    setFilters((prev) => ({
      ...prev,
      selectedClasses: prev.selectedClasses.includes(cls)
        ? prev.selectedClasses.filter((item) => item !== cls)
        : [...prev.selectedClasses, cls],
    }));
  }, []);

  const toggleCountry = useCallback((isoCode: string) => {
    const normalized = isoCode.trim().toUpperCase();
    if (!normalized) return;
    setActivePresetId(null);
    setFilters((prev) => ({
      ...prev,
      selectedCountries: prev.selectedCountries.includes(normalized)
        ? prev.selectedCountries.filter((c) => c !== normalized)
        : [...prev.selectedCountries, normalized],
    }));
  }, []);

  const applyRegionPreset = useCallback((region: RegionPreset) => {
    setActivePresetId(null);
    setFilters((prev) => {
      const isLatitudePreset =
        region.countries.length === 0 && region.latitudeBand !== undefined;

      if (isLatitudePreset) {
        const isAlreadyActive =
          prev.selectedCountries.length === 0 &&
          prev.latitudeBand === region.latitudeBand &&
          prev.minLat === (region.minLat ?? -90) &&
          prev.maxLat === (region.maxLat ?? 90);

        if (isAlreadyActive) {
          return { ...prev, latitudeBand: "all", minLat: -90, maxLat: 90 };
        }

        return {
          ...prev,
          selectedCountries: [],
          latitudeBand: region.latitudeBand ?? "all",
          minLat: region.minLat ?? -90,
          maxLat: region.maxLat ?? 90,
        };
      }

      const isSameCountries =
        region.countries.length > 0 &&
        region.countries.length === prev.selectedCountries.length &&
        region.countries.every((c) => prev.selectedCountries.includes(c));

      if (isSameCountries) {
        return { ...prev, selectedCountries: [] };
      }

      return {
        ...prev,
        selectedCountries: region.countries,
        latitudeBand: region.latitudeBand ?? "all",
        minLat: region.minLat ?? -90,
        maxLat: region.maxLat ?? 90,
      };
    });
  }, []);

  const toggleSector = useCallback((sector: FacilitySector) => {
    setActivePresetId(null);
    setFilters((prev) => ({
      ...prev,
      selectedSectors: prev.selectedSectors.includes(sector)
        ? prev.selectedSectors.filter((s) => s !== sector)
        : [...prev.selectedSectors, sector],
    }));
  }, []);

  const applyInvestigativePreset = useCallback((presetId: string) => {
    const found = INVESTIGATIVE_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setActivePresetId(presetId);
    setFilters((prev) => ({
      ...DEFAULT_FILTERS,
      showFacilitiesLayer: prev.showFacilitiesLayer,
      showVolcanoesLayer: prev.showVolcanoesLayer,
      ...found.patch,
    }));
  }, []);

  const resetFilters = useCallback(() => {
    setActivePresetId(null);
    setFilters(DEFAULT_FILTERS);
  }, []);

  const retryAuditData = useCallback(() => {
    setSummaryError(null);
    setRetryToken((prev) => prev + 1);
  }, []);

  const selectClusterById = useCallback(async (clusterId: string) => {
    detailAbortRef.current?.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;

    setDetailState((prev) => ({
      requestedId: clusterId,
      cluster: prev.cluster?.cluster_id === clusterId ? prev.cluster : null,
      error: null,
    }));

    try {
      const detail = await fetchClusterDetail(clusterId, controller.signal);
      if (!controller.signal.aborted) {
        setDetailState({
          requestedId: clusterId,
          cluster: detail,
          error: null,
        });
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setDetailState({
          requestedId: clusterId,
          cluster: null,
          error: `Unable to load inspection telemetry for ${clusterId}.`,
        });
      }
    }
  }, []);

  const retryClusterDetail = useCallback(() => {
    if (detailState.requestedId) {
      void selectClusterById(detailState.requestedId);
    }
  }, [detailState.requestedId, selectClusterById]);

  const clearActiveCluster = useCallback(() => {
    detailAbortRef.current?.abort();
    detailAbortRef.current = null;
    setDetailState({
      requestedId: null,
      cluster: null,
      error: null,
    });
  }, []);

  const totalMatchedCount =
    queryState.featureCollection.total_matched ??
    queryState.featureCollection.features.length;

  const isLoadingSummary = summary === null && summaryError === null;
  const isLoadingClusters = queryState.filterKey !== queryKey;
  const isLoadingDetail =
    detailState.requestedId !== null &&
    detailState.cluster?.cluster_id !== detailState.requestedId &&
    detailState.error === null;

  return {
    summary,
    filters,
    activePresetId,
    viewportBounds: activeBbox,
    featureCollection: queryState.featureCollection,
    totalMatchedCount,
    facilitiesCollection: filters.showFacilitiesLayer
      ? facilitiesCollection
      : EMPTY_FACILITY_COLLECTION,
    volcanoesCollection: filters.showVolcanoesLayer
      ? volcanoesCollection
      : EMPTY_VOLCANO_COLLECTION,
    activeCluster: detailState.cluster,
    selectedClusterId: detailState.requestedId,
    detailError: detailState.error,
    isLoadingSummary,
    isLoadingClusters,
    isLoadingDetail,
    error: queryState.error ?? summaryError,
    handleViewportChange,
    updateFilter,
    patchFilters,
    toggleClassification,
    toggleCountry,
    applyRegionPreset,
    toggleSector,
    applyInvestigativePreset,
    resetFilters,
    retryAuditData,
    selectClusterById,
    retryClusterDetail,
    clearActiveCluster,
  };
}
