// Capability names mirror backend/core/roles.py. The UI checks capabilities,
// never role names; the backend enforces the same capabilities.

export const CAP = Object.freeze({
  PROJECT_VIEW: 'project.view',
  PROJECT_CREATE: 'project.create',
  PROJECT_EDIT: 'project.edit',
  PROJECT_DELETE: 'project.delete',
  PROJECT_CHANGE_GROUP: 'project.change_group',
  ROLES_MANAGE: 'roles.manage',
  ROLES_SIMULATE: 'roles.simulate',
  CONFIG_VIEW: 'config.view',
  CONFIG_EDIT: 'config.edit',
  DATA_UPLOAD: 'data.upload',
  DATA_UNLOAD: 'data.unload',
  METADATA_VIEW: 'metadata.view',
  METADATA_MANAGER: 'metadata.manager',
  INSPECTION_VIEW: 'inspection.view',
  INSPECTION_WORK: 'inspection.work',
  ANNOTATIONS_DELETE: 'annotations.delete',
  REVIEWS_RESET: 'reviews.reset',
  REPORTING_VIEW: 'reporting.view',
});

const ADMIN_ONLY = new Set([
  CAP.PROJECT_DELETE,
  CAP.PROJECT_CHANGE_GROUP,
  CAP.ROLES_MANAGE,
  CAP.ROLES_SIMULATE,
]);

// What a user with no assigned role (an Engineer) can do. Used until the
// caller's roles load, and for a group the roles response does not list.
export const DEFAULT_CAPABILITIES = Object.freeze(
  new Set(Object.values(CAP).filter((cap) => !ADMIN_ONLY.has(cap))),
);

// Review states that record a decision; moving a part out of one is a reset.
export const DECIDED_REVIEW_STATES = new Set(['pass', 'reject_pending', 'reject_confirmed']);

const MAIN_TAB_CAPABILITIES = {
  project_configuration: [CAP.CONFIG_VIEW],
  project_data: [CAP.DATA_UPLOAD, CAP.DATA_UNLOAD, CAP.METADATA_VIEW],
  analyze: [CAP.DATA_UPLOAD],
  inspection: [CAP.INSPECTION_VIEW],
  report: [CAP.REPORTING_VIEW],
};

const PROJECT_DATA_TAB_CAPABILITIES = {
  load_images: [CAP.DATA_UPLOAD],
  images_to_parts: [CAP.DATA_UPLOAD],
  overlays: [CAP.DATA_UPLOAD],
  batches: [CAP.DATA_UPLOAD],
  metadata: [CAP.METADATA_VIEW],
  genealogy: [CAP.METADATA_VIEW],
  remove_images: [CAP.DATA_UNLOAD],
  recently_deleted: [CAP.DATA_UNLOAD],
  export_data: [CAP.DATA_UPLOAD],
};

function anyOf(capabilities, needed) {
  if (!needed) return true;
  return needed.some((cap) => capabilities.has(cap));
}

// A main project tab is shown when the role holds any capability it needs.
export function canSeeMainTab(capabilities, tabKey) {
  return anyOf(capabilities, MAIN_TAB_CAPABILITIES[tabKey]);
}

export function canSeeProjectDataTab(capabilities, tabKey) {
  return anyOf(capabilities, PROJECT_DATA_TAB_CAPABILITIES[tabKey]);
}

// Whether a role may move a part from `currentState` to `nextState`.
export function canChangeReviewState(capabilities, currentState, nextState) {
  if (!capabilities.has(CAP.INSPECTION_WORK)) return false;
  if (DECIDED_REVIEW_STATES.has(currentState) && !DECIDED_REVIEW_STATES.has(nextState)) {
    return capabilities.has(CAP.REVIEWS_RESET);
  }
  return true;
}
