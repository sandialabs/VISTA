// Pure helpers for View All Images annotations: tiles there come from many
// parts, so each annotation is read from and saved to the part that owns it.

const idText = (value) => String(value ?? '').trim();

// Flattens `GET /projects/{id}/annotations` (or parts' embedded copies) into
// one list for the parts shown, in `partIds` order, plus an annotation id to
// part id map.
export function flattenPartAnnotations(partEntries = [], partIds = []) {
  const byPart = new Map();
  (Array.isArray(partEntries) ? partEntries : []).forEach((entry) => {
    const partId = idText(entry?.part_id);
    if (partId) byPart.set(partId, Array.isArray(entry.annotations) ? entry.annotations : []);
  });
  const annotations = [];
  const partIdByAnnotationId = {};
  partIds.map(idText).forEach((partId) => {
    (byPart.get(partId) || []).forEach((annotation) => {
      annotations.push(annotation);
      if (annotation?.id !== undefined && annotation?.id !== null) {
        partIdByAnnotationId[idText(annotation.id)] = partId;
      }
    });
  });
  return { annotations, partIdByAnnotationId };
}

// The embedded `metadata.annotations` copies, shaped like the API response.
export function embeddedPartAnnotationEntries(parts = []) {
  return (Array.isArray(parts) ? parts : []).map((part) => ({
    part_id: part?.id,
    annotations: Array.isArray(part?.metadata?.annotations) ? part.metadata.annotations : [],
  }));
}

const entryMatchesImage = (entry, imageId) => (
  idText(entry?.imageId) === imageId || idText(entry?.imageRef) === imageId
);

// Part id of the aggregate tile showing `imageId`. When one image is mapped to
// several parts, the selected tile's part wins, then the first match.
export function findImagePartId(imageRefs = [], imageId, selectedImageRef = '') {
  const target = idText(imageId);
  if (!target) return '';
  const matches = (Array.isArray(imageRefs) ? imageRefs : []).filter((entry) => entryMatchesImage(entry, target));
  const selected = matches.find((entry) => idText(entry?.imageRef) === idText(selectedImageRef));
  return idText((selected || matches[0])?.aggregatePartId);
}

// Part id of the selected aggregate tile, or '' when no tile is selected.
export function findSelectedEntryPartId(imageRefs = [], selectedImageRef = '') {
  const target = idText(selectedImageRef);
  if (!target) return '';
  const entry = (Array.isArray(imageRefs) ? imageRefs : []).find((candidate) => idText(candidate?.imageRef) === target);
  return idText(entry?.aggregatePartId);
}

// Part hints for an inspection list item: an overlay resolves through its tile
// entry and image, an annotation through its id and image.
export function getInspectionItemPartHints(item) {
  if (item?.source?.resource === 'source_image') {
    return { entry: item.overlay || null, imageId: item.source.resourceId };
  }
  return { annotationId: item?.source?.resourceId, imageId: item?.annotation?.image_id };
}

// Resolves the part an annotation action targets on View All Images, from the
// most specific hint given: an aggregate tile entry, a known annotation, an
// image, and finally (no hints) the selected tile.
export function resolveAllImagesPartId({
  entry = null, annotationId = '', imageId = '', partIdByAnnotationId = {}, imageRefs = [], selectedImageRef = '',
} = {}) {
  const entryPartId = idText(entry?.aggregatePartId);
  if (entryPartId) return entryPartId;
  const annotationPartId = idText(partIdByAnnotationId[idText(annotationId)]);
  if (annotationPartId) return annotationPartId;
  if (idText(imageId)) return findImagePartId(imageRefs, imageId, selectedImageRef);
  if (idText(annotationId)) return '';
  return findSelectedEntryPartId(imageRefs, selectedImageRef);
}
