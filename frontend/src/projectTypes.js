// Centralized project type display metadata.
// The stored/API values stay PT1/PT3; these are the user-facing names.
export const PROJECT_TYPE_OPTIONS = [
  { value: 'PT1', label: 'Image', shortLabel: 'Image' },
  { value: 'PT3', label: 'CT', shortLabel: 'CT' },
];

export const DEFAULT_PROJECT_TYPE = PROJECT_TYPE_OPTIONS[0].value;

// Retired project type codes and the supported type they now map to.
const LEGACY_PROJECT_TYPE_ALIASES = { PT2: 'PT1' };

export function normalizeProjectTypeValue(projectType) {
  const normalized = String(projectType || DEFAULT_PROJECT_TYPE).trim().toUpperCase();
  const mapped = LEGACY_PROJECT_TYPE_ALIASES[normalized] || normalized;
  return PROJECT_TYPE_OPTIONS.some((option) => option.value === mapped) ? mapped : DEFAULT_PROJECT_TYPE;
}

export function getProjectTypeLabel(projectType, { short = false } = {}) {
  const option = PROJECT_TYPE_OPTIONS.find((item) => item.value === normalizeProjectTypeValue(projectType));
  return short ? option.shortLabel : option.label;
}
