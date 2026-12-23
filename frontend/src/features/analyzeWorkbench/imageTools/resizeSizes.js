// Resize settings (backend resize_method.resize_spec_for_image):
// ``default_size`` ({width, height, lock_aspect_ratio}) is used by every image
// without an override; ``image_sizes`` holds per-image overrides keyed by
// image id, either the image's own size or ``{no_resize: true}``. With no
// default (0 x 0), images without an override are not resized.
//
// Legacy settings (``same_size_for_all`` on) apply the block-level width,
// height and lock to every image and ignore the overrides. ``resizeEdits``
// converts them to a default size on the first edit, which keeps the result.

export const NO_RESIZE = Object.freeze({ no_resize: true });

const sizesOf = (parameters) => (
  parameters.image_sizes && typeof parameters.image_sizes === 'object' ? parameters.image_sizes : {}
);
const isOwn = (entry) => Boolean(entry && typeof entry === 'object' && !entry.no_resize && Object.keys(entry).length);
export const hasPixels = (spec) => Boolean(spec && (Number(spec.width) > 0 || Number(spec.height) > 0));

const isLegacy = (parameters) => Boolean(parameters.same_size_for_all);

/** The default size ``{width, height, lock_aspect_ratio}`` (zeros when unset). */
export function defaultSizeOf(parameters = {}) {
  const source = isLegacy(parameters) ? parameters : (parameters.default_size || {});
  return {
    width: Number(source.width) || 0,
    height: Number(source.height) || 0,
    lock_aspect_ratio: source.lock_aspect_ratio !== false,
  };
}

/**
 * How this image is resized: ``{spec, source}``. ``source`` is 'override'
 * (its own size), 'no_resize', 'default' or 'none' (``spec`` null).
 */
export function resizeSpecForImage(parameters = {}, imageId) {
  const fallback = defaultSizeOf(parameters);
  if (!isLegacy(parameters)) {
    const entry = sizesOf(parameters)[String(imageId)];
    if (entry && typeof entry === 'object' && entry.no_resize) return { spec: null, source: 'no_resize' };
    if (isOwn(entry)) return { spec: entry, source: 'override' };
  }
  return hasPixels(fallback) ? { spec: fallback, source: 'default' } : { spec: null, source: 'none' };
}

/** The editor's choice for this image: 'default', 'own' or 'none'. */
export function resizeModeForImage(parameters = {}, imageId) {
  const { source } = resizeSpecForImage(parameters, imageId);
  if (source === 'override') return 'own';
  if (source === 'no_resize') return 'none';
  return 'default';
}

/**
 * ``[[name, value], ...]`` for an edit: ``{defaultSize}`` replaces the default
 * size, ``{imageId, override}`` sets this image's override (null removes it).
 * Legacy settings are converted first (their overrides were ignored, so they
 * are dropped).
 */
export function resizeEdits(parameters = {}, { defaultSize, imageId, override } = {}) {
  const edits = [];
  let sizes = sizesOf(parameters);
  let nextDefault = defaultSize;
  if (isLegacy(parameters)) {
    edits.push(['same_size_for_all', false]);
    sizes = {};
    if (nextDefault === undefined) nextDefault = defaultSizeOf(parameters);
  }
  if (nextDefault !== undefined) edits.push(['default_size', nextDefault || {}]);
  if (imageId !== undefined) {
    const { [String(imageId)]: _previous, ...others } = sizes;
    sizes = override ? { ...others, [String(imageId)]: override } : others;
  }
  if (imageId !== undefined || isLegacy(parameters)) edits.push(['image_sizes', sizes]);
  return edits;
}

/** Counts for summaries: own sizes, no-resize overrides and default users. */
export function resizeOverrideCounts(parameters = {}, imageIds = []) {
  const entries = isLegacy(parameters) ? [] : Object.values(sizesOf(parameters));
  return {
    own: entries.filter(isOwn).length,
    noResize: entries.filter((entry) => entry?.no_resize).length,
    usingDefault: imageIds.filter((id) => resizeModeForImage(parameters, id) === 'default').length,
  };
}
