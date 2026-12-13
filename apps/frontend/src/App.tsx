import "./App.css";
import { FilterSidebar } from "./features/filters/FilterSidebar";
import { ClusterDrawer } from "./features/inspector/ClusterDrawer";
import { AuditMap } from "./features/map/AuditMap";
import { MapHud } from "./features/map/MapHud";
import { useAuditData } from "./hooks/useAuditData";

export default function App() {
  const {
    summary,
    filters,
    activePresetId,
    viewportBounds,
    featureCollection,
    totalMatchedCount,
    facilitiesCollection,
    volcanoesCollection,
    activeCluster,
    isLoadingClusters,
    error,
    handleViewportChange,
    updateFilter,
    patchFilters,
    toggleClassification,
    toggleCountry,
    applyRegionPreset,
    toggleSector,
    applyInvestigativePreset,
    resetFilters,
    selectClusterById,
    clearActiveCluster,
  } = useAuditData();

  return (
    <div className="app-shell">
      <FilterSidebar
        summary={summary}
        filters={filters}
        activePresetId={activePresetId}
        viewportBounds={viewportBounds}
        shownCount={featureCollection.features.length}
        matchedCount={totalMatchedCount}
        visibleFeatures={featureCollection.features}
        facilitiesInViewCount={facilitiesCollection.features.length}
        facilitiesTotalInView={facilitiesCollection.total_matched}
        volcanoesCount={volcanoesCollection.features.length}
        isLoading={isLoadingClusters}
        onUpdateFilter={updateFilter}
        onPatchFilters={patchFilters}
        onToggleClassification={toggleClassification}
        onToggleCountry={toggleCountry}
        onApplyRegionPreset={applyRegionPreset}
        onToggleSector={toggleSector}
        onApplyInvestigativePreset={applyInvestigativePreset}
        onResetFilters={resetFilters}
      />

      <main className="app-main">
        <AuditMap
          featureCollection={featureCollection}
          facilitiesCollection={facilitiesCollection}
          volcanoesCollection={volcanoesCollection}
          activeCluster={activeCluster}
          mapSizeBy={filters.mapSizeBy}
          mapColorBy={filters.mapColorBy}
          showHeatmap={filters.showHeatmap}
          onSelectCluster={selectClusterById}
          onViewportChange={handleViewportChange}
        />

        <MapHud
          summary={summary}
          error={error}
          shownCount={featureCollection.features.length}
          matchedCount={totalMatchedCount}
          viewportOnly={filters.viewportOnly}
          mapColorBy={filters.mapColorBy}
          showFacilitiesLayer={filters.showFacilitiesLayer}
          showVolcanoesLayer={filters.showVolcanoesLayer}
          onToggleViewportOnly={() =>
            updateFilter("viewportOnly", !filters.viewportOnly)
          }
        />

        {activeCluster && (
          <ClusterDrawer cluster={activeCluster} onClose={clearActiveCluster} />
        )}
      </main>
    </div>
  );
}
