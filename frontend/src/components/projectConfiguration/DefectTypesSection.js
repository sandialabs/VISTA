import React, { useEffect, useRef } from 'react';

import HexColorField from './HexColorField';
import { ConfigEntryCard, ConfigEntryHeader, useConfigEntryCards } from './ConfigEntryCards';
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

// One compact sub-card per defect type (see ConfigEntryCards).
//
// Text fields (name, hex color, definition) are edited locally and written to
// config, which triggers validation and autosave, only when the field loses
// focus (or on Enter for single-line fields), like the Data Sensitivity
// marking text. Card errors reflect the committed values.
function DefectTypeCard({
  defectType,
  index,
  cards,
  duplicateName,
  saving,
  readOnly,
  updateDefectType,
  onRemove,
  nameInputRef,
}) {
  const number = index + 1;
  const name = asText(defectType.name);
  const color = asText(defectType.color);
  const definition = asText(defectType.definition);
  const nameMissing = !name.trim();
  const accent = HEX_COLOR.test(color.trim()) ? color.trim() : FALLBACK_ACCENT;
  const nameField = useBlurCommittedDraft(name, (nextName) => updateDefectType(index, { name: nextName }));
  const definitionField = useBlurCommittedDraft(
    definition,
    (nextDefinition) => updateDefectType(index, { definition: nextDefinition }),
    { commitOnEnter: false },
  );
  let error = '';
  if (nameMissing) error = 'Enter a name.';
  else if (duplicateName) error = 'Name is already used by another defect type.';
  // A fresh, empty entry is removed without asking.
  const hasContent = Boolean(name.trim() || definition.trim());

  return (
    <ConfigEntryCard
      cardKey={index}
      noun="defect type"
      number={number}
      testId={`defect-type-card-${number}`}
      cards={cards}
      accent={accent}
      leading={(
        <HexColorField
          className="defect-type-color"
          disabled={readOnly}
          value={color}
          onChange={(nextColor) => updateDefectType(index, { color: nextColor })}
          pickerLabel={`Defect type color picker ${number}`}
          hexId={`defect-type-color-${index}`}
          hexLabel={`Defect type color ${number}`}
          errorId={`defect-type-color-error-${index}`}
          showHex={false}
        />
      )}
      nameInput={{
        id: `defect-type-name-${index}`,
        label: `Defect type name ${number}`,
        placeholder: 'Defect type name',
        maxLength: NAME_MAX_LENGTH,
        disabled: readOnly,
        inputRef: nameInputRef,
        fieldProps: nameField.inputProps,
      }}
      error={error}
      definitionPreview={definition}
      canRemove={!readOnly}
      removeDisabled={saving}
      confirmMessage={hasContent
        ? `Remove "${name.trim() || `defect type ${number}`}"? Existing annotations keep this defect type.`
        : ''}
      onRemove={() => onRemove(index)}
      details={(
        <>
          <label className="config-entry-field-label" htmlFor={`defect-type-color-${index}`}>Hex color</label>
          <HexColorField
            className="defect-type-hex"
            disabled={readOnly}
            value={color}
            onChange={(nextColor) => updateDefectType(index, { color: nextColor })}
            pickerLabel={`Defect type color picker ${number}`}
            hexId={`defect-type-color-${index}`}
            hexLabel={`Defect type color ${number}`}
            errorId={`defect-type-color-error-${index}`}
            showPicker={false}
            commitOnBlur
          />
          <label className="config-entry-field-label" htmlFor={`defect-type-definition-${index}`}>Definition</label>
          <textarea
            id={`defect-type-definition-${index}`}
            className="config-input"
            aria-label={`Defect type definition ${number}`}
            disabled={readOnly}
            rows={2}
            maxLength={DEFINITION_MAX_LENGTH}
            placeholder="Optional: describe when to use this defect type"
            {...definitionField.inputProps}
          />
        </>
      )}
    />
  );
}

export default function DefectTypesSection({
  config,
  saving,
  readOnly = false,
  addDefectType,
  updateDefectType,
  removeDefectType,
}) {
  const defectTypes = Array.isArray(config.defect_types) ? config.defect_types : [];
  const cards = useConfigEntryCards();
  const { expandedKey, setExpandedKey, confirmingKey, setConfirmingKey } = cards;
  const pendingFocusIndexRef = useRef(null);
  const nameInputRefs = useRef([]);
  const duplicateNames = getDuplicateNames(defectTypes);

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

  // Keep the open / confirming card in range when the list shrinks (clone, reload).
  useEffect(() => {
    if (expandedKey !== null && expandedKey >= defectTypes.length) setExpandedKey(null);
    if (confirmingKey !== null && confirmingKey >= defectTypes.length) setConfirmingKey(null);
  }, [confirmingKey, defectTypes.length, expandedKey, setConfirmingKey, setExpandedKey]);

  const handleAdd = () => {
    pendingFocusIndexRef.current = defectTypes.length;
    setExpandedKey(defectTypes.length);
    setConfirmingKey(null);
    addDefectType();
  };

  // Cards are keyed by position, so open / confirming cards after the removed
  // one shift up by one.
  const shiftAfterRemove = (index) => (current) => {
    if (current === null || current === index) return null;
    return current > index ? current - 1 : current;
  };

  const handleRemove = (index) => {
    setExpandedKey(shiftAfterRemove(index));
    setConfirmingKey(shiftAfterRemove(index));
    removeDefectType(index);
  };

  return (
    <section className="part-detail-panel config-entry-section defect-types-section" aria-label="Defect types">
      <ConfigEntryHeader
        title="Defect Types"
        count={defectTypes.length}
        countLabel={`${defectTypes.length} defect types`}
        addLabel="Add Defect Type"
        onAdd={handleAdd}
        addDisabled={saving}
        showAdd={!readOnly}
      />
      <p className="muted">Define the defect taxonomy used in annotations and review workflows.</p>
      {defectTypes.length === 0 ? (
        <p className="config-entry-empty">No defect types configured yet.</p>
      ) : (
        <ul className="config-entry-list" aria-label="Configured defect types">
          {defectTypes.map((defectType, index) => (
            <DefectTypeCard
              // Entries have no stable id; position is the identity.
              // eslint-disable-next-line react/no-array-index-key
              key={`defect-type-${index}`}
              defectType={defectType && typeof defectType === 'object' ? defectType : {}}
              index={index}
              cards={cards}
              duplicateName={duplicateNames.has(nameKey(defectType))}
              saving={saving}
              readOnly={readOnly}
              updateDefectType={updateDefectType}
              onRemove={handleRemove}
              nameInputRef={(element) => { nameInputRefs.current[index] = element; }}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
