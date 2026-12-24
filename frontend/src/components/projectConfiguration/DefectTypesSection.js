import React, { useEffect, useRef, useState } from 'react';

import HexColorField from './HexColorField';
import { useBlurCommittedDraft } from './useBlurCommittedDraft';
import { normalizeLower } from '../../features/projectConfiguration/configurationSchema';

const NAME_MAX_LENGTH = 128;
const DEFINITION_MAX_LENGTH = 2000;
const FALLBACK_ACCENT = '#cbd5e1';
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

const asText = (value) => (typeof value === 'string' ? value : '');
const nameKey = (defectType) => normalizeLower(asText(defectType?.name));

function getDuplicateNames(defectTypes) {
  const seen = new Set();
  const duplicates = new Set();
  defectTypes.forEach((defectType) => {
    const name = nameKey(defectType);
    if (!name) return;
    if (seen.has(name)) duplicates.add(name);
    seen.add(name);
  });
  return duplicates;
}

// Buttons and the color swatch act on their own and do not expand the card
// (expanding while the native color dialog opens would shift the layout).
const isCardActionTarget = (target) => Boolean(
  target?.closest?.('[data-defect-card-action], .defect-type-color'),
);

// One compact sub-card per defect type. The collapsed card is a single row
// (color swatch, name, expand toggle, remove); focusing or clicking into the
// card reveals the hex color and definition fields. The details stay mounted
// (hidden) so typed drafts survive collapsing.
//
// Text fields (name, hex color, definition) are edited locally and written to
// config, which triggers validation and autosave, only when the field loses
// focus (or on Enter for single-line fields), like the Data Sensitivity
// marking text. Card errors reflect the committed values.
function DefectTypeCard({
  defectType,
  index,
  expanded,
  duplicateName,
  saving,
  onExpand,
  onCollapse,
  onToggle,
  updateDefectType,
  removeDefectType,
  nameInputRef,
  isPointerDown,
}) {
  const number = index + 1;
  const name = asText(defectType.name);
  const color = asText(defectType.color);
  const definition = asText(defectType.definition);
  const nameMissing = !name.trim();
  const nameInvalid = nameMissing || duplicateName;
  const detailsId = `defect-type-details-${index}`;
  const nameErrorId = `defect-type-name-error-${index}`;
  const accent = HEX_COLOR.test(color.trim()) ? color.trim() : FALLBACK_ACCENT;
  const nameField = useBlurCommittedDraft(name, (nextName) => updateDefectType(index, { name: nextName }));
  const definitionField = useBlurCommittedDraft(
    definition,
    (nextDefinition) => updateDefectType(index, { definition: nextDefinition }),
    { commitOnEnter: false },
  );

  return (
    <li
      className={`defect-type-card${expanded ? ' is-expanded' : ''}${nameInvalid ? ' is-invalid' : ''}`}
      style={{ '--defect-type-accent': accent }}
      data-testid={`defect-type-card-${number}`}
      onFocus={(event) => {
        // Mouse users expand on click (after the pointer is released) so the
        // layout never shifts between mousedown and click.
        if (!isPointerDown() && !isCardActionTarget(event.target)) onExpand(index);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onCollapse(index);
      }}
      onClick={(event) => {
        if (!isCardActionTarget(event.target)) onExpand(index);
      }}
    >
      <div className="defect-type-card-row">
        <HexColorField
          className="defect-type-color"
          value={color}
          onChange={(nextColor) => updateDefectType(index, { color: nextColor })}
          pickerLabel={`Defect type color picker ${number}`}
          hexId={`defect-type-color-${index}`}
          hexLabel={`Defect type color ${number}`}
          errorId={`defect-type-color-error-${index}`}
          showHex={false}
        />
        <input
          ref={nameInputRef}
          id={`defect-type-name-${index}`}
          className="defect-type-name"
          aria-label={`Defect type name ${number}`}
          type="text"
          placeholder="Defect type name"
          maxLength={NAME_MAX_LENGTH}
          aria-invalid={nameInvalid}
          aria-describedby={nameInvalid ? nameErrorId : undefined}
          {...nameField.inputProps}
        />
        <button
          type="button"
          className="defect-type-icon-button"
          data-defect-card-action="toggle"
          aria-label={`${expanded ? 'Hide' : 'Show'} details for defect type ${number}`}
          aria-expanded={expanded}
          aria-controls={detailsId}
          title={expanded ? 'Hide details' : 'Show color and definition'}
          onClick={() => onToggle(index)}
        >
          <span className="defect-type-chevron" aria-hidden="true" />
        </button>
        <button
          type="button"
          className="defect-type-icon-button defect-type-remove"
          data-defect-card-action="remove"
          aria-label={`Remove defect type ${number}`}
          title="Remove defect type"
          onClick={() => removeDefectType(index)}
          disabled={saving}
        >
          <span aria-hidden="true">{'\u00D7'}</span>
        </button>
      </div>
      {nameInvalid && (
        <p id={nameErrorId} className="defect-type-card-error">
          {nameMissing ? 'Enter a name.' : 'Name is already used by another defect type.'}
        </p>
      )}
      {!expanded && definition.trim() && (
        <p className="defect-type-definition-preview" title={definition}>{definition}</p>
      )}
      <div id={detailsId} className="defect-type-card-details" hidden={!expanded}>
        <label className="defect-type-field-label" htmlFor={`defect-type-color-${index}`}>Hex color</label>
        <HexColorField
          className="defect-type-hex"
          value={color}
          onChange={(nextColor) => updateDefectType(index, { color: nextColor })}
          pickerLabel={`Defect type color picker ${number}`}
          hexId={`defect-type-color-${index}`}
          hexLabel={`Defect type color ${number}`}
          errorId={`defect-type-color-error-${index}`}
          showPicker={false}
          commitOnBlur
        />
        <label className="defect-type-field-label" htmlFor={`defect-type-definition-${index}`}>Definition</label>
        <textarea
          id={`defect-type-definition-${index}`}
          aria-label={`Defect type definition ${number}`}
          rows={2}
          maxLength={DEFINITION_MAX_LENGTH}
          placeholder="Optional: describe when to use this defect type"
          {...definitionField.inputProps}
        />
      </div>
    </li>
  );
}

export default function DefectTypesSection({
  config,
  saving,
  addDefectType,
  updateDefectType,
  removeDefectType,
}) {
  const defectTypes = Array.isArray(config.defect_types) ? config.defect_types : [];
  const [expandedIndex, setExpandedIndex] = useState(null);
  const pendingFocusIndexRef = useRef(null);
  const nameInputRefs = useRef([]);
  const duplicateNames = getDuplicateNames(defectTypes);
  const pointerDownRef = useRef(false);

  // Track whether a mouse/touch press is in progress. Collapsing a card while
  // the pointer is down would move everything below it, so the click would
  // land on the wrong control; collapses are deferred until after the click.
  useEffect(() => {
    const down = () => { pointerDownRef.current = true; };
    const up = () => { pointerDownRef.current = false; };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
    };
  }, []);

  const collapseCard = (cardIndex) => {
    const collapse = () => setExpandedIndex((current) => (current === cardIndex ? null : current));
    if (!pointerDownRef.current) {
      collapse();
      return;
    }
    const afterClick = () => {
      window.removeEventListener('pointerup', afterClick, true);
      window.removeEventListener('pointercancel', afterClick, true);
      // Runs after the click event that follows pointerup.
      setTimeout(collapse, 0);
    };
    window.addEventListener('pointerup', afterClick, true);
    window.addEventListener('pointercancel', afterClick, true);
  };

  // Focus the name of a newly added defect type once it renders.
  useEffect(() => {
    const pendingIndex = pendingFocusIndexRef.current;
    if (pendingIndex === null) return;
    const input = nameInputRefs.current[pendingIndex];
    if (input) {
      pendingFocusIndexRef.current = null;
      input.focus();
    }
  });

  // Keep the expanded card in range when the list shrinks (remove, clone, reload).
  useEffect(() => {
    if (expandedIndex !== null && expandedIndex >= defectTypes.length) setExpandedIndex(null);
  }, [defectTypes.length, expandedIndex]);

  const handleAdd = () => {
    pendingFocusIndexRef.current = defectTypes.length;
    setExpandedIndex(defectTypes.length);
    addDefectType();
  };

  const handleRemove = (index) => {
    setExpandedIndex((current) => {
      if (current === null || current === index) return null;
      return current > index ? current - 1 : current;
    });
    removeDefectType(index);
  };

  return (
    <section className="part-detail-panel defect-types-section" aria-label="Defect types">
      <div className="defect-types-header">
        <h3>Defect Types</h3>
        {defectTypes.length > 0 && (
          <span className="defect-types-count" aria-label={`${defectTypes.length} defect types`}>
            {defectTypes.length}
          </span>
        )}
        <button className="btn btn-secondary" type="button" onClick={handleAdd} disabled={saving}>
          Add Defect Type
        </button>
      </div>
      <p className="muted">Define the defect taxonomy used in annotations and review workflows.</p>
      {defectTypes.length === 0 ? (
        <p className="defect-types-empty">No defect types configured yet.</p>
      ) : (
        <ul className="defect-type-list" aria-label="Configured defect types">
          {defectTypes.map((defectType, index) => (
            <DefectTypeCard
              // Entries have no stable id; position is the identity.
              // eslint-disable-next-line react/no-array-index-key
              key={`defect-type-${index}`}
              defectType={defectType && typeof defectType === 'object' ? defectType : {}}
              index={index}
              expanded={expandedIndex === index}
              duplicateName={duplicateNames.has(nameKey(defectType))}
              saving={saving}
              onExpand={setExpandedIndex}
              onCollapse={collapseCard}
              isPointerDown={() => pointerDownRef.current}
              onToggle={(cardIndex) => setExpandedIndex((current) => (current === cardIndex ? null : cardIndex))}
              updateDefectType={updateDefectType}
              removeDefectType={handleRemove}
              nameInputRef={(element) => { nameInputRefs.current[index] = element; }}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
