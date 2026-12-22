import {
  buildGenealogyModel, egoLayout, layeredLayout, matrixOrder, nodeLabel, outlineTree,
} from '../genealogyModel';
import { GENEALOGY } from '../__fixtures__/genealogyFixture';

const model = () => buildGenealogyModel(GENEALOGY, 'root');

test('classifies relations and generations around the focus', () => {
  const m = model();
  expect(Object.fromEntries(m.relation)).toEqual({
    root: 'focus', parent: 'ancestor', grand: 'ancestor', secret: 'ancestor',
    child: 'descendant', grandchild: 'descendant', sibling: 'relative',
  });
  expect(m.generation.get('grand')).toBe(-2);
  expect(m.generation.get('grandchild')).toBe(2);
  expect(m.generation.has('sibling')).toBe(false);
  expect(m.oneSidedCount).toBe(1);
});

test('refocusing changes relations', () => {
  const m = buildGenealogyModel(GENEALOGY, 'parent');
  expect(m.relation.get('sibling')).toBe('descendant');
  expect(m.relation.get('root')).toBe('descendant');
  expect(m.relation.get('grand')).toBe('ancestor');
});

test('labels restricted and missing projects without names', () => {
  expect(nodeLabel({ status: 'restricted', id: 'x' })).toBe('Restricted project');
  expect(nodeLabel({ status: 'missing', id: 'x' })).toBe('Missing project');
});

test.each(['vertical', 'horizontal'])('%s layout places generations in order without overlap', (orientation) => {
  const layout = layeredLayout(model(), orientation);
  const axis = orientation === 'vertical' ? 'y' : 'x';
  const p = (id) => layout.positions.get(id)[axis];
  expect(p('grand')).toBeLessThan(p('parent'));
  expect(p('parent')).toBeLessThan(p('root'));
  expect(p('root')).toBeLessThan(p('child'));
  expect(layout.positions.has('sibling')).toBe(false);
  const keys = [...layout.positions.values()].map((pos) => `${Math.round(pos.x)},${Math.round(pos.y)}`);
  expect(new Set(keys).size).toBe(keys.length);
});

test('ego layout centers the focus and puts farther projects on outer rings', () => {
  const layout = egoLayout(model());
  const r = (id) => Math.hypot(layout.positions.get(id).x - layout.center, layout.positions.get(id).y - layout.center);
  expect(r('root')).toBe(0);
  expect(r('grand')).toBeGreaterThan(r('parent'));
  expect(layout.ringRadii.map((ring) => ring.ring)).toEqual([1, 2]);
});

test('outline trees nest ancestors and descendants', () => {
  const up = outlineTree(model(), 'ancestors');
  expect(up.children.map((c) => c.id).sort()).toEqual(['parent', 'secret']);
  expect(up.children.find((c) => c.id === 'parent').children[0].id).toBe('grand');
  const down = outlineTree(model(), 'descendants');
  expect(down.children[0].children[0].id).toBe('grandchild');
});

test('outline lists a project reached twice once expanded', () => {
  const result = {
    root_id: 'a',
    nodes: ['a', 'b', 'c', 'd'].map((id) => ({ id, name: id, status: 'ok', distance: 1 })),
    edges: [['a', 'b'], ['a', 'c'], ['b', 'd'], ['c', 'd']].map(([p, c]) => ({ parent_id: p, child_id: c, recorded_by_parent: true, recorded_by_child: true })),
  };
  const tree = outlineTree(buildGenealogyModel(result, 'a'), 'descendants');
  const ds = tree.children.map((c) => c.children[0]);
  expect(ds.map((d) => d.repeat)).toEqual([false, true]);
});

test('matrix orders by generation then relatives', () => {
  expect(matrixOrder(model())).toEqual(['grand', 'parent', 'secret', 'root', 'child', 'grandchild', 'sibling']);
});
