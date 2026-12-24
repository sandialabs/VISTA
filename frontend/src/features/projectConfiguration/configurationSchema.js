import {
  DEFAULT_DATA_SENSITIVITY,
  normalizeDataSensitivity,
  validateDataSensitivity,
} from '../dataSensitivity/dataSensitivity';
import {
  CALIBRATION_METADATA_KEY_MAX_LENGTH,
  CALIBRATION_METADATA_VALUE_MAX_LENGTH,
  CALIBRATION_MAX_PIXELS_PER_MM,
  CALIBRATION_MIN_PIXELS_PER_MM,
  CALIBRATION_RULES_MAX_ENTRIES,
  areCalibrationScalesConsistent,
  getDuplicateCalibrationRuleIds,
} from '../../utils/calibration';
import {
  DEFAULT_NCR_CONFIGURATION,
  normalizeNcrConfiguration,
  validateNcrConfiguration,
} from './ncrConfiguration';

// Per-section project configuration schema. Each entry may define:
// - default: value used for EMPTY_CONFIG (omitted sections are not defaulted);
// - normalize(value): normalized section value;
// - validate(value, config): list of validation error messages.
// Entry order fixes both EMPTY_CONFIG key order and validation message order.

export const INSPECTION_TILE_MAX_COLUMNS_MIN = 1;
export const INSPECTION_TILE_MAX_COLUMNS_MAX = 64;
const DEFAULT_INSPECTION_TILE_MAX_COLUMNS = 8;
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

// Sections removed from VISTA. Configurations stored or exported by older
// versions may still contain them; they are dropped on load so they are never
// shown or sent back. Mirrors RETIRED_CONFIGURATION_KEYS on the backend.
export const RETIRED_CONFIGURATION_KEYS = Object.freeze([
  'process_settings',
  'phase_settings',
  'project_owner',
  'current_user',
  'ui_sections',
  'serial_number_scheme',
]);
const RETIRED_DISPLAY_SETTINGS_KEYS = Object.freeze([
  'default_colormap',
  'anomaly_colormap',
  'grayscale_base_image',
]);

export function normalizeLower(value) {
  return (value || '').trim().toLowerCase();
}

export function normalizeInspectionTileMaxColumns(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return DEFAULT_INSPECTION_TILE_MAX_COLUMNS;
  return Math.min(
    INSPECTION_TILE_MAX_COLUMNS_MAX,
    Math.max(INSPECTION_TILE_MAX_COLUMNS_MIN, Math.round(numeric)),
  );
}

const isOptionalTimestamp = (value) => value === undefined
  || value === null
  || (typeof value === 'string' && Number.isFinite(Date.parse(value)));

const hasControlCharacters = (text) => Array.from(text).some((ch) => {
  const code = ch.charCodeAt(0);
  return code < 32 || (code >= 127 && code < 160) || ['\ufeff', '\u200b', '\u2028', '\u2029'].includes(ch);
});
const RULE_ID_PATTERN = /^[A-Za-z0-9._:-]+$/;
const isScaleInRange = (pixelsPerMm) => (
  pixelsPerMm >= CALIBRATION_MIN_PIXELS_PER_MM && pixelsPerMm <= CALIBRATION_MAX_PIXELS_PER_MM
);

const isValidRuleText = (value, maxLength) => typeof value === 'string'
  && value.trim().length > 0
  && value.trim().length <= maxLength
  && !hasControlCharacters(value);

export function isValidCalibrationRule(rule) {
  return Boolean(rule)
    && typeof rule === 'object'
    && !Array.isArray(rule)
    && typeof rule.id === 'string'
    && rule.id.length <= 64
    && RULE_ID_PATTERN.test(rule.id)
    && isValidRuleText(rule.metadata_key, CALIBRATION_METADATA_KEY_MAX_LENGTH)
    && isValidRuleText(rule.metadata_value, CALIBRATION_METADATA_VALUE_MAX_LENGTH)
    && areCalibrationScalesConsistent(rule.pixels_per_mm, rule.pixels_per_inch)
    && isScaleInRange(rule.pixels_per_mm)
    && ['mm', 'inches'].includes(rule.unit)
    && isOptionalTimestamp(rule.updated_at);
}

const hasSimpleCalibration = (value) => value.pixels_per_mm !== undefined
  && value.pixels_per_mm !== null;

/** Structural validity of `config.calibration` (null/absent is valid). */
export function isValidOptionalProjectCalibration(value) {
  return getCalibrationValidationErrors(value).length === 0;
}

export function getCalibrationValidationErrors(value) {
  if (value === undefined || value === null) return [];
  if (typeof value !== 'object' || Array.isArray(value)) {
    return ['Project calibration must be an object.'];
  }
  const errors = [];
  const rules = value.rules === undefined ? [] : value.rules;
  if (!Array.isArray(rules)) {
    return ['Advanced calibration rules must be a list.'];
  }
  if (hasSimpleCalibration(value)) {
    if (
      !areCalibrationScalesConsistent(value.pixels_per_mm, value.pixels_per_inch)
      || !isScaleInRange(value.pixels_per_mm)
      || !['mm', 'inches'].includes(value.unit)
      || !isOptionalTimestamp(value.updated_at)
    ) {
      errors.push('Project calibration requires positive finite pixel scales and a valid unit.');
    }
  } else if (
    (value.pixels_per_inch !== undefined && value.pixels_per_inch !== null)
    || (value.unit !== undefined && value.unit !== null)
  ) {
    errors.push('Project calibration requires positive finite pixel scales and a valid unit.');
  } else if (rules.length === 0) {
    errors.push('Project calibration requires a simple calibration or at least one advanced calibration.');
  }
  if (rules.length > CALIBRATION_RULES_MAX_ENTRIES) {
    errors.push(`Advanced calibration supports at most ${CALIBRATION_RULES_MAX_ENTRIES} calibrations.`);
  }
  if (rules.some((rule) => !isValidCalibrationRule(rule))) {
    errors.push('Each advanced calibration requires a metadata key, metadata value, unit, and positive pixel scale.');
  }
  const ids = rules.map((rule) => String(rule?.id ?? ''));
  if (new Set(ids).size !== ids.length) {
    errors.push('Advanced calibration ids must be unique.');
  }
  if (getDuplicateCalibrationRuleIds(rules).size > 0) {
    errors.push('Advanced calibrations must use unique metadata key/value pairs (case-insensitive).');
  }
  return errors;
}

export const DEFAULT_CALIBRATION_SETTINGS = Object.freeze({
  suppress_missing_calibration_warning: false,
});

export function normalizeCalibrationSettings(value) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return {
    ...DEFAULT_CALIBRATION_SETTINGS,
    suppress_missing_calibration_warning: source.suppress_missing_calibration_warning === true,
  };
}

function findDuplicates(values) {
  return values.filter((value, index) => values.indexOf(value) !== index);
}

// Distinct colors offered to newly added defect types, in order.
export const DEFECT_TYPE_COLOR_PALETTE = Object.freeze([
  '#ef4444', // red
  '#f59e0b', // amber
  '#3b82f6', // blue
  '#10b981', // emerald
  '#8b5cf6', // violet
  '#ec4899', // pink
  '#06b6d4', // cyan
  '#84cc16', // lime
  '#f97316', // orange
  '#6366f1', // indigo
]);

// Color for a newly added defect type: the first palette color not already
// used (case-insensitive); once every color is used, cycle through the palette.
// Users may still pick any color, including one already in use.
export function getNextDefectTypeColor(defectTypes) {
  const list = Array.isArray(defectTypes) ? defectTypes : [];
  const used = new Set(list.map((defectType) => normalizeLower(
    typeof defectType?.color === 'string' ? defectType.color : '',
  )));
  const unused = DEFECT_TYPE_COLOR_PALETTE.find((color) => !used.has(color));
  return unused || DEFECT_TYPE_COLOR_PALETTE[list.length % DEFECT_TYPE_COLOR_PALETTE.length];
}

function validateModalities(value) {
  const modalities = (value || []).map((modality) => ({
    id: normalizeLower(modality.id),
    label: (modality.label || '').trim(),
  }));
  const modalityIds = modalities.map((modality) => modality.id).filter(Boolean);
  const errors = [];
  if (modalities.some((modality) => !modality.id || !modality.label)) {
    errors.push('Each modality requires both a filename value and label.');
  }
  if (findDuplicates(modalityIds).length > 0) {
    errors.push('Modality filename values must be unique.');
  }
  return errors;
}

function validatePartViews(value, config) {
  const modalityIds = (config.image_modalities || [])
    .map((modality) => normalizeLower(modality.id))
    .filter(Boolean);
  const partViews = (value || []).map((view) => ({
    id: normalizeLower(view.id),
    label: (view.label || '').trim(),
    required_modalities: (view.required_modalities || []).map(normalizeLower).filter(Boolean),
  }));
  const errors = [];
  if (partViews.some((view) => !view.id || !view.label)) {
    errors.push('Each side requires both a filename value and label.');
  }
  if (findDuplicates(partViews.map((view) => view.id).filter(Boolean)).length > 0) {
    errors.push('Side filename values must be unique.');
  }
  const unknownModalityReference = partViews.some((view) =>
    view.required_modalities.some((requiredModality) => !modalityIds.includes(requiredModality)),
  );
  if (unknownModalityReference) {
    errors.push('Stored side modality requirements must reference configured modalities.');
  }
  return errors;
}

function validateDefectTypes(value) {
  const defectTypes = (value || []).map((defectType) => ({
    name: (defectType.name || '').trim(),
    color: (defectType.color || '').trim(),
  }));
  const errors = [];
  if (defectTypes.some((defectType) => !defectType.name)) {
    errors.push('Each defect type requires a name.');
  }
  const normalizedNames = defectTypes.map((defectType) => normalizeLower(defectType.name)).filter(Boolean);
  if (findDuplicates(normalizedNames).length > 0) {
    errors.push('Defect type names must be unique (case-insensitive).');
  }
  if (defectTypes.some((defectType) => !HEX_COLOR_PATTERN.test(defectType.color))) {
    errors.push('Defect type colors must be valid 6-digit hex values (for example #ef4444).');
  }
  return errors;
}

function validateCalibration(value) {
  return getCalibrationValidationErrors(value);
}

const DEFAULT_DISPLAY_SETTINGS = {
  inspection_tile_max_columns: DEFAULT_INSPECTION_TILE_MAX_COLUMNS,
};

function normalizeDisplaySettings(value) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? { ...value } : {};
  RETIRED_DISPLAY_SETTINGS_KEYS.forEach((key) => {
    delete source[key];
  });
  return {
    ...DEFAULT_DISPLAY_SETTINGS,
    ...source,
    inspection_tile_max_columns: normalizeInspectionTileMaxColumns(source.inspection_tile_max_columns),
  };
}

export const CONFIGURATION_SECTIONS = Object.freeze({
  image_modalities: { default: [], validate: validateModalities },
  part_views: { default: [], validate: validatePartViews },
  defect_types: {
    default: [],
    // No default defect types: missing or malformed lists become empty.
    normalize: (value) => (Array.isArray(value) ? value : []),
    validate: validateDefectTypes,
  },
  display_settings: { default: DEFAULT_DISPLAY_SETTINGS, normalize: normalizeDisplaySettings },
  calibration: { validate: validateCalibration },
  calibration_settings: {
    default: DEFAULT_CALIBRATION_SETTINGS,
    normalize: normalizeCalibrationSettings,
  },
  ncr_configuration: {
    default: DEFAULT_NCR_CONFIGURATION,
    normalize: normalizeNcrConfiguration,
    validate: validateNcrConfiguration,
  },
  data_sensitivity: {
    default: DEFAULT_DATA_SENSITIVITY,
    normalize: normalizeDataSensitivity,
    validate: validateDataSensitivity,
  },
});

const SECTION_ENTRIES = Object.entries(CONFIGURATION_SECTIONS);

export const EMPTY_CONFIG = SECTION_ENTRIES.reduce((defaults, [key, section]) => {
  if ('default' in section) defaults[key] = section.default;
  return defaults;
}, {});

// Normalizes one section read from a whole configuration object.
export function normalizeConfigurationSection(key, config) {
  return CONFIGURATION_SECTIONS[key].normalize(config?.[key]);
}

export function normalizeProjectConfiguration(config) {
  const incomingConfig = config && typeof config === 'object' ? config : {};
  const normalizedConfig = { ...EMPTY_CONFIG, ...incomingConfig };
  RETIRED_CONFIGURATION_KEYS.forEach((key) => {
    delete normalizedConfig[key];
  });
  SECTION_ENTRIES.forEach(([key, section]) => {
    if (section.normalize) {
      normalizedConfig[key] = section.normalize(incomingConfig[key]);
    }
  });
  return normalizedConfig;
}

export function validateConfiguration(config) {
  return SECTION_ENTRIES.flatMap(([key, section]) => (
    section.validate ? section.validate(config[key], config) : []
  ));
}
