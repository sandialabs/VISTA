import React, { useEffect, useState } from 'react';

import { isValidHexColor } from '../../features/dataSensitivity/dataSensitivity';

const FALLBACK_PICKER_COLOR = '#000000';

const sameColor = (left, right) => (
  typeof left === 'string'
  && typeof right === 'string'
  && left.trim().toLowerCase() === right.trim().toLowerCase()
);

// Native color picker paired with a hex text box (used by Data Sensitivity
// "Banner color" and Defect Types). The hex box keeps partial typing locally;
// only valid #RRGGBB colors are passed to onChange, and an invalid draft is
// replaced by the saved color when the box loses focus.
//
// `showPicker` / `showHex` let a layout place the two halves separately (two
// instances bound to the same value stay in sync through `value`).
//
// `commitOnBlur` holds typed hex values locally and passes a valid one to
// onChange only when the box loses focus or on Enter (like the Data
// Sensitivity marking text); the native picker still applies its color at once.
//
// `uppercase` stores colors as upper case (#FF8800); otherwise picker colors
// are stored lower case and typed colors keep the case the user entered.
export default function HexColorField({
  value,
  onChange,
  disabled = false,
  pickerLabel,
  hexId,
  hexLabel,
  errorId,
  uppercase = false,
  showPicker = true,
  showHex = true,
  commitOnBlur = false,
  className = 'workbench-controls-row',
}) {
  const savedColor = typeof value === 'string' ? value : '';
  const [hexDraft, setHexDraft] = useState(savedColor);
  useEffect(() => {
    setHexDraft((draft) => (
      isValidHexColor(draft) && sameColor(draft, savedColor) ? draft : savedColor
    ));
  }, [savedColor]);

  const formatColor = (color) => {
    const trimmed = color.trim();
    return uppercase ? trimmed.toUpperCase() : trimmed;
  };
  const commitHexDraft = () => {
    if (isValidHexColor(hexDraft) && formatColor(hexDraft) !== savedColor) {
      onChange(formatColor(hexDraft));
    }
  };
  const hexInvalid = !isValidHexColor(hexDraft);
  const pickerValue = isValidHexColor(savedColor)
    ? savedColor.trim().toLowerCase()
    : FALLBACK_PICKER_COLOR;

  const picker = (
    <input
      type="color"
      aria-label={pickerLabel}
      value={pickerValue}
      disabled={disabled}
      onChange={(event) => {
        const nextColor = formatColor(event.target.value);
        setHexDraft(nextColor);
        onChange(nextColor);
      }}
    />
  );

  const hexInput = (
    <input
      id={hexId}
      aria-label={hexLabel}
      className="hex-color-field-text"
      type="text"
      value={hexDraft}
      maxLength={7}
      spellCheck={false}
      autoComplete="off"
      disabled={disabled}
      aria-invalid={hexInvalid}
      aria-describedby={hexInvalid ? errorId : undefined}
      onChange={(event) => {
        const nextValue = event.target.value;
        setHexDraft(nextValue);
        if (!commitOnBlur && isValidHexColor(nextValue)) onChange(formatColor(nextValue));
      }}
      onBlur={() => {
        if (!isValidHexColor(hexDraft)) {
          setHexDraft(savedColor);
          return;
        }
        if (commitOnBlur) commitHexDraft();
      }}
      onKeyDown={commitOnBlur ? (event) => {
        if (event.key === 'Enter') commitHexDraft();
      } : undefined}
    />
  );

  return (
    <>
      <div className={className}>
        {showPicker && picker}
        {showHex && hexInput}
      </div>
      {showHex && hexInvalid && (
        <p id={errorId} className="data-sensitivity-error" role="alert">
          Enter a hex color like #RRGGBB.
        </p>
      )}
    </>
  );
}
