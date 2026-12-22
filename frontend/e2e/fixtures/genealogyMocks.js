// Mocked GET /api/projects/{id}/genealogy for the Genealogy subtab.
const ROOT = 'proj-inspection';

function node(id, name, distance, extra = {}) {
  return {
    id, name, distance, status: 'ok', project_type: 'PT1', archived: false, description: null,
    created_at: '2026-11-02T10:00:00Z', image_count: 12, part_count: 3, hidden_links: 0, ...extra,
  };
}

function edge(parent, child, extra = {}) {
  return { parent_id: parent, child_id: child, recorded_by_parent: true, recorded_by_child: true, ...extra };
}

const NODES = [
  node(ROOT, 'Inspection project', 0),
  node('lot-a', 'Casting lot A', 1),
  node('lot-b', 'Casting lot B', 1),
  node('raw', 'Raw material 2026-07', 2, { hidden_links: 3 }),
  node('sister', 'Sister assembly', 2),
  node('sub-1', 'Subassembly 1', 1),
  node('sub-2', 'Subassembly 2', 1, { archived: true }),
  node('final', 'Final assembly', 2),
  { id: 'secret-proj', status: 'restricted', name: null, distance: 1, hidden_links: 0, image_count: 0, part_count: 0, archived: false },
];

const EDGES = [
  edge('raw', 'lot-a'),
  edge('raw', 'lot-b'),
  edge('lot-a', ROOT),
  edge('lot-b', ROOT),
  edge('lot-a', 'sister'),
  edge('secret-proj', ROOT, { recorded_by_parent: null }),
  edge(ROOT, 'sub-1'),
  edge(ROOT, 'sub-2', { recorded_by_parent: false }),
  edge('sub-1', 'final'),
  edge('sub-2', 'final'),
];

async function mockGenealogy(page) {
  const requests = [];
  await page.route('**/api/projects/*/genealogy*', async (route) => {
    const url = new URL(route.request().url());
    const id = decodeURIComponent(url.pathname.split('/')[3]);
    requests.push({ id, depth: Number(url.searchParams.get('depth')) });
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ root_id: id, depth: 3, truncated: false, nodes: NODES, edges: EDGES }),
    });
  });
  return { requests };
}

module.exports = { mockGenealogy, GENEALOGY_ROOT: ROOT };
