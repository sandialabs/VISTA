import React, { useEffect, useId, useRef, useState } from 'react';
import Modal from '../history/Modal';
import { valueAfterKey } from './filenameValue';
import { extractAfterKeyChange, guessType, setValueChange, typedValue, VALUE_TYPES } from './stagedChanges';

/**
 * Inline editor opened by double-clicking a value in Current metadata.
 *
 * `view` describes what the pane shows: `{ single, image, matched }`; `entry`
 * is the key summary and `value` the value that was double-clicked. When the
 * pane shows several images and they do not all share this value, Apply asks
 * whether to change only the images with this value or every selected image.
 */
export default function ValueEditor({ entry, value, view, proposalFilename, onStage, onCancel }) {
  const inputId = useId();
  const dialogTitleId = useId();
  const inputRef = useRef(null);
  const [text, setText] = useState(value ?? '');
  const [type, setType] = useState(guessType(value));
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [extracted, setExtracted] = useState(false);
  const [choosing, setChoosing] = useState(null);
  const key = entry.key;
  const mixed = !view.single && (entry.distinct_values > 1 || entry.image_count < view.matched);
  const withValue = (entry.values || []).find((item) => item.value === value)?.count ?? 0;

  useEffect(() => { inputRef.current?.focus(); inputRef.current?.select(); }, []);

  const singleScope = view.single ? { kind: 'image', id: view.image.id, filename: view.image.filename } : { kind: 'all' };

  const stageValue = (scope) => {
    let typed;
    try {
      typed = typedValue(text, type);
    } catch (err) {
      setError(err.message);
      return;
    }
    onStage(setValueChange({ key, value: typed, scope, from: value }));
  };

  const apply = () => {
    if (mixed) {
      try {
        typedValue(text, type);
      } catch (err) {
        setError(err.message);
        return;
      }
      setChoosing(true);
      return;
    }
    stageValue(singleScope);
  };

  const extract = () => {
    const found = valueAfterKey(proposalFilename, key);
    if (found === null) {
      setNote(`"${key}" was not found in ${proposalFilename || 'the filename'}.`);
      setExtracted(false);
      return;
    }
    setText(found);
    setType('text');
    setExtracted(true);
    setNote(`Proposed from ${proposalFilename}. Edit it if needed, then Apply.`);
  };

  const onKeyDown = (event) => {
    if (event.key === 'Enter') { event.preventDefault(); apply(); }
    if (event.key === 'Escape') { event.preventDefault(); onCancel(); }
  };

  return (
    <div className="mm-inline-editor" role="group" aria-label={`Edit ${key}`}>
      <div className="mm-inline-row">
        <label className="visually-hidden" htmlFor={inputId}>New value for {key}</label>
        <input id={inputId} ref={inputRef} className="form-control mm-inline-input" value={text}
          disabled={type === 'null'} onChange={(event) => { setText(event.target.value); setError(''); }} onKeyDown={onKeyDown} />
        <select className="form-control mm-inline-type" aria-label="Value type" value={type}
          onChange={(event) => { setType(event.target.value); setError(''); }}>
          {VALUE_TYPES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
        <button type="button" className="btn btn-primary btn-sm" onClick={apply}>Apply</button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onCancel}>Cancel</button>
      </div>
      <div className="mm-inline-row">
        <button type="button" className="btn btn-link btn-sm" onClick={extract} disabled={!proposalFilename}>Extract from filename</button>
        {extracted && view.matched > 1 && (
          <button type="button" className="btn btn-secondary btn-sm"
            onClick={() => onStage(extractAfterKeyChange({ key, scope: { kind: 'all' } }))}>
            Repeat filename matching for all {view.matched.toLocaleString()} selected images
          </button>
        )}
      </div>
      {note && <p className="mm-help muted" role="status">{note}</p>}
      {error && <p className="error-message" role="alert">{error}</p>}
      {choosing && (
        <Modal title={`Change ${key}`} titleId={dialogTitleId} onClose={() => setChoosing(null)}>
          <p>The selected images do not all have {key} = {value}. Which images should change?</p>
          <div className="mm-actions">
            <button type="button" className="btn btn-primary" onClick={() => stageValue({ kind: 'value', value })}>
              Selected images with {key} = {value} ({withValue.toLocaleString()})
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => stageValue({ kind: 'all' })}>
              All {view.matched.toLocaleString()} selected images
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setChoosing(null)}>Cancel</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
