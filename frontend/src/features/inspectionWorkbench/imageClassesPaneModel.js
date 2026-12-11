import { getInspectionTileFilename, getProjectImageRecord } from './imageLookup';
import { safeDecodeFilename } from './inspectionUtils';

const imageIdForRef = (entry, projectImageLookup) => {
  const record = getProjectImageRecord(projectImageLookup, {
    image_id: entry?.imageId,
    filename: entry?.filename || entry?.imageRef,
  });
  return record?.id ? String(record.id) : '';
};

function toPaneEntry(entry, imageId, projectImageLookup) {
  const imageRef = String(entry?.imageRef || '');
  return {
    key: imageId,
    imageId,
    imageRef,
    label: safeDecodeFilename(getInspectionTileFilename(entry, projectImageLookup) || entry?.label || imageRef),
    partLabel: entry?.aggregatePartLabel ? String(entry.aggregatePartLabel) : '',
    overlayLabel: entry?.overlay ? String(entry.overlaySourceLabel || 'Overlay') : '',
  };
}

/**
 * One row per distinct image shown in the inspection view, in display order.
 * Image classes belong to an image, so an image shown in several tiles is
 * listed once; refs without a stored image are skipped.
 */
export function buildImageClassPaneEntries(imageRefs, projectImageLookup = {}) {
  const seen = new Set();
  const entries = [];
  (Array.isArray(imageRefs) ? imageRefs : []).forEach((entry) => {
    const imageId = imageIdForRef(entry, projectImageLookup);
    if (!imageId || seen.has(imageId)) return;
    seen.add(imageId);
    entries.push(toPaneEntry(entry, imageId, projectImageLookup));
  });
  return entries;
}

/**
 * The pane entry for the selected tile. Falls back to the part's full image
 * list when the selected image is hidden by the current filters, so it can
 * still be labelled. Returns { entry, index } (index -1 when not listed).
 */
export function resolveSelectedImageClassEntry({
  entries,
  imageRefs,
  selectedImageRef,
  projectImageLookup = {},
}) {
  const ref = String(selectedImageRef || '');
  if (!ref) return { entry: null, index: -1 };
  const source = (Array.isArray(imageRefs) ? imageRefs : []).find((item) => String(item?.imageRef || '') === ref);
  const imageId = source ? imageIdForRef(source, projectImageLookup) : '';
  const index = (entries || []).findIndex((item) => (imageId ? item.imageId === imageId : item.imageRef === ref));
  if (index >= 0) return { entry: entries[index], index };
  if (!source || !imageId) return { entry: null, index: -1 };
  return { entry: toPaneEntry(source, imageId, projectImageLookup), index: -1 };
}
