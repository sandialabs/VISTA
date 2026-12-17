// Project test-data loader. Owns the loading/result state together with the
// submit handler that drives it.
import { useCallback, useState } from 'react';
import { loadProjectTestData } from '../../api/projects';
import { rethrowPlainApiErrorDetail } from './errorFormatting';
import { getProjectTypeLabel } from '../../projectTypes';

export function useTestDataLoaders({
  projectId,
  projectType,
  onUploadComplete,
  setError,
  acquireDataOperation,
  ownsDataOperation,
  isDataOperationCurrent,
  releaseDataOperation,
}) {
  const [loadingTestData, setLoadingTestData] = useState(false);
  const [testDataResult, setTestDataResult] = useState(null);

  const resetTestDataState = useCallback(() => {
    setLoadingTestData(false);
    setTestDataResult(null);
  }, []);

  const handleLoadTestData = useCallback(async () => {
    const operation = acquireDataOperation('test_data');
    if (!operation) return;
    setLoadingTestData(true);
    setTestDataResult(null);
    try {
      const payload = await loadProjectTestData(projectId, {}, {
        signal: operation.controller.signal,
      }).catch(rethrowPlainApiErrorDetail);
      if (!isDataOperationCurrent(operation)) return;
      setTestDataResult(payload);
      setError(null);
      if (onUploadComplete) {
        await onUploadComplete(payload, {
          source: 'test_data',
          total: Number(payload?.images_created) || 0,
          confirmedSucceeded: Number(payload?.images_created) || 0,
          confirmedFailed: 0,
          completionUnknown: 0,
          notStarted: 0,
          cancelled: false,
          partsMayHaveChanged: true,
          requiresAuthoritativeReconciliation: false,
          payload,
        });
        if (!isDataOperationCurrent(operation)) return;
      }
    } catch (err) {
      if (!isDataOperationCurrent(operation) || err?.name === 'AbortError') return;
      const detail = err?.message ? ` ${err.message}` : '';
      setError(`Failed to load ${getProjectTypeLabel(projectType)} test data.${detail}`);
    } finally {
      if (ownsDataOperation(operation)) setLoadingTestData(false);
      releaseDataOperation(operation);
    }
  }, [
    acquireDataOperation,
    isDataOperationCurrent,
    onUploadComplete,
    ownsDataOperation,
    projectId,
    projectType,
    releaseDataOperation,
    setError,
  ]);

  return {
    loadingTestData,
    testDataResult,
    resetTestDataState,
    handleLoadTestData,
  };
}
