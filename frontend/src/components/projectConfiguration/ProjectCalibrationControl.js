import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  CALIBRATION_MAX_PIXELS_PER_MM,
  CALIBRATION_MIN_PIXELS_PER_MM,
  MM_PER_INCH,
  areCalibrationScalesConsistent,
  formatCalibrationScale,
  getCalibrationRules,
  getImageMetadata,
  getMatchingCalibrationRules,
  isValidProjectCalibration,
} from '../../utils/calibration';
import AdvancedCalibrationControl from './AdvancedCalibrationControl';

const SIMPLE_CALIBRATION_FIELDS = ['pixels_per_mm', 'pixels_per_inch', 'unit', 'updated_at'];

const getRules = (calibration) => (Array.isArray(calibration?.rules) ? calibration.rules : []);

/** Returns `calibration` without the simple fields, or null without rules. */
function withoutSimpleCalibration(calibration) {
  const rules = getRules(calibration);
  if (rules.length === 0) return null;
  const next = { ...calibration };
  SIMPLE_CALIBRATION_FIELDS.forEach((field) => delete next[field]);
  return next;
}

export default function ProjectCalibrationControl({
  calibration,
  calibrationSettings,
  disabled,
  // Text and unit fields stay enabled during a save: disabling a focused
  // field drops its focus while the user is still editing.
  scaleInputDisabled = disabled,
  onChange,
  onSettingsChange,
  onValidityChange,
  conflicts = [],
  images = [],
}) {
  const idPrefix = useId();
  const simpleCalibrationIsSet = isValidProjectCalibration(calibration)
    && ['mm', 'inches'].includes(calibration?.unit);
  const rules = getRules(calibration);
  const activeRuleCount = getCalibrationRules(calibration).length;
  const persistedUnit = calibration?.unit === 'inches' ? 'inches' : 'mm';
  const [unit, setUnit] = useState(persistedUnit);
  const [scaleTouched, setScaleTouched] = useState(false);
  const [draftScale, setDraftScale] = useState(() => (
    simpleCalibrationIsSet
      ? formatCalibrationScale(
        persistedUnit === 'inches' ? calibration.pixels_per_inch : calibration.pixels_per_mm,
      )
      : ''
  ));
  const calibrationIsNull = calibration == null;

  // Saving is blocked while either the global scale or an advanced scale
  // holds an invalid, unsaved number.
  const simpleValidRef = useRef(true);
  const advancedValidRef = useRef(true);
  const onValidityChangeRef = useRef(onValidityChange);
  onValidityChangeRef.current = onValidityChange;
  const reportValidity = useCallback(() => {
    onValidityChangeRef.current(simpleValidRef.current && advancedValidRef.current);
  }, []);
  const setSimpleValid = useCallback((valid) => {
    simpleValidRef.current = valid;
    reportValidity();
  }, [reportValidity]);
  const setAdvancedValid = useCallback((valid) => {
    advancedValidRef.current = valid;
    reportValidity();
  }, [reportValidity]);

  useEffect(() => {
    // Only the simple calibration fields reset the simple draft; editing an
    // advanced calibration must not discard a draft simple scale.
    const hasSimple = isValidProjectCalibration(calibration);
    // With no simple calibration, keep the unit the user chose so clearing
    // the scale does not flip the dropdown back to millimeters.
    const nextUnit = hasSimple
      ? (calibration?.unit === 'inches' ? 'inches' : 'mm')
      : null;
    if (nextUnit) setUnit(nextUnit);
    setDraftScale(hasSimple
      ? formatCalibrationScale(
        nextUnit === 'inches' ? calibration.pixels_per_inch : calibration.pixels_per_mm,
      )
      : '');
    setScaleTouched(false);
    setSimpleValid(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    calibrationIsNull,
    calibration?.pixels_per_inch,
    calibration?.pixels_per_mm,
    calibration?.unit,
    setSimpleValid,
  ]);

  // Typing only updates the local draft and its validity. The scale is applied
  // to the configuration (which triggers autosave) once the user finishes
  // editing: on blur, on Enter, or when the control unmounts. Applying it on
  // every keystroke autosaved mid-typing and took focus away from the field.
  const evaluateScaleDraft = (nextDraft) => {
    if (String(nextDraft).trim() === '') return { blank: true, valid: true };
    const pixelsPerSelectedUnit = Number(nextDraft);
    const selectedScaleIsValid = nextDraft !== ''
      && Number.isFinite(pixelsPerSelectedUnit)
      && pixelsPerSelectedUnit > 0;
    const pixelsPerMm = unit === 'mm'
      ? pixelsPerSelectedUnit
      : pixelsPerSelectedUnit / MM_PER_INCH;
    const pixelsPerInch = pixelsPerMm * MM_PER_INCH;
    const valid = selectedScaleIsValid
      && areCalibrationScalesConsistent(pixelsPerMm, pixelsPerInch)
      && pixelsPerMm >= CALIBRATION_MIN_PIXELS_PER_MM
      && pixelsPerMm <= CALIBRATION_MAX_PIXELS_PER_MM;
    return { blank: false, valid, pixelsPerMm, pixelsPerInch };
  };

  const updateScaleDraft = (nextDraft) => {
    setDraftScale(nextDraft);
    setScaleTouched(true);
    setSimpleValid(evaluateScaleDraft(nextDraft).valid);
  };

  const commitScale = () => {
    if (!scaleTouched) return;
    const { blank, valid, pixelsPerMm, pixelsPerInch } = evaluateScaleDraft(draftScale);
    if (blank) {
      // A blank scale means "no simple calibration": images that match no
      // advanced calibration are measured in pixels. This is always valid.
      if (simpleCalibrationIsSet) onChange(withoutSimpleCalibration(calibration));
      return;
    }
    if (!valid) return;
    const persistedPixelsPerMm = simpleCalibrationIsSet ? Number(calibration.pixels_per_mm) : null;
    const persistedScale = simpleCalibrationIsSet
      ? formatCalibrationScale(unit === 'inches' ? calibration.pixels_per_inch : calibration.pixels_per_mm)
      : null;
    // Leaving the field without changing the value must not trigger a save.
    if (
      simpleCalibrationIsSet
      && calibration.unit === unit
      && (persistedPixelsPerMm === pixelsPerMm || persistedScale === formatCalibrationScale(draftScale))
    ) {
      return;
    }
    onChange({
      ...(calibration || {}),
      pixels_per_mm: pixelsPerMm,
      pixels_per_inch: pixelsPerInch,
      unit,
      updated_at: new Date().toISOString(),
    });
  };

  // Apply an unfinished draft if the control unmounts (for example when the
  // subtab changes without the field losing focus first).
  const commitScaleRef = useRef(commitScale);
  commitScaleRef.current = commitScale;
  useEffect(() => () => commitScaleRef.current(), []);

  const updateUnit = (nextUnit) => {
    setUnit(nextUnit);
    setScaleTouched(false);
    setSimpleValid(true);
    if (!simpleCalibrationIsSet) {
      setDraftScale('');
      return;
    }
    setDraftScale(formatCalibrationScale(
      nextUnit === 'inches' ? calibration.pixels_per_inch : calibration.pixels_per_mm,
    ));
    onChange({
      ...calibration,
      unit: nextUnit,
      updated_at: new Date().toISOString(),
    });
  };

  const updateRules = (nextRules) => {
    const base = calibration && typeof calibration === 'object' ? calibration : {};
    if (nextRules.length === 0) {
      if (!isValidProjectCalibration(base)) {
        onChange(null);
        return;
      }
      const next = { ...base };
      delete next.rules;
      onChange(next);
      return;
    }
    onChange({ ...base, rules: nextRules });
  };

  const draftPixelsPerSelectedUnit = Number(draftScale);
  const draftPixelsPerMm = unit === 'mm'
    ? draftPixelsPerSelectedUnit
    : draftPixelsPerSelectedUnit / MM_PER_INCH;
  const scaleIsInvalid = scaleTouched && String(draftScale).trim() !== '' && (
    !areCalibrationScalesConsistent(
      draftPixelsPerMm,
      draftPixelsPerMm * MM_PER_INCH,
    )
    || draftPixelsPerMm < CALIBRATION_MIN_PIXELS_PER_MM
    || draftPixelsPerMm > CALIBRATION_MAX_PIXELS_PER_MM
  );
  const inputLabel = unit === 'inches' ? 'Pixels per inch' : 'Pixels per millimeter';
  const scaleDescriptionId = 'project-calibration-scale-description';
  const validationMessageId = 'project-calibration-scale-error';
  const advancedRegionId = `${idPrefix}-advanced-calibration-region`;
  const suppressWarning = calibrationSettings?.suppress_missing_calibration_warning === true;
  const statusLabel = simpleCalibrationIsSet
    ? 'CALIBRATED'
    : activeRuleCount > 0 ? 'ADVANCED ONLY' : 'NOT SET';
  const unitSymbol = unit === 'inches' ? 'in' : 'mm';
  const projectScaleText = simpleCalibrationIsSet
    ? `${formatCalibrationScale(unit === 'inches' ? calibration.pixels_per_inch : calibration.pixels_per_mm)} px/${unitSymbol}`
    : 'Not set';
  const matchedImageIds = new Set();
  const calibrationForMatching = { rules };
  images.forEach((image) => {
    if (!image || image.deleted_at) return;
    if (getMatchingCalibrationRules(calibrationForMatching, getImageMetadata(image)).length > 0) {
      matchedImageIds.add(String(image.id));
    }
  });
  const activeImageCount = images.filter((image) => image && !image.deleted_at).length;
  const fallbackImageCount = Math.max(0, activeImageCount - matchedImageIds.size);

  return (
    <section
      className="project-calibration-card project-calibration-workspace"
      aria-labelledby="project-calibration-heading"
    >
      <header className="project-calibration-hero">
        <div className="project-calibration-heading">
          <div>
            <span>METROLOGY · IMAGE SCALE</span>
            <h3 id="project-calibration-heading">Project Calibration</h3>
          </div>
          <strong className={simpleCalibrationIsSet || activeRuleCount > 0 ? 'is-set' : ''}>
            {statusLabel}
          </strong>
        </div>
        <p>
          Calibration turns pixel measurements in the Inspection tab into millimeters or inches.
          Set a global calibration setting for the whole project, and add advanced calibrations
          for sets of images that need a different calibration setting, such as optical and
          acoustic images.
        </p>
        <dl className="project-calibration-stats" aria-label="Calibration summary">
          <div>
            <dt>Global calibration setting</dt>
            <dd>{projectScaleText}</dd>
          </div>
          <div>
            <dt>Advanced calibrations</dt>
            <dd>{rules.length}</dd>
          </div>
          <div>
            <dt>Images with an advanced calibration</dt>
            <dd>{matchedImageIds.size}{activeImageCount > 0 ? ` of ${activeImageCount}` : ''}</dd>
          </div>
          <div>
            <dt>Images using the global calibration setting</dt>
            <dd>{simpleCalibrationIsSet ? fallbackImageCount : `${fallbackImageCount} (in px)`}</dd>
          </div>
          <div className={conflicts.length > 0 ? 'is-conflict' : ''}>
            <dt>Conflicts</dt>
            <dd>{conflicts.length}</dd>
          </div>
        </dl>
      </header>

      <div className="project-calibration-columns">
        <section className="project-calibration-panel" aria-labelledby={`${idPrefix}-simple-heading`}>
          <h4 id={`${idPrefix}-simple-heading`}>Global Project Calibration</h4>
          <p className="project-calibration-panel-help">
            The calibration setting used for every image that matches no advanced calibration.
            Leave it blank to use only advanced calibrations.
          </p>
          <div className="project-calibration-controls">
            <label htmlFor="project-calibration-unit">Calibration unit</label>
            <select
              id="project-calibration-unit"
              className="config-input"
              aria-label="Project calibration unit"
              value={unit}
              disabled={scaleInputDisabled}
              onChange={(event) => updateUnit(event.target.value)}
            >
              <option value="mm">Millimeters (mm)</option>
              <option value="inches">Inches (in)</option>
            </select>

            <label htmlFor="project-calibration-scale">{inputLabel}</label>
            <div className="project-calibration-scale-field">
              <input
                id="project-calibration-scale"
                className="config-input"
                aria-label={inputLabel}
                aria-describedby={`${scaleDescriptionId}${scaleIsInvalid ? ` ${validationMessageId}` : ''}`}
                aria-invalid={scaleIsInvalid}
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                placeholder={unit === 'inches' ? 'e.g. 254' : 'e.g. 10'}
                value={draftScale}
                disabled={scaleInputDisabled}
                onChange={(event) => updateScaleDraft(event.target.value)}
                onBlur={commitScale}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') commitScale();
                }}
              />
              <span>px/{unitSymbol}</span>
            </div>
          </div>
          <small id={scaleDescriptionId}>
            Enter a positive scale, or leave it blank to use only advanced calibrations. VISTA stores
            the equivalent millimeter and inch values.
          </small>
          {scaleIsInvalid && (
            <div id={validationMessageId} className="project-calibration-error" role="alert">
              Calibration must be a positive finite number.
            </div>
          )}
          <div className="project-calibration-footer">
            <output aria-live="polite">
              {simpleCalibrationIsSet
                ? `1 ${unitSymbol} = ${formatCalibrationScale(
                  unit === 'inches' ? calibration.pixels_per_inch : calibration.pixels_per_mm,
                )} px`
                : 'Images without a calibration show measurements in pixels.'}
            </output>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={disabled || !simpleCalibrationIsSet}
              onClick={() => {
                setScaleTouched(false);
                setSimpleValid(true);
                onChange(withoutSimpleCalibration(calibration));
              }}
            >
              Clear Calibration
            </button>
          </div>

          <label className="project-calibration-warning-toggle">
            <input
              type="checkbox"
              checked={suppressWarning}
              disabled={disabled}
              onChange={(event) => onSettingsChange?.({
                ...(calibrationSettings || {}),
                suppress_missing_calibration_warning: event.target.checked,
              })}
            />
            <span>
              Disable the missing-calibration warning
              <small>
                Hide the &ldquo;No calibration&rdquo; and &ldquo;Calibration conflict&rdquo; banners on
                images in the Inspection tab. Measurements on those images are still shown in pixels.
              </small>
            </span>
          </label>
        </section>

        <aside className="project-calibration-panel project-calibration-guide" aria-labelledby={`${idPrefix}-guide-heading`}>
          <h4 id={`${idPrefix}-guide-heading`}>How calibration works</h4>
          <ol className="project-calibration-steps">
            <li>
              <strong>No Calibration: Pixels</strong>
              <span>
                Without a calibration, measurements are in pixels. Measurements stay as pixels when there is no calibration
                setting for it, or when it matches more than one advanced calibration.
              </span>
            </li>
            <li>
              <strong>Global Project Calibration</strong>
              <span>
                When set, this calibration setting applies to every image that is not covered by an advanced
                calibration.
              </span>
            </li>
            <li>
              <strong>Advanced calibration</strong>
              <span>
                An image whose metadata matches one advanced calibration (for example
                {' '}<code>modality</code> = <code>acoustic</code>) uses that calibration setting
                instead of the Global Project Calibration.
              </span>
            </li>
          </ol>
          <p className="project-calibration-panel-help">
            Each step overrides the one before it. Changing a calibration setting updates the saved
            millimeter values of existing 2D measurements.
          </p>
        </aside>
      </div>

      <section
        className="project-calibration-panel project-calibration-advanced"
        aria-labelledby={`${idPrefix}-advanced-heading`}
      >
        <div className="project-calibration-advanced-header">
          <h4 id={`${idPrefix}-advanced-heading`}>
            Advanced Calibration
            {rules.length > 0 && (
              <span className="project-calibration-advanced-count">
                {rules.length} {rules.length === 1 ? 'calibration' : 'calibrations'}
              </span>
            )}
            {conflicts.length > 0 && (
              <span className="project-calibration-advanced-conflict-badge">CONFLICT</span>
            )}
          </h4>
        </div>
        <AdvancedCalibrationControl
          id={advancedRegionId}
          rules={rules}
          disabled={disabled}
          inputDisabled={scaleInputDisabled}
          onChange={updateRules}
          onValidityChange={setAdvancedValid}
          conflicts={conflicts}
          images={images}
        />
      </section>
    </section>
  );
}
