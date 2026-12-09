import React from 'react';
import TermEditor from './TermEditor';
import { appendChild, asBuilderRoot, isGroup, newTerm, removeAt, toggleNot, updateAt } from './selectionTree';

function pathLabel(path) {
  return path.length ? path.map((step) => (step === 'child' ? 'not' : step + 1)).join('.') : 'root';
}

function NodeControls({ path, node, onTree, tree }) {
  return (
    <span className="mm-node-controls">
      <button type="button" className="btn btn-small btn-secondary" onClick={() => onTree(toggleNot(tree, path))}>
        {node.type === 'not' ? 'Remove NOT' : 'NOT'}
      </button>
      {path.length > 0 && (
        <button
          type="button"
          className="btn btn-small btn-secondary"
          aria-label={`Remove condition ${pathLabel(path)}`}
          onClick={() => onTree(removeAt(tree, path) || asBuilderRoot(null))}
        >
          Remove
        </button>
      )}
    </span>
  );
}

function NodeEditor({ node, path, tree, onTree, keyListId, inNot = false }) {
  if (node.type === 'not') {
    return (
      <div className="mm-not">
        <span className="mm-not-badge">NOT</span>
        <div className="mm-not-body">
          <NodeEditor node={node.child} path={[...path, 'child']} tree={tree} onTree={onTree} keyListId={keyListId} inNot />
        </div>
        <NodeControls path={path} node={node} tree={tree} onTree={onTree} />
      </div>
    );
  }
  if (isGroup(node)) {
    return (
      <fieldset className="mm-group">
        <legend className="mm-group-legend">
          <select
            className="form-control mm-group-op"
            aria-label={`Combine conditions ${pathLabel(path)}`}
            value={node.type}
            onChange={(event) => onTree(updateAt(tree, path, (group) => ({ ...group, type: event.target.value })))}
          >
            <option value="and">All of (AND)</option>
            <option value="or">Any of (OR)</option>
          </select>
          <NodeControls path={path} node={node} tree={tree} onTree={onTree} />
        </legend>
        {node.children.map((child, index) => (
          <NodeEditor
            // eslint-disable-next-line react/no-array-index-key
            key={index}
            node={child}
            path={[...path, index]}
            tree={tree}
            onTree={onTree}
            keyListId={keyListId}
          />
        ))}
        <div className="mm-group-add">
          <button type="button" className="btn btn-small btn-secondary" onClick={() => onTree(appendChild(tree, path, newTerm()))}>
            Add condition
          </button>
          <button
            type="button"
            className="btn btn-small btn-secondary"
            onClick={() => onTree(appendChild(tree, path, { type: node.type === 'and' ? 'or' : 'and', children: [newTerm()] }))}
          >
            Add group
          </button>
        </div>
      </fieldset>
    );
  }
  return (
    <div className="mm-term-row">
      <TermEditor
        node={node}
        label={`Condition ${pathLabel(path)}`}
        keyListId={keyListId}
        onChange={(next) => onTree(updateAt(tree, path, () => next))}
      />
      {!inNot && <NodeControls path={path} node={node} tree={tree} onTree={onTree} />}
    </div>
  );
}

/** Visual AND / OR / NOT group builder over a selection tree. */
export default function SelectionBuilder({ tree, onChange, keyListId }) {
  const root = asBuilderRoot(tree);
  return (
    <div className="mm-builder">
      <NodeEditor node={root} path={[]} tree={root} onTree={onChange} keyListId={keyListId} />
    </div>
  );
}
