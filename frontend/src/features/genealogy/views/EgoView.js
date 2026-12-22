import React, { useMemo } from 'react';
import { egoLayout, isOneSided, nodeLabel } from '../genealogyModel';
import { activateOnKey, GraphFrame, nodeAriaLabel, nodeClassName } from '../GraphParts';

const RADIUS = 18;
const FOCUS_RADIUS = 28;

function clip(text, max = 18) {
  return text.length > max ? `${text.slice(0, max - 1)}...` : text;
}

// Shorten a line so the arrow head stops at the circle's edge.
function trimmed(from, to, r) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: to.x - (dx / len) * (r + 3), y: to.y - (dy / len) * (r + 3) };
}

// Ego-centric graph: the selected project in the center and every linked
// project on rings by the number of link hops away, parents and children alike.
export default function EgoView({ model, selectedId, onSelect }) {
  const layout = useMemo(() => egoLayout(model), [model]);
  const radiusOf = (id) => (id === model.focusId ? FOCUS_RADIUS : RADIUS);
  return (
    <GraphFrame label="Ego-centric genealogy graph" width={layout.width} height={layout.height}>
      {layout.ringRadii.map(({ ring, r }) => (
        <g key={ring}>
          <circle className="genealogy-ring" cx={layout.center} cy={layout.center} r={r} />
          <text className="genealogy-axis-label" x={layout.center + 4} y={layout.center - r - 6}>
            {ring} {ring === 1 ? 'link' : 'links'} away
          </text>
        </g>
      ))}
      {model.edges.map((edge) => {
        const from = layout.positions.get(edge.parent_id);
        const to = layout.positions.get(edge.child_id);
        if (!from || !to) return null;
        const end = trimmed(from, to, radiusOf(edge.child_id));
        return (
          <line
            key={`${edge.parent_id}>${edge.child_id}`}
            className={`genealogy-edge ${isOneSided(edge) ? 'genealogy-edge-one-sided' : ''}`}
            x1={from.x}
            y1={from.y}
            x2={end.x}
            y2={end.y}
            markerEnd="url(#genealogy-arrow)"
          />
        );
      })}
      {[...layout.positions.entries()].map(([id, p]) => {
        const node = model.nodes.get(id);
        const r = radiusOf(id);
        return (
          <g
            key={id}
            className={nodeClassName(model, id, selectedId)}
            transform={`translate(${p.x}, ${p.y})`}
            role="button"
            tabIndex={0}
            aria-label={nodeAriaLabel(model, id)}
            aria-pressed={id === selectedId}
            onClick={() => onSelect(id)}
            onKeyDown={activateOnKey(() => onSelect(id))}
          >
            <title>{nodeLabel(node)}</title>
            <circle className="genealogy-hit" r={r + 8} />
            <circle className="genealogy-dot" r={r} />
            {node.hidden_links > 0 && (
              <text className="genealogy-dot-more" y="4" textAnchor="middle">+{node.hidden_links}</text>
            )}
            <text className="genealogy-dot-label" y={r + 16} textAnchor="middle">{clip(nodeLabel(node))}</text>
          </g>
        );
      })}
    </GraphFrame>
  );
}
