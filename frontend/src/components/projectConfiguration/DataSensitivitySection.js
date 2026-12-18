import React, { useEffect, useRef, useState } from 'react';

import DataSensitivityBanner from '../DataSensitivityBanner';
import {
  DATA_SENSITIVITY_TEXT_MAX_LENGTH,
  isValidHexColor,
  normalizeDataSensitivity,
} from '../../features/dataSensitivity/dataSensitivity';

// Project Configuration > General card controlling the marking banner shown
// at the top and bottom of every project page. `disabled` must not follow the
// editor's saving state: disabling a focused input drops its focus.
export default function DataSensitivitySection({ config, setConfig, disabled = false }) {
  const setting = normalizeDataSensitivity(config.data_sensitivity);
  // The marking text is edited locally and written to config (which triggers
  // validation and autosave) only when the field loses focus or on Enter.
  const [textDraft, setTextDraft] = useState(setting.text);
  const textFocusedRef = useRef(false);
  useEffect(() => {
    if (!textFocusedRef.current) setTextDraft(setting.text);
  }, [setting.text]);
  // The hex box keeps partial typing locally; only valid colors reach config.
  const [hexDraft, setHexDraft] = useState(setting.color);
  useEffect(() => {
    setHexDraft((draft) => (
      isValidHexColor(draft) && draft.trim().toUpperCase() === setting.color ? draft : setting.color
    ));
  }, [setting.color]);

  const update = (patch) => {
    setConfig((previous) => ({
      ...previous,
      data_sensitivity: { ...normalizeDataSensitivity(previous.data_sensitivity), ...patch },
    }));
  };

  const commitText = () => {
    if (textDraft !== setting.text) update({ text: textDraft });
  };

  const hexInvalid = !isValidHexColor(hexDraft);
  const textMissing = setting.enabled && !setting.text.trim();
  const previewText = textDraft.trim();

  return (
    <section className="part-detail-panel" aria-label="Data sensitivity">
      <h3>Data Sensitivity</h3>
      <p className="muted">
        When enabled, the marking is shown at the top and bottom of every page of this project.
      </p>
      <label>
        <input
          type="checkbox"
          aria-label="Enable data sensitivity marking"
          checked={setting.enabled}
          disabled={disabled}
          onChange={(event) => update({ enabled: event.target.checked })}
        />
        Enable data sensitivity marking
      </label>
      <label htmlFor="data-sensitivity-text">Sensitivity marking text</label>
      <input
        id="data-sensitivity-text"
        type="text"
        value={textDraft}
        maxLength={DATA_SENSITIVITY_TEXT_MAX_LENGTH}
        placeholder="For example: CUI // SENSITIVE"
        disabled={disabled}
        aria-invalid={textMissing}
        aria-describedby={textMissing ? 'data-sensitivity-text-error' : undefined}
        onFocus={() => { textFocusedRef.current = true; }}
        onChange={(event) => setTextDraft(event.target.value)}
        onBlur={() => {
          textFocusedRef.current = false;
          commitText();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commitText();
        }}
      />
      {textMissing && (
        <p id="data-sensitivity-text-error" className="data-sensitivity-error" role="alert">
          Enter the marking text to show.
        </p>
      )}
      <label htmlFor="data-sensitivity-color-hex">Banner color</label>
      <div className="workbench-controls-row">
        <input
          type="color"
          aria-label="Banner color picker"
          value={setting.color.toLowerCase()}
          disabled={disabled}
          onChange={(event) => {
            const nextColor = event.target.value.toUpperCase();
            setHexDraft(nextColor);
            update({ color: nextColor });
          }}
        />
        <input
          id="data-sensitivity-color-hex"
          type="text"
          value={hexDraft}
          maxLength={7}
          spellCheck={false}
          disabled={disabled}
          aria-invalid={hexInvalid}
          aria-describedby={hexInvalid ? 'data-sensitivity-color-error' : undefined}
          onChange={(event) => {
            const nextValue = event.target.value;
            setHexDraft(nextValue);
            if (isValidHexColor(nextValue)) update({ color: nextValue.trim().toUpperCase() });
          }}
          onBlur={() => {
            if (!isValidHexColor(hexDraft)) setHexDraft(setting.color);
          }}
        />
      </div>
      {hexInvalid && (
        <p id="data-sensitivity-color-error" className="data-sensitivity-error" role="alert">
          Enter a hex color like #RRGGBB.
        </p>
      )}
      {previewText && (
        <div className="data-sensitivity-preview" aria-label="Data sensitivity preview">
          <span className="muted">Preview</span>
          <DataSensitivityBanner setting={{ ...setting, text: previewText, enabled: true }} position="preview" />
        </div>
      )}
    </section>
  );
}
