import {
  boxFromPoints,
  cropBoxToRect,
  handlePosition,
  isUsableBox,
  lockedSide,
  moveBox,
  rectToCropBox,
  resizeBox,
  resizeTarget,
  withCropEdge,
} from '../boxGeometry';
import { imageToolSummary, inspectorParameters, isImageToolMethod } from '../imageToolMethods';

describe('boxGeometry', () => {
  test('boxFromPoints orders, clips and rounds the dragged corners', () => {
    expect(boxFromPoints({ x: 50.4, y: 40 }, { x: -10, y: 90.6 }, 100, 80)).toEqual({ x: 0, y: 40, width: 50, height: 40 });
    expect(isUsableBox({ x: 0, y: 0, width: 3, height: 10 })).toBe(false);
    expect(isUsableBox({ x: 0, y: 0, width: 4, height: 4 })).toBe(true);
  });

  test('moveBox keeps the box inside the image', () => {
    const box = { x: 10, y: 10, width: 30, height: 20 };
    expect(moveBox(box, 100, -100, 100, 80)).toEqual({ x: 70, y: 0, width: 30, height: 20 });
  });

  test('resizeBox moves only the dragged edges and keeps a minimum size', () => {
    const box = { x: 10, y: 10, width: 30, height: 20 };
    expect(resizeBox(box, 'se', { x: 60, y: 50 }, 100, 80)).toEqual({ x: 10, y: 10, width: 50, height: 40 });
    expect(resizeBox(box, 'w', { x: 0, y: 99 }, 100, 80)).toEqual({ x: 0, y: 10, width: 40, height: 20 });
    expect(resizeBox(box, 'n', { x: 0, y: 200 }, 100, 80)).toEqual({ x: 10, y: 26, width: 30, height: 4 });
    expect(handlePosition(box, 'ne')).toEqual({ x: 40, y: 10 });
    expect(handlePosition(box, 's')).toEqual({ x: 25, y: 30 });
  });

  test('crop boxes convert between edges and rectangles', () => {
    expect(cropBoxToRect({})).toBeNull();
    expect(cropBoxToRect({ left: 40, top: 5, right: 10, bottom: 25 })).toEqual({ x: 10, y: 5, width: 30, height: 20 });
    expect(rectToCropBox({ x: 10.2, y: 5, width: 30, height: 20 })).toEqual({ left: 10, top: 5, right: 40, bottom: 25 });
  });

  test('withCropEdge starts from the whole image and clamps typed values', () => {
    expect(withCropEdge({}, 'left', '12', 100, 80)).toEqual({ left: 12, top: 0, right: 100, bottom: 80 });
    expect(withCropEdge({ left: 1, top: 2, right: 3, bottom: 4 }, 'bottom', '900', 100, 80)).toEqual({ left: 1, top: 2, right: 3, bottom: 80 });
    expect(withCropEdge({}, 'top', 'abc', 100, 80).top).toBe(0);
  });

  test('resize helpers mirror the backend: width drives a locked aspect ratio', () => {
    expect(lockedSide(100, 'width', 400, 200)).toBe(50);
    expect(lockedSide(50, 'height', 400, 200)).toBe(100);
    expect(lockedSide('', 'width', 400, 200)).toBe(0);
    expect(resizeTarget({ width: 100, height: 999, lockAspectRatio: true }, 400, 200)).toEqual({ width: 100, height: 50 });
    expect(resizeTarget({ width: 0, height: 50, lockAspectRatio: true }, 400, 200)).toEqual({ width: 100, height: 50 });
    expect(resizeTarget({ width: 100, height: 30, lockAspectRatio: false }, 400, 200)).toEqual({ width: 100, height: 30 });
    expect(resizeTarget({ width: 0, height: 0, lockAspectRatio: false }, 400, 200)).toEqual({ width: 400, height: 200 });
    // Halves round up, as the backend does.
    expect(resizeTarget({ width: 3, height: 0, lockAspectRatio: true }, 2, 1)).toEqual({ width: 3, height: 2 });
  });
});

describe('imageToolMethods', () => {
  test('identifies tool blocks and hides editor-only parameters from the inspector', () => {
    expect(isImageToolMethod('preprocess.align')).toBe(true);
    expect(isImageToolMethod('preprocess.minmax_normalization')).toBe(false);
    const parameters = ['feature_boxes', 'reference_image_id', 'transform', 'feature_detector', 'max_features', 'min_matches', 'pass_unaligned', 'alignment_method', 'part_polarity', 'extra']
      .map((name) => ({ name }));
    expect(inspectorParameters({ id: 'preprocess.align' }, parameters)).toEqual([{ name: 'extra' }]);
    const resize = ['image_sizes', 'same_size_for_all', 'lock_aspect_ratio', 'width', 'height', 'extra'].map((name) => ({ name }));
    expect(inspectorParameters({ id: 'preprocess.resize' }, resize)).toEqual([{ name: 'extra' }]);
    expect(inspectorParameters({ id: 'preprocess.other' }, parameters)).toBe(parameters);
  });

  test('summarizes the configured boxes', () => {
    expect(imageToolSummary('preprocess.align', { alignment_method: 'features', feature_boxes: [{}, {}] })).toBe('Euclidean alignment. 2 alignment boxes on the reference image. Images that fail to align are passed on unaligned.');
    expect(imageToolSummary('preprocess.align', { alignment_method: 'features', pass_unaligned: false }))
      .toBe('Euclidean alignment. No alignment boxes: features are matched across the whole reference image. Images that fail to align are left out.');
    // Part outline is the default, also for saved blocks without the setting.
    expect(imageToolSummary('preprocess.align', {})).toMatch(/^Part outline alignment .* on the largest part\./);
    expect(imageToolSummary('preprocess.align', { alignment_method: 'part_outline' }))
      .toBe('Part outline alignment (rotation and shift) on the largest part. Images that fail to align are passed on unaligned.');
    expect(imageToolSummary('preprocess.align', { alignment_method: 'part_outline', feature_boxes: [{}] }))
      .toMatch(/on the part marked on the reference image\./);
    expect(imageToolSummary('preprocess.crop', {}))
      .toBe('No default box: images without an override are not cropped. No overrides.');
    expect(imageToolSummary('preprocess.crop', {
      crop_box: { left: 1, top: 2, right: 30, bottom: 40 },
      crop_boxes: { a: { left: 0, top: 0, right: 5, bottom: 5 }, b: { no_crop: true }, c: { no_crop: true } },
    })).toBe('Default box: left 1, top 2, right 30, bottom 40 px. Overrides: 1 with its own box, 2 not cropped.');
    expect(imageToolSummary('preprocess.resize', { image_sizes: { a: { width: 5 } } }))
      .toBe('No default size: images without an override are not resized. Overrides: 1 with its own size.');
    expect(imageToolSummary('preprocess.resize', {
      default_size: { width: 64, height: 0, lock_aspect_ratio: true },
      image_sizes: { a: { no_resize: true } },
    })).toBe('Default size: 64 x incoming px (aspect ratio locked). Overrides: 1 not resized.');
    // Legacy same size for all reads as the default.
    expect(imageToolSummary('preprocess.resize', { same_size_for_all: true, width: 64, height: 32, lock_aspect_ratio: false }))
      .toBe('Default size: 64 x 32 px. No overrides.');
  });
});
