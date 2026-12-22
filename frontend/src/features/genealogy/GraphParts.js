import React, { useState } from 'react';
import { CARD, isOneSided, nodeLabel, RELATIONS, shortId } from './genealogyModel';

const ZOOM_STEPS = [0.5, 0.67, 0.8, 1, 1.25, 1.5];

// Scrollable SVG canvas with zoom buttons shared by the graph views.
export function GraphFrame({ label, width, height, children, footer }) {
  const [zoomIndex, setZoomIndex] = useState(3);
  const zoom = ZOOM_STEPS[zoomIndex];
  return (
    <div className="genealogy-frame">
      <div className="genealogy-zoom" role="group" aria-label="Zoom">
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setZoomIndex((i) => Math.max(0, i - 1))} disabled={zoomIndex === 0} aria-label="Zoom out">-</button>
        <span className="genealogy-zoom-value" aria-live="polite">{Math.round(zoom * 100)}%</span>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setZoomIndex((i) => Math.min(ZOOM_STEPS.length - 1, i + 1))} disabled={zoomIndex === ZOOM_STEPS.length - 1} aria-label="Zoom in">+</button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setZoomIndex(3)}>Reset</button>
      </div>
      <div className="genealogy-canvas">
        <svg
          role="group"
          aria-label={label}
          width={Math.max(width, 1) * zoom}
          height={Math.max(height, 1) * zoom}
          viewBox={`0 0 ${Math.max(width, 1)} ${Math.max(height, 1)}`}
        >
          <defs>
            <marker id="genealogy-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" className="genealogy-arrow-head" />
            </marker>
          </defs>
          {children}
        </svg>
      </div>
      {footer}
    </div>
  );
}

export function activateOnKey(handler) {
  return (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      handler();
    }
  };
}

export function nodeClassName(model, id, selectedId) {
  const node = model.nodes.get(id);
  return [
    'genealogy-node',
    `genealogy-rel-${model.relation.get(id)}`,
    `genealogy-status-${node?.status || 'ok'}`,
    node?.archived ? 'genealogy-archived' : '',
    id === selectedId ? 'genealogy-selected' : '',
  ].filter(Boolean).join(' ');
}

export function nodeAriaLabel(model, id) {
  const node = model.nodes.get(id);
  const relation = RELATIONS[model.relation.get(id)]?.label || '';
  const archived = node?.archived ? ', archived' : '';
  return `${nodeLabel(node)}, ${relation.toLowerCase()}${archived}`;
}

function clip(text, max) {
  return text.length > max ? `${text.slice(0, max - 1)}...` : text;
}

// A project card for the tree views (top-left corner at x, y).
export function NodeCard({ model, id, x, y, selectedId, onSelect }) {
  const node = model.nodes.get(id);
  const label = nodeLabel(node);
  const detail = node.status === 'ok'
    ? `${node.part_count} parts, ${node.image_count} images`
    : shortId(node.id);
  return (
    <g
      className={nodeClassName(model, id, selectedId)}
      transform={`translate(${x}, ${y})`}
      role="button"
      tabIndex={0}
      aria-label={nodeAriaLabel(model, id)}
      aria-pressed={id === selectedId}
      onClick={() => onSelect(id)}
      onKeyDown={activateOnKey(() => onSelect(id))}
    >
      <title>{label}</title>
      <rect className="genealogy-card" width={CARD.width} height={CARD.height} rx="6" />
      <rect className="genealogy-card-band" width="6" height={CARD.height} rx="3" />
      <text className="genealogy-card-title" x="16" y="23">{clip(label, 20)}</text>
      <text className="genealogy-card-detail" x="16" y="42">
        {clip(detail, node.hidden_links > 0 ? 20 : 26)}
        {node.archived ? ' (archived)' : ''}
      </text>
      {node.hidden_links > 0 && (
        <text className="genealogy-card-more" x={CARD.width - 8} y="42" textAnchor="end">+{node.hidden_links}</text>
      )}
    </g>
  );
}

// Curved parent -> child connector between two card anchor points.
export function EdgePath({ edge, from, to, vertical }) {
  const mid = vertical ? (from.y + to.y) / 2 : (from.x + to.x) / 2;
  const d = vertical
    ? `M ${from.x} ${from.y} C ${from.x} ${mid}, ${to.x} ${mid}, ${to.x} ${to.y}`
    : `M ${from.x} ${from.y} C ${mid} ${from.y}, ${mid} ${to.y}, ${to.x} ${to.y}`;
  return (
    <path
      className={`genealogy-edge ${isOneSided(edge) ? 'genealogy-edge-one-sided' : ''}`}
      d={d}
      markerEnd="url(#genealogy-arrow)"
    />
  );
}
