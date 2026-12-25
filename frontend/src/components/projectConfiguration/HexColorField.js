import React, { useEffect, useState } from 'react';

import { isValidHexColor } from '../../features/dataSensitivity/dataSensitivity';
import { useBlurCommittedDraft } from './useBlurCommittedDraft';

const FALLBACK_PICKER_COLOR = '#000000';

const sameColor = (left, right) => (
  typeof left === 'string'
  && typeof right === 'string'
  && left.trim().toLowerCase() === right.trim().toLowerCase()
);

// Native color picker paired with a hex text box (used by Data Sensitivity
// "Banner color" and Defect Types). The picker applies its color at once.
//
// `commitOnBlur`: the hex box is a Project Configuration text entry and saves
// like the others (useBlurCommittedDraft): typing stays local and a valid
// #RRGGBB is passed to onChange on blur, Enter, or unmount. An invalid draft
// is never saved; it is replaced by the saved color when the box loses focus.
// Without it, each valid value is passed on as it is typed.
//
// `showPicker` / `showHex` let a layout place the two halves separately (two
// instances bound to the same value stay in sync through `value`).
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
  const formatColor = (color) => {
    const trimmed = color.trim();
    return uppercase ? trimmed.toUpperCase() : trimmed;
  };

  // Live mode: the draft keeps partial typing; valid values go out at once.
  const [liveDraft, setLiveDraft] = useState(savedColor);
  useEffect(() => {
    if (commitOnBlur) return;
    setLiveDraft((draft) => (
      isValidHexColor(draft) && sameColor(draft, savedColor) ? draft : savedColor
    ));
  }, [commitOnBlur, savedColor]);

  // Blur mode.
  const blurField = useBlurCommittedDraft(savedColor, onChange, {
    normalize: (draft) => (isValidHexColor(draft) ? { value: formatColor(draft) } : null),
    isEqual: (next, stored) => next === stored,
  });

  const hexDraft = commitOnBlur ? blurField.draft : liveDraft;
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
        if (commitOnBlur) blurField.setDraft(nextColor);
        else setLiveDraft(nextColor);
        onChange(nextColor);
      }}
    />
  );

  const liveProps = {
    value: liveDraft,
    onChange: (event) => {
      const nextValue = event.target.value;
      setLiveDraft(nextValue);
      if (isValidHexColor(nextValue)) onChange(formatColor(nextValue));
    },
    onBlur: () => {
      if (!isValidHexColor(liveDraft)) setLiveDraft(savedColor);
    },
  };

  const hexInput = (
    <input
      id={hexId}
      aria-label={hexLabel}
      className="config-input hex-color-field-text"
      type="text"
      maxLength={7}
      spellCheck={false}
      autoComplete="off"
      disabled={disabled}
      aria-invalid={hexInvalid}
      aria-describedby={hexInvalid ? errorId : undefined}
      {...(commitOnBlur ? blurField.inputProps : liveProps)}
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
