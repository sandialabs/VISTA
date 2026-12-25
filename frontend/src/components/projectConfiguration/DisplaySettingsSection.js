import React from 'react';
import {
  INSPECTION_TILE_MAX_COLUMNS_MAX,
  INSPECTION_TILE_MAX_COLUMNS_MIN,
  normalizeConfigurationSection,
  normalizeInspectionTileMaxColumns,
} from '../../features/projectConfiguration/configurationSchema';
import { useBlurCommittedDraft } from './useBlurCommittedDraft';

// The value is typed freely and saved when the field loses focus or on Enter,
// like the Data Sensitivity marking text. Out-of-range values are clamped to
// the allowed range then; an empty or non-numeric entry restores the saved value.
function normalizeTileColumnsDraft(draft) {
  const text = String(draft).trim();
  if (text === '' || !Number.isFinite(Number(text))) return null;
  return { value: normalizeInspectionTileMaxColumns(text) };
}

export default function DisplaySettingsSection({ config, setConfig, readOnly = false }) {
  const storedValue = normalizeInspectionTileMaxColumns(config.display_settings?.inspection_tile_max_columns);
  const columnsField = useBlurCommittedDraft(
    storedValue,
    (nextValue) => {
      setConfig((previous) => ({
        ...previous,
        display_settings: {
          ...normalizeConfigurationSection('display_settings', previous),
          inspection_tile_max_columns: nextValue,
        },
      }));
    },
    { normalize: normalizeTileColumnsDraft },
  );

  return (
    <section className="part-detail-panel" aria-label="Display settings">
      <h3>Display Settings</h3>
      <div className="workbench-controls-row">
        <label htmlFor="inspection-tile-max-columns">Maximum inspection images per row</label>
        <input
          id="inspection-tile-max-columns"
          className="config-input config-input-number"
          aria-label="Maximum inspection images per row"
          type="number"
          inputMode="numeric"
          min={INSPECTION_TILE_MAX_COLUMNS_MIN}
          max={INSPECTION_TILE_MAX_COLUMNS_MAX}
          step="1"
          disabled={readOnly}
          {...columnsField.inputProps}
        />
        <span className="muted">Sets the upper limit for the Inspection tile size slider.</span>
      </div>
    </section>
  );
}
