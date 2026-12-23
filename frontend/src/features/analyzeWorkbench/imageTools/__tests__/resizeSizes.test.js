import {
  NO_RESIZE,
  defaultSizeOf,
  resizeEdits,
  resizeModeForImage,
  resizeOverrideCounts,
  resizeSpecForImage,
} from '../resizeSizes';

const own = { width: 100, height: 50, lock_aspect_ratio: false };
const PARAMS = {
  default_size: { width: 200, height: 0, lock_aspect_ratio: true },
  image_sizes: { a: own, b: NO_RESIZE },
};

test('an override wins, then the default size, then no resize', () => {
  expect(resizeSpecForImage(PARAMS, 'a')).toEqual({ spec: own, source: 'override' });
  expect(resizeSpecForImage(PARAMS, 'b')).toEqual({ spec: null, source: 'no_resize' });
  expect(resizeSpecForImage(PARAMS, 'c')).toEqual({ spec: PARAMS.default_size, source: 'default' });
  expect(resizeSpecForImage({ image_sizes: PARAMS.image_sizes }, 'c')).toEqual({ spec: null, source: 'none' });
  expect([resizeModeForImage(PARAMS, 'a'), resizeModeForImage(PARAMS, 'b'), resizeModeForImage(PARAMS, 'c')])
    .toEqual(['own', 'none', 'default']);
  expect(resizeOverrideCounts(PARAMS, ['a', 'b', 'c', 'd'])).toEqual({ own: 1, noResize: 1, usingDefault: 2 });
});

test('edits set the default or one override and keep the others', () => {
  expect(resizeEdits(PARAMS, { defaultSize: { width: 64 } })).toEqual([['default_size', { width: 64 }]]);
  expect(resizeEdits(PARAMS, { imageId: 'c', override: NO_RESIZE }))
    .toEqual([['image_sizes', { a: own, b: NO_RESIZE, c: NO_RESIZE }]]);
  expect(resizeEdits(PARAMS, { imageId: 'a', override: null })).toEqual([['image_sizes', { b: NO_RESIZE }]]);
});

test('legacy same size for all is the default for every image and converts on the first edit', () => {
  const legacy = { same_size_for_all: true, width: 64, height: 0, lock_aspect_ratio: true, image_sizes: { a: own } };
  expect(resizeSpecForImage(legacy, 'a')).toEqual({ spec: { width: 64, height: 0, lock_aspect_ratio: true }, source: 'default' });
  expect(defaultSizeOf(legacy)).toEqual({ width: 64, height: 0, lock_aspect_ratio: true });
  expect(resizeOverrideCounts(legacy, ['a'])).toEqual({ own: 0, noResize: 0, usingDefault: 1 });
  expect(resizeEdits(legacy, { imageId: 'b', override: NO_RESIZE })).toEqual([
    ['same_size_for_all', false],
    ['default_size', { width: 64, height: 0, lock_aspect_ratio: true }],
    ['image_sizes', { b: NO_RESIZE }],
  ]);
});
