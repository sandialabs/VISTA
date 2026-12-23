import { cropOverview } from '../CropSettings';

test('describes how every image is cropped, with or without a default box', () => {
  expect(cropOverview({ hasDefault: false, usingDefault: 1, own: 1, noCrop: 0 }))
    .toBe('1 image is not cropped (no default box), 1 image has its own box.');
  expect(cropOverview({ hasDefault: false, usingDefault: 0, own: 2, noCrop: 0 }))
    .toBe('2 images have their own box.');
  expect(cropOverview({ hasDefault: true, usingDefault: 3, own: 1, noCrop: 2 }))
    .toBe('3 images are cropped with the default box, 1 image has its own box, 2 images are set to no crop.');
  expect(cropOverview({ hasDefault: false, usingDefault: 0, own: 0, noCrop: 0 })).toBe('No default box.');
  expect(cropOverview({ hasDefault: true, usingDefault: 0, own: 0, noCrop: 0 })).toBe('Default box set.');
});
