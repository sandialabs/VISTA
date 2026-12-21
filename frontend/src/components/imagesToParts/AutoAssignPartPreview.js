import React, { useEffect, useMemo, useState } from 'react';

const imageKey = (image) => image?.key || image?.id || image?.filename;
const imageLabel = (image) => image?.displayName || image?.filename || '';
const countLabel = (count) => `${count} image${count === 1 ? '' : 's'}`;
// Groups carry a normalized `partKey` (identity) and a readable `partName`.
const nameOf = (group) => group.partName ?? group.partKey;

// Previews one autoassign part at a time: choose a part from the dropdown or
// step with Previous/Next, then review every file it will receive in a compact
// multi-column list. Clicking a file opens it in the image viewer.
function AutoAssignPartPreview({ groups = [], existingPartKeys, onOpenImage }) {
  const [selectedPartKey, setSelectedPartKey] = useState(groups[0]?.partKey ?? '');

  // Stay on the same part when the groups change (key/mode change, assignment,
  // background refresh) if it still exists; otherwise fall back to the first.
  const selectedIndex = useMemo(() => {
    const index = groups.findIndex((group) => group.partKey === selectedPartKey);
    return index === -1 ? 0 : index;
  }, [groups, selectedPartKey]);

  useEffect(() => {
    const resolvedKey = groups[selectedIndex]?.partKey ?? '';
    if (resolvedKey !== selectedPartKey) setSelectedPartKey(resolvedKey);
  }, [groups, selectedIndex, selectedPartKey]);

  if (groups.length === 0) return null;

  const group = groups[selectedIndex];
  const isFirst = selectedIndex === 0;
  const isLast = selectedIndex === groups.length - 1;
  const isExisting = existingPartKeys?.has(group.partKey);
  const selectByIndex = (index) => setSelectedPartKey(groups[index]?.partKey ?? '');

  return (
    <section className="auto-assign-part-preview" aria-label="Autoassign part preview">
      <div className="auto-assign-part-preview-toolbar">
        <button
          type="button"
          className="btn-secondary btn-sm"
          onClick={() => selectByIndex(selectedIndex - 1)}
          disabled={isFirst}
          aria-label="Previous part"
        >
          ‹ Previous
        </button>
        <label className="auto-assign-part-preview-select">
          <select
            aria-label="Preview part"
            value={group.partKey}
            onChange={(event) => setSelectedPartKey(event.target.value)}
          >
            {groups.map((entry) => (
              <option key={entry.partKey} value={entry.partKey}>
                {`Part ${nameOf(entry)} (${countLabel(entry.images.length)})`}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="btn-secondary btn-sm"
          onClick={() => selectByIndex(selectedIndex + 1)}
          disabled={isLast}
          aria-label="Next part"
        >
          Next ›
        </button>
        <span className="auto-assign-part-preview-position muted" aria-live="polite">
          {`${selectedIndex + 1} of ${groups.length}`}
        </span>
      </div>

      <header className="auto-assign-part-preview-header">
        <h4>{`Part ${nameOf(group)}`}</h4>
        <span className="auto-assign-part-preview-count">{countLabel(group.images.length)}</span>
        <span
          className={`auto-assign-part-badge ${isExisting ? 'is-existing' : 'is-new'}`}
          title={isExisting
            ? 'Assign Parts will add these images to the existing part.'
            : 'Assign Parts will create this part.'}
        >
          {isExisting ? 'Existing' : 'New'}
        </span>
      </header>

      <ul className="auto-assign-part-preview-files" aria-label={`Files for part ${nameOf(group)}`}>
        {group.images.map((image, index) => (
          <li key={imageKey(image)}>
            <button
              type="button"
              className="auto-assign-part-preview-file"
              onClick={() => onOpenImage?.(group.images, index, `Part ${nameOf(group)}`)}
              title={image.id ? `Open ${imageLabel(image)}` : `${imageLabel(image)} has no image record`}
            >
              {image.thumbnailUrl
                ? <img src={image.thumbnailUrl} alt="" className="auto-assign-part-preview-thumb" loading="lazy" draggable={false} />
                : <span className="auto-assign-part-preview-thumb is-missing" aria-hidden="true" />}
              <span className="auto-assign-part-preview-filename">{imageLabel(image)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default AutoAssignPartPreview;
