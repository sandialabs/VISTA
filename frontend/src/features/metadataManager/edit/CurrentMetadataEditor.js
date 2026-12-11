import React, { useState } from 'react';
import MetadataSections from '../current/MetadataSections';
import ValueList from '../current/ValueList';
import EditToolbar from './EditToolbar';
import KeyEditor from './KeyEditor';
import ValueEditor from './ValueEditor';

/**
 * A key or value that opens its editor on double-click (or Enter / F2 when
 * focused, so it also works from the keyboard).
 */
function EditableCell({ label, onEdit, children }) {
  return (
    <span className="mm-editable" role="button" tabIndex={0} title="Double-click to change"
      aria-label={label} onDoubleClick={onEdit}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === 'F2') { event.preventDefault(); onEdit(); }
      }}>
      {children === '' ? <span className="muted">(empty)</span> : children}
    </span>
  );
}

/**
 * Current metadata of the images shown, grouped by category. With `canEdit`,
 * double-clicking a key renames or removes it, double-clicking a value
 * changes it, and the toolbar offers undo, find and replace, and add key.
 * Every edit is staged through `onStage`; nothing is written here.
 */
export default function CurrentMetadataEditor({
  result, view, canEdit, keyListId, proposalFilename, stagedCount, onStage, onUndo,
}) {
  const [editing, setEditing] = useState(null); // {kind: 'key' | 'value', key, value?}
  const scope = view.single ? { kind: 'image', id: view.image.id, filename: view.image.filename } : { kind: 'all' };
  const scopeLabel = view.single ? view.image.filename : `all ${view.matched.toLocaleString()} selected images`;
  const stage = (change) => {
    setEditing(null);
    onStage(change);
  };
  const close = () => setEditing(null);

  const entries = (result?.keys || []).map((entry) => {
    const isEditing = (kind, value) => editing && editing.kind === kind && editing.key === entry.key
      && (kind === 'key' || editing.value === value);
    const keyContent = !canEdit ? entry.key : isEditing('key') ? (
      <KeyEditor entryKey={entry.key} scope={scope} onStage={stage} onCancel={close} />
    ) : (
      <EditableCell label={`Key ${entry.key}`} onEdit={() => setEditing({ kind: 'key', key: entry.key })}>
        {entry.key}
      </EditableCell>
    );
    const editorValue = editing?.kind === 'value' && editing.key === entry.key ? editing.value : undefined;
    const content = editorValue !== undefined ? (
      <ValueEditor entry={entry} value={editorValue} view={view} proposalFilename={proposalFilename}
        onStage={stage} onCancel={close} />
    ) : (
      <ValueList entry={entry} matched={view.single ? 1 : view.matched} single={view.single}
        renderValue={canEdit ? (value) => (
          <EditableCell label={`${entry.key} value ${value}`}
            onEdit={() => setEditing({ kind: 'value', key: entry.key, value })}>
            {value}
          </EditableCell>
        ) : undefined} />
    );
    return { key: entry.key, category: entry.category, keyContent, content };
  });

  return (
    <>
      {canEdit && (
        <EditToolbar keys={(result?.keys || []).map((entry) => entry.key)} keyListId={keyListId} scope={scope}
          scopeLabel={scopeLabel} stagedCount={stagedCount} onStage={onStage} onUndo={onUndo} />
      )}
      <MetadataSections entries={entries} valueHeading={view.single ? 'Value' : 'Values (images)'} />
    </>
  );
}
