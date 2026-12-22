// Pure helpers that turn a GET /api/projects/{id}/genealogy result into the
// structures the five Genealogy views draw. No React here, so it is easy to test.

export const RELATIONS = Object.freeze({
  focus: { label: 'Selected project' },
  ancestor: { label: 'Ancestor' },
  descendant: { label: 'Descendant' },
  relative: { label: 'Other relative' },
});

export function nodeLabel(node) {
  if (!node) return '';
  if (node.status === 'restricted') return 'Restricted project';
  if (node.status === 'missing') return 'Missing project';
  return node.name || node.id;
}

export function shortId(id) {
  return String(id || '').slice(0, 8);
}

// A link written through Metadata Manager is recorded on both projects.
export function isOneSided(edge) {
  return edge.recorded_by_parent === false || edge.recorded_by_child === false;
}

function pushTo(map, key, value) {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
}

// Shortest number of steps from `start` along `next` links, excluding start.
function walk(start, next) {
  const steps = new Map();
  let frontier = [start];
  let step = 0;
  while (frontier.length) {
    step += 1;
    const layer = [];
    for (const id of frontier) {
      for (const other of next.get(id) || []) {
        if (other !== start && !steps.has(other)) {
          steps.set(other, step);
          layer.push(other);
        }
      }
    }
    frontier = layer;
  }
  return steps;
}

export function buildGenealogyModel(result, focusId) {
  const nodes = new Map((result?.nodes || []).map((node) => [node.id, node]));
  const edges = (result?.edges || []).filter((e) => nodes.has(e.parent_id) && nodes.has(e.child_id));
  const parentsOf = new Map();
  const childrenOf = new Map();
  const edgeByPair = new Map();
  edges.forEach((edge) => {
    pushTo(parentsOf, edge.child_id, edge.parent_id);
    pushTo(childrenOf, edge.parent_id, edge.child_id);
    edgeByPair.set(`${edge.parent_id}>${edge.child_id}`, edge);
  });
  const focus = nodes.has(focusId) ? focusId : (result?.root_id || null);
  const up = focus ? walk(focus, parentsOf) : new Map();
  const down = focus ? walk(focus, childrenOf) : new Map();
  const generation = new Map(focus ? [[focus, 0]] : []);
  const relation = new Map();
  nodes.forEach((node, id) => {
    if (id === focus) relation.set(id, 'focus');
    else if (up.has(id)) { relation.set(id, 'ancestor'); generation.set(id, -up.get(id)); }
    else if (down.has(id)) { relation.set(id, 'descendant'); generation.set(id, down.get(id)); }
    else relation.set(id, 'relative');
  });
  return {
    focusId: focus,
    nodes,
    edges,
    parentsOf,
    childrenOf,
    edgeByPair,
    generation,
    relation,
    oneSidedCount: edges.filter(isOneSided).length,
  };
}

const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);

// Order each generation so a node sits near the projects it links to (one
// barycenter sweep outward from the selected project).
export function orderGenerations(model) {
  const layers = new Map();
  model.generation.forEach((gen, id) => pushTo(layers, gen, id));
  const byName = (a, b) => nodeLabel(model.nodes.get(a)).localeCompare(nodeLabel(model.nodes.get(b)));
  const index = new Map();
  const ordered = new Map();
  const place = (gen, linksOf) => {
    const ids = [...(layers.get(gen) || [])].sort(byName);
    const score = (id) => mean((linksOf.get(id) || []).filter((o) => index.has(o)).map((o) => index.get(o)));
    ids.sort((a, b) => score(a) - score(b));
    ids.forEach((id, i) => index.set(id, i - (ids.length - 1) / 2));
    ordered.set(gen, ids);
  };
  place(0, new Map());
  const gens = [...layers.keys()];
  for (let g = -1; g >= Math.min(0, ...gens); g -= 1) place(g, model.childrenOf);
  for (let g = 1; g <= Math.max(0, ...gens); g += 1) place(g, model.parentsOf);
  return ordered;
}

export const CARD = Object.freeze({ width: 176, height: 56, gapAcross: 28, gapAlong: 64 });

// Hourglass layout: ancestors on one side of the selected project, descendants
// on the other. `orientation` is 'vertical' (top to bottom) or 'horizontal'.
export function layeredLayout(model, orientation = 'vertical') {
  const ordered = orderGenerations(model);
  const gens = [...ordered.keys()];
  const minGen = Math.min(0, ...gens);
  const widest = Math.max(1, ...[...ordered.values()].map((ids) => ids.length));
  const vertical = orientation === 'vertical';
  const across = vertical ? CARD.width + CARD.gapAcross : CARD.height + CARD.gapAcross;
  const along = vertical ? CARD.height + CARD.gapAlong : CARD.width + CARD.gapAlong * 1.5;
  const span = widest * across;
  const positions = new Map();
  ordered.forEach((ids, gen) => {
    const offset = (span - ids.length * across) / 2;
    ids.forEach((id, i) => {
      const a = offset + i * across;
      const b = (gen - minGen) * along;
      positions.set(id, vertical ? { x: a + CARD.gapAcross / 2, y: b } : { x: b, y: a + CARD.gapAcross / 2 });
    });
  });
  const depth = (Math.max(0, ...gens) - minGen) * along + (vertical ? CARD.height : CARD.width);
  return {
    positions,
    width: vertical ? span : depth,
    height: vertical ? depth : span,
    generations: [...ordered.entries()].sort((a, b) => a[0] - b[0]),
    minGen,
    along,
  };
}

// Ego layout: the selected project in the middle, one ring per link hop.
export function egoLayout(model, { spacing = 64, minRing = 130 } = {}) {
  const rings = new Map();
  model.nodes.forEach((node, id) => {
    if (id !== model.focusId) pushTo(rings, node.distance || 1, id);
  });
  const neighbors = (id) => [...(model.parentsOf.get(id) || []), ...(model.childrenOf.get(id) || [])];
  const angle = new Map(model.focusId ? [[model.focusId, 0]] : []);
  const polar = new Map(model.focusId ? [[model.focusId, { r: 0, a: 0 }]] : []);
  let radius = 0;
  [...rings.keys()].sort((a, b) => a - b).forEach((ring) => {
    const ids = rings.get(ring);
    radius = Math.max(radius + minRing, (ids.length * spacing) / (2 * Math.PI));
    const score = (id) => {
      const placed = neighbors(id).filter((n) => angle.has(n) && n !== model.focusId);
      return placed.length ? mean(placed.map((n) => angle.get(n))) : Number.POSITIVE_INFINITY;
    };
    const sorted = [...ids].sort((a, b) => score(a) - score(b) || nodeLabel(model.nodes.get(a)).localeCompare(nodeLabel(model.nodes.get(b))));
    sorted.forEach((id, i) => {
      // Half a step off the top keeps the ring label (drawn at the top) clear.
      const a = (2 * Math.PI * (i + 0.5)) / sorted.length - Math.PI / 2;
      angle.set(id, a);
      polar.set(id, { r: radius, a });
    });
  });
  const margin = 110;
  const size = 2 * (radius + margin);
  const positions = new Map();
  polar.forEach(({ r, a }, id) => positions.set(id, { x: size / 2 + r * Math.cos(a), y: size / 2 + r * Math.sin(a) }));
  const ringRadii = [...rings.keys()].sort((a, b) => a - b).map((ring) => {
    const first = rings.get(ring)[0];
    return { ring, r: polar.get(first).r };
  });
  return { positions, width: size, height: size, center: size / 2, ringRadii };
}

// Nested outline of ancestors (via parents) or descendants (via children).
// A project reached twice is listed again but not expanded again.
export function outlineTree(model, direction) {
  const next = direction === 'ancestors' ? model.parentsOf : model.childrenOf;
  const seen = new Set();
  const build = (id, depth) => {
    const repeat = seen.has(id);
    seen.add(id);
    const kids = repeat ? [] : (next.get(id) || []).map((other) => build(other, depth + 1));
    return { id, depth, repeat, children: kids };
  };
  return model.focusId ? build(model.focusId, 0) : null;
}

// Rows and columns for the adjacency matrix: projects in generation order,
// then other relatives by hop distance.
export function matrixOrder(model) {
  const linked = new Set(model.edges.flatMap((e) => [e.parent_id, e.child_id]));
  if (model.focusId) linked.add(model.focusId);
  const rank = (id) => (model.generation.has(id) ? model.generation.get(id) : 1000 + (model.nodes.get(id)?.distance || 0));
  return [...linked].sort((a, b) => rank(a) - rank(b) || nodeLabel(model.nodes.get(a)).localeCompare(nodeLabel(model.nodes.get(b))));
}
