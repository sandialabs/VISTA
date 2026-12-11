function stop(event) {
  event.stopPropagation();
}

/**
 * Whole-image class checklist for the single image view (every project class
 * as a compact checkbox; the definition is shown in the tooltip). In the part
 * view, classes are assigned in the Inspection right-column "Classes" tab.
 *
 * Events stop propagating so the fullscreen modal and the document-level
 * inspection hotkeys never fire from inside the control.
 */
export function ImageClassLabels({ imageId, imageLabel = '', imageClasses }) {
  const {
    enabled, classes = [], classesLoaded, classesById, getImageClassifications,
    toggleImageClass, isPending, readOnly, error,
  } = imageClasses || {};

  if (!enabled || !imageId) return null;
  const applied = getImageClassifications(imageId);
  const loaded = applied !== null;
  const appliedIds = new Set((applied || []).map((entry) => String(entry.class_id)));
  const appliedClasses = (applied || [])
    .map((entry) => classesById.get(String(entry.class_id)))
    .filter(Boolean);
  const name = imageLabel || 'image';

  const renderCheckItem = (imageClass) => {
    const classId = String(imageClass.id);
    const selected = appliedIds.has(classId);
    const busy = isPending(imageId, classId);
    return (
      <li key={classId}>
        <label
          className={`image-class-check${selected ? ' selected' : ''}${busy ? ' pending' : ''}`}
          title={imageClass.description ? `${imageClass.name}: ${imageClass.description}` : imageClass.name}
        >
          <input
            type="checkbox"
            checked={selected}
            aria-label={`${imageClass.name} image class for ${name}`}
            disabled={readOnly || busy || !loaded}
            onClick={stop}
            onChange={() => toggleImageClass(imageId, classId)}
          />
          <span className="image-class-check-name">{imageClass.name}</span>
        </label>
      </li>
    );
  };

  const emptyMessage = !classesLoaded
    ? 'Loading image classes…'
    : 'No image classes are defined. Add them in Project Configuration > General > Image Classes.';

  return (
    <section
      className="image-class-panel image-class-panel-compact"
      aria-label={`Image classes for ${name}`}
      data-testid="fullscreen-image-classes"
      onClick={stop}
      onKeyDown={stop}
    >
      <div className="image-class-panel-header">
        <h4>Image Classes</h4>
        <span className="image-class-panel-count" aria-label={`${appliedClasses.length} applied`}>
          {appliedClasses.length}
        </span>
        {readOnly && <span className="muted image-class-panel-note">Read-only</span>}
        {classes.length > 0 && !loaded && <span className="muted image-class-panel-note">Loading…</span>}
      </div>
      {error && <p className="image-class-error" role="alert">{error}</p>}
      {classes.length === 0 ? (
        <p className="muted image-class-empty">{emptyMessage}</p>
      ) : (
        <ul className="image-class-checklist">
          {classes.map(renderCheckItem)}
        </ul>
      )}
    </section>
  );
}
