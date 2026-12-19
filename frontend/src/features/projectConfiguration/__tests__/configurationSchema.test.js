import {
  CONFIGURATION_SECTIONS,
  EMPTY_CONFIG,
  RETIRED_CONFIGURATION_KEYS,
  normalizeConfigurationSection,
  normalizeInspectionTileMaxColumns,
  normalizeOverlayIndicator,
  normalizeProjectConfiguration,
  validateConfiguration,
} from '../configurationSchema';

const normalizeSection = (key, config) => normalizeConfigurationSection(key, config);

const serialize = (value) => JSON.stringify(value, null, 2);

const validConfig = () => ({
  image_modalities: [
    { id: 'Visible', label: 'Visible light', calibration_required: false },
    { id: 'ir', label: 'Infrared' },
  ],
  part_views: [
    { id: 'Top', label: 'Top', required_modalities: ['visible'], source: 'manual' },
    { id: 'bottom', label: 'Bottom', required_modalities: [] },
  ],
  defect_types: [{ name: 'Crack', color: '#ef4444', definition: 'A crack' }],
  display_settings: {
    inspection_tile_max_columns: 12,
    custom_flag: true,
  },
  calibration: { pixels_per_mm: 10, pixels_per_inch: 254, unit: 'mm', updated_at: '2026-01-01T00:00:00Z' },
  extra_top_level: { kept: true },
});

const invalidValuesConfig = () => ({
  defect_types: { not: 'an array' },
  display_settings: {
    inspection_tile_max_columns: 'abc',
  },
  file_naming_scheme: {
    use_filename_convention: false,
    hierarchy_levels: [{ id: '  ', label: ' Lot ', abbreviation: ' L ' }, {}],
    image_descriptors: [],
    delimiter: '-',
    metadata_extractor: 'not-an-object',
    overlay_indicator: { enabled: false, field_key: '  ', values: 'a, b,,', remove_from_base_filename: false },
  },
});

// Sections written by older VISTA versions that are no longer part of the schema.
const legacyRetiredSections = () => ({
  process_settings: {
    require_disposition_on_submit: false,
    configurable_hotkeys: { accept_classification: 'ab', reject_classification: 'ab', toggle_shortcut_help: '' },
  },
  phase_settings: { manual_phase_selection_enabled: true, manual_phase: 'reporting' },
  project_owner: 'legacy-owner',
  current_user: 'legacy-user',
  ui_sections: { 'project_configuration.general': false, 'main.inspection': false },
  serial_number_scheme: { batch_sn_enabled: true, part_sn_enabled: false },
  metadata_parsers: { nsipro: { parser_id: 'deployment_a', extra: 1 } },
});

const legacyRetiredDisplaySettings = () => ({
  default_colormap: 'magma',
  anomaly_colormap: 'viridis',
  grayscale_base_image: true,
  pt3_3d_guides: { crosshair_transparency_percent: 500, crosshair_line_width_px: -1 },
});

describe('normalizeProjectConfiguration characterization', () => {
  it('pins EMPTY_CONFIG', () => {
    expect(serialize(EMPTY_CONFIG)).toMatchSnapshot();
  });

  it.each([
    ['PT1'], [''], [null], [undefined], [' pt1 '],
  ])('normalizes a missing configuration for project type %p', (projectType) => {
    expect(serialize(normalizeProjectConfiguration(undefined, projectType))).toMatchSnapshot();
  });

  it.each([['PT2'], ['PT3'], ['pt3'], ['UNKNOWN']])('normalizes the retired or unknown project type %p exactly like PT1', (projectType) => {
    expect(normalizeProjectConfiguration(undefined, projectType)).toEqual(normalizeProjectConfiguration(undefined, 'PT1'));
    expect(normalizeProjectConfiguration(validConfig(), projectType)).toEqual(normalizeProjectConfiguration(validConfig(), 'PT1'));
    expect(normalizeProjectConfiguration(invalidValuesConfig(), projectType))
      .toEqual(normalizeProjectConfiguration(invalidValuesConfig(), 'PT1'));
    expect('file_naming_scheme' in normalizeProjectConfiguration(invalidValuesConfig(), projectType)).toBe(false);
  });

  it.each([['PT1']])('normalizes a valid configuration for %s', (projectType) => {
    const config = validConfig();
    const before = serialize(config);
    expect(serialize(normalizeProjectConfiguration(config, projectType))).toMatchSnapshot();
    expect(serialize(config)).toBe(before);
  });

  it.each([['PT1']])('normalizes invalid values for %s', (projectType) => {
    expect(serialize(normalizeProjectConfiguration(invalidValuesConfig(), projectType))).toMatchSnapshot();
  });

  it.each([['string'], [null], [42], [[1, 2]]])('normalizes non-object input %p', (input) => {
    expect(serialize(normalizeProjectConfiguration(input, 'PT1'))).toMatchSnapshot();
  });

  it('drops file naming and uses PT1 default defect names, including for a legacy PT3 project', () => {
    ['PT1', 'PT3'].forEach((projectType) => {
      const normalized = normalizeProjectConfiguration(invalidValuesConfig(), projectType);
      expect('file_naming_scheme' in normalized).toBe(false);
      expect(normalized.defect_types.map((entry) => entry.name)).toEqual([
        'DefectType1_PT1', 'DefectType2_PT1', 'DefectType3_PT1',
      ]);
    });
  });

  it('does not include retired sections or display settings in EMPTY_CONFIG or the schema', () => {
    RETIRED_CONFIGURATION_KEYS.forEach((key) => {
      expect(EMPTY_CONFIG).not.toHaveProperty(key);
      expect(CONFIGURATION_SECTIONS).not.toHaveProperty(key);
    });
    expect(EMPTY_CONFIG.display_settings).toEqual({ inspection_tile_max_columns: 8 });
  });

  it('drops the retired .nsipro metadata_parsers section from legacy configurations', () => {
    expect(RETIRED_CONFIGURATION_KEYS).toContain('metadata_parsers');
    const legacy = { ...validConfig(), metadata_parsers: { nsipro: { parser_id: 'deployment_a' } } };
    const normalized = normalizeProjectConfiguration(legacy, 'PT1');
    expect(normalized).not.toHaveProperty('metadata_parsers');
    expect(normalized).toEqual(normalizeProjectConfiguration(validConfig(), 'PT1'));
    expect(normalizeProjectConfiguration({ metadata_parsers: 'garbage' }, 'PT1')).not.toHaveProperty('metadata_parsers');
  });

  it.each([['PT1']])('strips retired sections and display settings from legacy %s configurations', (projectType) => {
    const legacy = {
      ...validConfig(),
      ...legacyRetiredSections(),
      display_settings: { ...validConfig().display_settings, ...legacyRetiredDisplaySettings() },
    };
    const before = serialize(legacy);
    const normalized = normalizeProjectConfiguration(legacy, projectType);
    RETIRED_CONFIGURATION_KEYS.forEach((key) => {
      expect(normalized).not.toHaveProperty(key);
    });
    expect(normalized.display_settings).toEqual({ inspection_tile_max_columns: 12, custom_flag: true });
    expect(normalized).toEqual(normalizeProjectConfiguration(validConfig(), projectType));
    expect(serialize(legacy)).toBe(before);
  });
});

describe('section normalizers characterization', () => {
  it.each([
    ['display_settings'], ['file_naming_scheme'],
  ])('normalizes %s from empty, valid, and invalid input', (key) => {
    const outputs = [undefined, {}, validConfig(), invalidValuesConfig()]
      .map((config) => normalizeSection(key, config));
    expect(serialize(outputs)).toMatchSnapshot();
  });

  it('drops retired display settings while keeping unknown display keys', () => {
    expect(normalizeSection('display_settings', {
      display_settings: { ...legacyRetiredDisplaySettings(), inspection_tile_max_columns: 3, custom_flag: 'x' },
    })).toEqual({ inspection_tile_max_columns: 3, custom_flag: 'x' });
  });

  it('normalizes inspection tile columns', () => {
    expect([undefined, 'abc', 0, -3, 1, 3.6, '7', 64, 100, Infinity].map(normalizeInspectionTileMaxColumns))
      .toEqual([8, 8, 1, 1, 1, 4, 7, 64, 64, 8]);
  });

  it('normalizes overlay indicators', () => {
    expect(normalizeOverlayIndicator()).toEqual({
      enabled: true,
      field_key: 'overlay',
      values: ['true', 'overlay', 'ov', 'mask', 'heatmap'],
      remove_from_base_filename: true,
    });
    expect(normalizeOverlayIndicator({ enabled: false, field_key: ' ov ', values: [' x ', '', null] })).toEqual({
      enabled: false,
      field_key: 'ov',
      values: ['x'],
      remove_from_base_filename: true,
    });
  });
});

describe('validateConfiguration characterization', () => {
  it('accepts default and valid configurations', () => {
    expect(validateConfiguration(EMPTY_CONFIG)).toEqual([]);
    expect(validateConfiguration(normalizeProjectConfiguration(undefined, 'PT1'))).toEqual([]);
    expect(validateConfiguration(validConfig())).toEqual([]);
    expect(validateConfiguration({ ...validConfig(), calibration: null })).toEqual([]);
  });

  it('reports every error in order', () => {
    expect(validateConfiguration({
      image_modalities: [{ id: 'a', label: '' }, { id: 'A', label: 'Again' }],
      part_views: [{ id: 'top', label: '' }, { id: 'TOP', label: 'x', required_modalities: ['missing'] }],
      defect_types: [{ name: '', color: 'red' }, { name: 'Crack', color: '#ef4444' }, { name: 'crack', color: '#ef4444' }],
      calibration: { pixels_per_mm: -1, unit: 'mm' },
    })).toEqual([
      'Each modality requires both a filename value and label.',
      'Modality filename values must be unique.',
      'Each side requires both a filename value and label.',
      'Side filename values must be unique.',
      'Stored side modality requirements must reference configured modalities.',
      'Each defect type requires a name.',
      'Defect type names must be unique (case-insensitive).',
      'Defect type colors must be valid 6-digit hex values (for example #ef4444).',
      'Project calibration requires positive finite pixel scales and a valid unit.',
    ]);
  });

  it('ignores retired sections such as invalid legacy hotkeys', () => {
    expect(validateConfiguration({ ...validConfig(), ...legacyRetiredSections() })).toEqual([]);
    expect(validateConfiguration({ ...validConfig(), process_settings: {} })).toEqual([]);
  });

  it.each([
    ['bad calibration unit', { calibration: { pixels_per_mm: 10, pixels_per_inch: 254, unit: 'cm' } }],
    ['bad calibration timestamp', { calibration: { pixels_per_mm: 10, pixels_per_inch: 254, unit: 'mm', updated_at: 'never' } }],
    ['array calibration', { calibration: [] }],
    ['inconsistent calibration', { calibration: { pixels_per_mm: 10, pixels_per_inch: 100, unit: 'inches' } }],
    ['blank modality id', { image_modalities: [{ id: '  ', label: 'x' }] }],
    ['empty collections', { image_modalities: [], part_views: [], defect_types: [] }],
  ])('pins messages for %s', (_, overrides) => {
    expect(validateConfiguration({ ...validConfig(), ...overrides })).toMatchSnapshot();
  });
});

describe('advanced calibration validation', () => {
  const rule = (id, key, value, pixelsPerMm = 5) => ({
    id,
    metadata_key: key,
    metadata_value: value,
    pixels_per_mm: pixelsPerMm,
    pixels_per_inch: pixelsPerMm * 25.4,
    unit: 'mm',
  });

  it('accepts rules with or without a simple calibration', () => {
    expect(validateConfiguration({ ...validConfig(), calibration: { rules: [rule('a', 'modality', 'optical')] } }))
      .toEqual([]);
    expect(validateConfiguration({
      ...validConfig(),
      calibration: { ...validConfig().calibration, rules: [rule('a', 'modality', 'optical')] },
    })).toEqual([]);
  });

  it.each([
    ['empty calibration', {}, 'Project calibration requires a simple calibration or at least one advanced calibration.'],
    ['duplicate pair', { rules: [rule('a', 'modality', 'optical'), rule('b', 'MODALITY', ' Optical')] },
      'Advanced calibrations must use unique metadata key/value pairs (case-insensitive).'],
    ['duplicate ids', { rules: [rule('a', 'modality', 'optical'), rule('a', 'modality', 'acoustic')] },
      'Advanced calibration ids must be unique.'],
    ['blank key', { rules: [rule('a', '  ', 'optical')] },
      'Each advanced calibration requires a metadata key, metadata value, unit, and positive pixel scale.'],
    ['bad scale', { rules: [{ ...rule('a', 'modality', 'optical'), pixels_per_inch: 3 }] },
      'Each advanced calibration requires a metadata key, metadata value, unit, and positive pixel scale.'],
    ['non-list rules', { rules: 'x' }, 'Advanced calibration rules must be a list.'],
  ])('rejects %s', (_, calibration, message) => {
    expect(validateConfiguration({ ...validConfig(), calibration })).toContain(message);
  });

  it('normalizes calibration settings', () => {
    expect(normalizeProjectConfiguration({}, 'PT1').calibration_settings)
      .toEqual({ suppress_missing_calibration_warning: false });
    expect(normalizeProjectConfiguration({
      calibration_settings: { suppress_missing_calibration_warning: true },
    }, 'PT1').calibration_settings).toEqual({ suppress_missing_calibration_warning: true });
    expect(normalizeProjectConfiguration({
      calibration_settings: { suppress_missing_calibration_warning: 'yes' },
    }, 'PT1').calibration_settings).toEqual({ suppress_missing_calibration_warning: false });
  });
});
