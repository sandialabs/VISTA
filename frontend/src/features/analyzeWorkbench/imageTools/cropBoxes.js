import { cropBoxToRect } from './boxGeometry';

// Crop settings (backend geometry_methods.crop_box_for_image):
// ``crop_box`` is the default box for every image; ``crop_boxes`` holds
// per-image overrides keyed by image id, either the image's own edges or
// ``{no_crop: true}``. Images without an override use the default; with no
// default they are not cropped.

export const NO_CROP = Object.freeze({ no_crop: true });

const hasEdges = (box) => Boolean(cropBoxToRect(box));
const overridesOf = (parameters) => (
  parameters.crop_boxes && typeof parameters.crop_boxes === 'object' ? parameters.crop_boxes : {}
);

/**
 * How this image is cropped: ``{box, source}``. ``source`` is 'override' (its
 * own box), 'no_crop' (overridden to no crop), 'default' (the default box) or
 * 'none' (no override and no default; ``box`` is null).
 */
export function cropForImage(parameters = {}, imageId) {
  const entry = overridesOf(parameters)[String(imageId)];
  if (entry && typeof entry === 'object' && entry.no_crop) return { box: null, source: 'no_crop' };
  if (hasEdges(entry)) return { box: entry, source: 'override' };
  if (hasEdges(parameters.crop_box)) return { box: parameters.crop_box, source: 'default' };
  return { box: null, source: 'none' };
}

/** The editor's choice for this image: 'default', 'own' or 'none'. */
export function cropModeForImage(parameters = {}, imageId) {
  const { source } = cropForImage(parameters, imageId);
  if (source === 'override') return 'own';
  if (source === 'no_crop') return 'none';
  return 'default';
}

/** ``crop_boxes`` with this image's override set, or removed when null. */
export function withCropOverride(parameters = {}, imageId, override) {
  const { [String(imageId)]: _previous, ...others } = overridesOf(parameters);
  return override ? { ...others, [String(imageId)]: override } : others;
}

/**
 * ``[name, value]`` that edits the box shown for this image: its own box when
 * it has one, otherwise the default box (shared by every image without an
 * override). ``box`` null deletes it (back to the default, or no default).
 */
export function cropBoxEdit(parameters = {}, imageId, box) {
  if (cropModeForImage(parameters, imageId) === 'own') {
    return ['crop_boxes', withCropOverride(parameters, imageId, box)];
  }
  return ['crop_box', box || {}];
}

/** Counts for summaries: own boxes, no-crop overrides and default users. */
export function cropOverrideCounts(parameters = {}, imageIds = []) {
  const overrides = overridesOf(parameters);
  const own = Object.values(overrides).filter((entry) => !entry?.no_crop && hasEdges(entry)).length;
  const noCrop = Object.values(overrides).filter((entry) => entry?.no_crop).length;
  const usingDefault = imageIds.filter((id) => cropModeForImage(parameters, id) === 'default').length;
  return { own, noCrop, usingDefault };
}
