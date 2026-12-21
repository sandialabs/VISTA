import { useEffect } from 'react';
import { fetchPartAnnotations, fetchProjectAnnotations } from '../../api/parts';
import { embeddedPartAnnotationEntries, flattenPartAnnotations } from './annotationTargetParts';

const sameJson = (left, right) => JSON.stringify(left) === JSON.stringify(right);

// View All Images: every shown part's annotations, embedded copies first, then
// the server's list in one request. Returns a cancel function.
function loadAllImagesAnnotations({
  allImagesParts, annotationsMutationRevisionRef, projectId, setAnnotationsLoading,
  setAnnotationsState, setPartIdByAnnotationId,
}) {
  let isCurrent = true;
  const partIds = allImagesParts.map((part) => part.id);
  const apply = (entries) => {
    const { annotations, partIdByAnnotationId } = flattenPartAnnotations(entries, partIds);
    setAnnotationsState((previous) => (sameJson(previous, annotations) ? previous : annotations));
    setPartIdByAnnotationId((previous) => (sameJson(previous, partIdByAnnotationId) ? previous : partIdByAnnotationId));
  };
  apply(embeddedPartAnnotationEntries(allImagesParts));
  if (partIds.length === 0) return () => {};
  const requestMutationRevision = annotationsMutationRevisionRef.current;
  setAnnotationsLoading(true);
  fetchProjectAnnotations(projectId, { errorLabel: 'Failed to load annotations' })
    .then((payload) => {
      if (isCurrent && annotationsMutationRevisionRef.current === requestMutationRevision) {
        apply(Array.isArray(payload?.parts) ? payload.parts : []);
      }
    })
    .catch(() => {})
    .finally(() => {
      if (isCurrent) setAnnotationsLoading(false);
    });
  return () => {
    isCurrent = false;
  };
}

/**
 * Loads the selected part annotations and keeps the selected annotation and inspection item valid.
 */
export default function useInspectionAnnotationSync({
  allImagesParts = [],
  annotations,
  annotationsMutationRevisionRef,
  fullscreenBoundsEditAnnotationId,
  inspectionAnnotationItems,
  isAllImagesSelection,
  projectId,
  selectedAnnotationId,
  selectedInspectionItemKey,
  selectedPart,
  setAnnotationsLoading,
  setAnnotationsState,
  setFullscreenBoundsEditAnnotationId,
  setPartIdByAnnotationId = () => {},
  setSelectedAnnotationId,
  setSelectedInspectionItemKey,
}) {
  // Reload only when the set of shown parts changes, not on every parts update
  // (local mutations already keep `annotations` current).
  const allImagesPartKey = isAllImagesSelection
    ? allImagesParts.map((part) => String(part?.id ?? '')).join('|')
    : '';
  useEffect(() => {
    if (!isAllImagesSelection) return undefined;
    return loadAllImagesAnnotations({
      allImagesParts, annotationsMutationRevisionRef, projectId, setAnnotationsLoading,
      setAnnotationsState, setPartIdByAnnotationId,
    });
    // allImagesParts is read through allImagesPartKey on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allImagesPartKey, isAllImagesSelection, projectId]);

  useEffect(() => {
    if (isAllImagesSelection) return undefined;
    let isCurrent = true;
    const loadAnnotations = async () => {
      if (!selectedPart?.id) {
        setAnnotationsState([]);
        return;
      }
      const embeddedFallback = Array.isArray(selectedPart.metadata?.annotations)
        ? selectedPart.metadata.annotations
        : [];
      setAnnotationsState(embeddedFallback);
      const requestMutationRevision = annotationsMutationRevisionRef.current;
      setAnnotationsLoading(true);
      try {
        const payload = await fetchPartAnnotations(projectId, selectedPart.id, { errorLabel: 'Failed to load annotations' });
        const annotationItems = Array.isArray(payload?.annotations) ? payload.annotations : [];
        if (isCurrent && annotationsMutationRevisionRef.current === requestMutationRevision) {
          setAnnotationsState((previous) => (
            JSON.stringify(previous) === JSON.stringify(annotationItems) ? previous : annotationItems
          ));
        }
      } catch (_err) {
        if (isCurrent && annotationsMutationRevisionRef.current === requestMutationRevision) {
          setAnnotationsState(embeddedFallback);
        }
      } finally {
        if (isCurrent) {
          setAnnotationsLoading(false);
        }
      }
    };

    loadAnnotations();
    return () => {
      isCurrent = false;
    };
  }, [
    isAllImagesSelection,
    projectId,
    selectedPart?.id,
    selectedPart?.metadata?.annotations,
    annotationsMutationRevisionRef,
    setAnnotationsLoading,
    setAnnotationsState,
  ]);

  useEffect(() => {
    if (selectedInspectionItemKey && !inspectionAnnotationItems.some((item) => item.key === selectedInspectionItemKey)) {
      setSelectedInspectionItemKey('');
    }
    const selectedItem = inspectionAnnotationItems.find((item) => item.key === selectedInspectionItemKey);
    if (selectedItem?.source?.resource === 'source_image') {
      setSelectedAnnotationId(null);
      setFullscreenBoundsEditAnnotationId(null);
      return;
    }
    if (!annotations.length) {
      setSelectedAnnotationId(null);
      setFullscreenBoundsEditAnnotationId(null);
      return;
    }
    if (!annotations.some((annotation) => annotation.id === selectedAnnotationId)) {
      setSelectedAnnotationId(annotations[0].id);
      const firstItem = inspectionAnnotationItems.find((item) => (
        item.source?.resource === 'annotation'
        && String(item.source.resourceId) === String(annotations[0].id)
      ));
      setSelectedInspectionItemKey(firstItem?.key || '');
    }
    if (fullscreenBoundsEditAnnotationId && !annotations.some((annotation) => String(annotation.id) === String(fullscreenBoundsEditAnnotationId))) {
      setFullscreenBoundsEditAnnotationId(null);
    }
  }, [
    annotations,
    inspectionAnnotationItems,
    selectedAnnotationId,
    selectedInspectionItemKey,
    fullscreenBoundsEditAnnotationId,
    setFullscreenBoundsEditAnnotationId,
    setSelectedAnnotationId,
    setSelectedInspectionItemKey,
  ]);
}
