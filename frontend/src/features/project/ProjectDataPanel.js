import React, { memo, useCallback } from 'react';

import ImageUploader from '../../components/ImageUploader';
import ProjectDataSummaryTab from '../../components/ProjectDataSummaryTab';
import ProjectDataExportPanel from '../../components/ProjectDataExportPanel';
import ImagesToPartsTab from '../../components/ImagesToPartsTab';
import BatchesTab from '../../components/BatchesTab';
import RemoveImagesTab from '../../components/RemoveImagesTab';
import OverlaysTab from '../../components/OverlaysTab';
import MetadataManagerTab from '../metadataManager/MetadataManagerTab';
import GenealogyTab from '../genealogy/GenealogyTab';
import { IngestValidationPanel, RecentlyDeletedOverlaysPanel } from './ProjectDataActionPanels';
import { resolveProjectCollectionReadiness } from './projectDataUtils';
import { LazyProjectDataState } from './projectTabs';
import { isProjectReadOnly } from '../../utils/projectLock';

// Shown above a tab that stays mounted with its last loaded data after a
// background refresh failed, so the user knows the view may be out of date.
function BackgroundRefreshError({ error, onRetry }) {
  if (!error) return null;
  return (
    <div className="alert alert-warning project-data-refresh-warning" role="alert">
      <span>
        Your changes were saved, but the latest project data could not be loaded ({error}).
        The view below may be out of date.
      </span>
      <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>Retry</button>
    </div>
  );
}

// Project Data main tab: summary, subtab bar, and the active subtab. Memoized
// so unrelated Project state changes do not re-render the data tabs.
function ProjectDataPanel({
  activeProjectDataTab,
  countsLoading,
  dataCounts,
  handleBundleImportComplete,
  handleInspectBatch,
  handleMetadataAssociationsChanged,
  handlePartsUnloaded,
  handleProjectCollectionsChanged,
  handleProjectPartsChanged,
  handleProjectDataTabChange,
  handleProjectMetadataLoaded,
  handleUploadComplete,
  ingestResult,
  loadProjectImages,
  loadProjectParts,
  metadata,
  project,
  projectConfiguration,
  projectId,
  projectImages,
  projectImagesState,
  projectParts,
  projectPartsState,
  recentlyDeletedLoading,
  recentlyDeletedOverlays,
  refreshRecentlyDeletedOverlays,
  requestIngestValidation,
  restoreRecentlyDeletedOverlay,
  setActiveProjectError,
  visibleProjectDataTabs,
}) {
  const {
    completeProjectCollectionsAvailable,
    completeProjectCollectionsError,
    completeProjectCollectionsLoaded,
    projectImagesReady,
    projectPartsAvailable,
    projectPartsReady,
  } = resolveProjectCollectionReadiness(projectPartsState, projectImagesState);
  const retryCompleteCollections = useCallback(() => {
    if (!projectPartsReady) loadProjectParts();
    if (!projectImagesReady) loadProjectImages();
  }, [loadProjectImages, loadProjectParts, projectImagesReady, projectPartsReady]);

  return (
    <>
      <ProjectDataSummaryTab counts={dataCounts} loading={countsLoading} />

      <div className="project-data-subtabs project-tabs" role="tablist" aria-label="Project data sections">
        {visibleProjectDataTabs.map(([tabKey, definition]) => (
          <button
            key={tabKey}
            type="button"
            className={`project-tab ${activeProjectDataTab === tabKey ? 'active' : ''}`}
            role="tab"
            aria-selected={activeProjectDataTab === tabKey}
            onClick={() => handleProjectDataTabChange(tabKey)}
          >
            {definition.label}
          </button>
        ))}
      </div>

      {activeProjectDataTab === 'load_images' && (
        <div className="project-data-tab-panel" role="tabpanel" aria-label="Load Images">
          {!isProjectReadOnly(project) && (
            <div className="management-sections project-data-upload-first">
              <div className="upload-section">
                <ImageUploader
                  projectId={projectId}
                  onUploadComplete={handleUploadComplete}
                  onProjectMetadataLoaded={handleProjectMetadataLoaded}
                  setError={setActiveProjectError}
                  dataCounts={dataCounts}
                  onBundleImportComplete={handleBundleImportComplete}
                />
              </div>
            </div>
          )}
          <IngestValidationPanel
            ingestResult={ingestResult}
            onRequestIngestValidation={requestIngestValidation}
          />
        </div>
      )}

      {activeProjectDataTab === 'export_data' && (
        <div className="project-data-tab-panel" role="tabpanel" aria-label="Export Data">
          <div className="project-data-export-tab">
            <ProjectDataExportPanel
              projectId={projectId}
              projectName={project?.name}
              counts={dataCounts}
              setError={setActiveProjectError}
            />
          </div>
        </div>
      )}

      {activeProjectDataTab === 'batches' && !projectPartsAvailable && (
        <LazyProjectDataState
          label="Batches"
          error={projectPartsState.error}
          onRetry={loadProjectParts}
        />
      )}

      {activeProjectDataTab === 'batches' && projectPartsAvailable && (
        <>
          <BackgroundRefreshError error={projectPartsState.error} onRetry={loadProjectParts} />
          <BatchesTab
            projectId={projectId}
            parts={projectParts}
            onAssignmentsChanged={handleProjectPartsChanged}
            setError={setActiveProjectError}
            onInspectBatch={handleInspectBatch}
          />
        </>
      )}

      {activeProjectDataTab === 'images_to_parts' && !completeProjectCollectionsLoaded && (
        <LazyProjectDataState
          label="Images to Parts"
          error={completeProjectCollectionsError}
          onRetry={retryCompleteCollections}
        />
      )}

      {activeProjectDataTab === 'images_to_parts' && completeProjectCollectionsLoaded && (
        <>
          <BackgroundRefreshError error={completeProjectCollectionsError} onRetry={retryCompleteCollections} />
          <ImagesToPartsTab
            projectId={projectId}
            parts={projectParts}
            images={projectImages}
            onAssignmentsChanged={handleProjectPartsChanged}
            onPartsUnloaded={handlePartsUnloaded}
            readOnly={isProjectReadOnly(project)}
            setError={setActiveProjectError}
          />
        </>
      )}

      {activeProjectDataTab === 'overlays' && !completeProjectCollectionsAvailable && (
        <LazyProjectDataState
          label="Overlays"
          error={completeProjectCollectionsError}
          onRetry={retryCompleteCollections}
        />
      )}

      {activeProjectDataTab === 'overlays' && completeProjectCollectionsAvailable && (
        <OverlaysTab
          projectId={projectId}
          parts={projectParts}
          images={projectImages}
          projectConfiguration={projectConfiguration}
          onAssignmentsChanged={handleProjectCollectionsChanged}
          setError={setActiveProjectError}
        />
      )}

      {activeProjectDataTab === 'metadata' && !projectPartsAvailable && (
        <LazyProjectDataState
          label="Metadata Manager"
          error={projectPartsState.error}
          onRetry={loadProjectParts}
        />
      )}

      {activeProjectDataTab === 'metadata' && projectPartsAvailable && (
        <MetadataManagerTab
          projectId={projectId}
          metadata={metadata}
          parts={projectParts}
          onAssociationsChanged={handleMetadataAssociationsChanged}
          setError={setActiveProjectError}
        />
      )}

      {activeProjectDataTab === 'genealogy' && (
        <GenealogyTab projectId={projectId} projectName={project?.name} />
      )}

      {activeProjectDataTab === 'remove_images' && !completeProjectCollectionsLoaded && (
        <LazyProjectDataState
          label="Unload Images"
          error={completeProjectCollectionsError}
          onRetry={retryCompleteCollections}
        />
      )}

      {activeProjectDataTab === 'remove_images' && completeProjectCollectionsLoaded && (
        <>
          <BackgroundRefreshError error={completeProjectCollectionsError} onRetry={retryCompleteCollections} />
          <RemoveImagesTab
            projectId={projectId}
            parts={projectParts}
            images={projectImages}
            onImagesRemoved={handleProjectCollectionsChanged}
            setError={setActiveProjectError}
          />
        </>
      )}

      {activeProjectDataTab === 'recently_deleted' && (
        <RecentlyDeletedOverlaysPanel
          onRefresh={refreshRecentlyDeletedOverlays}
          onRestore={restoreRecentlyDeletedOverlay}
          recentlyDeletedLoading={recentlyDeletedLoading}
          recentlyDeletedOverlays={recentlyDeletedOverlays}
        />
      )}
    </>
  );
}

export default memo(ProjectDataPanel);
