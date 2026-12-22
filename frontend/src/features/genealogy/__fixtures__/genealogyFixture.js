// grand -> parent -> root -> child -> grandchild; parent -> sibling; secret is restricted.
const node = (id, name, distance, extra = {}) => ({
  id, name, distance, status: 'ok', project_type: 'PT1', archived: false,
  image_count: 2, part_count: 1, hidden_links: 0, ...extra,
});
const edge = (parent, child, extra = {}) => ({
  parent_id: parent, child_id: child, recorded_by_parent: true, recorded_by_child: true, ...extra,
});

export const GENEALOGY = {
  root_id: 'root',
  depth: 3,
  truncated: false,
  nodes: [
    node('root', 'Root', 0),
    node('parent', 'Parent', 1),
    node('child', 'Child', 1),
    node('grand', 'Grand', 2, { hidden_links: 2 }),
    node('sibling', 'Sibling', 2),
    node('grandchild', 'Grandchild', 2),
    { id: 'secret', status: 'restricted', name: null, distance: 1, hidden_links: 0, image_count: 0, part_count: 0 },
  ],
  edges: [
    edge('grand', 'parent'),
    edge('parent', 'root'),
    edge('parent', 'sibling'),
    edge('root', 'child'),
    edge('child', 'grandchild', { recorded_by_parent: false }),
    edge('secret', 'root', { recorded_by_parent: null }),
  ],
};
