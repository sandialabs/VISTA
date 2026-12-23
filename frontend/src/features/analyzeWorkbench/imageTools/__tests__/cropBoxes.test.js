import {
  NO_CROP,
  cropBoxEdit,
  cropForImage,
  cropModeForImage,
  cropOverrideCounts,
  withCropOverride,
} from '../cropBoxes';

const DEFAULT = { left: 1, top: 1, right: 9, bottom: 9 };
const OWN = { left: 2, top: 2, right: 8, bottom: 8 };
const PARAMETERS = { crop_box: DEFAULT, crop_boxes: { own: OWN, none: NO_CROP, empty: {} } };

test('an image uses its override, else the default, else no crop', () => {
  expect(cropForImage(PARAMETERS, 'own')).toEqual({ box: OWN, source: 'override' });
  expect(cropForImage(PARAMETERS, 'none')).toEqual({ box: null, source: 'no_crop' });
  // An empty override is ignored.
  expect(cropForImage(PARAMETERS, 'empty')).toEqual({ box: DEFAULT, source: 'default' });
  expect(cropForImage(PARAMETERS, 'other')).toEqual({ box: DEFAULT, source: 'default' });
  expect(cropForImage({}, 'other')).toEqual({ box: null, source: 'none' });
  expect(['own', 'none', 'other'].map((id) => cropModeForImage(PARAMETERS, id))).toEqual(['own', 'none', 'default']);
});

test('edits go to the box the image uses', () => {
  expect(cropBoxEdit(PARAMETERS, 'own', DEFAULT)).toEqual(['crop_boxes', { own: DEFAULT, none: NO_CROP, empty: {} }]);
  expect(cropBoxEdit(PARAMETERS, 'other', OWN)).toEqual(['crop_box', OWN]);
  expect(cropBoxEdit(PARAMETERS, 'other', null)).toEqual(['crop_box', {}]);
  // Deleting an image's own box returns it to the default.
  expect(cropBoxEdit(PARAMETERS, 'own', null)).toEqual(['crop_boxes', { none: NO_CROP, empty: {} }]);
});

test('overrides are set and removed one image at a time; counts', () => {
  expect(withCropOverride({}, 'a', NO_CROP)).toEqual({ a: NO_CROP });
  expect(withCropOverride(PARAMETERS, 'none', null)).toEqual({ own: OWN, empty: {} });
  expect(cropOverrideCounts(PARAMETERS, ['own', 'none', 'empty', 'other'])).toEqual({ own: 1, noCrop: 1, usingDefault: 2 });
});
