import { useEffect } from 'react';

export default function useReadOnlyInspectionCleanup({
  readOnly,
  resetAnnotationDrafts,
  setAnnotationEditModalVisible,
  setAnnotationToolMode,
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
  }, [
    readOnly,
    resetAnnotationDrafts,
    setAnnotationEditModalVisible,
    setAnnotationToolMode,
    setOtherAnnotationModalVisible,
    setTileGeometryDragPreview,
  ]);
}
