/**
 * Project calibration resolution.
 *
 * Calibration is configured only in Project Configuration
 * (`config.calibration`). It has an optional project-wide ("simple")
 * calibration plus metadata-keyed rules (`config.calibration.rules`). An image
 * uses the single rule whose metadata key/value matches its metadata (trimmed,
 * case-insensitive), otherwise the simple calibration, otherwise none. An
 * image that matches two or more rules is in conflict and is uncalibrated.
 *
 * Mirrors backend/services/inspection/calibration.py; keep the two in sync.
 */
export const MM_PER_INCH = 25.4;
export const CALIBRATION_RELATIVE_TOLERANCE = 1e-9;
export const CALIBRATION_RULES_MAX_ENTRIES = 100;
export const CALIBRATION_METADATA_KEY_MAX_LENGTH = 128;
export const CALIBRATION_METADATA_VALUE_MAX_LENGTH = 256;
export const CALIBRATION_MIN_PIXELS_PER_MM = 1e-6;
export const CALIBRATION_MAX_PIXELS_PER_MM = 1e6;

export const CALIBRATION_SOURCE = Object.freeze({
  RULE: 'rule',
  PROJECT: 'project',
  NONE: 'none',
  CONFLICT: 'conflict',
});

export function areCalibrationScalesConsistent(pixelsPerMm, pixelsPerInch) {
  if (
    typeof pixelsPerMm !== 'number'
    || !Number.isFinite(pixelsPerMm)
    || pixelsPerMm <= 0
    || typeof pixelsPerInch !== 'number'
    || !Number.isFinite(pixelsPerInch)
    || pixelsPerInch <= 0
  ) {
    return false;
  }
  const expectedPixelsPerInch = pixelsPerMm * MM_PER_INCH;
  if (!Number.isFinite(expectedPixelsPerInch) || expectedPixelsPerInch <= 0) {
    return false;
  }
  return Math.abs(pixelsPerInch - expectedPixelsPerInch)
    <= CALIBRATION_RELATIVE_TOLERANCE * Math.max(
      Math.abs(pixelsPerInch),
      Math.abs(expectedPixelsPerInch),
    );
}

/** True when a calibration-like object carries a consistent px/mm + px/in scale. */
export function isValidProjectCalibration(calibration) {
  return areCalibrationScalesConsistent(
    calibration?.pixels_per_mm,
    calibration?.pixels_per_inch,
  );
}

export function formatCalibrationScale(value) {
  if (!Number.isFinite(Number(value)) || Number(value) <= 0) return '';
  return Number(Number(value).toPrecision(12)).toString();
}

export function getImageMetadata(image) {
  return (image?.metadata && typeof image.metadata === 'object')
    ? image.metadata
    : (image?.metadata_ && typeof image.metadata_ === 'object')
      ? image.metadata_
      : {};
}

/**
 * Trimmed, case-insensitive text used to match metadata. Only scalar values
 * can match; `String(2.0) === '2'` mirrors the backend's integral-float rule.
 */
// ASCII whitespace only, matching the backend's str.strip(" \t\n\r\f\v").
const trimAsciiWhitespace = (text) => text.replace(/^[ \t\n\r\f\v]+|[ \t\n\r\f\v]+$/g, '');

export function normalizeCalibrationMatchText(value) {
  if (value === null || value === undefined || typeof value === 'object') return null;
  if (typeof value === 'number' && !Number.isFinite(value)) return null;
  const text = trimAsciiWhitespace(String(value)).toLowerCase();
  return text || null;
}

export function getCalibrationRules(calibration) {
  const rules = Array.isArray(calibration?.rules) ? calibration.rules : [];
  return rules.filter((rule) => (
    rule
    && typeof rule === 'object'
    && normalizeCalibrationMatchText(rule.metadata_key) !== null
    && normalizeCalibrationMatchText(rule.metadata_value) !== null
    && isValidProjectCalibration(rule)
  ));
}

const normalizedMetadataValues = (metadata) => {
  const values = new Map();
  if (!metadata || typeof metadata !== 'object') return values;
  Object.entries(metadata).forEach(([rawKey, rawValue]) => {
    const key = normalizeCalibrationMatchText(rawKey);
    const value = normalizeCalibrationMatchText(rawValue);
    if (key === null || value === null) return;
    if (!values.has(key)) values.set(key, new Set());
    values.get(key).add(value);
  });
  return values;
};

export function getMatchingCalibrationRules(calibration, metadata) {
  const imageValues = normalizedMetadataValues(metadata);
  if (!imageValues.size) return [];
  return getCalibrationRules(calibration).filter((rule) => {
    const key = normalizeCalibrationMatchText(rule.metadata_key);
    const value = normalizeCalibrationMatchText(rule.metadata_value);
    return imageValues.get(key)?.has(value) || false;
  });
}

const toCalibration = (source, value, rule = null) => ({
  pixels_per_mm: value.pixels_per_mm,
  pixels_per_inch: value.pixels_per_inch,
  unit: value.unit === 'inches' ? 'inches' : 'mm',
  source,
  ...(rule ? { rule_id: rule.id, metadata_key: rule.metadata_key, metadata_value: rule.metadata_value } : {}),
});

/**
 * Resolve the calibration for an image.
 *
 * Returns `{ source, calibration, ruleIds }`, where `calibration` is null when
 * the image is uncalibrated (`none`) or matches multiple rules (`conflict`).
 */
export function resolveImageCalibration(image, projectConfiguration) {
  const calibration = projectConfiguration?.calibration;
  const matches = getMatchingCalibrationRules(calibration, getImageMetadata(image));
  if (matches.length > 1) {
    return {
      source: CALIBRATION_SOURCE.CONFLICT,
      calibration: null,
      ruleIds: matches.map((rule) => String(rule.id)),
    };
  }
  if (matches.length === 1) {
    return {
      source: CALIBRATION_SOURCE.RULE,
      calibration: toCalibration(CALIBRATION_SOURCE.RULE, matches[0], matches[0]),
      ruleIds: [String(matches[0].id)],
    };
  }
  if (isValidProjectCalibration(calibration)) {
    return {
      source: CALIBRATION_SOURCE.PROJECT,
      calibration: toCalibration(CALIBRATION_SOURCE.PROJECT, calibration),
      ruleIds: [],
    };
  }
  return { source: CALIBRATION_SOURCE.NONE, calibration: null, ruleIds: [] };
}

/** Convenience: the calibration object for an image, or null. */
export function resolveMeasurementCalibration(image, projectConfiguration) {
  return resolveImageCalibration(image, projectConfiguration).calibration;
}

/**
 * Images that match two or more rules. Returns
 * `[{ imageId, filename, ruleIds }]`.
 */
export function findCalibrationConflicts(calibration, images) {
  if (getCalibrationRules(calibration).length < 2 || !Array.isArray(images)) return [];
  const conflicts = [];
  images.forEach((image) => {
    if (!image || image.deleted_at) return;
    const matches = getMatchingCalibrationRules(calibration, getImageMetadata(image));
    if (matches.length > 1) {
      conflicts.push({
        imageId: String(image.id ?? ''),
        filename: image.filename || String(image.id ?? ''),
        ruleIds: matches.map((rule) => String(rule.id)),
      });
    }
  });
  return conflicts;
}

/**
 * Conflicts in `current` that are new or involve different rules than in
 * `previous`. Mirrors backend find_new_calibration_conflicts.
 */
export function findNewCalibrationConflicts(previous, current, images) {
  const before = new Map(findCalibrationConflicts(previous, images)
    .map((conflict) => [conflict.imageId, [...conflict.ruleIds].sort().join('\u0000')]));
  return findCalibrationConflicts(current, images)
    .filter((conflict) => before.get(conflict.imageId) !== [...conflict.ruleIds].sort().join('\u0000'));
}

/** Whether a calibration rule key/value pair is duplicated (case-insensitive). */
export function getDuplicateCalibrationRuleIds(rules) {
  const seen = new Map();
  const duplicates = new Set();
  (Array.isArray(rules) ? rules : []).forEach((rule) => {
    const key = normalizeCalibrationMatchText(rule?.metadata_key);
    const value = normalizeCalibrationMatchText(rule?.metadata_value);
    if (key === null || value === null) return;
    const pair = `${key}\u0000${value}`;
    if (seen.has(pair)) {
      duplicates.add(String(rule.id));
      duplicates.add(String(seen.get(pair)));
    } else {
      seen.set(pair, rule.id);
    }
  });
  return duplicates;
}

/** Rule ids are restricted to [A-Za-z0-9._:-] by the backend schema. */
export function createCalibrationRuleId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
