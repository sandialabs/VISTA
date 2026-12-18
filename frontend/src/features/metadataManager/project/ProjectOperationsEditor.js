import React, { useState } from 'react';
import { CHILD_KEY, linkedIds, newProjectOperation, PARENT_KEY, PROJECT_OPERATION_LABELS } from './projectOperations';

function KeyInput({ value, onChange, label = 'Key', keyListId }) {
  return (
    <input className="form-control mm-op-key" aria-label={label} placeholder="key" list={keyListId}
      value={value} onChange={(event) => onChange(event.target.value)} />
  );
}

function SetFields({ operation, set, keyListId }) {
  const type = operation.value_type;
  return (
    <div className="mm-op-fields">
      <KeyInput value={operation.key} keyListId={keyListId} onChange={(key) => set({ key })} />
      <select className="form-control" aria-label="Value type" value={type}
        onChange={(event) => set({ value_type: event.target.value, value: event.target.value === 'boolean' ? 'true' : operation.value })}>
        <option value="text">Text</option>
        <option value="number">Number</option>
        <option value="boolean">True / false</option>
        <option value="json">JSON</option>
        <option value="null">Empty (null)</option>
      </select>
      {type === 'boolean' && (
        <select className="form-control" aria-label="Value" value={operation.value} onChange={(event) => set({ value: event.target.value })}>
          <option value="true">true</option>
          <option value="false">false</option>
        </select>
      )}
      {(type === 'text' || type === 'number') && (
        <input className="form-control" aria-label="Value" placeholder="value" value={operation.value}
          inputMode={type === 'number' ? 'decimal' : undefined} onChange={(event) => set({ value: event.target.value })} />
      )}
      {type === 'json' && (
        <textarea className="form-control mm-json" aria-label="JSON value" rows={3} placeholder='{"name": "value"}'
          value={operation.value} onChange={(event) => set({ value: event.target.value })} />
      )}
    </div>
  );
}

function LinkFields({ operation, set, projectId, projects }) {
  const choices = projects.filter((project) => project.id !== String(projectId));
  return (
    <div className="mm-op-fields">
      <select className="form-control" aria-label="Relation" value={operation.relation}
        onChange={(event) => set({ relation: event.target.value })}>
        <option value="">Parent or child...</option>
        <option value="parent">Parent of this project</option>
        <option value="child">Child of this project</option>
      </select>
      <select className="form-control" aria-label="Project to link" value={operation.project_id}
        onChange={(event) => set({ project_id: event.target.value })}>
        <option value="">Choose a project...</option>
        {choices.map((project) => (
          <option key={project.id} value={project.id}>
            {project.name}{project.group ? ` (${project.group})` : ''}{project.archived ? ', archived' : ''}
          </option>
        ))}
      </select>
    </div>
  );
}

function UnlinkFields({ operation, set, metadata, nameOf }) {
  const links = [
    ...linkedIds(metadata, PARENT_KEY).map((id) => ({ id, relation: 'parent' })),
    ...linkedIds(metadata, CHILD_KEY).map((id) => ({ id, relation: 'child' })),
  ];
  const value = operation.project_id ? `${operation.relation}:${operation.project_id}` : '';
  if (links.length === 0) return <p className="muted">This project has no parent or child links.</p>;
  return (
    <div className="mm-op-fields">
      <select className="form-control" aria-label="Link to remove" value={value}
        onChange={(event) => {
          const [relation, id] = event.target.value.split(':');
          set({ relation: relation || '', project_id: id || '' });
        }}>
        <option value="">Choose a link...</option>
        {links.map((link) => (
          <option key={`${link.relation}:${link.id}`} value={`${link.relation}:${link.id}`}>
            {link.relation === 'parent' ? 'Parent' : 'Child'}: {nameOf(link.id)}
          </option>
        ))}
      </select>
    </div>
  );
}

function Fields({ operation, onChange, keyListId, projectId, metadata, projects, nameOf }) {
  const set = (fields) => onChange({ ...operation, ...fields });
  if (operation.op === 'set') return <SetFields operation={operation} set={set} keyListId={keyListId} />;
  if (operation.op === 'link') return <LinkFields operation={operation} set={set} projectId={projectId} projects={projects} />;
  if (operation.op === 'unlink') return <UnlinkFields operation={operation} set={set} metadata={metadata} nameOf={nameOf} />;
  return (
    <div className="mm-op-fields">
      <KeyInput value={operation.key} keyListId={keyListId} onChange={(key) => set({ key })} />
      {operation.op === 'rename' && (
        <>
          <span>to</span>
          <KeyInput label="New key" value={operation.new_key} onChange={(newKey) => set({ new_key: newKey })} />
          <select className="form-control" aria-label="If the new key exists" value={operation.on_conflict}
            onChange={(event) => set({ on_conflict: event.target.value })}>
            <option value="skip">If it exists: keep it</option>
            <option value="overwrite">If it exists: overwrite it</option>
          </select>
        </>
      )}
    </div>
  );
}

/** The ordered list of changes to the project's own metadata. */
export default function ProjectOperationsEditor({ operations, onChange, ...context }) {
  const [kind, setKind] = useState('set');
  const replaceAt = (index, next) => onChange(operations.map((op, i) => (i === index ? next : op)));
  return (
    <div className="mm-operations">
      {operations.length === 0 && <p className="muted">No changes yet. Add one below; changes apply in order.</p>}
      <ol className="mm-op-list">
        {operations.map((operation, index) => (
          <li key={operation.id} className="mm-op" aria-label={`Change ${index + 1}: ${PROJECT_OPERATION_LABELS[operation.op]}`}>
            <div className="mm-op-head">
              <strong>{index + 1}. {PROJECT_OPERATION_LABELS[operation.op]}</strong>
              <button type="button" className="btn btn-small btn-secondary" aria-label={`Remove change ${index + 1}`}
                onClick={() => onChange(operations.filter((_, i) => i !== index))}>Remove</button>
            </div>
            <Fields operation={operation} onChange={(next) => replaceAt(index, next)} {...context} />
          </li>
        ))}
      </ol>
      <div className="mm-op-add">
        <select className="form-control" aria-label="Kind of change" value={kind} onChange={(event) => setKind(event.target.value)}>
          {Object.entries(PROJECT_OPERATION_LABELS).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
        </select>
        <button type="button" className="btn btn-small btn-primary" disabled={operations.length >= 50}
          onClick={() => onChange([...operations, newProjectOperation(kind)])}>
          Add change
        </button>
      </div>
    </div>
  );
}
