import React, { useMemo, useState } from 'react';
import {
  CALIBRATION_METADATA_KEY_MAX_LENGTH,
  CALIBRATION_METADATA_VALUE_MAX_LENGTH,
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

const MAX_SUGGESTIONS = 200;
const MAX_LISTED_CONFLICT_FILES = 5;
const MODALITY_KEY = 'modality';

const isScalar = (value) => (
  (typeof value === 'string' && value.trim() !== '')
  || (typeof value === 'number' && Number.isFinite(value))
  || typeof value === 'boolean'
);

function addSuggestion(map, value) {
  if (map.size >= MAX_SUGGESTIONS) return;
  const text = String(value).trim();
  const normalized = normalizeCalibrationMatchText(text);
  if (normalized !== null && !map.has(normalized)) map.set(normalized, text);
}

/** Metadata keys/values present on project images plus configured modality/descriptor ids. */
function buildSuggestions(images, modalityOptions, fileNamingScheme) {
  const keys = new Map();
  const valuesByKey = new Map();
  const addValue = (key, value) => {
    const normalizedKey = normalizeCalibrationMatchText(key);
    if (normalizedKey === null) return;
    if (!valuesByKey.has(normalizedKey)) valuesByKey.set(normalizedKey, new Map());
    addSuggestion(valuesByKey.get(normalizedKey), value);
  };
  if ((modalityOptions || []).length > 0) addSuggestion(keys, MODALITY_KEY);
  (fileNamingScheme?.image_descriptors || []).forEach((descriptor) => {
    if (descriptor?.id) addSuggestion(keys, descriptor.id);
  });
  (modalityOptions || []).forEach((modality) => {
    if (modality?.id) addValue(MODALITY_KEY, modality.id);
  });
  (images || []).forEach((image) => {
    Object.entries(getImageMetadata(image)).forEach(([key, value]) => {
      if (!isUserMetadataKey(key) || !isScalar(value)) return;
      addSuggestion(keys, key);
      addValue(key, value);
    });
  });
  return {
    keys: [...keys.values()].sort((a, b) => a.localeCompare(b)),
    valuesFor: (key) => {
      const values = valuesByKey.get(normalizeCalibrationMatchText(key));
      return values ? [...values.values()].sort((a, b) => a.localeCompare(b)) : [];
    },
  };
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
  modalityOptions = [],
  fileNamingScheme = null,
}) {
  // Per-row scale drafts keep partially typed or invalid input visible while
  // the stored rule carries no scale (which blocks autosave until fixed).
  const [scaleDrafts, setScaleDrafts] = useState({});
  const suggestions = useMemo(
    () => buildSuggestions(images, modalityOptions, fileNamingScheme),
    [fileNamingScheme, images, modalityOptions],
  );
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
        metadata_key: (modalityOptions || []).length > 0 ? MODALITY_KEY : '',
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
        Add a calibration for a set of images, such as images whose <code>modality</code> is
        {' '}<code>optical</code> or <code>acoustic</code>. Each image may match at most one
        advanced calibration; images that match none use the project calibration above.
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
            const valueListId = `${id}-values-${ruleId}`;
            const keyListId = `${id}-keys`;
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
                  <input
                    id={`${id}-key-${ruleId}`}
                    aria-label={`Calibration ${ruleNumber} metadata key`}
                    aria-invalid={keyMissing || isDuplicate}
                    aria-describedby={ruleErrors.length ? errorId : undefined}
                    list={keyListId}
                    maxLength={CALIBRATION_METADATA_KEY_MAX_LENGTH}
                    placeholder="e.g. modality"
                    value={rule.metadata_key || ''}
                    disabled={disabled}
                    onChange={(event) => updateRule(ruleId, { metadata_key: event.target.value })}
                  />

                  <label htmlFor={`${id}-value-${ruleId}`}>Metadata value</label>
                  <input
                    id={`${id}-value-${ruleId}`}
                    aria-label={`Calibration ${ruleNumber} metadata value`}
                    aria-invalid={valueMissing || isDuplicate}
                    aria-describedby={ruleErrors.length ? errorId : undefined}
                    list={valueListId}
                    maxLength={CALIBRATION_METADATA_VALUE_MAX_LENGTH}
                    placeholder="e.g. optical"
                    value={rule.metadata_value || ''}
                    disabled={disabled}
                    onChange={(event) => updateRule(ruleId, { metadata_value: event.target.value })}
                  />
                  <datalist id={valueListId}>
                    {suggestions.valuesFor(rule.metadata_key).map((value) => (
                      <option key={value} value={value} />
                    ))}
                  </datalist>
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
      <datalist id={`${id}-keys`}>
        {suggestions.keys.map((key) => <option key={key} value={key} />)}
      </datalist>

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
