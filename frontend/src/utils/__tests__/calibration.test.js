import {
  CALIBRATION_SOURCE,
  areCalibrationScalesConsistent,
  findCalibrationConflicts,
  findNewCalibrationConflicts,
  getDuplicateCalibrationRuleIds,
  isValidProjectCalibration,
  normalizeCalibrationMatchText,
  resolveImageCalibration,
  resolveMeasurementCalibration,
} from '../calibration';

const rule = (id, key, value, pixelsPerMm, unit = 'mm') => ({
  id,
  metadata_key: key,
  metadata_value: value,
  pixels_per_mm: pixelsPerMm,
  pixels_per_inch: pixelsPerMm * 25.4,
  unit,
});

const simple = { pixels_per_mm: 10, pixels_per_inch: 254, unit: 'mm' };

describe('project calibration resolution', () => {
  const config = {
    calibration: {
      ...simple,
      rules: [
        rule('optical', 'Modality', ' Optical ', 5),
        rule('acoustic', 'modality', 'acoustic', 2, 'inches'),
      ],
    },
  };

  test('uses the matching rule (trimmed, case-insensitive)', () => {
    const result = resolveImageCalibration({ metadata: { modality: 'OPTICAL' } }, config);
    expect(result.source).toBe(CALIBRATION_SOURCE.RULE);
    expect(result.calibration).toEqual(expect.objectContaining({
      pixels_per_mm: 5,
      unit: 'mm',
      rule_id: 'optical',
    }));
    expect(resolveMeasurementCalibration({ metadata_: { modality: 'acoustic' } }, config).unit)
      .toBe('inches');
  });

  test('falls back to the simple project calibration', () => {
    const result = resolveImageCalibration({ metadata: { modality: 'thermal' } }, config);
    expect(result.source).toBe(CALIBRATION_SOURCE.PROJECT);
    expect(result.calibration.pixels_per_mm).toBe(10);
  });

  test('returns none without a simple calibration or matching rule', () => {
    expect(resolveImageCalibration({ metadata: {} }, { calibration: { rules: config.calibration.rules } }))
      .toEqual({ source: CALIBRATION_SOURCE.NONE, calibration: null, ruleIds: [] });
    expect(resolveMeasurementCalibration({ metadata: {} }, null)).toBeNull();
    expect(resolveMeasurementCalibration(null, { calibration: null })).toBeNull();
  });

  test('treats an image matching two rules as a conflict without calibration', () => {
    const conflictConfig = {
      calibration: {
        ...simple,
        rules: [rule('a', 'modality', 'optical', 5), rule('b', 'sensor', 'cam-1', 3)],
      },
    };
    const result = resolveImageCalibration(
      { metadata: { modality: 'optical', sensor: 'CAM-1' } },
      conflictConfig,
    );
    expect(result.source).toBe(CALIBRATION_SOURCE.CONFLICT);
    expect(result.calibration).toBeNull();
    expect(result.ruleIds).toEqual(['a', 'b']);
  });

  test('ignores retired per-image overrides', () => {
    expect(resolveMeasurementCalibration(
      { metadata: { calibration_override: { pixels_per_mm: 99, pixels_per_inch: 99 * 25.4 } } },
      { calibration: simple },
    ).pixels_per_mm).toBe(10);
  });

  test.each([
    [2, '2', true],
    [2.0, '2', true],
    [true, 'true', true],
    [{ nested: 'x' }, 'x', false],
    [['x'], 'x', false],
    [null, 'null', false],
    [Number.NaN, 'nan', false],
  ])('matches scalar metadata %p against %p => %p', (metadataValue, ruleValue, matches) => {
    const result = resolveImageCalibration(
      { metadata: { k: metadataValue } },
      { calibration: { rules: [rule('r', 'k', ruleValue, 4)] } },
    );
    expect(result.source === CALIBRATION_SOURCE.RULE).toBe(matches);
  });

  test('skips malformed rules', () => {
    const result = resolveImageCalibration(
      { metadata: { modality: 'optical' } },
      { calibration: { rules: [{ ...rule('bad', 'modality', 'optical', 5), pixels_per_inch: 1 }] } },
    );
    expect(result.source).toBe(CALIBRATION_SOURCE.NONE);
  });
});

describe('calibration conflicts and duplicates', () => {
  const calibration = {
    rules: [rule('a', 'modality', 'optical', 5), rule('b', 'sensor', 'cam-1', 3)],
  };

  test('lists images matching more than one rule and skips deleted images', () => {
    expect(findCalibrationConflicts(calibration, [
      { id: 1, filename: 'both.png', metadata: { modality: 'optical', sensor: 'cam-1' } },
      { id: 2, filename: 'one.png', metadata: { modality: 'optical' } },
      { id: 3, filename: 'gone.png', deleted_at: '2026-01-01', metadata: { modality: 'optical', sensor: 'cam-1' } },
    ])).toEqual([{ imageId: '1', filename: 'both.png', ruleIds: ['a', 'b'] }]);
    expect(findCalibrationConflicts({ rules: [calibration.rules[0]] }, [{ id: 1, metadata: {} }])).toEqual([]);
    expect(findCalibrationConflicts(calibration, null)).toEqual([]);
  });

  test('finds duplicate key/value pairs case-insensitively', () => {
    expect([...getDuplicateCalibrationRuleIds([
      rule('a', 'modality', 'optical', 5),
      rule('b', ' MODALITY ', 'Optical', 6),
      rule('c', 'modality', 'acoustic', 6),
    ])].sort()).toEqual(['a', 'b']);
  });

  test('normalizes match text', () => {
    expect(normalizeCalibrationMatchText('  Optical ')).toBe('optical');
    expect(normalizeCalibrationMatchText('   ')).toBeNull();
    expect(normalizeCalibrationMatchText(undefined)).toBeNull();
  });
});

test('requires millimeter and inch scales to describe the same calibration', () => {
  expect(areCalibrationScalesConsistent(10, 254)).toBe(true);
  expect(areCalibrationScalesConsistent(10, 254.0000001)).toBe(true);
  expect(areCalibrationScalesConsistent(10, 255)).toBe(false);
  expect(isValidProjectCalibration({ pixels_per_mm: 10, pixels_per_inch: 255 })).toBe(false);
  expect(isValidProjectCalibration({ pixels_per_mm: 1e308, pixels_per_inch: 1e308 })).toBe(false);
  expect(isValidProjectCalibration({ pixels_per_mm: 8 })).toBe(false);
});

test('normalizes text exactly like the backend (ASCII trim, lower case, JS numbers)', () => {
  expect(normalizeCalibrationMatchText(' \u00a0x\u00a0 ')).toBe('\u00a0x\u00a0');
  expect(normalizeCalibrationMatchText('Straße')).toBe('straße');
  expect(normalizeCalibrationMatchText(1e21)).toBe('1e+21');
  expect(normalizeCalibrationMatchText(1e-7)).toBe('1e-7');
});

test('only reports conflicts introduced by a calibration change', () => {
  const images = [{ id: 1, filename: 'a.png', metadata: { modality: 'optical', lens: 'wide', sensor: 'cam' } }];
  const base = { rules: [rule('a', 'modality', 'optical', 5), rule('b', 'lens', 'wide', 3)] };
  expect(findNewCalibrationConflicts(base, { ...base, pixels_per_mm: 2, pixels_per_inch: 50.8, unit: 'mm' }, images))
    .toEqual([]);
  expect(findNewCalibrationConflicts(base, { rules: [...base.rules, rule('c', 'sensor', 'cam', 2)] }, images))
    .toHaveLength(1);
  expect(findNewCalibrationConflicts(null, base, images)).toHaveLength(1);
});
