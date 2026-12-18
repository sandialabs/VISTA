import React from 'react';
import { FILENAME_OP_LABELS, METADATA_OP_LABELS, newTerm } from './selectionTree';

const VALUELESS = new Set(['exists', 'missing']);

/** One leaf of a selection: a filename match or a metadata key match. */
export default function TermEditor({ node, onChange, keyListId, label = 'Term' }) {
  const isFilename = node.type === 'filename';
  const ops = isFilename ? FILENAME_OP_LABELS : METADATA_OP_LABELS;
  const setField = (field) => onChange({ ...node, ...field });

  return (
    <div className="mm-term" role="group" aria-label={label}>
      <select
        className="form-control mm-term-field"
        aria-label="Match on"
        value={node.type}
        onChange={(event) => onChange(newTerm(event.target.value))}
      >
        <option value="metadata">Metadata key</option>
        <option value="filename">Filename</option>
      </select>
      {!isFilename && (
        <input
          className="form-control mm-term-key"
          aria-label="Metadata key"
          placeholder="key"
          list={keyListId}
          value={node.key}
          onChange={(event) => setField({ key: event.target.value })}
        />
      )}
      <select
        className="form-control mm-term-op"
        aria-label="Comparison"
        value={node.op}
        onChange={(event) => {
          const op = event.target.value;
          setField(VALUELESS.has(op) ? { op, value: undefined } : { op, value: node.value ?? '' });
        }}
      >
        {Object.entries(ops).map(([op, text]) => <option key={op} value={op}>{text}</option>)}
      </select>
      {!VALUELESS.has(node.op) && (
        <input
          className="form-control mm-term-value"
          aria-label="Value"
          placeholder={isFilename && node.op === 'regex' ? 'pattern, for example ^lot\\d+_' : 'value'}
          value={node.value ?? ''}
          onChange={(event) => setField({ value: event.target.value })}
        />
      )}
    </div>
  );
}
