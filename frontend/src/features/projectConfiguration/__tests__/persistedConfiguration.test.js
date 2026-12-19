import { RETIRED_CONFIGURATION_KEYS } from '../configurationSchema';
import { toPersistedConfiguration } from '../persistedConfiguration';

describe('toPersistedConfiguration', () => {
  test('strips every retired configuration key without mutating the input', () => {
    const config = {
      defect_types: [],
      display_settings: { inspection_tile_max_columns: 6 },
      file_naming_scheme: { use_filename_convention: true },
      process_settings: { configurable_hotkeys: { accept_classification: 'a' } },
      phase_settings: { manual_phase_selection_enabled: true, manual_phase: 'reporting' },
      project_owner: 'owner',
      current_user: 'user',
      ui_sections: { 'project_configuration.general': false },
      serial_number_scheme: { batch_sn_enabled: true },
      metadata_parsers: { nsipro: { parser_id: 'default' } },
    };
    const before = JSON.parse(JSON.stringify(config));

    const persisted = toPersistedConfiguration(config);

    expect(persisted).toEqual({
      defect_types: [],
      display_settings: { inspection_tile_max_columns: 6 },
      file_naming_scheme: { use_filename_convention: true },
    });
    RETIRED_CONFIGURATION_KEYS.forEach((key) => {
      expect(persisted).not.toHaveProperty(key);
    });
    expect(config).toEqual(before);
  });

  test('covers exactly the retired top-level sections', () => {
    expect([...RETIRED_CONFIGURATION_KEYS].sort()).toEqual([
      'current_user',
      'metadata_parsers',
      'phase_settings',
      'process_settings',
      'project_owner',
      'serial_number_scheme',
      'ui_sections',
    ]);
  });

  test('returns an equivalent copy for configs without retired keys', () => {
    const config = { defect_types: [], file_naming_scheme: { delimiter: '_' } };
    const persisted = toPersistedConfiguration(config);
    expect(persisted).toEqual(config);
    expect(persisted).not.toBe(config);
  });

  test('passes through non-object values unchanged', () => {
    expect(toPersistedConfiguration(null)).toBeNull();
    expect(toPersistedConfiguration(undefined)).toBeUndefined();
    const list = [1, 2];
    expect(toPersistedConfiguration(list)).toBe(list);
  });
});
