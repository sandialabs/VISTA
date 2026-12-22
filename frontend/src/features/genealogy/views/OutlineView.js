import React, { useMemo, useState } from 'react';
import { nodeLabel, outlineTree, RELATIONS, shortId } from '../genealogyModel';

function OutlineItem({ item, model, selectedId, onSelect, collapsed, toggle, path }) {
  const node = model.nodes.get(item.id);
  const key = `${path}/${item.id}`;
  const open = !collapsed.has(key);
  const hasChildren = item.children.length > 0;
  return (
    <li
      role="treeitem"
      aria-expanded={hasChildren ? open : undefined}
      aria-selected={item.id === selectedId}
      className="genealogy-outline-item"
    >
      <div className={`genealogy-outline-row genealogy-rel-${model.relation.get(item.id)} ${item.id === selectedId ? 'genealogy-selected' : ''}`}>
        {hasChildren ? (
          <button type="button" className="genealogy-outline-toggle" onClick={() => toggle(key)} aria-label={`${open ? 'Collapse' : 'Expand'} ${nodeLabel(node)}`}>
            {open ? '-' : '+'}
          </button>
        ) : <span className="genealogy-outline-toggle-spacer" aria-hidden="true" />}
        <span className="genealogy-swatch" aria-hidden="true" />
        <button type="button" className="genealogy-outline-name" onClick={() => onSelect(item.id)}>
          {nodeLabel(node)}
        </button>
        <span className="muted genealogy-outline-meta">
          {node.status === 'ok' ? `${node.project_type || ''} - ${node.part_count} parts, ${node.image_count} images` : shortId(node.id)}
        </span>
        {node.archived && <span className="genealogy-badge">archived</span>}
        {item.repeat && <span className="genealogy-badge">listed above</span>}
        {node.hidden_links > 0 && <span className="genealogy-badge">{node.hidden_links} more beyond depth</span>}
      </div>
      {hasChildren && open && (
        <ul role="group">
          {item.children.map((child) => (
            <OutlineItem key={child.id} item={child} model={model} selectedId={selectedId} onSelect={onSelect} collapsed={collapsed} toggle={toggle} path={key} />
          ))}
        </ul>
      )}
    </li>
  );
}

// Collapsible text outline: the selected project's ancestors (up through
// parents) and descendants (down through children), one nested list each.
export default function OutlineView({ model, selectedId, onSelect }) {
  const trees = useMemo(() => ({
    ancestors: outlineTree(model, 'ancestors'),
    descendants: outlineTree(model, 'descendants'),
  }), [model]);
  const [collapsed, setCollapsed] = useState(() => new Set());
  const toggle = (key) => setCollapsed((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const relatives = [...model.relation.entries()].filter(([, r]) => r === 'relative').map(([id]) => id);
  return (
    <div className="genealogy-outline">
      {[['ancestors', 'Ancestors'], ['descendants', 'Descendants']].map(([key, title]) => (
        <section key={key} className="genealogy-outline-section">
          <h4>{title}</h4>
          {trees[key] && trees[key].children.length > 0 ? (
            <ul role="tree" aria-label={title}>
              <OutlineItem item={trees[key]} model={model} selectedId={selectedId} onSelect={onSelect} collapsed={collapsed} toggle={toggle} path={key} />
            </ul>
          ) : <p className="muted">No {title.toLowerCase()} recorded.</p>}
        </section>
      ))}
      {relatives.length > 0 && (
        <section className="genealogy-outline-section">
          <h4>{RELATIONS.relative.label}s</h4>
          <p className="muted">Linked through a shared parent or child, not in a direct line.</p>
          <ul className="genealogy-relatives">
            {relatives.map((id) => (
              <li key={id} className={`genealogy-outline-row genealogy-rel-relative ${id === selectedId ? 'genealogy-selected' : ''}`}>
                <span className="genealogy-swatch" aria-hidden="true" />
                <button type="button" className="genealogy-outline-name" onClick={() => onSelect(id)}>{nodeLabel(model.nodes.get(id))}</button>
                <span className="muted genealogy-outline-meta">{model.nodes.get(id).distance} links away</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
