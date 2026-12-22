const path = require('path');
const { test, expect } = require('@playwright/test');
const { mockInspectionWorkbenchRoutes } = require('../fixtures/inspectionWorkbenchMocks');
const { API_REQUEST } = require('../fixtures/apiRoutes');

const artifactDir = path.resolve(__dirname, '../../artifacts');

// In-memory review history following the backend contract: a PATCH that
// changes a part's review_state writes one row; unchanged clicks write none.
// Registered after the shared workbench mock so it is matched first; the PATCH
// then falls back to the shared mock, which returns the updated part.
async function mockReviewHistoryRoutes(page, { user }) {
  const state = { events: [], partStates: {}, clock: 0 };
  await page.route(API_REQUEST, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const history = url.pathname.match(/^\/api\/projects\/[^/]+\/parts\/([^/]+)\/review-history$/);
    if (history && request.method() === 'GET') {
      const items = state.events.filter((event) => event.part_id === history[1]).slice().reverse();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ part_id: history[1], items }),
      });
      return;
    }
    const patch = url.pathname.match(/^\/api\/projects\/[^/]+\/parts\/([^/]+)$/);
    if (patch && request.method() === 'PATCH') {
      const partId = patch[1];
      const next = request.postDataJSON()?.review_state;
      const previous = state.partStates[partId] || 'unreviewed';
      if (next && next !== previous) {
        state.events.push({
          id: `event-${state.events.length + 1}`,
          part_id: partId,
          from_state: previous,
          to_state: next,
          action: { pass: 'pass', unreviewed: 'reset' }[next] || 'reject',
          source: 'button',
          actor: user.email,
          actor_display: user.username,
          at: new Date(Date.UTC(2026, 11, 18, 9, 30, state.clock++)).toISOString(),
        });
        state.partStates[partId] = next;
      }
    }
    await route.fallback();
  });
  return state;
}

test('History tab logs Pass, Reject and Reset with user and time', async ({ page }) => {
  const { projectId } = await mockInspectionWorkbenchRoutes(page, { type: 'PT1', scenario: 'basic' });
  const historyState = await mockReviewHistoryRoutes(page, {
    user: { email: 'inspector@example.com', username: 'Inspector Ida' },
  });

  await page.setViewportSize({ width: 1600, height: 1100 });
  await page.goto(`/project/${projectId}`, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Inspection', exact: true }).click();

  const tabButtons = page.locator('.flexlayout__tab_button');
  await expect(tabButtons.filter({ hasText: /^History$/ })).toBeVisible();
  const labels = await tabButtons.allTextContents();
  const annotationsIndex = labels.indexOf('Annotations');
  expect(labels.slice(annotationsIndex, annotationsIndex + 3)).toEqual(['Annotations', 'History', 'NCR']);

  await tabButtons.filter({ hasText: /^History$/ }).click();
  const pane = page.getByRole('region', { name: 'Review history' });
  await expect(pane).toBeVisible();
  await expect(pane.getByText('No review history yet.')).toBeVisible();

  const actions = page.locator('.workbench-detail-actions');
  const rows = pane.getByTestId('review-history-entry');
  await actions.getByRole('button', { name: 'Pass', exact: true }).click();
  await expect(rows).toHaveCount(1);
  // Pressing Pass again does not change the state, so nothing is logged.
  await actions.getByRole('button', { name: 'Pass', exact: true }).click();
  await actions.getByRole('button', { name: 'Reject', exact: true }).click();
  await expect(rows).toHaveCount(2);
  await actions.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(rows).toHaveCount(3);

  await expect(rows.locator('.review-history-badge')).toHaveText(['Reset', 'Reject', 'Pass']);
  await expect(rows.first()).toContainText('By Inspector Ida');
  await expect(rows.first()).toContainText('2026');
  expect(historyState.events).toHaveLength(3);

  await page.mouse.move(0, 0);
  await page.screenshot({ path: path.join(artifactDir, 'inspection-review-history.png') });
});
