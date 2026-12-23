import { useEffect } from 'react';
import { updateProjectWorkspaceState } from '../../api/projects';

/**
 * Debounced workspace state persistence and inspection share state publication.
 */
export default function useInspectionWorkspacePersistence({
  activeSelectionId,
  effectiveModalityImageFilterKey,
  effectivePrimaryImageFilterKey,
  effectiveSecondaryImageFilterKey,
  enabledModalities,
  hiddenModalityImageFilterValues,
  hiddenPrimaryImageFilterValues,
  hiddenSecondaryImageFilterValues,
  imageEnabled,
  loading,
  measurementEntries,
  modalityImageFilterKey,
  normalizationTriageField,
  onInspectionShareStateChange,
  panelLayout,
  partFilter,
  primaryImageFilterKey,
  projectId,
  readOnly,
  reviewFilter,
  secondaryImageFilterKey,
  selectedBatchId,
  selectedImageRef,
  selectedPart,
  selectedPartId,
  sortMode,
  workspaceStateLoaded,
}) {
  useEffect(() => {
    if (loading || !workspaceStateLoaded) return;
    const saveHandle = setTimeout(async () => {
      try {
        await updateProjectWorkspaceState(projectId, {
          selected_batch_id: selectedBatchId || '',
          review_filter: reviewFilter,
          part_filter: partFilter,
          sort_mode: sortMode,
          selected_part_id: activeSelectionId,
          inspector: {
            modalities: enabledModalities,
            primary_image_filter_key: effectivePrimaryImageFilterKey || primaryImageFilterKey || '',
            modality_image_filter_key: effectiveModalityImageFilterKey || modalityImageFilterKey || '',
            secondary_image_filter_key: effectiveSecondaryImageFilterKey || secondaryImageFilterKey || '',
            hidden_primary_image_filter_values: hiddenPrimaryImageFilterValues,
            hidden_modality_image_filter_values: hiddenModalityImageFilterValues,
            hidden_secondary_image_filter_values: hiddenSecondaryImageFilterValues,
            image_enabled: imageEnabled,
            normalization_triage_field: normalizationTriageField || '',
            measurements: measurementEntries,
          },
          panel_layout: panelLayout,
        }, { readOnly });
      } catch (_err) {
        // Workspace persistence is non-blocking for main workbench interactions.
      }
    }, 350);
    return () => clearTimeout(saveHandle);
  }, [
    activeSelectionId,
    reviewFilter,
    partFilter,
    enabledModalities,
    effectivePrimaryImageFilterKey,
    effectiveModalityImageFilterKey,
    effectiveSecondaryImageFilterKey,
    hiddenPrimaryImageFilterValues,
    hiddenModalityImageFilterValues,
    hiddenSecondaryImageFilterValues,
    imageEnabled,
    loading,
    measurementEntries,
    normalizationTriageField,
    panelLayout,
    projectId,
    readOnly,
    selectedBatchId,
    selectedPart,
    primaryImageFilterKey,
    modalityImageFilterKey,
    secondaryImageFilterKey,
    sortMode,
    workspaceStateLoaded,
  ]);



  useEffect(() => {
    if (typeof onInspectionShareStateChange !== 'function' || loading || !workspaceStateLoaded) return;
    onInspectionShareStateChange({
      selectedBatchId,
      selectedPartId: activeSelectionId || selectedPartId,
      selectedImageRef,
      reviewFilter,
    }, { replace: true });
  }, [
    activeSelectionId,
    loading,
    onInspectionShareStateChange,
    reviewFilter,
    selectedBatchId,
    selectedImageRef,
    selectedPartId,
    workspaceStateLoaded,
  ]);
}
