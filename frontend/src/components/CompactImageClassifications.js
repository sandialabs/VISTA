import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  createImageClassification,
  deleteImageClassification,
  fetchImageClassifications,
} from '../api/images';
import useRouteRequestOwnership, { isAbortError } from '../utils/useRouteRequestOwnership';

function CompactImageClassifications({ imageId, classes, loading, setLoading, setError, onClassificationsChange, readOnly = false }) {
  const [imageClassifications, setImageClassifications] = useState([]);
  const imageIdStr = imageId == null ? '' : String(imageId);
  const classificationsRef = useRef([]);
  const pendingMutationsRef = useRef(new Map());
  const setLoadingRef = useRef(setLoading);
  const setErrorRef = useRef(setError);
  const onClassificationsChangeRef = useRef(onClassificationsChange);
  const {
    beginRequest,
    isCurrent,
    releaseRequest
  } = useRouteRequestOwnership(`image:${imageIdStr}`);

  setLoadingRef.current = setLoading;
  setErrorRef.current = setError;
  onClassificationsChangeRef.current = onClassificationsChange;

  const commitClassifications = useCallback((nextClassifications, owner) => {
    if (owner && !isCurrent(owner)) {
      return;
    }

    classificationsRef.current = nextClassifications;
    setImageClassifications(nextClassifications);
    onClassificationsChangeRef.current?.(nextClassifications);
  }, [isCurrent]);

  const beginMutation = useCallback(() => {
    const request = beginRequest();
    pendingMutationsRef.current.forEach((_, generation) => {
      if (generation !== request.generation) {
        pendingMutationsRef.current.delete(generation);
      }
    });
    const pendingCount = pendingMutationsRef.current.get(request.generation) || 0;
    pendingMutationsRef.current.set(request.generation, pendingCount + 1);
    if (isCurrent(request)) {
      setLoadingRef.current?.(true);
    }
    return request;
  }, [beginRequest, isCurrent]);

  const finishMutation = useCallback((request) => {
    const pendingCount = pendingMutationsRef.current.get(request.generation) || 0;
    const nextCount = Math.max(0, pendingCount - 1);
    if (nextCount === 0) {
      pendingMutationsRef.current.delete(request.generation);
    } else {
      pendingMutationsRef.current.set(request.generation, nextCount);
    }

    if (isCurrent(request) && nextCount === 0) {
      setLoadingRef.current?.(false);
    }
    releaseRequest(request);
  }, [isCurrent, releaseRequest]);

  // Load classifications for the image
  useEffect(() => {
    classificationsRef.current = [];
    setImageClassifications([]);

    if (!imageIdStr) {
      return undefined;
    }

    const request = beginRequest();

    const loadClassifications = async () => {
      try {
        const classificationsData = await fetchImageClassifications(imageIdStr, {
          signal: request.controller.signal
        });

        if (!Array.isArray(classificationsData)) {
          throw new Error('Invalid classifications response');
        }
        if (!isCurrent(request)) {
          return;
        }

        commitClassifications(classificationsData, request);
      } catch (error) {
        if (!isCurrent(request) || isAbortError(error, request)) {
          return;
        }
        console.error('Error loading classifications:', error);
        setErrorRef.current?.('Failed to load classifications. Please try again later.');
      } finally {
        releaseRequest(request);
      }
    };

    loadClassifications();

    return () => {
      request.controller.abort();
    };
  }, [beginRequest, commitClassifications, imageIdStr, isCurrent, releaseRequest]);

  // Handle deleting a classification
  const handleDeleteClassification = useCallback(async (id) => {
    const request = beginMutation();
    try {
      const idStr = String(id);
      await deleteImageClassification(idStr, {
        signal: request.controller.signal,
      });
      if (!isCurrent(request)) {
        return;
      }

      const newClassifications = classificationsRef.current.filter(
        classification => String(classification.id) !== idStr
      );
      commitClassifications(newClassifications, request);
      setErrorRef.current?.(null);
      
    } catch (error) {
      if (!isCurrent(request) || isAbortError(error, request)) {
        return;
      }
      console.error('Error removing classification:', error);
      setErrorRef.current?.('Failed to remove classification. Please try again later.');
    } finally {
      finishMutation(request);
    }
  }, [beginMutation, commitClassifications, finishMutation, isCurrent]);

  // Handle classifying an image
  const handleClassifyImage = useCallback(async (classId) => {
    const classIdStr = String(classId);
    const existingClassification = classificationsRef.current.find(
      classification => String(classification.class_id) === classIdStr
    );

    if (existingClassification) {
      // If already classified, remove the classification.
      await handleDeleteClassification(existingClassification.id);
      return;
    }

    const request = beginMutation();
    try {
      const newClassification = await createImageClassification(imageIdStr, classIdStr, {
        signal: request.controller.signal,
      });
      if (!isCurrent(request)) {
        return;
      }

      const newClassifications = [
        ...classificationsRef.current.filter(
          classification => String(classification.id) !== String(newClassification.id)
        ),
        newClassification
      ];
      commitClassifications(newClassifications, request);
      setErrorRef.current?.(null);
      
    } catch (error) {
      if (!isCurrent(request) || isAbortError(error, request)) {
        return;
      }
      console.error('Error classifying image:', error);
      setErrorRef.current?.('Failed to classify image. Please try again later.');
    } finally {
      finishMutation(request);
    }
  }, [beginMutation, commitClassifications, finishMutation, handleDeleteClassification, imageIdStr, isCurrent]);

  // Check if a class is selected
  const isClassSelected = (classId) => {
    const classIdStr = String(classId);
    return imageClassifications.some(
      classification => String(classification.class_id) === classIdStr
    );
  };

  return (
    <div className="compact-classifications">
      <div className="compact-classifications-header">
        <div className="classifications-buttons">
          {classes.map(cls => {
            const selected = isClassSelected(cls.id);
            return (
              <button
                key={cls.id}
                type="button"
                className={`compact-class-btn ${selected ? 'selected' : ''}`}
                onClick={() => { if (!readOnly) handleClassifyImage(cls.id); }}
                disabled={readOnly}
                data-class-id={cls.id}
                title={readOnly ? 'Project is archived (read-only)' : cls.description || cls.name}
              >
                {cls.name}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export default CompactImageClassifications;
