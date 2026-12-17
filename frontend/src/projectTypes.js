// Centralized project type display metadata.
// The stored/API value stays PT1; "Image" is the user-facing name.
export const PROJECT_TYPE_OPTIONS = [
  { value: 'PT1', label: 'Image', shortLabel: 'Image' },
];

export const DEFAULT_PROJECT_TYPE = PROJECT_TYPE_OPTIONS[0].value;

// Unknown and retired codes (PT2, and PT3 from the removed CT product) fall
// back to the default type, so legacy records keep rendering as Image projects.
export function normalizeProjectTypeValue(projectType) {
  const normalized = String(projectType || DEFAULT_PROJECT_TYPE).trim().toUpperCase();
  return PROJECT_TYPE_OPTIONS.some((option) => option.value === normalized) ? normalized : DEFAULT_PROJECT_TYPE;
}

// True when the raw stored value is one of the offered project types.
export function isSupportedProjectTypeValue(projectType) {
  const normalized = String(projectType || '').trim().toUpperCase();
  return PROJECT_TYPE_OPTIONS.some((option) => option.value === normalized);
}

export function getProjectTypeLabel(projectType, { short = false } = {}) {
  const option = PROJECT_TYPE_OPTIONS.find((item) => item.value === normalizeProjectTypeValue(projectType));
  return short ? option.shortLabel : option.label;
}
