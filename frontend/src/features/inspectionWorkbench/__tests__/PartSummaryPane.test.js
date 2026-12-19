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

const unreviewedPart = {
  id: 'part-1',
  display_name: 'Part 1',
  review_state: 'unreviewed',
  metadata: { annotations: [] },
};

describe('PartSummaryPane review state and annotation layer', () => {
  test.each([false, true])('a part without annotations shows no reject state or annotation layer (selected=%s)', (selected) => {
    renderPane(unreviewedPart, { selected });
    expect(screen.queryByRole('button', { name: 'View Reject Annotation' })).toBeNull();
    expect(screen.getByTestId('part-review-state')).toHaveTextContent('Unreviewed');
    expect(capturedRows).not.toHaveLength(0);
    expect(capturedRows[capturedRows.length - 1].layerAvailability.annotation).toBe(false);
  });

  test('a reject annotation shows reject state and annotation layer', () => {
    const part = {
      ...unreviewedPart,
      metadata: { annotations: [{ id: 'box-1', annotation_kind: 'annotation', disposition: 'reject_part' }] },
    };
    renderPane(part);
    expect(screen.getByRole('button', { name: 'View Reject Annotation' })).toBeInTheDocument();
    expect(screen.getByTestId('part-review-state')).toHaveTextContent('Reject');
    expect(capturedRows[capturedRows.length - 1].layerAvailability.annotation).toBe(true);
  });
});
