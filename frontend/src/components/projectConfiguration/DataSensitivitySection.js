import React from 'react';

import DataSensitivityBanner from '../DataSensitivityBanner';
import HexColorField from './HexColorField';
import { useBlurCommittedDraft } from './useBlurCommittedDraft';
import {
  DATA_SENSITIVITY_TEXT_MAX_LENGTH,
  normalizeDataSensitivity,
} from '../../features/dataSensitivity/dataSensitivity';

// Project Configuration > General card controlling the marking banner shown
// at the top and bottom of every project page. `disabled` must not follow the
// editor's saving state: disabling a focused input drops its focus.
export default function DataSensitivitySection({ config, setConfig, disabled = false }) {
  const setting = normalizeDataSensitivity(config.data_sensitivity);
  const update = (patch) => {
    setConfig((previous) => ({
      ...previous,
      data_sensitivity: { ...normalizeDataSensitivity(previous.data_sensitivity), ...patch },
    }));
  };

  // The marking text is edited locally and written to config (which triggers
  // validation and autosave) only when the field loses focus or on Enter.
  // Every Project Configuration text entry uses this same hook.
  const textField = useBlurCommittedDraft(setting.text, (text) => update({ text }));
  const textDraft = textField.draft;

  const textMissing = setting.enabled && !setting.text.trim();
  const previewText = textDraft.trim();

  return (
    <section className="part-detail-panel" aria-label="Data sensitivity">
      <h3>Data Sensitivity</h3>
      <p className="muted">
        When enabled, the marking is shown at the top and bottom of every page of this project.
      </p>
      <label className="config-checkbox-label">
        <input
          type="checkbox"
          aria-label="Enable data sensitivity marking"
          checked={setting.enabled}
          disabled={disabled}
          onChange={(event) => update({ enabled: event.target.checked })}
        />
        Enable data sensitivity marking
      </label>
      <label className="config-field-label" htmlFor="data-sensitivity-text">Sensitivity marking text</label>
      <input
        id="data-sensitivity-text"
        className="config-input"
        type="text"
        maxLength={DATA_SENSITIVITY_TEXT_MAX_LENGTH}
        placeholder="For example: CUI // SENSITIVE"
        disabled={disabled}
        aria-invalid={textMissing}
        aria-describedby={textMissing ? 'data-sensitivity-text-error' : undefined}
        {...textField.inputProps}
      />
      {textMissing && (
        <p id="data-sensitivity-text-error" className="data-sensitivity-error" role="alert">
          Enter the marking text to show.
        </p>
      )}
      <label className="config-field-label" htmlFor="data-sensitivity-color-hex">Banner color</label>
      <HexColorField
        value={setting.color}
        onChange={(color) => update({ color })}
        disabled={disabled}
        pickerLabel="Banner color picker"
        hexId="data-sensitivity-color-hex"
        errorId="data-sensitivity-color-error"
        uppercase
        commitOnBlur
      />
      {previewText && (
        <div className="data-sensitivity-preview" aria-label="Data sensitivity preview">
          <span className="muted">Preview</span>
          <DataSensitivityBanner setting={{ ...setting, text: previewText, enabled: true }} position="preview" />
        </div>
      )}
    </section>
  );
}
