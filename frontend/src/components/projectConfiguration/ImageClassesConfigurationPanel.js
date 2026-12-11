import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

const EMPTY_DRAFT = { name: '', description: '' };

function ImageClassRow({ imageClass, index, classes, disabled, onSave, onRemove }) {
  const [draft, setDraft] = useState({
    name: imageClass.name || '',
    description: imageClass.description || '',
  });
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const idPrefix = `image-class-${imageClass.id}`;

  // Re-sync when the stored class changes (e.g. after save).
  useEffect(() => {
    setDraft({ name: imageClass.name || '', description: imageClass.description || '' });
  }, [imageClass.name, imageClass.description]);

  const dirty = draft.name.trim() !== (imageClass.name || '')
    || draft.description.trim() !== (imageClass.description || '');
  const nameProblem = getImageClassNameProblem(draft.name, classes, imageClass.id);
  const definitionProblem = getImageClassDefinitionProblem(draft.description);
  const problem = nameProblem || definitionProblem;

  const save = async () => {
    if (!dirty || problem || busy) return;
    setBusy(true);
    try {
      await onSave(imageClass, { name: draft.name.trim(), description: draft.description.trim() || null });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await onRemove(imageClass);
    } finally {
      setBusy(false);
      setConfirmingRemove(false);
    }
  };

  return (
    <div className="image-class-row-group" role="rowgroup" data-testid={`image-class-row-${index}`}>
      <div className="image-class-row" role="row">
        <span role="cell">
          <input
            id={`${idPrefix}-name`}
            type="text"
            className={`form-control ncr-code-input${dirty && nameProblem ? ' is-invalid' : ''}`}
            aria-label={`Image class name ${index + 1}`}
            maxLength={IMAGE_CLASS_NAME_MAX_LENGTH}
            value={draft.name}
            disabled={disabled || busy}
            aria-invalid={dirty && nameProblem ? 'true' : 'false'}
            onChange={(event) => setDraft((previous) => ({ ...previous, name: event.target.value }))}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                save();
              } else if (event.key === 'Escape') {
                setDraft({ name: imageClass.name || '', description: imageClass.description || '' });
              }
            }}
          />
        </span>
        <span role="cell">
          <textarea
            id={`${idPrefix}-definition`}
            className={`form-control ncr-code-input image-class-definition-input${definitionProblem ? ' is-invalid' : ''}`}
            aria-label={`Image class definition ${index + 1}`}
            maxLength={IMAGE_CLASS_DEFINITION_MAX_LENGTH}
            rows={1}
            placeholder="No definition"
            value={draft.description}
            disabled={disabled || busy}
            onChange={(event) => setDraft((previous) => ({ ...previous, description: event.target.value }))}
          />
        </span>
        <span role="cell" className="image-class-actions">
          {dirty && !confirmingRemove && (
            <>
              <button
                type="button"
                className="btn btn-primary btn-sm image-class-action"
                onClick={save}
                disabled={disabled || busy || Boolean(problem)}
                aria-label={`Save image class ${draft.name.trim() || index + 1}`}
              >
                Save
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm image-class-action"
                onClick={() => setDraft({ name: imageClass.name || '', description: imageClass.description || '' })}
                disabled={busy}
              >
                Revert
              </button>
            </>
          )}
          {!dirty && !confirmingRemove && (
            <button
              type="button"
              className="btn btn-secondary btn-sm image-class-action"
              aria-label={`Remove image class ${imageClass.name}`}
              onClick={() => setConfirmingRemove(true)}
              disabled={disabled || busy}
            >
              Remove
            </button>
          )}
          {confirmingRemove && (
            <>
              <button
                type="button"
                className="btn btn-danger btn-sm image-class-action"
                aria-label={`Confirm remove image class ${imageClass.name}`}
                onClick={remove}
                disabled={disabled || busy}
              >
                {busy ? 'Removing…' : 'Confirm'}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm image-class-action"
                onClick={() => setConfirmingRemove(false)}
                disabled={busy}
              >
                Cancel
              </button>
            </>
          )}
        </span>
      </div>
      {confirmingRemove && (
        <p className="ncr-code-problem ncr-code-problem-error" role="alert">
          {`Removing "${imageClass.name}" also removes it from every image it is applied to.`}
        </p>
      )}
      {!confirmingRemove && dirty && problem && (
        <p className="ncr-code-problem ncr-code-problem-error">{problem}</p>
      )}
    </div>
  );
}

/**
 * Project Configuration > General > Image Classes section: whole-image labels
 * with a definition.
 * Classes are their own API resource, so edits save immediately (not through
 * the configuration autosave).
 */
export default function ImageClassesConfigurationPanel({ projectId, readOnly = false }) {
  const [classes, setClasses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [adding, setAdding] = useState(false);
  const [attemptedAdd, setAttemptedAdd] = useState(false);
  const nameInputRef = useRef(null);
  const refocusNameRef = useRef(false);
  const projectRef = useRef(projectId);
  projectRef.current = projectId;

  // Return focus to the name field after an add, once it is enabled again.
  useEffect(() => {
    if (adding || !refocusNameRef.current) return;
    refocusNameRef.current = false;
    nameInputRef.current?.focus();
  }, [adding]);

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
    // A half-typed class or a message belongs to the previous project.
    setDraft(EMPTY_DRAFT);
    setAttemptedAdd(false);
    setActionError('');
    setStatusMessage('');
    load(controller.signal);
    return () => controller.abort();
  }, [load, projectId]);

  const nameProblem = getImageClassNameProblem(draft.name, classes);
  const definitionProblem = getImageClassDefinitionProblem(draft.description);
  const showNameProblem = (attemptedAdd || draft.name.trim()) && nameProblem;

  const addClass = async (event) => {
    event?.preventDefault();
    if (readOnly || adding) return;
    setAttemptedAdd(true);
    if (nameProblem || definitionProblem) return;
    const requestProject = projectId;
    setAdding(true);
    setActionError('');
    setStatusMessage('');
    try {
      const created = await createImageClass(projectId, {
        name: draft.name.trim(),
        description: draft.description.trim() || null,
      });
      if (projectRef.current !== requestProject) return;
      setClasses((previous) => sanitizeImageClasses([...previous, created]));
      setStatusMessage(`Added image class "${created.name}".`);
      setDraft(EMPTY_DRAFT);
      setAttemptedAdd(false);
      refocusNameRef.current = true;
    } catch (error) {
      if (projectRef.current !== requestProject) return;
      setActionError(getImageClassErrorMessage(error, 'Failed to add image class.'));
    } finally {
      setAdding(false);
    }
  };

  const saveClass = useCallback(async (imageClass, changes) => {
    setActionError('');
    setStatusMessage('');
    try {
      const updated = await updateImageClass(imageClass.id, changes);
      setClasses((previous) => previous.map((entry) => (entry.id === imageClass.id ? { ...entry, ...updated } : entry)));
      setStatusMessage(`Saved image class "${updated?.name || changes.name}".`);
    } catch (error) {
      setActionError(getImageClassErrorMessage(error, 'Failed to save image class.'));
      if (error?.status === 404) load();
    }
  }, [load]);

  const removeClass = useCallback(async (imageClass) => {
    setActionError('');
    setStatusMessage('');
    try {
      await deleteImageClass(imageClass.id);
      setClasses((previous) => previous.filter((entry) => entry.id !== imageClass.id));
      setStatusMessage(`Removed image class "${imageClass.name}".`);
    } catch (error) {
      if (error?.status === 404) {
        // Already gone (another user removed it): reflect that.
        setClasses((previous) => previous.filter((entry) => entry.id !== imageClass.id));
        return;
      }
      setActionError(getImageClassErrorMessage(error, 'Failed to remove image class.'));
    }
  }, []);

  const countLabel = useMemo(() => String(classes.length), [classes.length]);

  return (
    <section
      id="configuration-image-classes-section"
      className="part-detail-panel ncr-code-list image-class-list configuration-image-classes-section"
      aria-label="Image classes"
  >
      <div className="ncr-code-list-header">
        <h3>Image Classes</h3>
        <span className="ncr-code-count" aria-label={`${countLabel} image classes`}>{countLabel}</span>
      </div>
      <p>
        Labels that apply to a whole image, for automated analysis. Inspectors apply them in the Inspection tab,
        in the part view or the single image view. An image can have several classes.
      </p>
      {actionError && <div className="alert alert-error" role="alert">{actionError}</div>}
      {statusMessage && !actionError && (
        <p className="image-class-status" role="status">{statusMessage}</p>
      )}
      {loading && <p className="loading-text">Loading image classes…</p>}
      {!loading && loadError && (
        <div className="alert alert-error" role="alert">
          {loadError}{' '}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => load()}>Retry</button>
        </div>
      )}
      {!loading && !loadError && classes.length === 0 && (
        <p className="muted ncr-code-empty">No image classes defined yet.</p>
      )}
      {!loading && !loadError && classes.length > 0 && (
        <div className="ncr-code-table" role="table" aria-label="Image class entries">
          <div className="image-class-row ncr-code-row-head" role="row">
            <span role="columnheader">Name</span>
            <span role="columnheader">Definition</span>
            <span role="columnheader" className="image-class-actions-head"><span className="visually-hidden">Actions</span></span>
          </div>
          {classes.map((imageClass, index) => (
            <ImageClassRow
              key={imageClass.id}
              imageClass={imageClass}
              index={index}
              classes={classes}
              disabled={readOnly}
              onSave={saveClass}
              onRemove={removeClass}
            />
          ))}
        </div>
      )}

      {!readOnly && !loadError && (
        <form className="image-class-add-form" onSubmit={addClass} aria-label="Add image class">
          <label className="image-class-add-field">
            <span>Name</span>
            <input
              ref={nameInputRef}
              type="text"
              className={`form-control ncr-code-input${showNameProblem ? ' is-invalid' : ''}`}
              aria-label="New image class name"
              maxLength={IMAGE_CLASS_NAME_MAX_LENGTH}
              placeholder="e.g. Porosity"
              value={draft.name}
              disabled={adding || loading}
              aria-invalid={showNameProblem ? 'true' : 'false'}
              onChange={(event) => setDraft((previous) => ({ ...previous, name: event.target.value }))}
            />
          </label>
          <label className="image-class-add-field image-class-add-definition">
            <span>Definition</span>
            <textarea
              className={`form-control ncr-code-input image-class-definition-input${definitionProblem ? ' is-invalid' : ''}`}
              aria-label="New image class definition"
              maxLength={IMAGE_CLASS_DEFINITION_MAX_LENGTH}
              rows={1}
              placeholder="What this class means"
              value={draft.description}
              disabled={adding || loading}
              onChange={(event) => setDraft((previous) => ({ ...previous, description: event.target.value }))}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) addClass(event);
              }}
            />
          </label>
          <button
            type="submit"
            className="btn btn-secondary btn-sm ncr-code-add image-class-add-button"
            disabled={adding || loading}
          >
            <span aria-hidden="true" className="ncr-code-add-icon">+</span>
            {adding ? 'Adding…' : 'Add Image Class'}
          </button>
          {(showNameProblem || definitionProblem) && (
            <p className="ncr-code-problem ncr-code-problem-error image-class-add-problem">
              {showNameProblem || definitionProblem}
            </p>
          )}
        </form>
      )}
      {readOnly && <p className="muted">This project is read-only, so image classes cannot be changed.</p>}
    </section>
  );
}
