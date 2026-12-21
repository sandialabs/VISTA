import React, { useMemo, useState } from 'react';
import { deleteProjectImage } from '../api/images';
import { buildActiveImageCatalog, resolveImageReference } from '../utils/imageIdentity';

function buildHierarchy(parts = [], images = []) {
  const imageCatalog = buildActiveImageCatalog(images);
  const assignedImageKeys = new Set();

  const partBuckets = parts.map((part) => {
    const sourceImages = Array.isArray(part?.metadata?.source_images) ? part.metadata.source_images : [];
    const bucketImages = sourceImages
      .map((source) => {
        const filename = typeof source?.filename === 'string' ? source.filename : '';
        if (!filename) return null;
        const result = resolveImageReference({
          image_id: source?.image_id,
          filename,
        }, imageCatalog);
        if (result.status !== 'resolved') return null;
        const image = result.ref;
        const key = image.id || image.key;
        if (!key || assignedImageKeys.has(key)) return null;
        assignedImageKeys.add(key);
        return image;
      })
      .filter(Boolean);

    return {
      partId: part.id,
      partLabel: part.display_name || part.serial_number || 'Unnamed part',
      serialNumber: part.serial_number || 'Unspecified',
      images: bucketImages,
    };
  });

  const unassignedImages = imageCatalog.refs.filter((image) => !assignedImageKeys.has(image.id || image.key));
  return { partBuckets, unassignedImages };
}

function RemoveImagesTab({ projectId, parts = [], images = [], onImagesRemoved, setError }) {
  // Images unloaded in this tab are hidden immediately; the tab stays mounted
  // while project data reloads in the background.
  const [removedImageIds, setRemovedImageIds] = useState(() => new Set());
  const visibleImages = useMemo(
    () => (removedImageIds.size === 0 ? images : images.filter((image) => !removedImageIds.has(image?.id))),
    [images, removedImageIds],
  );
  const hierarchy = useMemo(() => buildHierarchy(parts, visibleImages), [parts, visibleImages]);
  const [selectedImageIds, setSelectedImageIds] = useState(new Set());
  const [filenameFilter, setFilenameFilter] = useState('');
  const [filterScope, setFilterScope] = useState('all');
  const [isRemoving, setIsRemoving] = useState(false);

  const allImages = useMemo(
    () => [...hierarchy.partBuckets.flatMap((bucket) => bucket.images), ...hierarchy.unassignedImages],
    [hierarchy]
  );

  const visibleByFilter = useMemo(() => {
    const lowered = filenameFilter.trim().toLowerCase();
    const matches = (image) => (!lowered ? true : (image.filename || '').toLowerCase().includes(lowered));

    if (filterScope === 'unassigned') return hierarchy.unassignedImages.filter(matches);
    if (filterScope.startsWith('part:')) {
      const partId = filterScope.replace('part:', '');
      const bucket = hierarchy.partBuckets.find((entry) => String(entry.partId) === partId);
      return (bucket?.images || []).filter(matches);
    }
    return allImages.filter(matches);
  }, [allImages, filenameFilter, filterScope, hierarchy]);

  const toggleSelected = (imageId) => {
    setSelectedImageIds((prev) => {
      const next = new Set(prev);
      if (next.has(imageId)) next.delete(imageId);
      else next.add(imageId);
      return next;
    });
  };

  const setSelectionFromVisible = (mode) => {
    setSelectedImageIds((prev) => {
      if (mode === 'none') return new Set();
      if (mode === 'all') return new Set(visibleByFilter.map((image) => image.id));
      const next = new Set(prev);
      visibleByFilter.forEach((image) => next.add(image.id));
      return next;
    });
  };

  const removeSelectedImages = async () => {
    const ids = Array.from(selectedImageIds);
    if (ids.length === 0 || isRemoving) return;
    const confirmed = window.confirm(`Unload ${ids.length} selected image${ids.length === 1 ? '' : 's'}?`);
    if (!confirmed) return;

    setIsRemoving(true);
    try {
      for (const imageId of ids) {
        await deleteProjectImage(projectId, imageId, {
          reason: 'Unloaded from Project Data Unload Images tab',
        });
        setRemovedImageIds((previous) => new Set(previous).add(imageId));
      }
      setSelectedImageIds(new Set());
      if (setError) setError(null);
      if (onImagesRemoved) await onImagesRemoved();
    } catch (err) {
      if (setError) setError(err.message || 'Failed to unload selected images');
    } finally {
      setIsRemoving(false);
    }
  };

  const renderImageRow = (image) => (
    <label key={image.id} className="remove-images-row">
      <input type="checkbox" checked={selectedImageIds.has(image.id)} onChange={() => toggleSelected(image.id)} />
      <span>{image.displayName || image.filename}</span>
    </label>
  );

  return (
    <div className="project-data-tab-panel" role="tabpanel" aria-label="Unload Images">
      <section className="workbench-panel">
        <header className="workbench-header">
          <div>
            <h2>Unload Images</h2>
            <p>Review image hierarchy by part or unassigned, then unload all or filtered subsets.</p>
          </div>
          <button type="button" className="btn btn-danger" onClick={removeSelectedImages} disabled={selectedImageIds.size === 0 || isRemoving}>
            {isRemoving ? 'Unloading...' : `Unload Selected (${selectedImageIds.size})`}
          </button>
        </header>

        <div className="remove-images-filters">
          <input type="text" placeholder="Filter by filename" value={filenameFilter} onChange={(event) => setFilenameFilter(event.target.value)} />
          <select value={filterScope} onChange={(event) => setFilterScope(event.target.value)}>
            <option value="all">All images</option>
            <option value="unassigned">Unassigned only</option>
            {hierarchy.partBuckets.map((bucket) => (
              <option key={bucket.partId} value={`part:${bucket.partId}`}>{bucket.partLabel}</option>
            ))}
          </select>
          <div className="remove-images-actions">
            <button type="button" className="btn-secondary btn-sm" onClick={() => setSelectionFromVisible('all')}>All visible</button>
            <button type="button" className="btn-secondary btn-sm" onClick={() => setSelectionFromVisible('some')}>Add visible</button>
            <button type="button" className="btn-secondary btn-sm" onClick={() => setSelectionFromVisible('none')}>None</button>
          </div>
        </div>

        <div className="remove-images-hierarchy">
          <article className="remove-images-group">
            <h3>Unassigned Images ({hierarchy.unassignedImages.length})</h3>
            {hierarchy.unassignedImages.length === 0 ? <p className="muted">No unassigned images.</p> : hierarchy.unassignedImages.map(renderImageRow)}
          </article>
          {hierarchy.partBuckets.map((bucket) => (
            <article className="remove-images-group" key={bucket.partId}>
              <h3>{bucket.partLabel} <span className="muted">({bucket.serialNumber})</span> - {bucket.images.length}</h3>
              {bucket.images.length === 0 ? <p className="muted">No images assigned to this part.</p> : bucket.images.map(renderImageRow)}
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

export default RemoveImagesTab;
export { buildHierarchy };
