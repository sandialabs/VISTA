import React, { useId, useState } from 'react';
import { replaceChange, setValueChange, typedValue, VALUE_TYPES } from './stagedChanges';

function FindReplaceForm({ keys, keyListId, scope, onStage, onDone }) {
  const id = useId();
  const [key, setKey] = useState(keys[0] || '');
  const [find, setFind] = useState('');
  const [replace, setReplace] = useState('');
  const [match, setMatch] = useState('whole');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const ready = key.trim() && find;
  const stage = () => {
    onStage(replaceChange({ key: key.trim(), find, replace, match, caseSensitive, scope }));
    onDone();
  };
  return (
    <form className="mm-toolbar-form" aria-label="Find and replace" onSubmit={(event) => { event.preventDefault(); if (ready) stage(); }}>
      <label htmlFor={`${id}-key`}>Key</label>
      <input id={`${id}-key`} className="form-control" list={keyListId} value={key} onChange={(event) => setKey(event.target.value)} />
      <label htmlFor={`${id}-find`}>Find</label>
      <input id={`${id}-find`} className="form-control" value={find} onChange={(event) => setFind(event.target.value)} />
      <label htmlFor={`${id}-replace`}>Replace with</label>
      <input id={`${id}-replace`} className="form-control" value={replace} onChange={(event) => setReplace(event.target.value)} />
      <select className="form-control" aria-label="Match" value={match} onChange={(event) => setMatch(event.target.value)}>
        <option value="whole">Whole value</option>
        <option value="substring">Text inside the value</option>
      </select>
      <label className="mm-inline-check">
        <input type="checkbox" checked={caseSensitive} onChange={(event) => setCaseSensitive(event.target.checked)} />
        Match case
      </label>
      <button type="submit" className="btn btn-primary btn-sm" disabled={!ready}>Stage</button>
      <button type="button" className="btn btn-secondary btn-sm" onClick={onDone}>Cancel</button>
    </form>
  );
}

function AddKeyForm({ keyListId, scope, onStage, onDone }) {
  const id = useId();
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const [type, setType] = useState('text');
  const [error, setError] = useState('');
  const stage = () => {
    try {
      onStage(setValueChange({ key: key.trim(), value: typedValue(value, type), scope }));
      onDone();
    } catch (err) {
      setError(err.message);
    }
  };
  return (
    <form className="mm-toolbar-form" aria-label="Add a key" onSubmit={(event) => { event.preventDefault(); if (key.trim()) stage(); }}>
      <label htmlFor={`${id}-key`}>Key</label>
      <input id={`${id}-key`} className="form-control" list={keyListId} value={key} onChange={(event) => setKey(event.target.value)} />
      <label htmlFor={`${id}-value`}>Value</label>
      <input id={`${id}-value`} className="form-control" value={value} disabled={type === 'null'}
        onChange={(event) => { setValue(event.target.value); setError(''); }} />
      <select className="form-control" aria-label="Value type" value={type} onChange={(event) => setType(event.target.value)}>
        {VALUE_TYPES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      <button type="submit" className="btn btn-primary btn-sm" disabled={!key.trim()}>Stage</button>
      <button type="button" className="btn btn-secondary btn-sm" onClick={onDone}>Cancel</button>
      {error && <p className="error-message" role="alert">{error}</p>}
    </form>
  );
}

/** Undo, find and replace, and add key, above the editable Current metadata. */
export default function EditToolbar({ keys, keyListId, scope, scopeLabel, stagedCount, onStage, onUndo }) {
  const [open, setOpen] = useState('');
  const toggle = (name) => setOpen((current) => (current === name ? '' : name));
  return (
    <div className="mm-toolbar">
      <div className="mm-toolbar-buttons" role="toolbar" aria-label="Metadata changes">
        <button type="button" className="btn btn-secondary btn-sm" disabled={stagedCount === 0} onClick={onUndo}>Undo</button>
        <button type="button" className="btn btn-secondary btn-sm" aria-expanded={open === 'replace'} onClick={() => toggle('replace')}>
          Find and replace
        </button>
        <button type="button" className="btn btn-secondary btn-sm" aria-expanded={open === 'add'} onClick={() => toggle('add')}>
          Add key
        </button>
        <span className="mm-help muted">Double-click a key or value to change it. Changes apply to {scopeLabel}.</span>
      </div>
      {open === 'replace' && (
        <FindReplaceForm keys={keys} keyListId={keyListId} scope={scope} onStage={onStage} onDone={() => setOpen('')} />
      )}
      {open === 'add' && <AddKeyForm keyListId={keyListId} scope={scope} onStage={onStage} onDone={() => setOpen('')} />}
    </div>
  );
}
