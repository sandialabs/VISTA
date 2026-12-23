import React from 'react';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import { ReviewHistoryPane, reviewHistoryEntryLabel } from '../ReviewHistoryPane';
import useInspectionReviewHistory from '../useInspectionReviewHistory';

const PART = { id: 'part-1', serial_number: 'SN-001', review_state: 'pass' };

function json(body, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => 'application/json' },
    json: async () => body,
  });
}

describe('reviewHistoryEntryLabel', () => {
  test.each([
    [{ action: 'pass', source: 'button' }, 'Pass'],
    [{ action: 'reset', source: 'button' }, 'Reset'],
    [{ action: 'reject', source: 'button' }, 'Reject'],
    [{ action: 'reject', source: 'annotation' }, 'Reject (annotation)'],
    [{ action: 'reject', source: 'recalibration' }, 'Reject (system)'],
    [{ action: 'pass', source: 'creation' }, 'Pass (set at creation)'],
    [{ action: 'weird', source: 'button' }, 'Changed'],
  ])('%j -> %s', (entry, expected) => {
    expect(reviewHistoryEntryLabel(entry)).toBe(expected);
  });
});

describe('ReviewHistoryPane', () => {
  test('asks for a part when none is selected', () => {
    render(<ReviewHistoryPane selectedPart={null} reviewHistory={{ entries: [] }} />);
    expect(screen.getByText('Select a part to view its review history.')).toBeInTheDocument();
  });

  test('shows the empty, loading and error states', () => {
    const { rerender } = render(<ReviewHistoryPane selectedPart={PART} reviewHistory={{ entries: [], loading: true }} />);
    expect(screen.getByText('Loading review history…')).toBeInTheDocument();
    rerender(<ReviewHistoryPane selectedPart={PART} reviewHistory={{ entries: [], error: 'Boom' }} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Boom');
    expect(screen.getByText('No review history yet.')).toBeInTheDocument();
  });

  test('lists action, user and time, falling back to the stored actor', () => {
    render(
      <ReviewHistoryPane
        selectedPart={PART}
        reviewHistory={{
          entries: [
            { id: 'e2', action: 'reject', source: 'annotation', actor: 'a@example.com', actor_display: '', at: '2026-12-18T09:05:00Z' },
            { id: 'e1', action: 'pass', source: 'button', actor: 'a@example.com', actor_display: 'Ann', at: '2026-12-18T09:00:00Z' },
          ],
        }}
      />,
    );
    const rows = screen.getAllByTestId('review-history-entry');
    expect(rows[0]).toHaveTextContent('Reject (annotation)');
    expect(rows[0]).toHaveTextContent('By a@example.com');
    expect(rows[1]).toHaveTextContent('By Ann');
    expect(rows[1].textContent).toMatch(/2026/);
  });
});

describe('useInspectionReviewHistory', () => {
  test('reloads when the review state changes and drops stale part responses', async () => {
    const resolvers = {};
    global.fetch = jest.fn((url) => new Promise((resolve) => {
      const partId = url.match(/parts\/([^/]+)\/review-history/)[1];
      (resolvers[partId] = resolvers[partId] || []).push(resolve);
    }));
    const { result, rerender } = renderHook((props) => useInspectionReviewHistory(props), {
      initialProps: { projectId: 'proj-1', selectedPart: PART },
    });
    await act(async () => {
      resolvers['part-1'].shift()(await json({ items: [{ id: 'e1' }] }));
    });
    await waitFor(() => expect(result.current.entries).toEqual([{ id: 'e1' }]));

    rerender({ projectId: 'proj-1', selectedPart: { ...PART, review_state: 'unreviewed' } });
    expect(global.fetch).toHaveBeenCalledTimes(2);

    // Switch parts before the part-1 reload answers; its late answer is ignored.
    rerender({ projectId: 'proj-1', selectedPart: { id: 'part-2', review_state: 'unreviewed' } });
    expect(result.current.entries).toEqual([]);
    await act(async () => {
      resolvers['part-1'].shift()(await json({ items: [{ id: 'late' }] }));
      resolvers['part-2'].shift()(await json({ items: [{ id: 'p2' }] }));
    });
    await waitFor(() => expect(result.current.entries).toEqual([{ id: 'p2' }]));
  });
});
