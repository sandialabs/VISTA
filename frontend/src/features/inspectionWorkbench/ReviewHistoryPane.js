import { formatAnnotationTimestamp } from './annotationListHelpers';

export const REVIEW_ACTION_LABELS = {
  pass: 'Pass',
  reset: 'Reset',
  reject: 'Reject',
  other: 'Changed',
};

// Shown after the action for changes no button press made.
export const REVIEW_SOURCE_SUFFIXES = {
  annotation: '(annotation)',
  recalibration: '(system)',
  creation: '(set at creation)',
  import: '(imported)',
};

export function reviewHistoryEntryLabel(entry) {
  const action = REVIEW_ACTION_LABELS[entry?.action] || REVIEW_ACTION_LABELS.other;
  const suffix = REVIEW_SOURCE_SUFFIXES[entry?.source];
  return suffix ? `${action} ${suffix}` : action;
}

function entryActor(entry) {
  const value = String(entry?.actor_display || entry?.actor || '').trim();
  return value || 'unknown';
}

export function ReviewHistoryPane({ selectedPart, reviewHistory }) {
  const { entries = [], loading = false, error = '' } = reviewHistory || {};
  let body;
  if (!selectedPart) {
    body = <li className="muted">Select a part to view its review history.</li>;
  } else if (loading && entries.length === 0) {
    body = <li className="muted">Loading review history…</li>;
  } else if (entries.length === 0) {
    body = <li className="muted">No review history yet.</li>;
  } else {
    body = entries.map((entry) => {
      const action = REVIEW_ACTION_LABELS[entry.action] ? entry.action : 'other';
      return (
        <li key={entry.id} className="annotation-entry review-history-entry" data-testid="review-history-entry">
          <span className={`review-history-badge review-history-${action}`}>
            {reviewHistoryEntryLabel(entry)}
          </span>
          <span className="annotation-entry-meta">{`By ${entryActor(entry)}`}</span>
          <span className="annotation-entry-meta">{formatAnnotationTimestamp(entry.at)}</span>
        </li>
      );
    });
  }
  return (
    <section
      className="workbench-tabbed-panel review-history-pane"
      data-layout-region="review_history"
      aria-label="Review history"
    >
      <p className="muted">For selected part: {selectedPart?.serial_number || 'No part selected'}</p>
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      <ul className="measurement-list review-history-list" data-testid="review-history-list">
        {body}
      </ul>
    </section>
  );
}
