import { getConfiguredDefectTypes } from '../useInspectionAnnotationLayers';
import { getEffectiveInspectionHierarchy } from '../useInspectionHierarchy';
import { findSelectedInspectionItem } from '../useInspectionAnnotationItems';
import { findImageRefForAnnotation } from '../useInspectionFocusRequest';
import { createCalibratedAnnotationGeometry } from '../calibratedAnnotationGeometry';

describe('inspection panel derivations', () => {
  test('getConfiguredDefectTypes trims and de-duplicates case-insensitively', () => {
    expect(getConfiguredDefectTypes(null)).toEqual([]);
    expect(getConfiguredDefectTypes({ defect_types: 'Crack' })).toEqual([]);
    expect(getConfiguredDefectTypes({
      defect_types: [' Crack ', { name: 'crack' }, { name: 'Void' }, '', null, 'VOID', 'Pit'],
    })).toEqual(['Crack', 'Void', 'Pit']);
  });

  test('getEffectiveInspectionHierarchy never adds an MPR tab, even for a legacy PT3 project', () => {
    const pt1 = getEffectiveInspectionHierarchy({}, 'PT1');
    expect(pt1.centerTabs).not.toContain('mpr');
    const pt3 = getEffectiveInspectionHierarchy({}, 'PT3');
    expect(pt3.centerTabs).toEqual(pt1.centerTabs);
    expect(pt3.regions.mpr).toBeUndefined();
  });

  test('getEffectiveInspectionHierarchy drops a retired mpr center tab from a custom hierarchy', () => {
    const hierarchy = getEffectiveInspectionHierarchy({ centerTabs: ['mpr', 'view_parts'] });
    expect(hierarchy.centerTabs).not.toContain('mpr');
    expect(hierarchy.centerTabs).toContain('view_parts');
    const onlyMpr = getEffectiveInspectionHierarchy({ centerTabs: ['mpr'] });
    expect(onlyMpr.centerTabs).not.toContain('mpr');
    expect(onlyMpr.centerTabs.length).toBeGreaterThan(0);
  });

  test('findSelectedInspectionItem prefers the selected annotation then the key', () => {
    const items = [
      { key: 'annotation:7', source: { resource: 'annotation', resourceId: 7 } },
      { key: 'overlay:3', kind: 'external_overlay', source: { resource: 'overlay', resourceId: 3 } },
    ];
    expect(findSelectedInspectionItem(items, '7', 'overlay:3')).toBe(items[0]);
    expect(findSelectedInspectionItem(items, '99', 'overlay:3')).toBe(items[1]);
    expect(findSelectedInspectionItem(items, null, 'missing')).toBeNull();
  });

  test('findImageRefForAnnotation matches the annotation image to a part image ref', () => {
    const refs = [
      { imageRef: 'ref-a', imageId: 10 },
      { imageRef: 'ref-b', imageId: 11 },
    ];
    expect(findImageRefForAnnotation({ image_id: 11 }, refs, {})).toBe('ref-b');
    expect(findImageRefForAnnotation({ image_id: 12 }, refs, {})).toBe('');
    expect(findImageRefForAnnotation({}, refs, {})).toBe('');
  });

  test('createCalibratedAnnotationGeometry derives millimetre lengths and box dimensions', () => {
    const calibrations = { src: { pixels_per_mm: 2 } };
    const { getLineDistanceMm, getBoxWithDerivedDimensions } = createCalibratedAnnotationGeometry({
      getAnnotationSourceImageIdForImage: (imageId) => (imageId === 'img' ? 'src' : imageId),
      getCalibrationForImage: (imageId) => calibrations[imageId] || null,
    });
    expect(getLineDistanceMm({ x1: 0, y1: 0, x2: 6, y2: 8 }, 'img')).toBe(5);
    expect(getLineDistanceMm({ x1: 0, y1: 0, x2: 6, y2: 8 }, 'uncalibrated')).toBeNull();
    const box = { x: 0, y: 0, width: 10, height: 4, imageWidth: 100, imageHeight: 100 };
    expect(getBoxWithDerivedDimensions(box, 'img')).toEqual({ ...box, widthMm: 5, heightMm: 2 });
    expect(getBoxWithDerivedDimensions({ ...box, widthMm: 9 }, 'img').widthMm).toBe(9);
    expect(getBoxWithDerivedDimensions(box, 'uncalibrated')).toBe(box);
  });
});
