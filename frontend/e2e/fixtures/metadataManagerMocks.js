// Mocked Metadata Manager endpoints for Playwright. Register after the
// project mocks: Playwright tries the newest route first.
const MM = /^https?:\/\/[^/]+\/api\/projects\/[^/]+\/metadata-manager\//;
const PROJECTS = /^https?:\/\/[^/]+\/api\/projects\/?(\?.*)?$/;

const IMAGES = [
  { id: 'img-1', filename: 'lot7_A_001.png', metadata: { grade: 'A' } },
  { id: 'img-2', filename: 'lot7_B_002.png', metadata: { grade: 'B' } },
  { id: 'img-3', filename: 'lot8_A_003.png', metadata: { grade: 'A' } },
];

function json(route, body, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

function batch(version, extra = {}) {
  return {
    id: `batch-${version}`, project_id: 'proj-pt1', project_name: null, scope: 'image', version, kind: 'change',
    actor: 'role-check@example.com', at: '2026-12-09T12:00:00Z', summary: { changed: 2 },
    selection: null, operations: [{ op: 'set', key: 'reviewed', value: true }], revert_info: null,
    reverted_by: [], item_count: 2, ...extra,
  };
}

async function mockMetadataManager(page, { history = [] } = {}) {
  const requests = [];
  const batches = [...history];
  await page.route(PROJECTS, (route) => json(route, [
    { id: 'proj-pt1', name: 'Inspection Workbench PT1', meta_group_id: 'qa-team' },
    { id: 'proj-locked', name: 'Locked Lot', meta_group_id: 'qa-team', is_archived: true },
  ]));
  await page.route(MM, (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.split('/metadata-manager/')[1];
    const body = request.method() === 'POST' ? request.postDataJSON() : null;
    requests.push({ path, body });
    if (path === 'keys') {
      return json(route, { total_images: 3, keys: [{ key: 'grade', image_count: 3, distinct_values: 2, values: [{ value: 'A', count: 2 }, { value: 'B', count: 1 }] }] });
    }
    if (path === 'selection') {
      const text = JSON.stringify(body.selection);
      const sample = text.includes('lot7') ? IMAGES.slice(0, 2) : IMAGES;
      return json(route, { total: 3, matched: sample.length, sample: sample.map(({ id, filename }) => ({ id, filename })) });
    }
    if (path === 'preview') {
      const items = IMAGES.slice(0, 2).map((image) => ({
        image_id: image.id, filename: image.filename, changes: { reviewed: { to: true } }, conflicts: [],
      }));
      return json(route, {
        token: 'preview-token-0001', total_images: 3,
        summary: { selected: 2, changed: 2, unchanged: 0, added: 2, modified: 0, removed: 0, conflicts: 0 },
        per_key: [{ key: 'reviewed', added: 2, changed: 0, removed: 0 }],
        items, item_total: 2, offset: 0, limit: 100,
      });
    }
    if (path === 'apply') {
      const next = batch(batches.length + 1);
      batches.unshift(next);
      return json(route, { batch: next, changed: 2, skipped: 0 });
    }
    if (path === 'history') {
      const scope = new URL(request.url()).searchParams.get('scope');
      const rows = batches.filter((entry) => entry.scope === scope);
      return json(route, { batches: rows, total: rows.length });
    }
    if (path.startsWith('history/')) return json(route, { items: [], total: 0 });
    if (path === 'project/preview') {
      return json(route, {
        token: 'project-token-0001', blocking: true, conflicts: [], changes: [], linked_changes: [],
        links: [{ project_id: 'proj-locked', project_name: 'Locked Lot', relation: 'parent', action: 'none', error: 'Locked Lot is archived.' }],
      });
    }
    return json(route, { detail: `unmocked ${path}` }, 404);
  });
  return { requests, batch };
}

module.exports = { mockMetadataManager, metadataBatch: batch };
