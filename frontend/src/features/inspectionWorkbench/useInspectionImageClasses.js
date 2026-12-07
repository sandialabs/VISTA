import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchProjectClasses } from '../../api/classes';
import {
  createImageClassification,
  deleteImageClassification,
  queryProjectImageClassifications,
} from '../../api/images';
import { isUiSectionEnabled } from '../../utils/uiSections';
import { getImageClassErrorMessage, sanitizeImageClasses } from '../projectConfiguration/imageClasses';

// Backend limit for POST /projects/{id}/classifications:query.
export const IMAGE_CLASSIFICATION_QUERY_BATCH_SIZE = 500;
const EMPTY_LIST = Object.freeze([]);

export function chunkIds(ids, size = IMAGE_CLASSIFICATION_QUERY_BATCH_SIZE) {
  const chunks = [];
  for (let index = 0; index < ids.length; index += size) chunks.push(ids.slice(index, index + size));
  return chunks;
}

/** Group classification records by image id (one record per image+class). */
export function groupClassificationsByImage(records, requestedIds = []) {
  const grouped = {};
  requestedIds.forEach((id) => { grouped[String(id)] = []; });
  (Array.isArray(records) ? records : []).forEach((record) => {
    if (!record?.id || !record.image_id || !record.class_id) return;
    const imageId = String(record.image_id);
    const list = grouped[imageId] || (grouped[imageId] = []);
    if (!list.some((entry) => String(entry.class_id) === String(record.class_id))) list.push(record);
  });
  return grouped;
}

const pendingKey = (imageId, classId) => `${imageId}:${classId}`;

/**
 * Whole-image class labels for the Inspection workbench.
 *
 * Loads the project's image classes once per project (as soon as there is an
 * image to label) and the classifications
 * of `imageIds` (visible tiles plus the open single image) in batches; images
 * already loaded are not refetched. Responses for a previous project are
 * dropped. `toggleImageClass` applies or removes one class on one image.
 */
export default function useInspectionImageClasses({
  projectId,
  projectConfiguration,
  imageIds,
  readOnly = false,
}) {
  const enabled = isUiSectionEnabled(projectConfiguration || {}, 'inspection.image_classes');
  const [classes, setClasses] = useState(EMPTY_LIST);
  const [classesLoaded, setClassesLoaded] = useState(false);
  const [classificationsByImageId, setClassificationsByImageId] = useState({});
  const [pending, setPending] = useState(() => new Set());
  const [error, setError] = useState('');
  const projectRef = useRef(projectId);
  const requestedIdsRef = useRef(new Set());
  const pendingRef = useRef(new Set());
  const classesRequestedRef = useRef(false);

  // Reset everything when the project changes.
  useEffect(() => {
    projectRef.current = projectId;
    requestedIdsRef.current = new Set();
    classesRequestedRef.current = false;
    pendingRef.current = new Set();
    setClasses(EMPTY_LIST);
    setClassesLoaded(false);
    setClassificationsByImageId({});
    setPending(new Set());
    setError('');
  }, [projectId]);

  const loadClasses = useCallback(async () => {
    if (!projectId) return;
    const requestProject = projectId;
    try {
      const data = await fetchProjectClasses(projectId);
      if (projectRef.current !== requestProject) return;
      setClasses(sanitizeImageClasses(data));
    } catch (loadError) {
      if (projectRef.current !== requestProject) return;
      setError(getImageClassErrorMessage(loadError, 'Failed to load image classes.'));
    } finally {
      if (projectRef.current === requestProject) setClassesLoaded(true);
    }
  }, [projectId]);

  const normalizedIds = useMemo(() => {
    const unique = new Set();
    (imageIds || []).forEach((id) => {
      const value = String(id || '').trim();
      if (value) unique.add(value);
    });
    return [...unique].sort();
  }, [imageIds]);
  const idsSignature = normalizedIds.join('|');
  const hasTargets = normalizedIds.length > 0;

  // Load the class list lazily: only once there is an image to label.
  useEffect(() => {
    if (!enabled || !hasTargets || classesRequestedRef.current) return;
    classesRequestedRef.current = true;
    loadClasses();
  }, [enabled, hasTargets, loadClasses]);

  useEffect(() => {
    if (!enabled || !projectId || classes.length === 0) return;
    const missing = normalizedIds.filter((id) => !requestedIdsRef.current.has(id));
    if (missing.length === 0) return;
    missing.forEach((id) => requestedIdsRef.current.add(id));
    const requestProject = projectId;
    (async () => {
      for (const chunk of chunkIds(missing)) {
        try {
          // eslint-disable-next-line no-await-in-loop
          const records = await queryProjectImageClassifications(projectId, chunk);
          if (projectRef.current !== requestProject) return;
          const grouped = groupClassificationsByImage(records, chunk);
          setClassificationsByImageId((previous) => ({ ...previous, ...grouped }));
        } catch (loadError) {
          if (projectRef.current !== requestProject) return;
          // Allow a later render to retry these images.
          chunk.forEach((id) => requestedIdsRef.current.delete(id));
          setError(getImageClassErrorMessage(loadError, 'Failed to load image class labels.'));
          return;
        }
      }
    })();
    // idsSignature captures normalizedIds content.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classes.length, enabled, idsSignature, projectId]);

  const classesById = useMemo(() => {
    const map = new Map();
    classes.forEach((imageClass) => map.set(String(imageClass.id), imageClass));
    return map;
  }, [classes]);

  const getImageClassifications = useCallback((imageId) => {
    const list = classificationsByImageId[String(imageId || '')];
    if (!list) return null; // not loaded yet
    // Hide labels whose class was removed since loading.
    return list.filter((entry) => classesById.has(String(entry.class_id)));
  }, [classesById, classificationsByImageId]);

  const setPendingKey = (key, on) => {
    const next = new Set(pendingRef.current);
    if (on) next.add(key); else next.delete(key);
    pendingRef.current = next;
    setPending(next);
  };

  const toggleImageClass = useCallback(async (imageId, classId) => {
    const image = String(imageId || '');
    const cls = String(classId || '');
    if (readOnly || !image || !cls) return;
    const key = pendingKey(image, cls);
    if (pendingRef.current.has(key)) return;
    const requestProject = projectRef.current;
    const current = (classificationsByImageId[image] || []).find((entry) => String(entry.class_id) === cls);
    setPendingKey(key, true);
    setError('');
    try {
      if (current) {
        try {
          await deleteImageClassification(current.id);
        } catch (deleteError) {
          if (deleteError?.status !== 404) throw deleteError; // already removed elsewhere
        }
        if (projectRef.current !== requestProject) return;
        setClassificationsByImageId((previous) => ({
          ...previous,
          [image]: (previous[image] || []).filter((entry) => String(entry.class_id) !== cls),
        }));
      } else {
        const created = await createImageClassification(image, cls);
        if (projectRef.current !== requestProject) return;
        setClassificationsByImageId((previous) => {
          const list = (previous[image] || []).filter((entry) => String(entry.class_id) !== cls);
          return { ...previous, [image]: [...list, created] };
        });
      }
    } catch (toggleError) {
      if (projectRef.current !== requestProject) return;
      setError(getImageClassErrorMessage(
        toggleError,
        current ? 'Failed to remove the image class label.' : 'Failed to apply the image class label.',
      ));
      if (toggleError?.status === 404 || toggleError?.status === 400) {
        // The class was removed from the project: refresh the class list.
        loadClasses();
      }
    } finally {
      if (projectRef.current === requestProject) setPendingKey(key, false);
    }
  }, [classificationsByImageId, loadClasses, readOnly]);

  const isPending = useCallback(
    (imageId, classId) => pending.has(pendingKey(String(imageId || ''), String(classId || ''))),
    [pending],
  );

  const clearError = useCallback(() => setError(''), []);

  return {
    enabled,
    readOnly,
    classes,
    classesLoaded,
    classesById,
    getImageClassifications,
    toggleImageClass,
    isPending,
    error,
    clearError,
    reloadClasses: loadClasses,
  };
}
