import React, { useState } from 'react';
import ExtractFields from './ExtractFields';
import { newOperation, OPERATION_LABELS } from './operationModel';

function KeyInput({ value, onChange, label = 'Key', keyListId }) {
  return (
    <input className="form-control mm-op-key" aria-label={label} placeholder="key" list={keyListId}
      value={value} onChange={(event) => onChange(event.target.value)} />
  );
}

function OperationFields({ operation, onChange, keyListId, sampleFilename, fileNamingScheme }) {
  const set = (fields) => onChange({ ...operation, ...fields });
  switch (operation.op) {
    case 'remove':
      return <div className="mm-op-fields"><KeyInput value={operation.key} keyListId={keyListId} onChange={(key) => set({ key })} /></div>;
    case 'rename':
      return (
        <div className="mm-op-fields">
          <KeyInput value={operation.key} keyListId={keyListId} onChange={(key) => set({ key })} />
          <span>to</span>
          <KeyInput label="New key" value={operation.new_key} onChange={(newKey) => set({ new_key: newKey })} />
          <select className="form-control" aria-label="If the new key exists" value={operation.on_conflict}
            onChange={(event) => set({ on_conflict: event.target.value })}>
            <option value="skip">If it exists: skip the image</option>
            <option value="overwrite">If it exists: overwrite it</option>
          </select>
        </div>
      );
    case 'replace':
      return (
        <div className="mm-op-fields">
          <KeyInput value={operation.key} keyListId={keyListId} onChange={(key) => set({ key })} />
          <input className="form-control" aria-label="Find" placeholder="find" value={operation.find}
            onChange={(event) => set({ find: event.target.value })} />
          <input className="form-control" aria-label="Replace with" placeholder="replace with" value={operation.replace}
            onChange={(event) => set({ replace: event.target.value })} />
          <select className="form-control" aria-label="Match" value={operation.match}
            onChange={(event) => set({ match: event.target.value })}>
            <option value="whole">Whole value</option>
            <option value="substring">Inside the value</option>
          </select>
          <label className="mm-inline-check">
            <input type="checkbox" checked={operation.case_sensitive}
              onChange={(event) => set({ case_sensitive: event.target.checked })} />
            Match case
          </label>
        </div>
      );
    case 'extract':
      return (
        <ExtractFields operation={operation} onChange={onChange} keyListId={keyListId}
          sampleFilename={sampleFilename} fileNamingScheme={fileNamingScheme} />
      );
    default:
      return (
        <div className="mm-op-fields">
          <KeyInput value={operation.key} keyListId={keyListId} onChange={(key) => set({ key })} />
          <select className="form-control" aria-label="Value type" value={operation.value_type}
            onChange={(event) => set({ value_type: event.target.value, value: event.target.value === 'boolean' ? 'true' : operation.value })}>
            <option value="text">Text</option>
            <option value="number">Number</option>
            <option value="boolean">True / false</option>
            <option value="null">Empty (null)</option>
          </select>
          {operation.value_type === 'boolean' && (
            <select className="form-control" aria-label="Value" value={operation.value} onChange={(event) => set({ value: event.target.value })}>
              <option value="true">true</option>
              <option value="false">false</option>
            </select>
          )}
          {(operation.value_type === 'text' || operation.value_type === 'number') && (
            <input className="form-control" aria-label="Value" placeholder="value" value={operation.value}
              inputMode={operation.value_type === 'number' ? 'decimal' : undefined}
              onChange={(event) => set({ value: event.target.value })} />
          )}
        </div>
      );
  }
}

/** The ordered list of changes to apply to the selected images. */
export default function OperationsEditor({ operations, onChange, keyListId, sampleFilename, fileNamingScheme }) {
  const [kind, setKind] = useState('set');
  const replaceAt = (index, next) => onChange(operations.map((op, i) => (i === index ? next : op)));
  const move = (index, delta) => {
    const next = operations.slice();
    const [item] = next.splice(index, 1);
    next.splice(index + delta, 0, item);
    onChange(next);
  };
  return (
    <div className="mm-operations">
      {operations.length === 0 && <p className="muted">No changes yet. Add one below; changes apply in order.</p>}
      <ol className="mm-op-list">
        {operations.map((operation, index) => (
          <li key={operation.id} className="mm-op" aria-label={`Change ${index + 1}: ${OPERATION_LABELS[operation.op]}`}>
            <div className="mm-op-head">
              <strong>{index + 1}. {OPERATION_LABELS[operation.op]}</strong>
              <span className="mm-node-controls">
                <button type="button" className="btn btn-small btn-secondary" disabled={index === 0}
                  aria-label={`Move change ${index + 1} up`} onClick={() => move(index, -1)}>Up</button>
                <button type="button" className="btn btn-small btn-secondary" disabled={index === operations.length - 1}
                  aria-label={`Move change ${index + 1} down`} onClick={() => move(index, 1)}>Down</button>
                <button type="button" className="btn btn-small btn-secondary" aria-label={`Remove change ${index + 1}`}
                  onClick={() => onChange(operations.filter((_, i) => i !== index))}>Remove</button>
              </span>
            </div>
            <OperationFields operation={operation} onChange={(next) => replaceAt(index, next)} keyListId={keyListId}
              sampleFilename={sampleFilename} fileNamingScheme={fileNamingScheme} />
          </li>
        ))}
      </ol>
      <div className="mm-op-add">
        <select className="form-control" aria-label="Kind of change" value={kind} onChange={(event) => setKind(event.target.value)}>
          {Object.entries(OPERATION_LABELS).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
        </select>
        <button type="button" className="btn btn-small btn-primary" disabled={operations.length >= 20}
          onClick={() => onChange([...operations, newOperation(kind)])}>
          Add change
        </button>
      </div>
    </div>
  );
}
