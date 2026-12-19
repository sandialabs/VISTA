import { render, screen } from '@testing-library/react';

import { PartSummaryPane } from '../PartSummaryPane';

const capturedRows = [];
jest.mock('../PartSummaryChipRows', () => ({
  PartSummaryChipRows: ({ row }) => {
    capturedRows.push(row);
    return null;
  },
}));

const noop = () => {};

function renderPane(part, { selected = false, annotations = [] } = {}) {
  capturedRows.length = 0;
  const partRows = {
    projectConfiguration: null,
    collapsedPartIdSet: new Set(),
    selectedBatchId: '',
    setSelectedBatchId: noop,
    batches: [],
    filteredParts: [part],
    togglePartCollapsed: noop,
    setSelectedPartId: noop,
    selectedPart: selected ? part : null,
    projectImageLookup: {},
    annotations,
    setInspectionFocusRequest: noop,
    setReviewFilter: noop,
    setPartFilter: noop,
    inspectionHierarchy: { leftColumn: 'left' },
    reviewFilter: 'all',
    manualFilterNotice: '',
    partFilter: '',
    sortMode: 'part_asc',
    setSortMode: noop,
    normalizationTriageField: '',
    normalizationTriageMatchCount: 0,
  };
  return render(<PartSummaryPane chipFilters={{}} partRows={partRows} />);
}

const legacyOnlyPart = {
  id: 'legacy-part',
  display_name: 'Legacy Part',
  review_state: 'unreviewed',
  metadata: {
    annotations: [{ id: 'seg-1', annotation_kind: 'vista_segment', disposition: 'reject_part' }],
  },
};

describe('PartSummaryPane with legacy vista_segment annotations', () => {
  test.each([false, true])('shows no reject state or annotation layer (selected=%s)', (selected) => {
    renderPane(legacyOnlyPart, { selected });
    expect(screen.queryByRole('button', { name: 'View Reject Annotation' })).toBeNull();
    expect(screen.getByTestId('part-review-state')).toHaveTextContent('Unreviewed');
    expect(capturedRows).not.toHaveLength(0);
    expect(capturedRows[capturedRows.length - 1].layerAvailability.annotation).toBe(false);
  });

  test('a supported reject annotation still shows reject state and annotation layer', () => {
    const part = {
      ...legacyOnlyPart,
      metadata: { annotations: [{ id: 'box-1', annotation_kind: 'annotation', disposition: 'reject_part' }] },
    };
    renderPane(part);
    expect(screen.getByRole('button', { name: 'View Reject Annotation' })).toBeInTheDocument();
    expect(screen.getByTestId('part-review-state')).toHaveTextContent('Reject');
    expect(capturedRows[capturedRows.length - 1].layerAvailability.annotation).toBe(true);
  });
});
