// Mocked Metadata Manager endpoints for Playwright. Register after the
// project mocks: Playwright tries the newest route first.
const MM = /^https?:\/\/[^/]+\/api\/projects\/[^/]+\/metadata-manager\//;
const PROJECTS = /^https?:\/\/[^/]+\/api\/projects\/?(\?.*)?$/;

const IMAGES = [
  { id: 'img-1', filename: 'lot7_A_001.png', metadata: { grade: 'A', pixel_dtype: 'uint8' } },
  { id: 'img-2', filename: 'lot7_B_002.png', metadata: { grade: 'B', pixel_dtype: 'uint8', storage_status: 'uploaded' } },
  { id: 'img-3', filename: 'lot8_A_003.png', metadata: { grade: 'A', pixel_dtype: 'uint16' } },
];
const CATEGORY = { pixel_dtype: 'derived', storage_status: 'internal' };

// The selection/metadata response for a set of images (mirrors keys.py).
function keySummaries(images) {
  const counts = {};
  images.forEach((image) => Object.entries(image.metadata).forEach(([key, value]) => {
    counts[key] = counts[key] || {};
    counts[key][value] = (counts[key][value] || 0) + 1;
  }));
  return Object.keys(counts).sort().map((key) => {
    const values = Object.entries(counts[key]).map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count);
    return {
      key, category: CATEGORY[key] || 'user', image_count: values.reduce((sum, entry) => sum + entry.count, 0),
      distinct_values: values.length, values,
    };
  });
}

function matchedImages(selection) {
  return JSON.stringify(selection).includes('lot7') ? IMAGES.slice(0, 2) : IMAGES;
}

// Apply set and remove operations (with an optional `only`) like planning.py.
function inOnly(only, image, metadata) {
  if (!only) return true;
  if (only.type === 'images') return only.ids.includes(image.id);
  return String(metadata[only.key]) === only.value;
}

function planImages(body) {
  return matchedImages(body.selection).map((image) => {
    const after = { ...image.metadata };
    body.operations.forEach((operation) => {
      if (!inOnly(operation.only, image, after)) return;
      if (operation.op === 'set') after[operation.key] = operation.value;
      if (operation.op === 'remove') delete after[operation.key];
    });
    const changes = {};
    new Set([...Object.keys(image.metadata), ...Object.keys(after)]).forEach((key) => {
      if (image.metadata[key] !== after[key]) changes[key] = { from: image.metadata[key], to: after[key] };
    });
    return { image, after, changes: Object.keys(changes).length ? changes : null };
  });
}

function json(route, body, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

function batch(version, extra = {}) {
  return {
    id: `batch-${version}`, project_id: 'proj-inspection', project_name: null, scope: 'image', version, kind: 'change',
    actor: 'role-check@example.com', at: '2026-12-09T12:00:00Z', summary: { changed: 2 },
    selection: null, operations: [{ op: 'set', key: 'reviewed', value: true }], revert_info: null,
    reverted_by: [], item_count: 2, ...extra,
  };
}

async function mockMetadataManager(page, { history = [] } = {}) {
  const requests = [];
  const batches = [...history];
  await page.route(PROJECTS, (route) => json(route, [
    { id: 'proj-inspection', name: 'Inspection Workbench', meta_group_id: 'qa-team' },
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
      const sample = matchedImages(body.selection);
      return json(route, { total: 3, matched: sample.length, sample: sample.map(({ id, filename }) => ({ id, filename })) });
    }
    if (path === 'selection/metadata') {
      const matched = matchedImages(body.selection);
      const image = body.image_id ? matched.find((entry) => entry.id === body.image_id) : null;
      return json(route, {
        total: 3, matched: matched.length, image: image ? { id: image.id, filename: image.filename } : null,
        keys: keySummaries(image ? [image] : matched),
      });
    }
    if (path === 'project/metadata') {
      return json(route, { entries: [
        { key: 'customer', value: 'Acme', truncated: false, category: 'user' },
        { key: 'inspection_workbench.project_configuration', value: '{"version": 1}', truncated: false, category: 'internal' },
      ] });
    }
    if (path === 'preview') {
      const planned = planImages(body);
      const changed = planned.filter((entry) => entry.changes);
      const shown = body.view_image_id ? planned.filter((entry) => entry.image.id === body.view_image_id) : planned;
      return json(route, {
        token: 'preview-token-0001', total_images: 3,
        summary: { selected: planned.length, changed: changed.length, unchanged: planned.length - changed.length,
          added: 0, modified: changed.length, removed: 0, conflicts: 0 },
        per_key: [],
        items: changed.map(({ image, changes }) => ({ image_id: image.id, filename: image.filename, changes, conflicts: [] })),
        item_total: changed.length, offset: 0, limit: 100,
        after_keys: keySummaries(shown.map((entry) => ({ metadata: entry.after }))),
        after_image: body.view_image_id ? { id: shown[0].image.id, filename: shown[0].image.filename } : null,
      });
    }
    if (path === 'apply') {
      const changed = planImages(body).filter((entry) => entry.changes).length;
      const next = batch(batches.length + 1, { operations: body.operations, summary: { changed }, item_count: changed });
      batches.unshift(next);
      return json(route, { batch: next, changed, skipped: 0 });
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
