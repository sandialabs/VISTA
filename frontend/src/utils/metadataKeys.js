// Metadata keys used internally by the application that should not be
// shown to users in dropdowns, filters, or export columns.
const INTERNAL_METADATA_KEYS = new Set([
  'measurements',
  // Per-image calibration written by older VISTA versions; this version
  // ignores it (calibration is set in Project Configuration).
  'calibration_override',
]);

export function isUserMetadataKey(key) {
  return !INTERNAL_METADATA_KEYS.has(key);
}
