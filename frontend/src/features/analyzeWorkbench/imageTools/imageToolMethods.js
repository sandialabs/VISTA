import { cropBoxToRect } from './boxGeometry';
import { cropOverrideCounts } from './cropBoxes';
import { defaultSizeOf, hasPixels, resizeOverrideCounts } from './resizeSizes';

// Analyze blocks that open the image tool editor (incoming image, preview,
// image navigation). Ids match backend analyze_toolbox/geometry_methods.py.
export const ALIGN_METHOD_ID = 'preprocess.align';
export const CROP_METHOD_ID = 'preprocess.crop';
export const RESIZE_METHOD_ID = 'preprocess.resize';

export const IMAGE_TOOL_LABELS = {
  [ALIGN_METHOD_ID]: 'Align',
  [CROP_METHOD_ID]: 'Crop',
  [RESIZE_METHOD_ID]: 'Resize',
};

// Parameters edited only in the image tool editor; the inspector shows a
// summary instead of a raw JSON or id field.
const EDITOR_ONLY_PARAMETERS = {
  [ALIGN_METHOD_ID]: new Set(['feature_boxes', 'reference_image_id', 'transform', 'feature_detector', 'max_features', 'min_matches', 'pass_unaligned', 'alignment_method', 'part_polarity']),
  [CROP_METHOD_ID]: new Set(['crop_box', 'crop_boxes']),
  [RESIZE_METHOD_ID]: new Set(['default_size', 'image_sizes', 'same_size_for_all', 'lock_aspect_ratio', 'width', 'height']),
};

const ALIGN_TRANSFORM_LABELS = { euclidean: 'Euclidean', affine: 'Affine', homography: 'Homography' };

export function isImageToolMethod(methodId) {
  return Object.prototype.hasOwnProperty.call(IMAGE_TOOL_LABELS, methodId);
}

export function inspectorParameters(method, parameters) {
  const hidden = EDITOR_ONLY_PARAMETERS[method?.id];
  return hidden ? parameters.filter((parameter) => !hidden.has(parameter.name)) : parameters;
}

export function imageToolSummary(methodId, parameters = {}) {
  if (methodId === ALIGN_METHOD_ID) {
    const count = Array.isArray(parameters.feature_boxes) ? parameters.feature_boxes.length : 0;
    const type = ALIGN_TRANSFORM_LABELS[parameters.transform] || ALIGN_TRANSFORM_LABELS.euclidean;
    const failed = parameters.pass_unaligned === false
      ? ' Images that fail to align are left out.'
      : ' Images that fail to align are passed on unaligned.';
    if (parameters.alignment_method !== 'features') {
      const part = count === 0 ? 'the largest part' : 'the part marked on the reference image';
      return `Part outline alignment (rotation and shift) on ${part}.${failed}`;
    }
    if (count === 0) return `${type} alignment. No alignment boxes: features are matched across the whole reference image.${failed}`;
    return `${type} alignment. ${count} alignment box${count === 1 ? '' : 'es'} on the reference image.${failed}`;
  }
  if (methodId === CROP_METHOD_ID) {
    const box = parameters.crop_box;
    const base = cropBoxToRect(box)
      ? `Default box: left ${box.left}, top ${box.top}, right ${box.right}, bottom ${box.bottom} px.`
      : 'No default box: images without an override are not cropped.';
    const { own, noCrop } = cropOverrideCounts(parameters);
    const parts = [];
    if (own) parts.push(`${own} with ${own === 1 ? 'its' : 'their'} own box`);
    if (noCrop) parts.push(`${noCrop} not cropped`);
    return parts.length ? `${base} Overrides: ${parts.join(', ')}.` : `${base} No overrides.`;
  }
  if (methodId === RESIZE_METHOD_ID) {
    const size = defaultSizeOf(parameters);
    const side = (value) => (value > 0 ? `${value}` : 'incoming');
    const base = hasPixels(size)
      ? `Default size: ${side(size.width)} x ${side(size.height)} px${size.lock_aspect_ratio ? ' (aspect ratio locked)' : ''}.`
      : 'No default size: images without an override are not resized.';
    const { own, noResize } = resizeOverrideCounts(parameters);
    const parts = [];
    if (own) parts.push(`${own} with ${own === 1 ? 'its' : 'their'} own size`);
    if (noResize) parts.push(`${noResize} not resized`);
    return parts.length ? `${base} Overrides: ${parts.join(', ')}.` : `${base} No overrides.`;
  }
  return '';
}
