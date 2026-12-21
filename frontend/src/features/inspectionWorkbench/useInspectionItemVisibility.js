import { updatePartSourceImage } from '../../api/parts';
import { getInspectionItemPartHints } from './annotationTargetParts';
import {
  findVisibilitySegment,
  setAnnotationHidden,
  setPartSourceImageHidden,
} from './inspectionVisibilityPatches';

/**
 * Annotation, VISTA segment, and source-image visibility toggles. Read-only
 * sessions apply visibility locally only. Uses no React hooks. Each toggle
 * targets the item's part (`getInspectionItemPartHints`): the selected part on
 * View Parts, the owning part on View All Images.
 */
export function useInspectionItemVisibility({
  readOnly,
  projectId,
  resolveAnnotationPart,
  mutateAnnotation,
  runPartMutation,
  setAnnotations,
  setParts,
  segmentVisibility,
}) {
  const {
    segments, setSegmentVisibility, updateSegment, persistSegment,
  } = segmentVisibility;
  const applyLocalVisibility = (item, visible, mutationPartId) => {
    const hidden = !visible;
    if (item.source.resource === 'annotation') {
      setAnnotations((prev) => setAnnotationHidden(prev, item.source.resourceId, hidden));
      setSegmentVisibility(item.source.resourceId, visible);
    } else if (item.source.resource === 'source_image') {
      setParts((prev) => prev.map((part) => (
        String(part.id) !== mutationPartId ? part : setPartSourceImageHidden(part, item, hidden)
      )));
    }
  };

  const persistAnnotationVisibility = async (item, visible, partHints) => {
    if (item.kind === 'vista_segment') {
      const segment = findVisibilitySegment(segments, item);
      if (segment) {
        const nextSegment = { ...segment, visible };
        updateSegment(segment.id, nextSegment);
        await persistSegment(nextSegment);
        return;
      }
    }
    await mutateAnnotation({
      payload: { hidden: !visible },
      annotationId: item.source.resourceId,
      partHints,
      errorLabel: 'Failed to update annotation visibility',
      onSuccess: (updated) => {
        setAnnotations((prev) => prev.map((annotation) => (
          String(annotation.id) === String(updated.id) ? updated : annotation
        )));
      },
    });
  };

  // The returned part is applied even after the view changes; only errors are
  // dropped then (runPartMutation without onSuccess).
  const persistSourceImageVisibility = async (item, visible, partHints) => {
    const errorLabel = 'Failed to update overlay visibility';
    const updatedPart = await runPartMutation({
      partHints,
      errorLabel,
      request: (partId) => updatePartSourceImage(
        projectId, partId, item.source.resourceId, { hidden: !visible }, { readOnly, errorLabel },
      ),
    });
    if (!updatedPart) return;
    setParts((prev) => prev.map((part) => (
      String(part.id) === String(updatedPart.id) ? updatedPart : part
    )));
  };

  const setInspectionItemVisibility = async (item, visible) => {
    if (!item?.source) return;
    const partHints = getInspectionItemPartHints(item);
    const targetPart = resolveAnnotationPart(partHints);
    if (!targetPart?.id) return;
    if (readOnly) {
      applyLocalVisibility(item, visible, String(targetPart.id));
      return;
    }
    if (item.source.resource === 'annotation') {
      await persistAnnotationVisibility(item, visible, partHints);
      return;
    }
    if (item.source.resource === 'source_image') {
      await persistSourceImageVisibility(item, visible, partHints);
    }
  };

  return { setInspectionItemVisibility };
}
