import React, { useMemo, useState } from 'react';
import {
  CALIBRATION_MAX_PIXELS_PER_MM,
  CALIBRATION_MIN_PIXELS_PER_MM,
  CALIBRATION_RULES_MAX_ENTRIES,
  MM_PER_INCH,
  areCalibrationScalesConsistent,
  createCalibrationRuleId,
  formatCalibrationScale,
  getDuplicateCalibrationRuleIds,
  getImageMetadata,
  getMatchingCalibrationRules,
  normalizeCalibrationMatchText,
} from '../../utils/calibration';
import { isUserMetadataKey } from '../../utils/metadataKeys';

const MAX_OPTIONS = 500;
const MAX_LISTED_CONFLICT_FILES = 5;

const isScalar = (value) => (
  (typeof value === 'string' && value.trim() !== '')
  || (typeof value === 'number' && Number.isFinite(value))
  || typeof value === 'boolean'
);

function addOption(map, value) {
  if (map.size >= MAX_OPTIONS) return;
  const text = String(value).trim();
  const normalized = normalizeCalibrationMatchText(text);
  if (normalized !== null && !map.has(normalized)) map.set(normalized, text);
}

const sortText = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/**
 * Every metadata key on the project's images, and every value seen for each
 * key. Keys and values come only from image metadata.
 */
export function buildMetadataOptions(images) {
  const keys = new Map();
  const valuesByKey = new Map();
  (images || []).forEach((image) => {
    if (!image || image.deleted_at) return;
    Object.entries(getImageMetadata(image)).forEach(([key, value]) => {
      if (!isUserMetadataKey(key) || !isScalar(value)) return;
      addOption(keys, key);
      const normalizedKey = normalizeCalibrationMatchText(key);
      if (!valuesByKey.has(normalizedKey)) valuesByKey.set(normalizedKey, new Map());
      addOption(valuesByKey.get(normalizedKey), value);
    });
  });
  return {
    keys: [...keys.values()].sort(sortText),
    valuesFor: (key) => {
      const values = valuesByKey.get(normalizeCalibrationMatchText(key));
      return values ? [...values.values()].sort(sortText) : [];
    },
  };
}

// A stored key/value that no current image has (for example after metadata
// was edited) stays selectable so the saved rule is shown faithfully.
function withCurrent(options, current) {
  const text = String(current || '').trim();
  if (!text) return options;
  const normalized = normalizeCalibrationMatchText(text);
  return options.some((option) => normalizeCalibrationMatchText(option) === normalized)
    ? options
    : [text, ...options];
}

function selectedOption(options, current) {
  const normalized = normalizeCalibrationMatchText(current);
  if (normalized === null) return '';
  return options.find((option) => normalizeCalibrationMatchText(option) === normalized) || '';
}

function scaleForUnit(rule, unit) {
  const value = unit === 'inches' ? rule?.pixels_per_inch : rule?.pixels_per_mm;
  return formatCalibrationScale(value);
}

function parseScale(draft, unit) {
  const pixelsPerSelectedUnit = Number(draft);
  if (draft === '' || !Number.isFinite(pixelsPerSelectedUnit) || pixelsPerSelectedUnit <= 0) return null;
  const pixelsPerMm = unit === 'inches' ? pixelsPerSelectedUnit / MM_PER_INCH : pixelsPerSelectedUnit;
  const pixelsPerInch = pixelsPerMm * MM_PER_INCH;
  if (!areCalibrationScalesConsistent(pixelsPerMm, pixelsPerInch)) return null;
  if (pixelsPerMm < CALIBRATION_MIN_PIXELS_PER_MM || pixelsPerMm > CALIBRATION_MAX_PIXELS_PER_MM) return null;
  return { pixels_per_mm: pixelsPerMm, pixels_per_inch: pixelsPerInch };
}

export default function AdvancedCalibrationControl({
  id,
  rules = [],
  disabled,
  onChange,
  conflicts = [],
  images = [],
}) {
  // Per-row scale drafts keep partially typed or invalid input visible while
  // the stored rule carries no scale (which blocks autosave until fixed).
  const [scaleDrafts, setScaleDrafts] = useState({});
  const metadataOptions = useMemo(() => buildMetadataOptions(images), [images]);
  const duplicateRuleIds = useMemo(() => getDuplicateCalibrationRuleIds(rules), [rules]);
  const conflictRuleIds = useMemo(
    () => new Set(conflicts.flatMap((conflict) => conflict.ruleIds || [])),
    [conflicts],
  );
  const matchCounts = useMemo(() => {
    const counts = new Map();
    const calibration = { rules };
    (images || []).forEach((image) => {
      getMatchingCalibrationRules(calibration, getImageMetadata(image)).forEach((rule) => {
        counts.set(String(rule.id), (counts.get(String(rule.id)) || 0) + 1);
      });
    });
    return counts;
  }, [images, rules]);

  const updateRule = (ruleId, patch) => {
    onChange(rules.map((rule) => (String(rule.id) === String(ruleId)
      ? { ...rule, ...patch, updated_at: new Date().toISOString() }
      : rule)));
  };

  const addRule = () => {
    if (rules.length >= CALIBRATION_RULES_MAX_ENTRIES) return;
    onChange([
      ...rules,
      {
        id: createCalibrationRuleId(),
        metadata_key: '',
        metadata_value: '',
        unit: 'mm',
        pixels_per_mm: null,
        pixels_per_inch: null,
        updated_at: new Date().toISOString(),
      },
    ]);
  };

  const removeRule = (ruleId) => {
    setScaleDrafts((drafts) => {
      const next = { ...drafts };
      delete next[ruleId];
      return next;
    });
    onChange(rules.filter((rule) => String(rule.id) !== String(ruleId)));
  };

  const updateScale = (rule, draft) => {
    setScaleDrafts((drafts) => ({ ...drafts, [rule.id]: draft }));
    const unit = rule.unit === 'inches' ? 'inches' : 'mm';
    const scale = parseScale(draft, unit);
    updateRule(rule.id, scale || { pixels_per_mm: null, pixels_per_inch: null });
  };

  const updateUnit = (rule, unit) => {
    setScaleDrafts((drafts) => {
      const next = { ...drafts };
      delete next[rule.id];
      return next;
    });
    updateRule(rule.id, { unit });
  };

  const conflictCount = conflicts.length;
  const listedConflictFiles = conflicts.slice(0, MAX_LISTED_CONFLICT_FILES).map((c) => c.filename);

  return (
    <div id={id} className="project-calibration-advanced-body" role="region" aria-label="Advanced calibration">
      <p className="project-calibration-advanced-help">
        Add a calibration for the images whose metadata key has a chosen value, for example
        {' '}<code>modality</code> = <code>optical</code>. Each image may match at most one
        advanced calibration; images that match none use the Global Project Calibration.
      </p>

      {conflictCount > 0 && (
        <div className="project-calibration-conflict" role="alert">
          <strong>
            {conflictCount} {conflictCount === 1 ? 'image matches' : 'images match'} more than one
            calibration.
          </strong>
          {' '}Each image can have only one calibration. Change or remove the highlighted calibrations.
          <ul>
            {listedConflictFiles.map((filename, index) => (
              <li key={`${filename}-${index}`}>{filename}</li>
            ))}
            {conflictCount > MAX_LISTED_CONFLICT_FILES && (
              <li>and {conflictCount - MAX_LISTED_CONFLICT_FILES} more</li>
            )}
          </ul>
        </div>
      )}

      {rules.length === 0 ? (
        <p className="muted">No advanced calibrations configured.</p>
      ) : (
        <ol className="project-calibration-rule-list">
          {rules.map((rule, index) => {
            const ruleNumber = index + 1;
            const ruleId = String(rule.id);
            const unit = rule.unit === 'inches' ? 'inches' : 'mm';
            const scaleDraft = scaleDrafts[ruleId] ?? scaleForUnit(rule, unit);
            const scaleInvalid = scaleDrafts[ruleId] !== undefined && !parseScale(scaleDraft, unit);
            const keyMissing = !String(rule.metadata_key || '').trim();
            const valueMissing = !String(rule.metadata_value || '').trim();
            const isDuplicate = duplicateRuleIds.has(ruleId);
            const isConflicting = conflictRuleIds.has(ruleId);
            const keyOptions = withCurrent(metadataOptions.keys, rule.metadata_key);
            const valueOptions = keyMissing
              ? []
              : withCurrent(metadataOptions.valuesFor(rule.metadata_key), rule.metadata_value);
            const matchCount = matchCounts.get(ruleId) || 0;
            const errorId = `${id}-rule-error-${ruleId}`;
            const ruleErrors = [
              isDuplicate && 'This metadata key and value is already used by another calibration.',
              isConflicting && 'Some images match this and another calibration.',
              scaleInvalid && 'Pixels per unit must be a positive number (at most 1,000,000 px/mm).',
            ].filter(Boolean);
            return (
              <li
                key={ruleId}
                className={`project-calibration-rule${isDuplicate || isConflicting ? ' has-error' : ''}`}
                data-testid={`advanced-calibration-rule-${ruleNumber}`}
              >
                <div className="project-calibration-rule-header">
                  <strong>Calibration {ruleNumber}</strong>
                  <span className="project-calibration-rule-matches">
                    {matchCount} {matchCount === 1 ? 'image' : 'images'} matched
                  </span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    aria-label={`Remove Calibration ${ruleNumber}`}
                    disabled={disabled}
                    onClick={() => removeRule(ruleId)}
                  >
                    Remove Calibration
                  </button>
                </div>
                <div className="project-calibration-controls">
                  <label htmlFor={`${id}-unit-${ruleId}`}>Unit</label>
                  <select
                    id={`${id}-unit-${ruleId}`}
                    aria-label={`Calibration ${ruleNumber} unit`}
                    value={unit}
                    disabled={disabled}
                    onChange={(event) => updateUnit(rule, event.target.value)}
                  >
                    <option value="mm">Millimeters (mm)</option>
                    <option value="inches">Inches (in)</option>
                  </select>

                  <label htmlFor={`${id}-scale-${ruleId}`}>Pixels per unit</label>
                  <div className="project-calibration-scale-field">
                    <input
                      id={`${id}-scale-${ruleId}`}
                      aria-label={`Calibration ${ruleNumber} pixels per ${unit === 'inches' ? 'inch' : 'millimeter'}`}
                      aria-invalid={scaleInvalid || (!scaleDraft && scaleDrafts[ruleId] !== undefined)}
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="any"
                      placeholder={unit === 'inches' ? 'e.g. 254' : 'e.g. 10'}
                      value={scaleDraft}
                      disabled={disabled}
                      onChange={(event) => updateScale(rule, event.target.value)}
                    />
                    <span>px/{unit === 'inches' ? 'in' : 'mm'}</span>
                  </div>

                  <label htmlFor={`${id}-key-${ruleId}`}>Metadata key</label>
                  <select
                    id={`${id}-key-${ruleId}`}
                    aria-label={`Calibration ${ruleNumber} metadata key`}
                    aria-invalid={keyMissing || isDuplicate}
                    aria-describedby={ruleErrors.length ? errorId : undefined}
                    value={selectedOption(keyOptions, rule.metadata_key)}
                    disabled={disabled || keyOptions.length === 0}
                    onChange={(event) => updateRule(ruleId, {
                      metadata_key: event.target.value,
                      // A value belongs to its key; pick it again for the new key.
                      metadata_value: '',
                    })}
                  >
                    <option value="">
                      {keyOptions.length === 0 ? 'No image metadata keys' : 'Select a metadata key'}
                    </option>
                    {keyOptions.map((key) => <option key={key} value={key}>{key}</option>)}
                  </select>

                  <label htmlFor={`${id}-value-${ruleId}`}>Metadata value</label>
                  <select
                    id={`${id}-value-${ruleId}`}
                    aria-label={`Calibration ${ruleNumber} metadata value`}
                    aria-invalid={valueMissing || isDuplicate}
                    aria-describedby={ruleErrors.length ? errorId : undefined}
                    value={selectedOption(valueOptions, rule.metadata_value)}
                    disabled={disabled || keyMissing || valueOptions.length === 0}
                    onChange={(event) => updateRule(ruleId, { metadata_value: event.target.value })}
                  >
                    <option value="">
                      {keyMissing ? 'Select a key first' : 'Select a metadata value'}
                    </option>
                    {valueOptions.map((value) => <option key={value} value={value}>{value}</option>)}
                  </select>
                </div>
                {ruleErrors.length > 0 && (
                  <div id={errorId} className="project-calibration-error" role="alert">
                    {ruleErrors.join(' ')}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {metadataOptions.keys.length === 0 && (
        <p className="muted">
          Upload images with metadata to choose a metadata key and value.
        </p>
      )}

      <div className="project-calibration-advanced-actions">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={disabled || rules.length >= CALIBRATION_RULES_MAX_ENTRIES}
          onClick={addRule}
        >
          Add Calibration
        </button>
        {rules.length >= CALIBRATION_RULES_MAX_ENTRIES && (
          <small>At most {CALIBRATION_RULES_MAX_ENTRIES} advanced calibrations.</small>
        )}
      </div>
    </div>
  );
}
