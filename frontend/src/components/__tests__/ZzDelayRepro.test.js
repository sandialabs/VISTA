import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import InspectionWorkbenchPanel from '../InspectionWorkbenchPanel';
import { Pt3FocusedWorkbench } from '../../features/inspectionWorkbench/Pt3FocusedWorkbench';

jest.setTimeout(30000);

function json(body, status = 200) {
  return new Promise((r) => setTimeout(r, 150)).then(() => jsonNow(body, status));
}
function jsonNow(body, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => 'application/json' },
    json: async () => body,
  });
}

// In-memory stand-in for the parts API that follows the backend contract:
// only a real state change writes a history row; rows are returned newest first.
function createReviewBackend() {
  const state = {
    parts: [
      { id: 'part-1', project_id: 'proj-1', batch_id: null, serial_number: 'SN-001', review_state: 'unreviewed', metadata: {} },
      { id: 'part-2', project_id: 'proj-1', batch_id: null, serial_number: 'SN-002', review_state: 'unreviewed', metadata: {} },
    ],
    events: [],
    tick: 0,
  };
  function handle(url, options = {}) {
    const method = options.method || 'GET';
    const history = url.match(/\/parts\/([^/]+)\/review-history$/);
    if (history) {
      const items = state.events.filter((event) => event.part_id === history[1]).slice().reverse();
      return json({ part_id: history[1], items });
    }
    const patch = method === 'PATCH' && url.match(/\/parts\/([^/?]+)$/);
    if (patch) {
      const part = state.parts.find((item) => item.id === patch[1]);
      const next = JSON.parse(options.body).review_state;
      const at = new Date(Date.UTC(2026, 11, 18, 9, 0, state.tick++)).toISOString();
      if (part.review_state !== next) {
        const action = { pass: 'pass', unreviewed: 'reset' }[next] || 'reject';
        state.events.push({
          id: `event-${state.events.length + 1}`,
          part_id: part.id,
          from_state: part.review_state,
          to_state: next,
          action,
          source: 'button',
          actor: 'inspector@example.com',
          actor_display: 'Inspector Ida',
          at,
        });
      }
      Object.assign(part, { review_state: next, review_state_updated_at: at });
      return json({ ...part });
    }
    return null;
  }
  return { state, handle };
}

function mockFetch(backend) {
  global.fetch = jest.fn((url, options = {}) => {
    const response = backend.handle(url, options);
    if (response) return response;
    if (url.includes('/configuration')) return json({ config: {}, project_type: 'PT1' });
    if (url.includes('/workspace-state')) return json({ state: {} });
    if (url.includes('/metadata-dict')) return json({});
    if (url.endsWith('/batches')) return json([]);
    if (url.includes('/ncrs')) return json({ ncrs: [] });
    if (/\/parts(\?|$)/.test(url)) return json(backend.state.parts.map((part) => ({ ...part })));
    if (url.includes('/annotations')) return json({ annotations: [] });
    if (url.includes('/images-page?')) return json({ items: [], total: 0, has_more: false });
    if (url.includes('/images')) return json([]);
    return json({});
  });
}

const historyRows = () => within(screen.getByTestId('review-history-list')).queryAllByTestId('review-history-entry');

describe('Inspection History tab', () => {
  test('sits between Annotations and NCR and logs each Pass, Reject and Reset', async () => {
    const backend = createReviewBackend();
    mockFetch(backend);
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" readOnly={false} />);
    const historyTab = await screen.findByRole('tab', { name: 'History' });
    const rightTabset = screen.getByTestId('inspection-right-tabset');
    const labels = within(rightTabset)
      .getAllByRole('tab')
      .filter((tab) => !tab.closest('.annotation-list-tabs'))
      .map((tab) => tab.textContent);
    expect(labels.slice(0, 3)).toEqual(['Annotations', 'History', 'NCR']);

    fireEvent.click(historyTab);
    const pane = await screen.findByRole('region', { name: 'Review history' });
    expect(await within(pane).findByText('No review history yet.')).toBeInTheDocument();

    const clickAndWait = async (name, count) => {
      fireEvent.click(screen.getByRole('button', { name }));
      await waitFor(() => expect(historyRows()).toHaveLength(count));
    };
    await clickAndWait('Pass', 1);
    await clickAndWait('Reject', 2);
    await clickAndWait('Reset', 3);

    const rows = historyRows();
    expect(rows.map((row) => row.querySelector('.review-history-badge').textContent)).toEqual(['Reset', 'Reject', 'Pass']);
    expect(rows[0]).toHaveTextContent('By Inspector Ida');
    expect(backend.state.events.map((event) => event.part_id)).toEqual(['part-1', 'part-1', 'part-1']);
  });
});

describe('PT3 side tabs', () => {
  test('offer Annotations, History and NCR', () => {
    render(
      <Pt3FocusedWorkbench
        selectedPart={null}
        summary={{ batchCount: 0, partCount: 0, reviewSummary: { pass: 0, reject_confirmed: 0, reject_pending: 0 } }}
        review={{ readOnly: true, savingPartId: null, onReview: () => {} }}
        annotationsPane={<div>annotations pane</div>}
        historyPane={<div>history pane</div>}
        ncrPane={<div>ncr pane</div>}
      />,
    );
    const sideTabs = screen.getByRole('tablist', { name: 'Inspection side panel' });
    expect(within(sideTabs).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Annotations', 'History', 'NCR']);
    fireEvent.click(within(sideTabs).getByRole('tab', { name: 'History' }));
    expect(screen.getByText('history pane')).toBeInTheDocument();
    expect(screen.queryByText('annotations pane')).not.toBeInTheDocument();
  });
});
