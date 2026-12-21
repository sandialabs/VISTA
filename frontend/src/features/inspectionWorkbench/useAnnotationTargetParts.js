import { useCallback, useMemo, useState } from 'react';
import { findSelectedEntryPartId, resolveAllImagesPartId } from './annotationTargetParts';
import { getPartDisplayLabel } from './partImageRefs';

/**
 * Which part an annotation action reads from and saves to.
 *
 * On View Parts every action targets the selected part, as before. On View
 * All Images the tiles come from many parts, so an action targets the part
 * that owns the annotation (recorded when annotations load or are created),
 * the tile entry, or the image; "Other" annotations, which have no image,
 * target the selected tile's part. PT3 draws on MPR slices of one part, so its
 * tools stay disabled without a selected part.
 *
 * `focusedPart` is the part the header, History and NCR tabs show: the
 * selected part on View Parts, the selected image's part on View All Images.
 */
export default function useAnnotationTargetParts({
  isAllImagesSelection,
  projectType = '',
  selectedPart,
  parts,
  imageRefs,
  selectedImageRef,
}) {
  const [partIdByAnnotationId, setPartIdByAnnotationId] = useState({});

  const partsById = useMemo(() => {
    const map = new Map();
    (Array.isArray(parts) ? parts : []).forEach((part) => {
      if (part?.id !== undefined && part?.id !== null) map.set(String(part.id), part);
    });
    return map;
  }, [parts]);

  const resolveAnnotationPart = useCallback((hints = {}) => {
    if (!isAllImagesSelection) return selectedPart?.id ? selectedPart : null;
    const partId = resolveAllImagesPartId({
      ...hints, partIdByAnnotationId, imageRefs, selectedImageRef,
    });
    return partsById.get(partId) || null;
  }, [imageRefs, isAllImagesSelection, partIdByAnnotationId, partsById, selectedImageRef, selectedPart]);

  // Replaces the whole annotation id -> part id map (View All Images load).
  const replaceAnnotationParts = useCallback((nextMap) => {
    setPartIdByAnnotationId((previous) => (
      JSON.stringify(previous) === JSON.stringify(nextMap) ? previous : nextMap
    ));
  }, []);

  const recordAnnotationPart = useCallback((annotationId, partId) => {
    if (annotationId === undefined || annotationId === null || !partId) return;
    setPartIdByAnnotationId((previous) => (
      previous[String(annotationId)] === String(partId)
        ? previous
        : { ...previous, [String(annotationId)]: String(partId) }
    ));
  }, []);

  const annotationToolsAvailable = isAllImagesSelection && projectType !== 'PT3'
    ? (Array.isArray(imageRefs) && imageRefs.length > 0)
    : Boolean(selectedPart);
  const otherAnnotationTargetPart = annotationToolsAvailable ? resolveAnnotationPart() : null;
  const focusedPart = isAllImagesSelection
    ? partsById.get(findSelectedEntryPartId(imageRefs, selectedImageRef)) || null
    : selectedPart || null;

  // Part label shown on each annotation row; View All Images only.
  const getAnnotationPartLabel = useCallback((annotationId) => {
    if (!isAllImagesSelection) return '';
    const part = partsById.get(String(partIdByAnnotationId[String(annotationId)] || ''));
    return part ? getPartDisplayLabel(part) : '';
  }, [isAllImagesSelection, partIdByAnnotationId, partsById]);

  return {
    annotationToolsAvailable,
    focusedPart,
    getAnnotationPartLabel,
    otherAnnotationTargetLabel: otherAnnotationTargetPart ? getPartDisplayLabel(otherAnnotationTargetPart) : '',
    otherAnnotationTargetPart,
    recordAnnotationPart,
    replaceAnnotationParts,
    resolveAnnotationPart,
  };
}
