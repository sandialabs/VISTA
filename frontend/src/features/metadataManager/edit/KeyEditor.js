import React, { useEffect, useId, useRef, useState } from 'react';
import { removeKeyChange, renameKeyChange } from './stagedChanges';

/**
 * Inline editor opened by double-clicking a key in Current metadata: rename
 * the key, or remove it. `scope` is the images the pane shows. Images that
 * already have the new name keep their value; the preview reports them.
 */
export default function KeyEditor({ entryKey, scope, onStage, onCancel }) {
  const inputId = useId();
  const inputRef = useRef(null);
  const [name, setName] = useState(entryKey);
  const [error, setError] = useState('');

  useEffect(() => { inputRef.current?.focus(); inputRef.current?.select(); }, []);

  const rename = () => {
    const newKey = name.trim();
    if (!newKey) { setError('Enter the new key name.'); return; }
    if (newKey === entryKey) { onCancel(); return; }
    onStage(renameKeyChange({ key: entryKey, newKey, scope }));
  };

  const onKeyDown = (event) => {
    if (event.key === 'Enter') { event.preventDefault(); rename(); }
    if (event.key === 'Escape') { event.preventDefault(); onCancel(); }
  };

  return (
    <div className="mm-inline-editor" role="group" aria-label={`Edit key ${entryKey}`}>
      <div className="mm-inline-row">
        <label className="visually-hidden" htmlFor={inputId}>New name for {entryKey}</label>
        <input id={inputId} ref={inputRef} className="form-control mm-inline-input" value={name}
          onChange={(event) => { setName(event.target.value); setError(''); }} onKeyDown={onKeyDown} />
        <button type="button" className="btn btn-primary btn-sm" onClick={rename}>Apply</button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onCancel}>Cancel</button>
      </div>
      <div className="mm-inline-row">
        <button type="button" className="btn btn-link btn-sm mm-danger-link"
          onClick={() => onStage(removeKeyChange({ key: entryKey, scope }))}>
          Remove key {entryKey}
        </button>
      </div>
      {error && <p className="mm-help muted" role="status">{error}</p>}
    </div>
  );
}
