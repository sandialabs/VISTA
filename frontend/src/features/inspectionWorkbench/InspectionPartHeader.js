import { canChangeReviewState } from '../roles/capabilities';

function emptyStateText({ isAllImagesSelection, filteredPartCount }) {
  if (filteredPartCount === 0) {
    return 'No parts found for the current filters. The configured inspection workspace is ready for incoming parts.';
  }
  return isAllImagesSelection
    ? 'Select an image to see its part.'
    : 'Select a part from the summary panel to begin inspection.';
}

/**
 * Header above the Inspection tiles: the shown part with its Pass / Reset /
 * Reject buttons, or a notice when there is none. On View All Images `part`
 * is the selected image's part.
 */
export function InspectionPartHeader({
  part,
  isAllImagesSelection = false,
  readOnly,
  savingPartId,
  roleCapabilities,
  updatePartReviewState,
  filteredPartCount,
  normalizationTriageField,
  normalizationTriageMatchCount,
}) {
  if (!part) {
    return (
      <div className="workbench-notice" data-testid="inspection-empty-state">
        <strong>{isAllImagesSelection && filteredPartCount > 0 ? 'No image selected' : 'No part selected'}</strong>
        <p className="muted">{emptyStateText({ isAllImagesSelection, filteredPartCount })}</p>
        {normalizationTriageField && (
          <p className="muted" data-testid="normalization-triage-empty-guidance">
            {normalizationTriageMatchCount > 0
              ? `Triage matches exist for ${normalizationTriageField}, but they are hidden by the active filters.`
              : `No parts in this project contain mixed ${normalizationTriageField} metadata values.`}
          </p>
        )}
      </div>
    );
  }
  const saving = savingPartId === part.id;
  return (
    <div className="workbench-detail-header">
      <div>
        <h3>{part.display_name || part.serial_number}</h3>
        {isAllImagesSelection && <p className="muted workbench-detail-subtitle">Part of the selected image</p>}
      </div>
      <div className="workbench-detail-actions">
        <button
          className="btn btn-success"
          disabled={readOnly || saving}
          onClick={() => updatePartReviewState(part, 'pass')}
        >
          Pass
        </button>
        <button
          className="btn btn-secondary"
          disabled={
            readOnly
            || saving
            || !canChangeReviewState(roleCapabilities, part.review_state, 'unreviewed')
          }
          onClick={() => updatePartReviewState(part, 'unreviewed')}
        >
          Reset
        </button>
        <button
          className="btn btn-danger"
          disabled={readOnly || saving}
          onClick={() => updatePartReviewState(part, 'reject_confirmed')}
        >
          Reject
        </button>
      </div>
    </div>
  );
}
