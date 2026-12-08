import React, { useMemo, useRef, useState } from 'react';
import { queryTerm, SELECTION_QUERY_MAX_LENGTH } from '../../features/analyzeWorkbench/imageSelectionQuery';

const JOIN_OPTIONS = [
  { value: 'AND', label: 'AND' },
  { value: 'OR', label: 'OR' },
  { value: 'NOT', label: 'AND NOT' },
];

const EXAMPLE_QUERY = '("modality":"optical" AND "side":"C") NOT "serial":10';

function QueryErrorMarker({ query, position }) {
  const safe = Math.max(0, Math.min(Number(position) || 0, query.length));
  const before = query.slice(Math.max(0, safe - 40), safe);
  const at = query.slice(safe, safe + 1) || ' ';
  const after = query.slice(safe + 1, safe + 40);
  return (
    <code className="analyze-query-error-marker" aria-hidden="true">
      {safe > 40 ? '…' : ''}{before}<mark>{at}</mark>{after}{safe + 41 < query.length ? '…' : ''}
    </code>
  );
}

/**
 * Metadata query editor for Input Images: free-text boolean query with a
 * key/value term builder, live validation and match count.
 */
function ImageSelectionQueryEditor({
  draft,
  onDraftChange,
  appliedQuery,
  evaluation,
  catalog,
  totalCount,
  onApply,
  onClear,
}) {
  const textareaRef = useRef(null);
  const [termKey, setTermKey] = useState('');
  const [termValue, setTermValue] = useState('');
  const [join, setJoin] = useState('AND');
  const keyEntry = useMemo(() => catalog.find((entry) => entry.key === termKey) || null, [catalog, termKey]);
  const trimmedDraft = draft.trim();
  const dirty = trimmedDraft !== appliedQuery;
  const canApply = evaluation.ok && dirty;

  const insertAtCursor = (text, { spaced = true } = {}) => {
    const element = textareaRef.current;
    const start = element ? element.selectionStart : draft.length;
    const end = element ? element.selectionEnd : draft.length;
    const before = draft.slice(0, start);
    const after = draft.slice(end);
    const pad = (side, value) => (spaced && side && !/\s$/.test(side) && !/[(]$/.test(side) ? ` ${value}` : value);
    const insertion = pad(before, text) + (spaced && after && !/^\s/.test(after) && !/^[)]/.test(after) ? ' ' : '');
    const next = `${before}${insertion}${after}`.slice(0, SELECTION_QUERY_MAX_LENGTH);
    onDraftChange(next);
    requestAnimationFrame(() => {
      if (!element) return;
      const caret = Math.min(before.length + insertion.length, next.length);
      element.focus();
      element.setSelectionRange(caret, caret);
    });
  };

  const addTerm = () => {
    if (!termKey || !termValue.trim()) return;
    const term = queryTerm(termKey, termValue.trim());
    if (!trimmedDraft) {
      onDraftChange(term);
    } else {
      onDraftChange(`${trimmedDraft} ${join} ${term}`.slice(0, SELECTION_QUERY_MAX_LENGTH));
    }
    setTermValue('');
    textareaRef.current?.focus();
  };

  let feedback;
  if (!evaluation.ok) {
    feedback = (
      <div className="analyze-query-feedback error" role="alert">
        <span>{`Syntax error at character ${evaluation.error.position + 1}: ${evaluation.error.message}`}</span>
        <QueryErrorMarker query={draft} position={evaluation.error.position} />
      </div>
    );
  } else if (evaluation.empty) {
    feedback = (
      <p className="analyze-query-feedback" role="status">
        No query: all {totalCount} images are selected.
      </p>
    );
  } else {
    feedback = (
      <div className={`analyze-query-feedback${evaluation.matchIds.length === 0 ? ' warning' : ''}`} role="status">
        <span>
          <strong>{evaluation.matchIds.length}</strong> of {totalCount} images match.
        </span>
        {evaluation.unknownKeys.length > 0 && (
          <span className="analyze-query-unknown">
            {`No image has ${evaluation.unknownKeys.length === 1 ? 'the key' : 'the keys'} ${evaluation.unknownKeys.map((key) => `"${key}"`).join(', ')}.`}
          </span>
        )}
      </div>
    );
  }

  return (
    <section className="analyze-settings-section analyze-query-editor" aria-labelledby="analyze-query-heading">
      <div className="analyze-settings-section-header">
        <h4 id="analyze-query-heading">Metadata selection</h4>
        <span className={`analyze-query-state${appliedQuery ? ' active' : ''}`}>
          {appliedQuery ? 'Query applied' : 'All images'}
        </span>
      </div>
      <p className="muted analyze-settings-help">
        Optional. Combine <code>key:value</code> terms with <code>AND</code>, <code>OR</code>, <code>NOT</code> and
        parentheses. Leave empty to select every image.
      </p>

      <label className="analyze-field analyze-query-field" htmlFor="analyze-selection-query">
        <span>Query</span>
        <textarea
          id="analyze-selection-query"
          ref={textareaRef}
          rows={3}
          spellCheck={false}
          autoComplete="off"
          maxLength={SELECTION_QUERY_MAX_LENGTH}
          placeholder={EXAMPLE_QUERY}
          value={draft}
          aria-invalid={evaluation.ok ? 'false' : 'true'}
          aria-describedby="analyze-selection-query-feedback"
          onChange={(event) => onDraftChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              if (canApply) onApply();
            }
          }}
        />
      </label>
      <div className="analyze-query-operators" role="group" aria-label="Insert operator">
        {['AND', 'OR', 'NOT'].map((operator) => (
          <button key={operator} type="button" className="btn btn-secondary btn-small" onClick={() => insertAtCursor(operator)}>
            {operator}
          </button>
        ))}
        <button type="button" className="btn btn-secondary btn-small" aria-label="Insert opening parenthesis" onClick={() => insertAtCursor('(', { spaced: false })}>(</button>
        <button type="button" className="btn btn-secondary btn-small" aria-label="Insert closing parenthesis" onClick={() => insertAtCursor(')', { spaced: false })}>)</button>
      </div>

      <div id="analyze-selection-query-feedback">{feedback}</div>

      <div className="analyze-query-builder" role="group" aria-label="Add a metadata term">
        <label className="analyze-field" htmlFor="analyze-query-key">
          <span>Key</span>
          <select
            id="analyze-query-key"
            value={termKey}
            onChange={(event) => {
              setTermKey(event.target.value);
              setTermValue('');
            }}
          >
            <option value="">Choose a key</option>
            {catalog.map((entry) => (
              <option key={entry.key} value={entry.key}>{`${entry.key} (${entry.imageCount})`}</option>
            ))}
          </select>
        </label>
        <label className="analyze-field" htmlFor="analyze-query-value">
          <span>Value</span>
          <input
            id="analyze-query-value"
            type="text"
            list="analyze-query-value-options"
            value={termValue}
            disabled={!termKey}
            placeholder={termKey ? 'Value or pattern (* and ?)' : 'Choose a key first'}
            onChange={(event) => setTermValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                addTerm();
              }
            }}
          />
          <datalist id="analyze-query-value-options">
            {(keyEntry?.values || []).map((value) => <option key={value} value={value} />)}
          </datalist>
        </label>
        <label className="analyze-field analyze-query-join" htmlFor="analyze-query-join">
          <span>Join with</span>
          <select
            id="analyze-query-join"
            value={join}
            disabled={!trimmedDraft}
            onChange={(event) => setJoin(event.target.value)}
          >
            {JOIN_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        <button
          type="button"
          className="btn btn-secondary btn-small analyze-query-add"
          onClick={addTerm}
          disabled={!termKey || !termValue.trim()}
        >
          Add term
        </button>
      </div>

      <div className="analyze-query-actions">
        <button type="button" className="btn btn-primary btn-small" onClick={onApply} disabled={!canApply}>
          Apply Query
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-small"
          onClick={onClear}
          disabled={!draft && !appliedQuery}
        >
          Clear Query
        </button>
        {dirty && evaluation.ok && <span className="muted">Not applied yet. Ctrl+Enter applies.</span>}
      </div>
      <details className="analyze-query-syntax">
        <summary>Query syntax</summary>
        <ul>
          <li><code>modality:optical</code> or <code>"modality":"optical"</code>: a key/value term. Quote values with spaces.</li>
          <li><code>AND</code> (or <code>&amp;&amp;</code>), <code>OR</code> (or <code>||</code>), <code>NOT</code> (or <code>!</code>). <code>A NOT B</code> means A AND NOT B. Adjacent terms are joined with AND.</li>
          <li>Precedence is NOT, then AND, then OR. Use parentheses to be explicit.</li>
          <li>Values ignore case; numbers compare as numbers (<code>serial:10</code> matches <code>010</code>); <code>*</code> and <code>?</code> are wildcards.</li>
          <li><code>serial</code> refers to the part serial number.</li>
        </ul>
      </details>
    </section>
  );
}

export default ImageSelectionQueryEditor;
