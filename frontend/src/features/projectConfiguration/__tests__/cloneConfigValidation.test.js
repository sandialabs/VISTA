import { getCloneConfigOrThrow } from '../cloneConfigValidation';

const validConfig = () => ({
  image_modalities: [{ id: 'visible', label: 'Visible' }],
  part_views: [{ id: 'top', label: 'Top', required_modalities: ['visible'], source: 'manual' }],
  defect_types: [{ name: 'Crack', color: '#ef4444' }],
  display_settings: {
    inspection_tile_max_columns: 8,
  },
});

const legacyKeys = () => ({
  process_settings: {
    require_disposition_on_submit: false,
    configurable_hotkeys: {
      accept_classification: 'a',
      reject_classification: 'a',
      toggle_shortcut_help: '',
    },
  },
  phase_settings: { manual_phase_selection_enabled: 'yes', manual_phase: 'unknown' },
  project_owner: 'legacy-owner',
  current_user: 'legacy-user',
  ui_sections: { 'project_configuration.general': false },
  serial_number_scheme: { batch_sn_enabled: 'no' },
});

describe('getCloneConfigOrThrow', () => {
  test('returns the config for a valid clone response', () => {
    const config = validConfig();
    expect(getCloneConfigOrThrow({ config })).toBe(config);
  });

  test('accepts a clone payload without process_settings or colormap/grayscale/guide display settings', () => {
    const config = validConfig();
    expect(config).not.toHaveProperty('process_settings');
    expect(config.display_settings).toEqual({ inspection_tile_max_columns: 8 });
    expect(getCloneConfigOrThrow({ config })).toBe(config);
  });

  test('accepts a clone payload with only an empty display_settings object', () => {
    const config = { ...validConfig(), display_settings: {} };
    expect(getCloneConfigOrThrow({ config })).toBe(config);
  });

  test('still validates a clone payload that carries legacy retired keys', () => {
    const config = {
      ...validConfig(),
      ...legacyKeys(),
      display_settings: {
        inspection_tile_max_columns: 8,
        default_colormap: 'plasma',
        anomaly_colormap: 42,
        grayscale_base_image: 'true',
        pt3_3d_guides: { crosshair_transparency_percent: 500 },
      },
    };
    expect(getCloneConfigOrThrow({ config })).toBe(config);

    const broken = { ...config, part_views: [{ id: 'top', label: 'Top', required_modalities: ['missing'] }] };
    expect(() => getCloneConfigOrThrow({ config: broken })).toThrow(/invalid config relational fields/);
  });

  test('throws when display_settings is missing', () => {
    const config = validConfig();
    delete config.display_settings;
    expect(() => getCloneConfigOrThrow({ config })).toThrow(/invalid config payload shape/);
  });

  test('throws when the config payload is missing', () => {
    expect(() => getCloneConfigOrThrow({ copied: true })).toThrow(/missing config payload/);
  });

  test('throws when the top-level shape is invalid', () => {
    expect(() => getCloneConfigOrThrow({ config: {} })).toThrow(/invalid config payload shape/);
  });

  test('throws when collection entries are invalid', () => {
    const config = validConfig();
    config.image_modalities = [null];
    expect(() => getCloneConfigOrThrow({ config })).toThrow(/invalid config payload entries/);
  });

  test('throws when scalar fields are invalid', () => {
    const config = validConfig();
    config.image_modalities = [{ id: 123, label: 'Modality' }];
    expect(() => getCloneConfigOrThrow({ config })).toThrow(/invalid config scalar fields/);
  });

  test('throws when semantic fields are blank', () => {
    const config = validConfig();
    config.image_modalities = [{ id: '   ', label: '   ' }];
    expect(() => getCloneConfigOrThrow({ config })).toThrow(/invalid config semantic fields/);
  });

  test('throws when settings fields are invalid', () => {
    const config = validConfig();
    config.display_settings.inspection_tile_max_columns = '8';
    expect(() => getCloneConfigOrThrow({ config })).toThrow(/invalid config settings fields/);
  });

  test('throws when calibration settings are invalid', () => {
    const config = { ...validConfig(), calibration: { pixels_per_mm: -1, unit: 'mm' } };
    expect(() => getCloneConfigOrThrow({ config })).toThrow(/invalid config settings fields/);
  });

  test('throws when NCR configuration is invalid', () => {
    const config = { ...validConfig(), ncr_configuration: { failure_codes: 'not-a-list' } };
    expect(() => getCloneConfigOrThrow({ config })).toThrow(/invalid config settings fields/);
  });

  test('throws when domain fields are out of range', () => {
    const config = validConfig();
    config.display_settings.inspection_tile_max_columns = 65;
    expect(() => getCloneConfigOrThrow({ config })).toThrow(/invalid config domain fields/);
  });

  test('throws when part view source is unknown', () => {
    const config = validConfig();
    config.part_views[0].source = 'imported';
    expect(() => getCloneConfigOrThrow({ config })).toThrow(/invalid config domain fields/);
  });

  test('throws when relational references are invalid', () => {
    const config = validConfig();
    config.part_views[0].required_modalities = ['missing-modality'];
    expect(() => getCloneConfigOrThrow({ config })).toThrow(/invalid config relational fields/);
  });
});
