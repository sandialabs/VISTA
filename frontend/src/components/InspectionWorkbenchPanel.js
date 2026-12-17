import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { isInspectionItemForImageEntry } from '../features/inspectionWorkbench/partImageRefs';
import { Layout } from 'flexlayout-react';
import 'flexlayout-react/style/light.css';
import useInspectionWorkbenchLayoutMetrics from '../features/inspectionWorkbench/useInspectionWorkbenchLayoutMetrics';
import useAnnotationMutation from '../features/inspectionWorkbench/useAnnotationMutation';
import useAnnotationDrafts from '../features/inspectionWorkbench/useAnnotationDrafts';
import useInspectionPartSelection from '../features/inspectionWorkbench/useInspectionPartSelection';
import useInspectionNcrPane from '../features/inspectionWorkbench/useInspectionNcrPane';
import useInspectionImageClasses from '../features/inspectionWorkbench/useInspectionImageClasses';
import {
  buildImageClassPaneEntries,
  resolveSelectedImageClassEntry,
} from '../features/inspectionWorkbench/imageClassesPaneModel';
import useReadOnlyInspectionCleanup from '../features/inspectionWorkbench/useReadOnlyInspectionCleanup';
import useCollapsedPartRows from '../features/inspectionWorkbench/useCollapsedPartRows';
import useInspectionViewTab from '../features/inspectionWorkbench/useInspectionViewTab';
import useInspectionEnabledModalities from '../features/inspectionWorkbench/useInspectionEnabledModalities';
import useInspectionTileColumns from '../features/inspectionWorkbench/useInspectionTileColumns';
import useInspectionDisplayLayers from '../features/inspectionWorkbench/useInspectionDisplayLayers';
import useInspectionImageSelection from '../features/inspectionWorkbench/useInspectionImageSelection';
import useInspectionAnnotationModals from '../features/inspectionWorkbench/useInspectionAnnotationModals';
import useFullscreenSession from '../features/inspectionWorkbench/useFullscreenSession';
import {
  getAnnotationOpacityMultiplier,
  normalizeAnnotationTransparencyPercent,
} from '../features/inspectionWorkbench/inspectionAnnotationDisplay';
import {
  DEFAULT_PRIMARY_IMAGE_FILTER_KEY,
  DEFAULT_MODALITY_IMAGE_FILTER_KEY,
  DEFAULT_SECONDARY_IMAGE_FILTER_KEY,
  INSPECTION_VIEW_ALL_IMAGES_TAB,
  INSPECTION_VIEW_PARTS_TAB,
} from '../features/inspectionWorkbench/inspectionConstants';
import { getInspectionTileMaxColumns } from '../features/inspectionWorkbench/inspectionUtils';
import { getInspectionImageOrderKey, applyInspectionImageDisplayOrder, sortInspectionImageDisplayEntries } from '../features/inspectionWorkbench/imageSorting';
import { buildInspectionShareParams } from '../features/inspectionWorkbench/inspectionShareParams';
import { FullscreenImageModal } from '../features/inspectionWorkbench/FullscreenImageModal';
import { AnnotationEditModal } from '../features/inspectionWorkbench/AnnotationEditModal';
import { OtherAnnotationModal } from '../features/inspectionWorkbench/OtherAnnotationModal';
import { useFullscreenAnnotationPointer } from '../features/inspectionWorkbench/useFullscreenAnnotationPointer';
import { useFullscreenAnnotationTools } from '../features/inspectionWorkbench/useFullscreenAnnotationTools';
import { useTileAnnotationPointer } from '../features/inspectionWorkbench/useTileAnnotationPointer';
import useAnnotationToolEscape from '../features/inspectionWorkbench/useAnnotationToolEscape';
import { useInspectionAnnotationActions } from '../features/inspectionWorkbench/useInspectionAnnotationActions';
import { useInspectionCropActions } from '../features/inspectionWorkbench/useInspectionCropActions';
import { useInspectionItemVisibility } from '../features/inspectionWorkbench/useInspectionItemVisibility';
import { useInspectionFlexLayoutActions } from '../features/inspectionWorkbench/useInspectionFlexLayoutActions';
import useInspectorWorkspaceHydration from '../features/inspectionWorkbench/useInspectorWorkspaceHydration';
import useInspectionAnnotationSync from '../features/inspectionWorkbench/useInspectionAnnotationSync';
import useInspectionWorkspacePersistence from '../features/inspectionWorkbench/useInspectionWorkspacePersistence';
import useInspectionPartReview from '../features/inspectionWorkbench/useInspectionPartReview';
import useInspectionLayoutModel from '../features/inspectionWorkbench/useInspectionLayoutModel';
import useInspectionPartLoading from '../features/inspectionWorkbench/useInspectionPartLoading';
import { useInspectionCalibrationLookup, useInspectionCalibrationActions } from '../features/inspectionWorkbench/useInspectionCalibration';
import useInspectionImageCollection from '../features/inspectionWorkbench/useInspectionImageCollection';
import useInspectionLaunchFilters from '../features/inspectionWorkbench/useInspectionLaunchFilters';
import useInspectionImageSortFilter from '../features/inspectionWorkbench/useInspectionImageSortFilter';
import useInspectionAnnotationLayers, { useConfiguredDefectTypes } from '../features/inspectionWorkbench/useInspectionAnnotationLayers';
import useInspectionHierarchy from '../features/inspectionWorkbench/useInspectionHierarchy';
import useTileGeometryDragReset from '../features/inspectionWorkbench/useTileGeometryDragReset';
import useInspectionAnnotationItems, { useSelectedInspectionItem } from '../features/inspectionWorkbench/useInspectionAnnotationItems';
import useInspectionFocusRequest from '../features/inspectionWorkbench/useInspectionFocusRequest';
import { createCalibratedAnnotationGeometry } from '../features/inspectionWorkbench/calibratedAnnotationGeometry';
import { createInspectionFlexLayoutFactory } from '../features/inspectionWorkbench/inspectionFlexLayoutFactory';
import { buildPartPaneProps } from '../features/inspectionWorkbench/partPaneProps';
import { buildAnnotationEditModalProps, buildAnnotationsPaneProps } from '../features/inspectionWorkbench/workbenchModalProps';
import { buildCenterPaneProps } from '../features/inspectionWorkbench/centerPaneProps';
import { buildFullscreenModalProps } from '../features/inspectionWorkbench/fullscreenModalProps';
import { canChangeReviewState } from '../features/roles/capabilities';
import { useProjectCapabilities } from '../features/roles/RoleContext';

function InspectionWorkbenchPanel({
  projectId,
  projectType,
  readOnly = false,
  hierarchy,
  launchFilters,
  onInspectionShareStateChange,
}) {
  const roleCapabilities = useProjectCapabilities();
  const collapsedPartRows = useCollapsedPartRows();
  const [savingPartId, setSavingPartId] = useState(null);
  const {
    enabledModalities,
    ensureEnabledModality,
    selectOnlyModalityVisibility,
    setAllModalityVisibility,
    setEnabledModalities,
  } = useInspectionEnabledModalities();
  const [primaryImageFilterKey, setPrimaryImageFilterKey] = useState(DEFAULT_PRIMARY_IMAGE_FILTER_KEY);
  const [modalityImageFilterKey, setModalityImageFilterKey] = useState(DEFAULT_MODALITY_IMAGE_FILTER_KEY);
  const [secondaryImageFilterKey, setSecondaryImageFilterKey] = useState(DEFAULT_SECONDARY_IMAGE_FILTER_KEY);
  const [measurementEntries, setMeasurementEntries] = useState([]);
  const [annotations, setAnnotationsState] = useState([]);
  const annotationsMutationRevisionRef = useRef(0);
  const setAnnotations = useCallback((updater) => {
    annotationsMutationRevisionRef.current += 1;
    setAnnotationsState(updater);
  }, []);
  const [annotationsLoading, setAnnotationsLoading] = useState(false);
  const [annotationToolMode, setAnnotationToolMode] = useState('');
  const customDefectTypeDraft = '';
  const {
    annotationDrafts,
    annotationDraftsRef,
    cancelAnnotationDraft,
    finishAnnotationDraft,
    moveAnnotationDraft,
    resetAnnotationDrafts,
    startAnnotationDraft,
  } = useAnnotationDrafts();
  const [tileGeometryDragPreview, setTileGeometryDragPreview] = useState(null);
  const [normalizationTriageField, setNormalizationTriageField] = useState('');
  const [allPartsImageSortLayers, setAllPartsImageSortLayers] = useState([]);
  const tileSizeRangeInputRef = useRef(null);
  const [deletingOverlayId, setDeletingOverlayId] = useState('');
  const fullscreenSession = useFullscreenSession({ readOnly });
  const {
    annotationLayerVisible,
    annotationsVisible,
    ensureRenderCategoryVisible,
    imageEnabled,
    renderCategories,
    setAnnotationsVisible,
    setImageEnabled,
  } = useInspectionDisplayLayers();
  const annotationOpacityMultiplier = 1;
  const annotationLayers = useInspectionAnnotationLayers({ annotationLayerVisible, annotations });
  const [selectedAnnotationId, setSelectedAnnotationId] = useState(null);
  const [selectedInspectionItemKey, setSelectedInspectionItemKey] = useState('');
  const [inspectionFocusRequest, setInspectionFocusRequest] = useState(null);
  const [croppingAnnotationId, setCroppingAnnotationId] = useState(null);
  const {
    inspectionResizeSaveTimerRef,
    viewportWidth,
    workbenchDetailsRef,
    workbenchWidth,
  } = useInspectionWorkbenchLayoutMetrics();
  const [manualFilterNotice, setManualFilterNotice] = useState('');
  const tileAnnotationGeometryDragRef = useRef(null);
  const tileGeometryDragPreviewRef = useRef(null);
  const suppressNextTileClickRef = useRef(false);
  const activePartMutationScopeRef = useRef('');
  const appliedLaunchFiltersSignatureRef = useRef('');

  const inspectionHierarchy = useInspectionHierarchy({ hierarchy });

  const {
    activeInspectionViewTab,
    setActiveInspectionViewTab,
  } = useInspectionViewTab({
    allImagesTab: INSPECTION_VIEW_ALL_IMAGES_TAB,
    centerTabs: inspectionHierarchy.centerTabs,
    defaultTab: INSPECTION_VIEW_PARTS_TAB,
  });
  const {
    batches, error, inspectionColumnWidths, loading, panelLayout, partFilter,
    parts, projectConfiguration, projectImageLookup, reviewFilter, selectedBatchId,
    selectedPartId, setError, setPartFilter, setParts, setProjectConfiguration, setProjectImageLookup,
    setReviewFilter, setSelectedBatchId, setSelectedPartId, setSortMode, sortMode,
    workspaceHydration, workspaceStateLoaded,
  } = useInspectionPartLoading({ projectId, setActiveInspectionViewTab });
  const configuredDefectTypes = useConfiguredDefectTypes(projectConfiguration);

  const {
    activeSelectionId,
    filteredParts,
    isAllImagesSelection,
    normalizationTriageMatchCount,
    selectedPart,
  } = useInspectionPartSelection({
    activeInspectionViewTab,
    inspectionViewAllImagesTab: INSPECTION_VIEW_ALL_IMAGES_TAB,
    normalizationTriageField,
    partFilter,
    parts,
    reviewFilter,
    selectedBatchId,
    selectedPartId,
    sortMode,
  });
  const { showNcrTab, activeRightTab, setActiveRightTab, ncrPaneProps } = useInspectionNcrPane({
    projectId, projectConfiguration, selectedPart, readOnly,
  });
  const {
    availableLayoutWidth,
    inspectionFlexLayoutModel,
    saveInspectionColumnWidths,
    workbenchFlexLayoutStyle,
  } = useInspectionLayoutModel({
    showNcrTab,
    showImageClassesTab: true,
    activeRightTab,
    activeInspectionViewTab,
    inspectionColumnWidths,
    inspectionHierarchy,
    isAllImagesSelection,
    projectConfiguration,
    projectId,
    readOnly,
    setProjectConfiguration,
    viewportWidth,
    workbenchWidth,
  });

  const {
    getCalibrationForImage,
    getCalibrationStatusForImage,
    missingCalibrationWarningSuppressed,
  } = useInspectionCalibrationLookup({
    projectConfiguration,
    projectImageLookup,
  });

  const {
    activePartMutationGeneration,
    isActivePartMutation,
    mutateAnnotation,
  } = useAnnotationMutation({
    projectId,
    activeSelectionId,
    selectedPart,
    readOnly,
    setError,
    scopeRef: activePartMutationScopeRef,
  });

  useTileGeometryDragReset({
    partId: selectedPart?.id, projectId, setTileGeometryDragPreview,
    tileAnnotationGeometryDragRef, tileGeometryDragPreviewRef,
  });

  const {
    aggregateLayerAvailability,
    aggregateLoadedModalities,
    aggregateModalities,
    aggregatePartImageRefs,
    modalityOptions,
    selectedPartImageRefs,
  } = useInspectionImageCollection({
    allPartsImageSortLayers,
    filteredParts,
    isAllImagesSelection,
    projectConfiguration,
    projectImageLookup,
    selectedPart,
  });
  const {
    selectedImageRef,
    setSelectedImageRef,
  } = useInspectionImageSelection({
    selectedPartImageRefs,
  });

  useInspectionLaunchFilters({
    appliedLaunchFiltersSignatureRef,
    batches,
    launchFilters,
    parts,
    projectImageLookup,
    selectedPartId,
    setActiveInspectionViewTab,
    setManualFilterNotice,
    setReviewFilter,
    setSelectedBatchId,
    setSelectedImageRef,
    setSelectedPartId,
  });
  const imageSortFilter = useInspectionImageSortFilter({
    activeSelectionId, aggregatePartImageRefs, annotationsVisible, enabledModalities,
    isAllImagesSelection, modalityImageFilterKey, primaryImageFilterKey, projectConfiguration,
    projectId, projectImageLookup, readOnly, renderCategories, secondaryImageFilterKey,
    selectedPart, selectedPartId, selectedPartImageRefs, setAllPartsImageSortLayers,
    setAnnotationsVisible, setParts, tileSizeRangeInputRef,
  });
  const {
    effectiveModalityImageFilterKey, effectivePrimaryImageFilterKey, effectiveSecondaryImageFilterKey,
    hiddenModalityImageFilterValues, hiddenPrimaryImageFilterValues, hiddenSecondaryImageFilterValues,
    setHiddenModalityImageFilterValues, setHiddenPrimaryImageFilterValues,
    setHiddenSecondaryImageFilterValues, visibleSelectedPartImageRefs,
  } = imageSortFilter;
  // Whole-image class labels (right-column Classes tab and the single image
  // view). Classes are per image: one row per distinct image in view.
  const imageClassPaneEntries = useMemo(
    () => buildImageClassPaneEntries(visibleSelectedPartImageRefs, projectImageLookup),
    [projectImageLookup, visibleSelectedPartImageRefs],
  );
  const selectedImageClassEntry = useMemo(() => resolveSelectedImageClassEntry({
    entries: imageClassPaneEntries,
    imageRefs: selectedPartImageRefs,
    selectedImageRef,
    projectImageLookup,
  }), [imageClassPaneEntries, projectImageLookup, selectedImageRef, selectedPartImageRefs]);
  const imageClassTargetIds = useMemo(() => {
    const ids = imageClassPaneEntries.map((entry) => entry.imageId);
    if (selectedImageClassEntry.entry) ids.push(selectedImageClassEntry.entry.imageId);
    ids.push(fullscreenSession.fullscreenBackingImageId);
    return ids.filter(Boolean).map(String);
  }, [
    fullscreenSession.fullscreenBackingImageId, imageClassPaneEntries, selectedImageClassEntry,
  ]);
  const imageClasses = useInspectionImageClasses({
    projectId, projectConfiguration, imageIds: imageClassTargetIds, readOnly,
  });
  const imageClassesPaneProps = imageClasses.enabled ? {
    entries: imageClassPaneEntries,
    selectedEntry: selectedImageClassEntry.entry,
    selectedIndex: selectedImageClassEntry.index,
    onSelectImage: (entry) => setSelectedImageRef(entry.imageRef),
    imageClasses,
    selectedPart,
    isAllImagesSelection,
  } : null;
  const inspectionAnnotationItems = useInspectionAnnotationItems({ annotations, selectedPartImageRefs, getCalibrationForImage });
  const selectedImageAnnotationItems = useMemo(() => {
    const entry = (selectedPartImageRefs || []).find((ref) => ref?.imageRef === selectedImageRef);
    if (!entry) return [];
    return inspectionAnnotationItems.filter((item) => isInspectionItemForImageEntry(item, entry, projectImageLookup));
  }, [inspectionAnnotationItems, projectImageLookup, selectedImageRef, selectedPartImageRefs]);
  const {
    annotationDraft,
    annotationEditDraft,
    annotationEditModalVisible,
    closeAnnotationEditModal,
    closeOtherAnnotationModal,
    openInspectionItemConfigModal,
    openOtherAnnotationModal,
    otherAnnotationModalVisible,
    resetAnnotationDraft,
    selectInspectionAnnotationItem,
    setAnnotationDraft,
    setAnnotationEditDraft,
    setAnnotationEditModalVisible,
    setOtherAnnotationModalVisible,
  } = useInspectionAnnotationModals({
    enabledModalities,
    inspectionAnnotationItems,
    modalityOptions,
    setSelectedAnnotationId,
    setSelectedImageRef,
    setSelectedInspectionItemKey,
  });
  useReadOnlyInspectionCleanup({
    readOnly,
    resetAnnotationDrafts,
    setAnnotationEditModalVisible,
    setAnnotationToolMode,
    setOtherAnnotationModalVisible,
    setTileGeometryDragPreview,
  });
  const {
    selectedInspectionItem, selectedInspectionOverlayStyleTarget,
  } = useSelectedInspectionItem({ inspectionAnnotationItems, selectedAnnotationId, selectedInspectionItemKey });
  const tileColumns = useInspectionTileColumns({
    configuredMaxColumns: getInspectionTileMaxColumns(projectConfiguration),
    imageCount: visibleSelectedPartImageRefs.length || selectedPartImageRefs.length,
    initialColumnCount: 3,
  });
  const { getAnnotationSourceImageIdForImage } = useInspectionCalibrationActions();

  useInspectionFocusRequest({
    annotations, inspectionAnnotationItems, inspectionFlexLayoutModel, inspectionFocusRequest,
    projectImageLookup, selectedPart, selectedPartImageRefs, setActiveInspectionViewTab,
    setInspectionFocusRequest, setSelectedAnnotationId, setSelectedImageRef,
    setSelectedInspectionItemKey, setTileColumnCount: tileColumns.setTileColumnCount,
  });
  useEffect(() => {
    if (isAllImagesSelection) return;
    if (selectedPart && selectedPart.id !== selectedPartId) {
      setSelectedPartId(selectedPart.id);
    }
  }, [isAllImagesSelection, selectedPart, selectedPartId, setSelectedPartId]);

  useInspectorWorkspaceHydration({
    aggregateLoadedModalities, isAllImagesSelection, selectedPart, setAnnotationDraft,
    setEnabledModalities, setHiddenModalityImageFilterValues, setHiddenPrimaryImageFilterValues,
    setHiddenSecondaryImageFilterValues, setImageEnabled,
    setMeasurementEntries, setModalityImageFilterKey, setNormalizationTriageField,
    setPrimaryImageFilterKey, setSecondaryImageFilterKey,
    workspaceHydration,
  });

  useInspectionAnnotationSync({
    annotations, annotationsMutationRevisionRef,
    fullscreenBoundsEditAnnotationId: fullscreenSession.fullscreenBoundsEditAnnotationId,
    inspectionAnnotationItems, isAllImagesSelection, projectId, selectedAnnotationId,
    selectedInspectionItemKey, selectedPart, setAnnotationsLoading, setAnnotationsState,
    setFullscreenBoundsEditAnnotationId: fullscreenSession.setFullscreenBoundsEditAnnotationId,
    setSelectedAnnotationId, setSelectedInspectionItemKey,
  });

  useInspectionWorkspacePersistence({
    activeSelectionId, effectiveModalityImageFilterKey,
    effectivePrimaryImageFilterKey, effectiveSecondaryImageFilterKey, enabledModalities,
    hiddenModalityImageFilterValues, hiddenPrimaryImageFilterValues,
    hiddenSecondaryImageFilterValues, imageEnabled, loading, measurementEntries,
    modalityImageFilterKey, normalizationTriageField, onInspectionShareStateChange, panelLayout,
    partFilter, primaryImageFilterKey, projectId, readOnly, reviewFilter, secondaryImageFilterKey,
    selectedBatchId, selectedImageRef, selectedPart, selectedPartId, sortMode,
    workspaceStateLoaded,
  });

  const {
    reviewSummary, updatePartAnnotationsState, updatePartReviewState,
  } = useInspectionPartReview({
    parts, projectId, readOnly, setError, setParts, setSavingPartId,
  });

  const {
    classifyMeasurementLine, createAnnotation, createBoxAnnotation,
    createMeasurementAnnotation, deleteAnalyzeOverlay, deleteMeasurementAnnotation, nextMeasurementName,
    setTileAnnotationMode, turnOffTileAnnotationTool, updateAnnotationFromModal, updateBoxAnnotationGeometry,
    updateMeasurementAnnotationLine,
  } = useInspectionAnnotationActions({
    readOnly,
    setDeletingOverlayId,
    projectId,
    setParts,
    setSelectedImageRef,
    setError,
    setAnnotationToolMode,
    cancelAnnotationDraft,
    setAnnotations,
    setSelectedAnnotationId,
    selectedPart,
    annotationDraft,
    customDefectTypeDraft,
    enabledModalities,
    modalityOptions,
    mutateAnnotation,
    updatePartAnnotationsState,
    resetAnnotationDraft,
    closeOtherAnnotationModal,
    getAnnotationSourceImageIdForImage,
    getCalibrationForImage,
    annotations,
    fullscreenSession,
    activePartMutationGeneration,
    isActivePartMutation,
    annotationEditDraft,
    selectedInspectionOverlayStyleTarget,
    closeAnnotationEditModal,
    inspectionAnnotationItems,
    selectedAnnotationId,
  });
  const { createCropChildImage, cropBoxAnnotation, updateCropChildSubtitle } = useInspectionCropActions({
    readOnly,
    selectedPart,
    projectImageLookup,
    setError,
    projectId,
    setProjectImageLookup,
    setParts,
    ensureEnabledModality,
    setSelectedImageRef,
    getAnnotationSourceImageIdForImage,
    setCroppingAnnotationId,
  });

  const { setInspectionItemVisibility } = useInspectionItemVisibility({
    isAllImagesSelection,
    selectedPart,
    projectId,
    activePartMutationGeneration,
    readOnly,
    setAnnotations,
    setParts,
    mutateAnnotation,
    isActivePartMutation,
    setError,
  });
  const {
    handleInspectionFlexLayoutAction, handleInspectionFlexLayoutChange,
  } = useInspectionFlexLayoutActions({
    inspectionHierarchy,
    setActiveInspectionViewTab,
    setSelectedPartId,
    selectedPartId,
    filteredParts,
    availableLayoutWidth,
    inspectionResizeSaveTimerRef,
    saveInspectionColumnWidths,
    setActiveRightTab,
  });

  const calibratedGeometry = createCalibratedAnnotationGeometry({
    getAnnotationSourceImageIdForImage, getCalibrationForImage, getCalibrationStatusForImage,
    missingCalibrationWarningSuppressed,
  });
  const { getLineDistanceMm } = calibratedGeometry;

  const tilePointer = useTileAnnotationPointer({
    tileGeometryDragPreviewRef,
    setTileGeometryDragPreview,
    readOnly,
    annotations,
    suppressNextTileClickRef,
    setSelectedAnnotationId,
    setAnnotationToolMode,
    cancelAnnotationDraft,
    tileAnnotationGeometryDragRef,
    getLineDistanceMm,
    updateMeasurementAnnotationLine,
    updateBoxAnnotationGeometry,
    annotationToolMode,
    getAnnotationSourceImageIdForImage,
    annotationDraftsRef,
    startAnnotationDraft,
    createMeasurementAnnotation,
    nextMeasurementName,
    classifyMeasurementLine,
    finishAnnotationDraft,
    createCropChildImage,
    createBoxAnnotation,
    moveAnnotationDraft,
  });

  useAnnotationToolEscape({
    annotationToolMode,
    turnOffTileTool: turnOffTileAnnotationTool,
    annotationDraftsRef,
    cancelAnnotationDraft,
    fullscreenSession,
  });

  const fullscreenPointer = useFullscreenAnnotationPointer({
    fullscreenSession,
    annotationDraftsRef,
    moveAnnotationDraft,
    getLineDistanceMm,
    readOnly,
    setSelectedAnnotationId,
    updateMeasurementAnnotationLine,
    updateBoxAnnotationGeometry,
    cancelAnnotationDraft,
  });

  const fullscreenTools = useFullscreenAnnotationTools({
    fullscreenSession,
    readOnly,
    cancelAnnotationDraft,
    getAnnotationSourceImageIdForImage,
    createBoxAnnotation,
    classifyMeasurementLine,
    nextMeasurementName,
    getLineDistanceMm,
    createMeasurementAnnotation,
    getFullscreenImagePointerPosition: fullscreenPointer.getFullscreenImagePointerPosition,
    updateMeasurementAnnotationLine,
    updateBoxAnnotationGeometry,
    startAnnotationDraft,
    annotationDraftsRef,
    createCropChildImage,
  });
  const partPaneProps = buildPartPaneProps({
    aggregateLayerAvailability, aggregateModalities, aggregatePartImageRefs,
    annotations, batches, collapsedPartRows, enabledModalities, ensureRenderCategoryVisible,
    filteredParts, imageSortFilter, inspectionHierarchy, manualFilterNotice,
    normalizationTriageField, normalizationTriageMatchCount, partFilter, projectConfiguration,
    projectImageLookup, reviewFilter, selectOnlyModalityVisibility, selectedBatchId, selectedPart,
    setAllModalityVisibility, setInspectionFocusRequest, setModalityImageFilterKey, setPartFilter,
    setPrimaryImageFilterKey, setReviewFilter, setSecondaryImageFilterKey, setSelectedBatchId,
    setSelectedImageRef, setSelectedPartId, setSortMode, sortMode,
  });
  const annotationsPaneProps = buildAnnotationsPaneProps({
    annotationToolMode, annotationsLoading, annotationsVisible, cropBoxAnnotation, croppingAnnotationId,
    deleteMeasurementAnnotation, inspectionAnnotationItems,
    inspectionHierarchy, openInspectionItemConfigModal, openOtherAnnotationModal, projectId,
    projectImageLookup, readOnly, selectInspectionAnnotationItem, selectedInspectionItem,
    selectedPart, setAnnotationsVisible, setInspectionItemVisibility, setTileAnnotationMode,
    selectedImageAnnotationItems,
  });
  const annotationEditModalProps = buildAnnotationEditModalProps({
    annotationEditDraft, annotationEditModalVisible, annotations, closeAnnotationEditModal,
    configuredDefectTypes, inspectionAnnotationItems, readOnly, selectedAnnotationId,
    selectedInspectionOverlayStyleTarget, setAnnotationEditDraft, updateAnnotationFromModal,
  });
  const centerPaneProps = buildCenterPaneProps({
    annotationDrafts, annotationLayers, annotationOpacityMultiplier, annotationToolMode, calibratedGeometry,
    deleteAnalyzeOverlay, deletingOverlayId, imageClasses, imageEnabled, imageSortFilter, isAllImagesSelection,
    projectImageLookup, readOnly, selectedAnnotationId, selectedImageRef,
    selectedInspectionItem, selectedPart, selectedPartImageRefs,
    setFullscreenImageModal: fullscreenSession.setFullscreenImageModal,
    setSelectedImageRef, suppressNextTileClickRef, tileColumns,
    tileGeometryDragPreview, tilePointer, tileSizeRangeInputRef, updateCropChildSubtitle,
  });
  const fullscreenModalProps = buildFullscreenModalProps({
    annotationDrafts, annotationDraftsRef, annotationOpacityMultiplier, annotationsVisible, calibratedGeometry,
    cancelAnnotationDraft, centerPaneProps, cropBoxAnnotation, croppingAnnotationId, deleteMeasurementAnnotation,
    fullscreenPointer, fullscreenSession, fullscreenTools, getAnnotationSourceImageIdForImage,
    inspectionAnnotationItems, projectId, readOnly, selectedAnnotationId, setAnnotationsVisible,
    setInspectionItemVisibility, setSelectedAnnotationId,
  });
  const inspectionFlexLayoutFactory = createInspectionFlexLayoutFactory({
    annotationsPaneProps, centerPaneProps, imageClassesPaneProps, inspectionHierarchy, ncrPaneProps, partPaneProps,
  });
  return (
    <section className="workbench-panel" aria-label="Inspection Workbench">
      {loading && <div className="loading-text">Loading inspection workbench…</div>}
      {error && <div className="alert alert-error">{error}</div>}

      {!loading && !error && (
        <>
          <div className="workbench-stats">
            <span className="group-badge">Batches: {batches.length}</span>
            <span className="group-badge">Parts: {parts.length}</span>
            <span className="group-badge">Passed: {reviewSummary.pass}</span>
            <span className="group-badge">Rejected: {reviewSummary.reject_confirmed + reviewSummary.reject_pending}</span>
          </div>

          <div className="workbench-layout">
            <div className="workbench-details" ref={workbenchDetailsRef}>
              {selectedPart ? (
                <>
                  <div className="workbench-detail-header">
                    <h3>{selectedPart.display_name || selectedPart.serial_number}</h3>
                    <div className="workbench-detail-actions">
                      <button
                        className="btn btn-success"
                        disabled={readOnly || savingPartId === selectedPart.id}
                        onClick={() => updatePartReviewState(selectedPart, 'pass')}
                      >
                        Pass
                      </button>
                      <button
                        className="btn btn-secondary"
                        disabled={
                          readOnly
                          || savingPartId === selectedPart.id
                          || !canChangeReviewState(roleCapabilities, selectedPart.review_state, 'unreviewed')
                        }
                        onClick={() => updatePartReviewState(selectedPart, 'unreviewed')}
                      >
                        Reset
                      </button>
                      <button
                        className="btn btn-danger"
                        disabled={readOnly || savingPartId === selectedPart.id}
                        onClick={() => updatePartReviewState(selectedPart, 'reject_confirmed')}
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <div className="workbench-notice" data-testid="inspection-empty-state">
                  <strong>No part selected</strong>
                  <p className="muted">
                    {filteredParts.length === 0
                      ? 'No parts found for the current filters. The configured inspection workspace is ready for incoming parts.'
                      : 'Select a part from the summary panel to begin inspection.'}
                  </p>
                  {normalizationTriageField && (
                    <p className="muted" data-testid="normalization-triage-empty-guidance">
                      {normalizationTriageMatchCount > 0
                        ? `Triage matches exist for ${normalizationTriageField}, but they are hidden by the active filters.`
                        : `No parts in this project contain mixed ${normalizationTriageField} metadata values.`}
                    </p>
                  )}
                </div>
              )}

                  <div
                    className="workbench-flexlayout-shell"
                    style={workbenchFlexLayoutStyle}
                    data-testid="inspection-layout-grid"
                  >
                    <Layout
                      model={inspectionFlexLayoutModel}
                      factory={inspectionFlexLayoutFactory}
                      onAction={handleInspectionFlexLayoutAction}
                      onModelChange={handleInspectionFlexLayoutChange}
                    />
                  </div>

            </div>
          </div>
        </>
	      )}
      <OtherAnnotationModal
        readOnly={readOnly}
        otherAnnotationModalVisible={otherAnnotationModalVisible}
        closeOtherAnnotationModal={closeOtherAnnotationModal}
        annotationDraft={annotationDraft}
        setAnnotationDraft={setAnnotationDraft}
        configuredDefectTypes={configuredDefectTypes}
        selectedPart={selectedPart}
        createAnnotation={createAnnotation}
      />
      <AnnotationEditModal {...annotationEditModalProps} />
	      <FullscreenImageModal {...fullscreenModalProps} />
	    </section>
	  );
}

export {
  getInspectionImageOrderKey,
  applyInspectionImageDisplayOrder,
  sortInspectionImageDisplayEntries,
  buildInspectionShareParams,
};
export {
  getAnnotationOpacityMultiplier,
  normalizeAnnotationTransparencyPercent,
};
export default InspectionWorkbenchPanel;
