// Pure builders for the annotations pane and annotation edit modal props.

export const buildAnnotationsPaneProps = (input) => ({
  inspectionHierarchy: input.inspectionHierarchy,
  annotationsVisible: input.annotationsVisible,
  setAnnotationsVisible: input.setAnnotationsVisible,
  selectedPart: input.selectedPart,
  readOnly: input.readOnly,
  annotationToolMode: input.annotationToolMode,
  setTileAnnotationMode: input.setTileAnnotationMode,
  openOtherAnnotationModal: input.openOtherAnnotationModal,
  projectId: input.projectId,
  projectImageLookup: input.projectImageLookup,
  annotationsLoading: input.annotationsLoading,
  inspectionAnnotationItems: input.inspectionAnnotationItems,
  selectedImageAnnotationItems: input.selectedImageAnnotationItems,
  selectedInspectionItem: input.selectedInspectionItem,
  selectInspectionAnnotationItem: input.selectInspectionAnnotationItem,
  setInspectionItemVisibility: input.setInspectionItemVisibility,
  croppingAnnotationId: input.croppingAnnotationId,
  cropBoxAnnotation: input.cropBoxAnnotation,
  openInspectionItemConfigModal: input.openInspectionItemConfigModal,
  deleteMeasurementAnnotation: input.deleteMeasurementAnnotation,
});

export const buildAnnotationEditModalProps = (input) => ({
  annotationEditModalVisible: input.annotationEditModalVisible,
  annotationEditDraft: input.annotationEditDraft,
  selectedInspectionOverlayStyleTarget: input.selectedInspectionOverlayStyleTarget,
  inspectionAnnotationItems: input.inspectionAnnotationItems,
  annotations: input.annotations,
  selectedAnnotationId: input.selectedAnnotationId,
  configuredDefectTypes: input.configuredDefectTypes,
  closeAnnotationEditModal: input.closeAnnotationEditModal,
  readOnly: input.readOnly,
  setAnnotationEditDraft: input.setAnnotationEditDraft,
  updateAnnotationFromModal: input.updateAnnotationFromModal,
});
