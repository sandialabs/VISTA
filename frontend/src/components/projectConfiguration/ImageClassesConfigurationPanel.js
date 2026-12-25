import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  createImageClass,
  deleteImageClass,
  fetchProjectClasses,
  updateImageClass,
} from '../../api/classes';
import {
  IMAGE_CLASS_DEFINITION_MAX_LENGTH,
  IMAGE_CLASS_NAME_MAX_LENGTH,
  getImageClassDefinitionProblem,
  getImageClassErrorMessage,
  getImageClassNameProblem,
  sanitizeImageClasses,
} from '../../features/projectConfiguration/imageClasses';
import { ConfigEntryCard, ConfigEntryHeader, useConfigEntryCards } from './ConfigEntryCards';
import { useBlurCommittedDraft } from './useBlurCommittedDraft';

const DRAFT_KEY_PREFIX = 'image-class-draft-';
const asText = (value) => (typeof value === 'string' ? value : '');
const entryKey = (entry) => entry.clientKey || entry.id;

// One compact card per image class (see ConfigEntryCards); no color.
//
// Name and definition are edited locally and saved only when the field loses
// focus (or on Enter in the name), like the Data Sensitivity marking text.
// Classes are their own API resource, so a commit is an immediate request for
// just the changed field. An invalid value is not sent: it stays in the field
// with the problem shown on the card.
//
// A draft (no id yet) is created on the server when its name is committed;
// a definition typed before that is sent with it.
function ImageClassCard({
  entry,
  index,
  classes,
  cards,
  readOnly,
  removing,
  onCreate,
  onSave,
  onDraftDefinition,
  onRemove,
  onDiscardDraft,
  nameInputRef,
}) {
  const isDraft = !entry.id;
  const number = index + 1;
  const storedName = asText(entry.name);
  const storedDefinition = asText(entry.description);
  const [nameError, setNameError] = useState('');
  const [definitionError, setDefinitionError] = useState('');

  const commitName = (nextName) => {
    const trimmed = nextName.trim();
    const problem = getImageClassNameProblem(trimmed, classes, entry.id || null);
    if (problem) {
      setNameError(problem);
      return false;
    }
    setNameError('');
    if (trimmed === storedName) return true;
    if (isDraft) onCreate(entry, trimmed);
    else onSave(entry, { name: trimmed });
    return true;
  };

  const commitDefinition = (nextDefinition) => {
    const problem = getImageClassDefinitionProblem(nextDefinition);
    if (problem) {
      setDefinitionError(problem);
      return false;
    }
    setDefinitionError('');
    const cleaned = nextDefinition.trim();
    if (cleaned === storedDefinition.trim()) return true;
    if (isDraft) onDraftDefinition(entry, cleaned);
    else onSave(entry, { description: cleaned || null });
    return true;
  };

  const nameField = useBlurCommittedDraft(storedName, commitName);
  const definitionField = useBlurCommittedDraft(storedDefinition, commitDefinition, { commitOnEnter: false });

  const nameProps = {
    ...nameField.inputProps,
    onChange: (event) => {
      setNameError('');
      nameField.inputProps.onChange(event);
    },
    onKeyDown: (event) => {
      // Enter on an untouched draft still explains why nothing was added.
      if (event.key === 'Enter' && isDraft && !nameField.draft.trim()) {
        setNameError(getImageClassNameProblem('', classes));
        return;
      }
      nameField.inputProps.onKeyDown(event);
    },
  };
  const definitionProps = {
    ...definitionField.inputProps,
    onChange: (event) => {
      setDefinitionError('');
      definitionField.inputProps.onChange(event);
    },
  };

  const displayName = storedName || nameField.draft.trim() || `image class ${number}`;

  return (
    <ConfigEntryCard
      cardKey={entryKey(entry)}
      noun="image class"
      number={number}
      testId={`image-class-card-${number}`}
      cards={cards}
      nameInput={{
        id: `image-class-${entryKey(entry)}-name`,
        label: `Image class name ${number}`,
        placeholder: 'Image class name',
        maxLength: IMAGE_CLASS_NAME_MAX_LENGTH,
        disabled: readOnly,
        // Read-only (not disabled) while creating, so the field keeps focus.
        readOnly: Boolean(entry.creating),
        invalid: Boolean(nameError),
        inputRef: nameInputRef,
        fieldProps: nameProps,
      }}
      error={nameError || definitionError}
      inlineStatus={entry.creating ? 'Adding…' : ''}
      definitionPreview={storedDefinition}
      canRemove={!readOnly}
      removeDisabled={Boolean(entry.creating)}
      removing={removing}
      confirmMessage={isDraft
        ? ''
        : `Remove "${displayName}"? It is also removed from every image it is applied to.`}
      onRemove={() => (isDraft ? onDiscardDraft() : onRemove(entry))}
      onFocusLeave={() => {
        // A draft left without a name is discarded.
        if (isDraft && !entry.creating && !nameField.draft.trim()) onDiscardDraft();
      }}
      details={(
        <>
          <label className="config-entry-field-label" htmlFor={`image-class-${entryKey(entry)}-definition`}>
            Definition
          </label>
          <textarea
            id={`image-class-${entryKey(entry)}-definition`}
            className="config-input"
            aria-label={`Image class definition ${number}`}
            rows={2}
            maxLength={IMAGE_CLASS_DEFINITION_MAX_LENGTH}
            placeholder="Optional: what this class means"
            disabled={readOnly}
            {...definitionProps}
          />
        </>
      )}
    />
  );
}

/**
 * Project Configuration > General > Image Classes section: whole-image labels
 * with a definition, shown as compact cards like Defect Types.
 * Classes are their own API resource, so edits save immediately (not through
 * the configuration autosave). Only errors are reported.
 */
export default function ImageClassesConfigurationPanel({ projectId, readOnly = false }) {
  const [classes, setClasses] = useState([]);
  const [draft, setDraft] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [removingKey, setRemovingKey] = useState(null);
  const cards = useConfigEntryCards();
  const { setExpandedKey, setConfirmingKey } = cards;
  const projectRef = useRef(projectId);
  projectRef.current = projectId;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const draftCounterRef = useRef(0);
  const pendingFocusKeyRef = useRef(null);
  const nameInputRefs = useRef({});

  // Focus the name of a newly added draft once it renders.
  useEffect(() => {
    const key = pendingFocusKeyRef.current;
    if (!key) return;
    const input = nameInputRefs.current[key];
    if (input) {
      pendingFocusKeyRef.current = null;
      input.focus();
    }
  });

  const load = useCallback(async (signal) => {
    setLoading(true);
    setLoadError('');
    try {
      const data = await fetchProjectClasses(projectId, { signal });
      if (signal?.aborted) return;
      setClasses(sanitizeImageClasses(data));
    } catch (error) {
      if (error?.name === 'AbortError' || signal?.aborted) return;
      setLoadError(getImageClassErrorMessage(error, 'Failed to load image classes.'));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    if (!projectId) return undefined;
    const controller = new AbortController();
    setClasses([]);
    // A half-typed class or an error belongs to the previous project.
    setDraft(null);
    setActionError('');
    setRemovingKey(null);
    setExpandedKey(null);
    setConfirmingKey(null);
    load(controller.signal);
    return () => controller.abort();
  }, [load, projectId, setConfirmingKey, setExpandedKey]);

  const addDraft = () => {
    if (readOnly || draftRef.current) return;
    draftCounterRef.current += 1;
    const key = `${DRAFT_KEY_PREFIX}${draftCounterRef.current}`;
    setDraft({ clientKey: key, name: '', description: '', creating: false });
    setActionError('');
    setConfirmingKey(null);
    setExpandedKey(key);
    pendingFocusKeyRef.current = key;
  };

  const discardDraft = useCallback(() => {
    const current = draftRef.current;
    if (!current || current.creating) return;
    setDraft(null);
    setExpandedKey((key) => (key === current.clientKey ? null : key));
  }, [setExpandedKey]);

  const saveClass = useCallback(async (imageClass, changes) => {
    const requestProject = projectRef.current;
    setActionError('');
    try {
      const updated = await updateImageClass(imageClass.id, changes);
      if (projectRef.current !== requestProject) return;
      setClasses((previous) => previous.map((entry) => (
        entry.id === imageClass.id ? { ...entry, ...changes, ...(updated || {}) } : entry
      )));
    } catch (error) {
      if (projectRef.current !== requestProject) return;
      setActionError(getImageClassErrorMessage(error, 'Failed to save image class.'));
      if (error?.status === 404) load();
    }
  }, [load]);

  const setDraftDefinition = useCallback((entry, description) => {
    setDraft((current) => (current && current.clientKey === entry.clientKey
      ? { ...current, description }
      : current));
  }, []);

  const createFromDraft = useCallback(async (entry, name) => {
    const current = draftRef.current;
    if (!current || current.clientKey !== entry.clientKey || current.creating) return;
    const requestProject = projectRef.current;
    const sentDescription = current.description || '';
    // The draft's stored name stays empty until the class exists, so the typed
    // name remains in the field (and can be retried) if the request fails.
    setDraft({ ...current, creating: true });
    setActionError('');
    try {
      const created = await createImageClass(requestProject, {
        name,
        description: sentDescription.trim() || null,
      });
      if (projectRef.current !== requestProject) return;
      // Keep the draft's key so the card (and the field being edited) stays mounted.
      const record = { ...created, clientKey: current.clientKey };
      setClasses((previous) => sanitizeImageClasses([...previous, record]));
      const latestDescription = draftRef.current?.clientKey === current.clientKey
        ? draftRef.current.description || ''
        : sentDescription;
      setDraft(null);
      if (latestDescription.trim() !== sentDescription.trim()) {
        // The definition was committed while the class was being created.
        saveClass(record, { description: latestDescription.trim() || null });
      }
    } catch (error) {
      if (projectRef.current !== requestProject) return;
      setDraft((latest) => (latest && latest.clientKey === current.clientKey
        ? { ...latest, creating: false }
        : latest));
      setActionError(getImageClassErrorMessage(error, 'Failed to add image class.'));
    }
  }, [saveClass]);

  const removeClass = useCallback(async (imageClass) => {
    const key = entryKey(imageClass);
    const requestProject = projectRef.current;
    setActionError('');
    setRemovingKey(key);
    const dropClass = () => {
      setClasses((previous) => previous.filter((entry) => entry.id !== imageClass.id));
      setConfirmingKey((current) => (current === key ? null : current));
      setExpandedKey((current) => (current === key ? null : current));
    };
    try {
      await deleteImageClass(imageClass.id);
      if (projectRef.current !== requestProject) return;
      dropClass();
    } catch (error) {
      if (projectRef.current !== requestProject) return;
      if (error?.status === 404) {
        // Already gone (another user removed it): reflect that.
        dropClass();
        return;
      }
      setConfirmingKey((current) => (current === key ? null : current));
      setActionError(getImageClassErrorMessage(error, 'Failed to remove image class.'));
    } finally {
      if (projectRef.current === requestProject) setRemovingKey(null);
    }
  }, [setConfirmingKey, setExpandedKey]);

  const entries = draft ? [...classes, draft] : classes;
  const showList = !loading && !loadError;

  return (
    <section
      id="configuration-image-classes-section"
      className="part-detail-panel config-entry-section configuration-image-classes-section"
      aria-label="Image classes"
    >
      <ConfigEntryHeader
        title="Image Classes"
        count={classes.length}
        countLabel={`${classes.length} image classes`}
        addLabel="Add Image Class"
        onAdd={addDraft}
        addDisabled={loading || Boolean(loadError) || Boolean(draft)}
        showAdd={!readOnly}
      />
      <p className="muted">
        Labels that apply to a whole image, for automated analysis. Inspectors apply them in the Inspection tab,
        in the part view or the single image view. An image can have several classes.
      </p>
      {actionError && <div className="alert alert-error" role="alert">{actionError}</div>}
      {loading && <p className="loading-text">Loading image classes…</p>}
      {!loading && loadError && (
        <div className="alert alert-error" role="alert">
          {loadError}{' '}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => load()}>Retry</button>
        </div>
      )}
      {showList && entries.length === 0 && (
        <p className="config-entry-empty">No image classes defined yet.</p>
      )}
      {showList && entries.length > 0 && (
        <ul className="config-entry-list" aria-label="Configured image classes">
          {entries.map((entry, index) => (
            <ImageClassCard
              key={entryKey(entry)}
              entry={entry}
              index={index}
              classes={classes}
              cards={cards}
              readOnly={readOnly}
              removing={removingKey === entryKey(entry)}
              onCreate={createFromDraft}
              onSave={saveClass}
              onDraftDefinition={setDraftDefinition}
              onRemove={removeClass}
              onDiscardDraft={discardDraft}
              nameInputRef={(element) => { nameInputRefs.current[entryKey(entry)] = element; }}
            />
          ))}
        </ul>
      )}
      {readOnly && <p className="muted">This project is read-only, so image classes cannot be changed.</p>}
    </section>
  );
}
