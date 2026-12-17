// Normalizes filename-derived hierarchy metadata (design/lot/set-or-batch/
// serial) attached to uploaded images. Per-image descriptors such as side,
// modality, view, channel, or any project-configured key are user metadata and
// pass through exactly as supplied. Overlays are paired only through explicit
// overlay_base_filename / overlay_base_image_id references.

// Fields required to decide which inspection part an image belongs to.
const PART_IDENTITY_KEYS = [
  'design_number',
  'lot_number',
  'serial_number',
];

function normalizeBoolean(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value !== 'string') return false;
  return ['true', '1', 'yes', 'y'].includes(value.trim().toLowerCase());
}

function firstNonEmptyValue(candidate, keys) {
  for (const key of keys) {
    const value = candidate?.[key];
    if (value !== undefined && value !== null && String(value).trim()) return value;
  }
  return '';
}

export function normalizeHierarchyMetadata(candidate) {
  if (!candidate || typeof candidate !== 'object') return null;
  const normalized = {
    ...candidate,
    design_number: String(firstNonEmptyValue(candidate, ['design_number', 'drawing_number', 'drawing', 'design'])).trim(),
    lot_number: String(firstNonEmptyValue(candidate, ['lot_number', 'lot'])).trim(),
    set_number: String(firstNonEmptyValue(candidate, ['set_number', 'part_number', 'part', 'part_group'])).trim(),
    batch_number: String(firstNonEmptyValue(candidate, ['batch_number', 'batch'])).trim(),
    serial_number: String(firstNonEmptyValue(candidate, ['serial_number', 'serial', 'sn'])).trim(),
    overlay: normalizeBoolean(candidate.overlay),
    overlay_base_filename: String(firstNonEmptyValue(candidate, ['overlay_base_filename', 'base_filename'])).trim(),
    overlay_base_image_id: String(firstNonEmptyValue(candidate, ['overlay_base_image_id', 'base_image_id'])).trim(),
  };
  const hasPartIdentity = PART_IDENTITY_KEYS.every((key) => normalized[key]);
  if (!hasPartIdentity || (!normalized.set_number && !normalized.batch_number)) return null;
  if (!normalized.set_number) delete normalized.set_number;
  if (!normalized.batch_number) delete normalized.batch_number;
  if (!normalized.overlay_base_filename) delete normalized.overlay_base_filename;
  if (!normalized.overlay_base_image_id) delete normalized.overlay_base_image_id;
  return normalized;
}
