import React, { useMemo } from 'react';
import { CARD, layeredLayout } from '../genealogyModel';
import { EdgePath, GraphFrame, NodeCard } from '../GraphParts';

function generationName(gen) {
  if (gen === 0) return 'Selected';
  const steps = Math.abs(gen);
  if (steps === 1) return gen < 0 ? 'Parents' : 'Children';
  if (steps === 2) return gen < 0 ? 'Grandparents' : 'Grandchildren';
  return `${steps} generations ${gen < 0 ? 'up' : 'down'}`;
}

// Vertical (ancestors above, descendants below) or horizontal (ancestors on
// the left, descendants on the right) hourglass tree around the selected project.
export default function TreeView({ model, orientation, selectedId, onSelect }) {
  const vertical = orientation === 'vertical';
  const layout = useMemo(() => layeredLayout(model, orientation), [model, orientation]);
  const gutter = vertical ? 96 : 0;
  const header = vertical ? 0 : 28;
  const anchors = (id, side) => {
    const p = layout.positions.get(id);
    if (vertical) return { x: p.x + gutter + CARD.width / 2, y: p.y + header + (side === 'out' ? CARD.height : 0) };
    return { x: p.x + (side === 'out' ? CARD.width : 0), y: p.y + header + CARD.height / 2 };
  };
  const shown = model.edges.filter((e) => layout.positions.has(e.parent_id) && layout.positions.has(e.child_id));
  const hiddenRelatives = [...model.relation.values()].filter((r) => r === 'relative').length;
  const footer = hiddenRelatives > 0 ? (
    <p className="muted genealogy-note">
      {hiddenRelatives === 1
        ? '1 related project is not a direct ancestor or descendant; it is'
        : `${hiddenRelatives} related projects are not direct ancestors or descendants; they are`}
      {' '}shown in the Ego graph, Outline and Link matrix views.
    </p>
  ) : null;
  return (
    <GraphFrame
      label={`${vertical ? 'Vertical' : 'Horizontal'} genealogy tree`}
      width={layout.width + gutter}
      height={layout.height + header + 8}
      footer={footer}
    >
      {layout.generations.map(([gen]) => {
        const offset = (gen - layout.minGen) * layout.along;
        return vertical ? (
          <text key={gen} className="genealogy-axis-label" x="4" y={offset + CARD.height / 2 + 4}>{generationName(gen)}</text>
        ) : (
          <text key={gen} className="genealogy-axis-label" x={offset + CARD.width / 2} y="16" textAnchor="middle">{generationName(gen)}</text>
        );
      })}
      {shown.map((edge) => (
        <EdgePath
          key={`${edge.parent_id}>${edge.child_id}`}
          edge={edge}
          from={anchors(edge.parent_id, 'out')}
          to={anchors(edge.child_id, 'in')}
          vertical={vertical}
        />
      ))}
      {[...layout.positions.entries()].map(([id, p]) => (
        <NodeCard
          key={id}
          model={model}
          id={id}
          x={p.x + gutter}
          y={p.y + header}
          selectedId={selectedId}
          onSelect={onSelect}
        />
      ))}
    </GraphFrame>
  );
}
