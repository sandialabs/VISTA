import React, { useEffect, useId, useState } from 'react';
import {
  CALIBRATION_MAX_PIXELS_PER_MM,
  CALIBRATION_MIN_PIXELS_PER_MM,
  MM_PER_INCH,
  areCalibrationScalesConsistent,
  formatCalibrationScale,
  getCalibrationRules,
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
  const [advancedExpanded, setAdvancedExpanded] = useState(() => rules.length > 0);
  const calibrationIsNull = calibration == null;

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
    onValidityChange(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    calibrationIsNull,
    calibration?.pixels_per_inch,
    calibration?.pixels_per_mm,
    calibration?.unit,
    onValidityChange,
  ]);

  useEffect(() => {
    if (conflicts.length > 0) setAdvancedExpanded(true);
  }, [conflicts.length]);

  const updateScale = (nextDraft) => {
    setDraftScale(nextDraft);
    setScaleTouched(true);
    if (String(nextDraft).trim() === '') {
      // A blank scale means "no simple calibration": images that match no
      // advanced calibration are measured in pixels. This is always valid.
      onValidityChange(true);
      if (simpleCalibrationIsSet) onChange(withoutSimpleCalibration(calibration));
      return;
    }
    const pixelsPerSelectedUnit = Number(nextDraft);
    const selectedScaleIsValid = nextDraft !== ''
      && Number.isFinite(pixelsPerSelectedUnit)
      && pixelsPerSelectedUnit > 0;
    const pixelsPerMm = unit === 'mm'
      ? pixelsPerSelectedUnit
      : pixelsPerSelectedUnit / MM_PER_INCH;
    const pixelsPerInch = pixelsPerMm * MM_PER_INCH;
    const nextScaleIsValid = selectedScaleIsValid
      && areCalibrationScalesConsistent(pixelsPerMm, pixelsPerInch)
      && pixelsPerMm >= CALIBRATION_MIN_PIXELS_PER_MM
      && pixelsPerMm <= CALIBRATION_MAX_PIXELS_PER_MM;
    onValidityChange(nextScaleIsValid);
    if (!nextScaleIsValid) return;
    onChange({
      ...(calibration || {}),
      pixels_per_mm: pixelsPerMm,
      pixels_per_inch: pixelsPerInch,
      unit,
      updated_at: new Date().toISOString(),
    });
  };

  const updateUnit = (nextUnit) => {
    setUnit(nextUnit);
    setScaleTouched(false);
    onValidityChange(true);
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

  return (
    <section
      className={`part-detail-panel project-calibration-card${advancedExpanded ? ' is-advanced-expanded' : ''}`}
      aria-labelledby="project-calibration-heading"
    >
      <div className="project-calibration-heading">
        <div>
          <span>METROLOGY · PROJECT DEFAULT</span>
          <h3 id="project-calibration-heading">Project Calibration</h3>
        </div>
        <strong className={simpleCalibrationIsSet || activeRuleCount > 0 ? 'is-set' : ''}>
          {statusLabel}
        </strong>
      </div>
      <p>
        Set the image scale used for measurements in every image of this project. Images that match
        an advanced calibration use that calibration instead.
      </p>
      <div className="project-calibration-controls">
        <label htmlFor="project-calibration-unit">Calibration unit</label>
        <select
          id="project-calibration-unit"
          aria-label="Project calibration unit"
          value={unit}
          disabled={disabled}
          onChange={(event) => updateUnit(event.target.value)}
        >
          <option value="mm">Millimeters (mm)</option>
          <option value="inches">Inches (in)</option>
        </select>

        <label htmlFor="project-calibration-scale">{inputLabel}</label>
        <div className="project-calibration-scale-field">
          <input
            id="project-calibration-scale"
            aria-label={inputLabel}
            aria-describedby={`${scaleDescriptionId}${scaleIsInvalid ? ` ${validationMessageId}` : ''}`}
            aria-invalid={scaleIsInvalid}
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            placeholder={unit === 'inches' ? 'e.g. 254' : 'e.g. 10'}
            value={draftScale}
            disabled={disabled}
            onChange={(event) => updateScale(event.target.value)}
          />
          <span>px/{unit === 'inches' ? 'in' : 'mm'}</span>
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
            ? `1 ${unit === 'inches' ? 'in' : 'mm'} = ${formatCalibrationScale(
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
            onValidityChange(true);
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

      <div className="project-calibration-advanced">
        <button
          type="button"
          className="project-calibration-advanced-toggle"
          aria-expanded={advancedExpanded}
          aria-controls={advancedRegionId}
          onClick={() => setAdvancedExpanded((expanded) => !expanded)}
        >
          <span aria-hidden="true" className="project-calibration-advanced-chevron">
            {advancedExpanded ? '▾' : '▸'}
          </span>
          Advanced Calibration
          {rules.length > 0 && (
            <span className="project-calibration-advanced-count">
              {rules.length} {rules.length === 1 ? 'calibration' : 'calibrations'}
            </span>
          )}
          {conflicts.length > 0 && (
            <span className="project-calibration-advanced-conflict-badge">CONFLICT</span>
          )}
        </button>
        {advancedExpanded && (
          <AdvancedCalibrationControl
            id={advancedRegionId}
            rules={rules}
            disabled={disabled}
            onChange={updateRules}
            conflicts={conflicts}
            images={images}
          />
        )}
      </div>
    </section>
  );
}
