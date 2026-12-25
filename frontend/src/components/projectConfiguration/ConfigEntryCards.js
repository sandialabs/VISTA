import React, { useCallback, useEffect, useRef, useState } from 'react';

// Shared compact "sub-card" list used by Project Configuration > General
// sections (Defect Types, Image Classes). Each card is one row (optional
// leading control, name, expand toggle, remove); clicking or tabbing into the
// card reveals its details. Remove asks for an inline, red confirmation.

// Buttons and leading controls (e.g. a color swatch) act on their own and do
// not expand the card (expanding while a native dialog opens shifts layout).
const isCardActionTarget = (target) => Boolean(
  target?.closest?.('[data-card-action], .config-entry-leading'),
);

/**
 * Expand / remove-confirm state for one list of cards, keyed by card key.
 *
 * Layout changes caused by focus leaving a card (collapsing it, discarding a
 * draft) are deferred while a mouse/touch press is in progress: moving the
 * layout between mousedown and click would make the click land on the wrong
 * control. They run right after the click instead.
 */
export function useConfigEntryCards() {
  const [expandedKey, setExpandedKey] = useState(null);
  const [confirmingKey, setConfirmingKey] = useState(null);
  const pointerDownRef = useRef(false);
  const pendingRef = useRef([]);

  useEffect(() => {
    const down = () => { pointerDownRef.current = true; };
    const up = () => {
      pointerDownRef.current = false;
      const pending = pendingRef.current;
      pendingRef.current = [];
      // Runs after the click event that follows pointerup.
      if (pending.length > 0) window.setTimeout(() => pending.forEach((run) => run()), 0);
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
    };
  }, []);

  const afterPointer = useCallback((run) => {
    if (pointerDownRef.current) pendingRef.current.push(run);
    else run();
  }, []);

  const collapse = useCallback((key, afterCollapse) => {
    afterPointer(() => {
      setExpandedKey((current) => (current === key ? null : current));
      if (afterCollapse) afterCollapse();
    });
  }, [afterPointer]);

  const toggle = useCallback((key) => {
    setExpandedKey((current) => (current === key ? null : key));
  }, []);

  const isPointerDown = useCallback(() => pointerDownRef.current, []);

  return {
    expandedKey,
    setExpandedKey,
    confirmingKey,
    setConfirmingKey,
    afterPointer,
    collapse,
    toggle,
    isPointerDown,
  };
}

export function ConfigEntryHeader({ title, count, countLabel, addLabel, onAdd, addDisabled = false, showAdd = true }) {
  return (
    <div className="config-entry-header">
      <h3>{title}</h3>
      {count > 0 && (
        <span className="config-entry-count" aria-label={countLabel}>{count}</span>
      )}
      {showAdd && (
        <button className="btn btn-secondary" type="button" onClick={onAdd} disabled={addDisabled}>
          {addLabel}
        </button>
      )}
    </div>
  );
}

/**
 * One compact card.
 *
 * - `noun` ("defect type") and `number` build accessible labels.
 * - `nameInput` holds the name field props (`fieldProps` from
 *   useBlurCommittedDraft plus id / label / limits; `invalid` overrides the
 *   default of marking the name invalid whenever `error` is set).
 * - `confirmMessage` makes × ask for confirmation; without it × removes at once
 *   (used for unsaved drafts).
 * - `onFocusLeave` runs (after any click) when focus leaves the card.
 */
export function ConfigEntryCard({
  cardKey,
  noun,
  number,
  testId,
  cards,
  accent,
  leading = null,
  nameInput,
  error = '',
  inlineStatus = '',
  definitionPreview = '',
  details = null,
  canRemove = true,
  removeDisabled = false,
  confirmMessage = '',
  removing = false,
  onRemove,
  onFocusLeave,
}) {
  const expanded = cards.expandedKey === cardKey;
  const confirming = cards.confirmingKey === cardKey;
  const detailsId = `${nameInput.id}-details`;
  const errorId = `${nameInput.id}-error`;
  const confirmId = `${nameInput.id}-confirm`;
  const { fieldProps = {}, inputRef, ...inputAttributes } = nameInput;

  const cancelConfirm = () => cards.setConfirmingKey((current) => (current === cardKey ? null : current));
  const requestRemove = () => {
    if (confirmMessage) cards.setConfirmingKey(cardKey);
    else onRemove();
  };

  const className = [
    'config-entry-card',
    leading ? '' : 'no-leading',
    expanded ? 'is-expanded' : '',
    error ? 'is-invalid' : '',
    confirming ? 'is-confirming' : '',
  ].filter(Boolean).join(' ');

  return (
    <li
      className={className}
      style={accent ? { '--config-entry-accent': accent } : undefined}
      data-testid={testId}
      onFocus={(event) => {
        // Mouse users expand on click (after the pointer is released) so the
        // layout never shifts between mousedown and click.
        if (!cards.isPointerDown() && !isCardActionTarget(event.target)) cards.setExpandedKey(cardKey);
      }}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        cards.collapse(cardKey, onFocusLeave);
      }}
      onClick={(event) => {
        if (!isCardActionTarget(event.target)) cards.setExpandedKey(cardKey);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && confirming) cancelConfirm();
      }}
    >
      <div className="config-entry-card-row">
        {leading && <div className="config-entry-leading">{leading}</div>}
        <input
          ref={inputRef}
          id={inputAttributes.id}
          className="config-input config-input-inline config-entry-name"
          aria-label={inputAttributes.label}
          type="text"
          placeholder={inputAttributes.placeholder}
          maxLength={inputAttributes.maxLength}
          disabled={inputAttributes.disabled}
          readOnly={inputAttributes.readOnly}
          aria-invalid={inputAttributes.invalid ?? Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          {...fieldProps}
        />
        {inlineStatus && <span className="config-entry-inline-status" role="status">{inlineStatus}</span>}
        <button
          type="button"
          className="config-entry-icon-button"
          data-card-action="toggle"
          aria-label={`${expanded ? 'Hide' : 'Show'} details for ${noun} ${number}`}
          aria-expanded={expanded}
          aria-controls={detailsId}
          title={expanded ? 'Hide details' : 'Show details'}
          onClick={() => cards.toggle(cardKey)}
        >
          <span className="config-entry-chevron" aria-hidden="true" />
        </button>
        {canRemove && (
          <button
            type="button"
            className="config-entry-icon-button config-entry-remove"
            data-card-action="remove"
            aria-label={`Remove ${noun} ${number}`}
            title={`Remove ${noun}`}
            onClick={requestRemove}
            disabled={removeDisabled || removing || confirming}
          >
            <span aria-hidden="true">{'\u00D7'}</span>
          </button>
        )}
      </div>
      {error && <p id={errorId} className="config-entry-card-error">{error}</p>}
      {confirming && (
        <div className="config-entry-confirm" data-card-action="confirm">
          <p id={confirmId} className="config-entry-confirm-message" role="alert">{confirmMessage}</p>
          <button
            type="button"
            className="btn btn-danger btn-sm"
            aria-label={`Confirm remove ${noun} ${number}`}
            aria-describedby={confirmId}
            onClick={onRemove}
            disabled={removeDisabled || removing}
          >
            {removing ? 'Removing…' : 'Confirm'}
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={cancelConfirm}
            disabled={removing}
          >
            Cancel
          </button>
        </div>
      )}
      {!expanded && definitionPreview.trim() && (
        <p className="config-entry-definition-preview" title={definitionPreview}>{definitionPreview}</p>
      )}
      <div id={detailsId} className="config-entry-card-details" hidden={!expanded}>
        {details}
      </div>
    </li>
  );
}
