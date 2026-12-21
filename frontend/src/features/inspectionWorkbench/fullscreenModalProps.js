// Pure builder for the FullscreenImageModal props. It reuses the selection and
// tile view groups of the center pane and adds the display, annotation, modal,
// tool, and handler groups.

const buildFullscreenModal = ({ fullscreenPointer, fullscreenSession }) => ({
  fullscreenImageModal: fullscreenSession.fullscreenImageModal,
  fullscreenBackingImageId: fullscreenSession.fullscreenBackingImageId,
  fullscreenImageRef: fullscreenSession.fullscreenImageRef,
  fullscreenImageZoom: fullscreenPointer.fullscreenImageZoom,
  fullscreenImagePanning: fullscreenPointer.fullscreenImagePanning,
  fullscreenPanDragRef: fullscreenPointer.fullscreenPanDragRef,
});

const buildFullscreenTools = ({ fullscreenSession, ...input }) => ({
  fullscreenMeasureActive: fullscreenSession.fullscreenMeasureActive,
  fullscreenBoxActive: fullscreenSession.fullscreenBoxActive,
  fullscreenCropActive: fullscreenSession.fullscreenCropActive,
  fullscreenEditingEndpoint: fullscreenSession.fullscreenEditingEndpoint,
  fullscreenEditingBoxCorner: fullscreenSession.fullscreenEditingBoxCorner,
  fullscreenBoundsEditAnnotationId: fullscreenSession.fullscreenBoundsEditAnnotationId,
  fullscreenMeasurements: fullscreenSession.fullscreenMeasurements,
  fullscreenGeometryDragPreview: fullscreenSession.fullscreenGeometryDragPreview,
  fullscreenAnnotationPreview: input.annotationDrafts.fullscreen.preview,
  annotationDraftsRef: input.annotationDraftsRef,
  croppingAnnotationId: input.croppingAnnotationId,
});

const buildFullscreenHandlers = ({
  fullscreenPointer, fullscreenSession, fullscreenTools, ...input
}) => ({
  ...fullscreenTools,
  closeFullscreenImageModal: fullscreenPointer.closeFullscreenImageModal,
  handleFullscreenImageWheel: fullscreenPointer.handleFullscreenImageWheel,
  handleFullscreenPanMouseDown: fullscreenPointer.handleFullscreenPanMouseDown,
  handleFullscreenImagePointerMove: fullscreenPointer.handleFullscreenImagePointerMove,
  handleFullscreenPanMouseUp: fullscreenPointer.handleFullscreenPanMouseUp,
  cancelAnnotationDraft: input.cancelAnnotationDraft,
  startFullscreenAnnotationDrag: fullscreenPointer.startFullscreenAnnotationDrag,
  handleFullscreenAnnotationDragMove: fullscreenPointer.handleFullscreenAnnotationDragMove,
  finishFullscreenAnnotationDrag: fullscreenPointer.finishFullscreenAnnotationDrag,
  setSelectedAnnotationId: input.setSelectedAnnotationId,
  setFullscreenBoundsEditAnnotationId: fullscreenSession.setFullscreenBoundsEditAnnotationId,
  cropBoxAnnotation: input.cropBoxAnnotation,
  deleteMeasurementAnnotation: input.deleteMeasurementAnnotation,
  openInspectionItemConfigModal: input.openInspectionItemConfigModal,
  getAnnotationSourceImageIdForImage: input.getAnnotationSourceImageIdForImage,
  getUnitForImage: input.calibratedGeometry.getUnitForImage,
  getCalibrationNoticeForImage: input.calibratedGeometry.getCalibrationNoticeForImage,
});

export const buildFullscreenModalProps = (input) => ({
  readOnly: input.readOnly,
  projectId: input.projectId,
  selection: input.centerPaneProps.selection,
  tileView: input.centerPaneProps.tileView,
  display: {
    annotationOpacityMultiplier: input.annotationOpacityMultiplier,
    annotationsVisible: input.annotationsVisible,
  },
  annotations: {
    inspectionAnnotationItems: input.inspectionAnnotationItems,
    selectedAnnotationId: input.selectedAnnotationId,
  },
  handlers: {
    setAnnotationsVisible: input.setAnnotationsVisible,
    setInspectionItemVisibility: input.setInspectionItemVisibility,
    resetFullscreenImageZoom: input.fullscreenPointer.resetFullscreenImageZoom,
  },
  modal: buildFullscreenModal(input),
  tools: buildFullscreenTools(input),
  fullscreenHandlers: buildFullscreenHandlers(input),
});
