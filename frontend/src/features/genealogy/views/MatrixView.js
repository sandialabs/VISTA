import React, { useMemo } from 'react';
import { isOneSided, matrixOrder, nodeLabel } from '../genealogyModel';

function linkState(edge) {
  if (!edge) return null;
  if (isOneSided(edge)) {
    const side = edge.recorded_by_parent === false ? 'child' : 'parent';
    return { className: 'one-sided', mark: '!', text: `Recorded only by the ${side}` };
  }
  if (edge.recorded_by_parent == null || edge.recorded_by_child == null) {
    return { className: 'unverified', mark: '?', text: 'Linked; the restricted or missing side cannot be read' };
  }
  return { className: 'linked', mark: 'P', text: 'Linked on both projects' };
}

function clip(text, max = 22) {
  return text.length > max ? `${text.slice(0, max - 1)}...` : text;
}

// Adjacency matrix: one row per parent and one column per child. Shows every
// link at once and makes one-sided (unreciprocated) links easy to find.
export default function MatrixView({ model, selectedId, onSelect }) {
  const order = useMemo(() => matrixOrder(model), [model]);
  if (order.length < 2) return <p className="muted">No links to show.</p>;
  return (
    <div className="genealogy-matrix-wrap">
      <p className="muted genealogy-note">
        Rows are parents and columns are children. P marks a link recorded on both projects, ! a link recorded on one side only, ? a link to a project you cannot read.
      </p>
      <div className="genealogy-canvas">
        <table className="genealogy-matrix">
          <caption className="sr-only">Parent and child links between projects</caption>
          <thead>
            <tr>
              <th scope="col" className="genealogy-matrix-corner">Parent \ Child</th>
              {order.map((id) => (
                <th key={id} scope="col" className={`genealogy-matrix-col genealogy-rel-${model.relation.get(id)} ${id === selectedId ? 'genealogy-selected' : ''}`}>
                  <button type="button" onClick={() => onSelect(id)} title={nodeLabel(model.nodes.get(id))}>
                    <span>{clip(nodeLabel(model.nodes.get(id)))}</span>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {order.map((parent) => (
              <tr key={parent}>
                <th scope="row" className={`genealogy-matrix-row genealogy-rel-${model.relation.get(parent)} ${parent === selectedId ? 'genealogy-selected' : ''}`}>
                  <button type="button" onClick={() => onSelect(parent)} title={nodeLabel(model.nodes.get(parent))}>
                    <span className="genealogy-swatch" aria-hidden="true" />
                    {clip(nodeLabel(model.nodes.get(parent)), 28)}
                  </button>
                </th>
                {order.map((child) => {
                  const state = linkState(model.edgeByPair.get(`${parent}>${child}`));
                  const highlight = parent === selectedId || child === selectedId;
                  return (
                    <td
                      key={child}
                      className={`genealogy-matrix-cell ${state ? `genealogy-cell-${state.className}` : ''} ${highlight ? 'genealogy-cell-highlight' : ''} ${parent === child ? 'genealogy-cell-self' : ''}`}
                      title={state ? `${nodeLabel(model.nodes.get(parent))} is a parent of ${nodeLabel(model.nodes.get(child))}. ${state.text}.` : undefined}
                    >
                      {state ? <span aria-label={state.text}>{state.mark}</span> : null}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
