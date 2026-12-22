import React from 'react';
import { Link } from 'react-router-dom';
import { isOneSided, nodeLabel, RELATIONS, shortId } from './genealogyModel';

function LinkList({ title, ids, model, onSelect, edgeOf }) {
  return (
    <div className="genealogy-details-links">
      <h5>{title}</h5>
      {ids.length === 0 ? <p className="muted">None</p> : (
        <ul>
          {ids.map((id) => (
            <li key={id}>
              <button type="button" className="genealogy-link-button" onClick={() => onSelect(id)}>{nodeLabel(model.nodes.get(id))}</button>
              {isOneSided(edgeOf(id)) && <span className="genealogy-badge">one side only</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Side panel describing the selected project and its direct links.
export default function GenealogyDetails({ model, selectedId, currentProjectId, onCenter, onSelect }) {
  const node = model.nodes.get(selectedId);
  if (!node) return null;
  const relation = RELATIONS[model.relation.get(selectedId)]?.label;
  const parents = model.parentsOf.get(selectedId) || [];
  const children = model.childrenOf.get(selectedId) || [];
  const created = node.created_at ? new Date(node.created_at).toLocaleDateString() : null;
  return (
    <aside className="genealogy-details" aria-label="Selected project">
      <h4 className={`genealogy-rel-${model.relation.get(selectedId)}`}>
        <span className="genealogy-swatch" aria-hidden="true" />
        {nodeLabel(node)}
      </h4>
      <p className="muted">{relation}{selectedId === currentProjectId ? ' - this project' : ''}</p>
      {node.status === 'restricted' && <p>You do not have access to this project. Its own links are not shown. ID {shortId(node.id)}.</p>}
      {node.status === 'missing' && <p>This project no longer exists. Unlink it in Metadata Manager to clean up. ID {shortId(node.id)}.</p>}
      {node.status === 'ok' && (
        <dl className="genealogy-details-facts">
          {node.description && <><dt>Description</dt><dd>{node.description}</dd></>}
          <dt>Type</dt><dd>{node.project_type || 'Not set'}</dd>
          <dt>Parts</dt><dd>{node.part_count}</dd>
          <dt>Images</dt><dd>{node.image_count}</dd>
          {created && <><dt>Created</dt><dd>{created}</dd></>}
          {node.archived && <><dt>Status</dt><dd>Archived</dd></>}
          {node.hidden_links > 0 && <><dt>Beyond depth</dt><dd>{node.hidden_links} more linked</dd></>}
        </dl>
      )}
      <LinkList title="Parents" ids={parents} model={model} onSelect={onSelect} edgeOf={(id) => model.edgeByPair.get(`${id}>${selectedId}`)} />
      <LinkList title="Children" ids={children} model={model} onSelect={onSelect} edgeOf={(id) => model.edgeByPair.get(`${selectedId}>${id}`)} />
      {node.status === 'ok' && (
        <div className="genealogy-details-actions">
          {selectedId !== model.focusId && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => onCenter(selectedId)}>Center on this project</button>
          )}
          {selectedId !== currentProjectId && (
            <Link className="btn btn-secondary btn-sm" to={`/project/${encodeURIComponent(selectedId)}?tab=project_data&dataTab=genealogy`}>Open project</Link>
          )}
        </div>
      )}
    </aside>
  );
}
