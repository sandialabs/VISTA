import { useState } from 'react';
import { canChangeReviewState } from '../roles/capabilities';
import { useProjectCapabilities } from '../roles/RoleContext';

function Pt3FocusedContext({ selectedPart, summary }) {
  const { batchCount, partCount, reviewSummary } = summary;
  return (
    <div className="pt3-mpr-context">
      <strong>{selectedPart?.display_name || selectedPart?.serial_number || 'No part selected'}</strong>
      <span>Batches: {batchCount}</span>
      <span>Parts: {partCount}</span>
      <span>Passed: {reviewSummary.pass}</span>
      <span>Rejected: {reviewSummary.reject_confirmed + reviewSummary.reject_pending}</span>
    </div>
  );
}

const REVIEW_BUTTONS = [
  { className: 'btn btn-success', state: 'pass', label: 'Pass' },
  { className: 'btn btn-secondary', state: 'unreviewed', label: 'Reset' },
  { className: 'btn btn-danger', state: 'reject_confirmed', label: 'Reject' },
];

function Pt3ReviewButtons({ selectedPart, review }) {
  const { readOnly, savingPartId, onReview } = review;
  const capabilities = useProjectCapabilities();
  return REVIEW_BUTTONS.map(({ className, state, label }) => (
    <button
      key={state}
      className={className}
      disabled={
        readOnly
        || savingPartId === selectedPart.id
        || !canChangeReviewState(capabilities, selectedPart.review_state, state)
      }
      onClick={() => onReview(selectedPart, state)}
    >
      {label}
    </button>
  ));
}

export function Pt3FocusedWorkbench({
  detailsRef,
  selectedPart,
  summary,
  review,
  onOpenPartSelection,
  onOpenMetadata,
  mprViewport,
  annotationsPane,
  historyPane = null,
  ncrPane = null,
  workbenchModal,
}) {
  const [sideTab, setSideTab] = useState('annotations');
  // Side tabs: Annotations, review History, NCR (each optional but the first).
  const sideTabs = [
    ['annotations', 'Annotations', annotationsPane],
    ['history', 'History', historyPane],
    ['ncrs', 'NCR', ncrPane],
  ].filter(([, , pane]) => pane);
  const activeSideTab = sideTabs.some(([tabKey]) => tabKey === sideTab) ? sideTab : 'annotations';
  return (
    <div className="workbench-details workbench-details-pt3" ref={detailsRef}>
      <div className="pt3-mpr-topbar">
        <Pt3FocusedContext selectedPart={selectedPart} summary={summary} />
        <div className="workbench-detail-actions">
          <button type="button" className="btn btn-secondary" onClick={onOpenPartSelection}>
            Part Selection
          </button>
          <button type="button" className="btn btn-secondary" disabled={!selectedPart} onClick={onOpenMetadata}>
            Metadata
          </button>
          {selectedPart && <Pt3ReviewButtons selectedPart={selectedPart} review={review} />}
        </div>
      </div>
      <div className="pt3-inspection-layout" data-testid="pt3-inspection-layout">
        <div className="pt3-mpr-center">
          {mprViewport}
        </div>
        <aside className="pt3-annotations-column" aria-label="CT annotations">
          {sideTabs.length > 1 && (
            <div className="project-tabs pt3-side-tabs" role="tablist" aria-label="Inspection side panel">
              {sideTabs.map(([tabKey, label]) => (
                <button
                  key={tabKey}
                  type="button"
                  role="tab"
                  className={`project-tab ${activeSideTab === tabKey ? 'active' : ''}`}
                  aria-selected={activeSideTab === tabKey}
                  onClick={() => setSideTab(tabKey)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {sideTabs.find(([tabKey]) => tabKey === activeSideTab)?.[2] || annotationsPane}
        </aside>
      </div>
      {workbenchModal}
    </div>
  );
}
