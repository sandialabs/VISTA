import { useEffect } from 'react';

export default function useReadOnlyInspectionCleanup({
  readOnly,
  resetAnnotationDrafts,
  setAnnotationEditModalVisible,
  setAnnotationToolMode,
  setMprGeometryDragPreview,
  setOtherAnnotationModalVisible,
  setTileGeometryDragPreview,
}) {
  useEffect(() => {
    if (!readOnly) return;
    setAnnotationToolMode('');
    setOtherAnnotationModalVisible(false);
    setAnnotationEditModalVisible(false);
    resetAnnotationDrafts();
    setTileGeometryDragPreview(null);
    setMprGeometryDragPreview(null);
  }, [
    readOnly,
    resetAnnotationDrafts,
    setAnnotationEditModalVisible,
    setAnnotationToolMode,
    setMprGeometryDragPreview,
    setOtherAnnotationModalVisible,
    setTileGeometryDragPreview,
  ]);
}
