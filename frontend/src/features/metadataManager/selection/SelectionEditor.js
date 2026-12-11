import React, { useEffect, useId, useRef, useState } from 'react';
import SelectionBuilder from './SelectionBuilder';
import TermEditor from './TermEditor';
import { normalizeSelection, parseSelection, serializeSelection } from './selectionGrammar';
import { ALL_IMAGES, asBuilderRoot, isSimpleSelection, newTerm } from './selectionTree';

/**
 * Choose which images a change applies to. Simple mode holds exactly one
 * condition (or all images); Advanced mode combines conditions with the visual
 * builder and an editable text form, kept in sync both ways.
 */
export default function SelectionEditor({ tree, onChange, keys = [] }) {
  const keyListId = useId();
  const [mode, setMode] = useState(isSimpleSelection(tree) ? 'simple' : 'advanced');
  const [text, setText] = useState(() => serializeSelection(normalizeSelection(tree)));
  const [textError, setTextError] = useState('');
  const editedText = useRef(false);

  useEffect(() => {
    if (editedText.current) {
      editedText.current = false;
      return;
    }
    setText(serializeSelection(normalizeSelection(tree)));
    setTextError('');
  }, [tree]);

  const handleText = (value) => {
    setText(value);
    try {
      const parsed = parseSelection(value);
      editedText.current = true;
      setTextError('');
      onChange(parsed);
    } catch (error) {
      setTextError(error.message);
    }
  };

  const normalized = normalizeSelection(tree);
  const canBeSimple = isSimpleSelection(normalized);
  const switchMode = (next) => {
    if (next === mode) return;
    if (next === 'simple') onChange(normalized || ALL_IMAGES);
    else onChange(asBuilderRoot(tree));
    setMode(next);
  };
  const simpleNode = normalized && normalized.type !== 'all' ? normalized : null;

  return (
    <section className="mm-selection" aria-label="Image selection">
      <datalist id={keyListId}>
        {keys.map((key) => <option key={key} value={key} />)}
      </datalist>
      <div className="mm-segmented" role="group" aria-label="Selection mode">
        <button type="button" aria-pressed={mode === 'simple'} disabled={!canBeSimple && mode !== 'simple'}
          title={canBeSimple ? '' : 'Simple mode holds one condition. Reduce the selection to one condition first.'}
          onClick={() => switchMode('simple')}>Simple</button>
        <button type="button" aria-pressed={mode === 'advanced'} onClick={() => switchMode('advanced')}>Advanced</button>
      </div>

      {mode === 'simple' && (
        <div className="mm-simple">
          <label className="mm-inline-check">
            <input
              type="checkbox"
              checked={!simpleNode}
              onChange={(event) => onChange(event.target.checked ? ALL_IMAGES : newTerm())}
            />
            All images
          </label>
          {simpleNode && <TermEditor node={simpleNode} onChange={onChange} keyListId={keyListId} label="Condition" />}
        </div>
      )}

      {mode === 'advanced' && (
        <div className="mm-advanced">
          <SelectionBuilder tree={tree} onChange={onChange} keyListId={keyListId} />
          <label className="mm-text-label" htmlFor={`${keyListId}-text`}>Selection as text</label>
          <textarea
            id={`${keyListId}-text`}
            className="form-control mm-text"
            rows={3}
            spellCheck={false}
            value={text}
            aria-invalid={Boolean(textError)}
            aria-describedby={`${keyListId}-help`}
            onChange={(event) => handleText(event.target.value)}
          />
          {textError ? (
            <p className="error-message" role="alert">{textError}</p>
          ) : (
            <p id={`${keyListId}-help`} className="muted mm-help">
              Example: (key:grade = A OR filename ~ &quot;lot7&quot;) AND NOT key:status = scrap.
              Filename: = ~ ^= $= =~ (regex). Keys: = != ~ exists missing.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
