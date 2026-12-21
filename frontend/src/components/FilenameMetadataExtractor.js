// Filename convention helpers shared by inspection lookups, the metadata
// manager and the Images to Parts parsers. The upload decoder UI lives in
// FilenameDecoder.js.

export const VISTA_HIERARCHY_KEYS = [
  'design_number',
  'lot_number',
  'set_number',
  'serial_number',
  'side',
  'modality',
  'overlay',
];

export const CONFIG_ID_TO_METADATA_KEY = {
  drawing_number: 'design_number',
  design_number: 'design_number',
  lot_number: 'lot_number',
  serial_number: 'serial_number',
  set_number: 'set_number',
  batch_number: 'batch_number',
  batch: 'batch_number',
  sub_batch: 'sub_batch',
  part_number: 'set_number',
  // Per-image descriptors keep the key the project configured; "view" and
  // "side" are distinct keys and are never treated as synonyms.
  view: 'view',
  side: 'side',
  modality: 'modality',
  overlay: 'overlay',
  version: 'version',
  image_version: 'version',
  image_identifier: 'image_identifier',
  image_sequence: 'image_sequence',
  channel: 'channel',
  wavelength: 'wavelength',
  exposure: 'exposure',
  lighting: 'lighting',
};

export function metadataKeyFromFilenameEntry(entry, fallback = '') {
  const id = String(entry?.id || '').trim();
  const label = String(entry?.label || '').trim();
  const rawKey = CONFIG_ID_TO_METADATA_KEY[id] || (id && id !== 'other' ? id : label) || fallback;
  return String(rawKey || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function normalizeConfigEntry(entry) {
  const id = String(entry?.id || '').trim();
  const key = metadataKeyFromFilenameEntry(entry);
  return {
    id,
    key,
    abbreviation: String(entry?.abbreviation || '').trim(),
  };
}


export function normalizeOverlayIndicatorConfig(source = {}) {
  const values = Array.isArray(source.values) ? source.values : String(source.values || '').split(',');
  const normalizedValues = values
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  return {
    enabled: source.enabled !== false,
    field_key: String(source.field_key || 'overlay').trim() || 'overlay',
    values: normalizedValues.length > 0 ? normalizedValues : ['true', 'overlay', 'ov', 'mask', 'heatmap'],
    remove_from_base_filename: source.remove_from_base_filename !== false,
  };
}

function isOverlayIndicatorValue(value, overlayIndicator) {
  const normalizedValue = String(value ?? '').trim().toLowerCase();
  if (!normalizedValue) return false;
  return overlayIndicator.values.some((candidate) => normalizedValue === String(candidate).trim().toLowerCase());
}

function replaceExtension(filename, stem) {
  const name = String(filename || '');
  const idx = name.lastIndexOf('.');
  return idx > 0 ? `${stem}${name.slice(idx)}` : stem;
}

export function deriveOverlayBaseFilename(filename, values, keys, mode, pattern, overlayIndex) {
  if (overlayIndex < 0 || mode !== 'simple' || !pattern) return '';
  const stem = stripExtension(filename);
  const segments = Array.isArray(values) && values.length > 0 ? [...values] : stem.split(pattern);
  if (overlayIndex >= segments.length) return '';
  segments.splice(overlayIndex, 1);
  if (segments.length === 0) return '';
  return replaceExtension(filename, segments.join(pattern));
}

export function applyOverlayIndicatorMetadata(filename, metadata, values, keys, mode, pattern, fileNamingScheme = null) {
  if (!fileNamingScheme?.overlay_indicator) return metadata;
  const overlayIndicator = normalizeOverlayIndicatorConfig(fileNamingScheme.overlay_indicator);
  if (!overlayIndicator.enabled || !metadata || typeof metadata !== 'object') return metadata;
  const overlayKey = overlayIndicator.field_key;
  const overlayIndex = keys.findIndex((key) => key === overlayKey);
  const overlayRawValue = overlayIndex >= 0 ? values[overlayIndex] : metadata[overlayKey];
  if (!isOverlayIndicatorValue(overlayRawValue, overlayIndicator)) {
    if (overlayKey === 'overlay' && metadata.overlay !== undefined) {
      return { ...metadata, overlay: false };
    }
    return metadata;
  }
  const nextMetadata = { ...metadata, overlay: true };
  if (overlayIndicator.remove_from_base_filename) {
    const baseFilename = deriveOverlayBaseFilename(filename, values, keys, mode, pattern, overlayIndex);
    if (baseFilename) nextMetadata.overlay_base_filename = baseFilename;
  }
  return nextMetadata;
}

export function isFilenameConventionEnabled(fileNamingScheme) {
  return fileNamingScheme?.use_filename_convention !== false;
}

export function buildConfiguredFilenameFields(fileNamingScheme) {
  if (!isFilenameConventionEnabled(fileNamingScheme)) return [];
  const hierarchyLevels = Array.isArray(fileNamingScheme?.hierarchy_levels)
    ? fileNamingScheme.hierarchy_levels
    : [];
  const imageDescriptors = Array.isArray(fileNamingScheme?.image_descriptors)
    ? fileNamingScheme.image_descriptors
    : [];
  const fields = [...hierarchyLevels, ...imageDescriptors]
    .map(normalizeConfigEntry)
    .filter((entry) => entry.key && entry.key !== 'revision' && entry.key !== 'timestamp' && entry.key !== 'operator');
  if (fields.length > 0 && !fields.some((entry) => entry.key === 'overlay')) {
    fields.push({ id: 'overlay', key: 'overlay', abbreviation: '' });
  }
  return fields;
}

export function stripConfiguredAbbreviation(value, field) {
  const raw = String(value ?? '').trim();
  const abbreviation = String(field?.abbreviation || '').trim();
  if (!abbreviation) return raw;
  return raw.toLowerCase().startsWith(abbreviation.toLowerCase())
    ? raw.slice(abbreviation.length)
    : raw;
}

// Module-level helpers (no component state dependency).
export function stripExtension(name) {
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(0, idx) : name;
}

export function extractValues(stem, mode, pattern) {
  if (!pattern) return { values: [], error: null };

  if (mode === 'simple') {
    return { values: stem.split(pattern), error: null };
  }

  // Advanced (regex) mode.
  try {
    const regex = new RegExp(pattern);
    const match = stem.match(regex);
    if (!match) {
      return { values: [], error: 'Pattern does not match filename' };
    }
    // Use capture groups when present, otherwise fall back to the full match.
    const captured = match.slice(1);
    return { values: captured.length > 0 ? captured : [match[0]], error: null };
  } catch (e) {
    return { values: [], error: `Invalid regex: ${e.message}` };
  }
}
