// Project test-data loader and dataset download. Owns the loading/result
// state together with the handlers that drive it.
//
// Load Test Data walks the dataset manifest in ordered batches so the shared
// upload progress bar can report progress, and so Cancel stops between
// batches. Images from finished batches stay loaded; reloading skips them.
import { useCallback, useRef, useState } from 'react';
import {
  fetchTestDataManifest,
  fetchTestDataZipResponse,
  loadProjectTestData,
} from '../../api/projects';
import { readResponseBlobWithProgress } from '../../api/progress';
import { rethrowPlainApiErrorDetail } from './errorFormatting';

export const TEST_DATA_BATCH_SIZE = 50;
export const TEST_DATA_ZIP_FILENAME = 'VISTA_default_dataset.zip';

function filenameFromDisposition(disposition, fallback) {
  if (!disposition) return fallback;
  const match = disposition.match(/filename="?([^";]+)"?/);
  return match ? match[1] : fallback;
}

function saveBlob(blob, filename) {
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => window.URL.revokeObjectURL(url), 60000);
}

function batchSizes(manifest, offset, count) {
  const files = Array.isArray(manifest?.files) ? manifest.files : [];
  return files
    .slice(offset, offset + count)
    .reduce((sum, file) => sum + Math.max(0, Number(file?.size) || 0), 0);
}

export function useTestDataLoaders({
  projectId,
  onUploadComplete,
  setError,
  acquireDataOperation,
  ownsDataOperation,
  isDataOperationCurrent,
  releaseDataOperation,
  beginUploadProgress,
  setUploadProgressSnapshot,
  finishUploadProgress,
  uploadAbortControllerRef,
}) {
  const [loadingTestData, setLoadingTestData] = useState(false);
  const [testDataResult, setTestDataResult] = useState(null);
  const [downloadingTestData, setDownloadingTestData] = useState(false);
  const [downloadError, setDownloadError] = useState(null);

  const downloadInFlightRef = useRef(false);

  const resetTestDataState = useCallback(() => {
    setLoadingTestData(false);
    setTestDataResult(null);
    setDownloadError(null);
  }, []);

  const handleLoadTestData = useCallback(async () => {
    const operation = acquireDataOperation('test_data');
    if (!operation) return;
    // Lets the shared Cancel button abort the in-flight batch.
    if (uploadAbortControllerRef) uploadAbortControllerRef.current = operation.controller;
    const { signal } = operation.controller;
    setLoadingTestData(true);
    setTestDataResult(null);
    let total = 0;
    let completed = 0;
    let created = 0;
    let deletedSkipped = 0;
    let purgedSkipped = 0;
    let loadedBytes = 0;
    let progressStarted = false;
    let lastIngest = null;
    const summary = () => ({
      project_id: projectId,
      total,
      images_received: completed,
      images_created: created,
      images_deleted_skipped: deletedSkipped,
      images_purged_skipped: purgedSkipped,
      ingest: lastIngest,
    });
    // An aborted or failed batch may still have committed on the server, so
    // those outcomes ask for an authoritative image refresh.
    const notify = async (cancelled, { uncertain = cancelled } = {}) => {
      if (!onUploadComplete || !progressStarted || (completed === 0 && !uncertain)) return;
      await onUploadComplete(summary(), {
        source: 'test_data',
        total,
        confirmedSucceeded: created,
        confirmedFailed: 0,
        completionUnknown: 0,
        notStarted: Math.max(0, total - completed),
        cancelled,
        // Fixture loads never create or assign parts.
        partsMayHaveChanged: false,
        requiresAuthoritativeReconciliation: uncertain,
        payload: summary(),
      });
    };
    const reportCancelled = async () => {
      if (!ownsDataOperation(operation)) {
        // Superseded (sub-tab switch or unmount): the in-flight batch may still
        // commit, so ask the owning route for an authoritative refresh. A
        // handler from a route the user already left reports itself stale.
        await notify(true).catch(() => {});
        return;
      }
      await notify(true);
      if (!ownsDataOperation(operation)) return;
      setError(progressStarted
        ? `Test data load cancelled: ${completed} of ${total} images loaded (${created} new). `
          + 'Click Load Test Data again to finish; loaded images are skipped.'
        : 'Test data load cancelled.');
    };
    try {
      const manifest = await fetchTestDataManifest({ signal }).catch(rethrowPlainApiErrorDetail);
      if (!isDataOperationCurrent(operation)) return;
      total = Math.max(0, Number(manifest?.total) || 0);
      const totalBytes = Math.max(0, Number(manifest?.total_bytes) || 0);
      if (total === 0) throw new Error('Image test data not found');
      beginUploadProgress?.({ completed: 0, failed: 0, total, loadedBytes: 0, totalBytes });
      progressStarted = true;

      let offset = 0;
      while (offset !== null && offset < total) {
        const payload = await loadProjectTestData(
          projectId,
          { offset, limit: TEST_DATA_BATCH_SIZE },
          { signal },
        ).catch(rethrowPlainApiErrorDetail);
        // Count a batch the server finished even if Cancel landed meanwhile.
        const received = Math.max(0, Number(payload?.images_received) || 0);
        const step = Math.min(TEST_DATA_BATCH_SIZE, total - offset);
        completed = Math.min(total, completed + received);
        created += Math.max(0, Number(payload?.images_created) || 0);
        deletedSkipped += Math.max(0, Number(payload?.images_deleted_skipped) || 0);
        purgedSkipped += Math.max(0, Number(payload?.images_purged_skipped) || 0);
        loadedBytes += Number(payload?.bytes_received) || batchSizes(manifest, offset, step);
        lastIngest = payload?.ingest ?? lastIngest;
        if (!isDataOperationCurrent(operation)) break;
        setUploadProgressSnapshot?.(
          { completed, failed: 0, total, loadedBytes: Math.min(loadedBytes, totalBytes), totalBytes },
          { flush: true },
        );
        const next = payload?.next_offset;
        offset = next === null || next === undefined ? null : Number(next);
        if (offset !== null && (!Number.isFinite(offset) || offset <= 0)) offset = null;
      }

      if (signal.aborted || !ownsDataOperation(operation)) {
        await reportCancelled();
        return;
      }
      setTestDataResult(summary());
      setError(null);
      await notify(false);
    } catch (err) {
      if (err?.name === 'AbortError' || signal.aborted || !ownsDataOperation(operation)) {
        await reportCancelled();
        return;
      }
      await notify(false, { uncertain: true }).catch(() => {});
      if (!ownsDataOperation(operation)) return;
      const detail = err?.message ? ` ${err.message}` : '';
      const progressDetail = total > 0 && completed > 0
        ? ` ${completed} of ${total} images were loaded; click Load Test Data again to finish.`
        : '';
      setError(`Failed to load test data.${detail}${progressDetail}`);
    } finally {
      if (ownsDataOperation(operation)) {
        setLoadingTestData(false);
        if (progressStarted) finishUploadProgress?.();
      }
      releaseDataOperation(operation);
    }
  }, [
    acquireDataOperation,
    beginUploadProgress,
    finishUploadProgress,
    isDataOperationCurrent,
    onUploadComplete,
    ownsDataOperation,
    projectId,
    releaseDataOperation,
    setError,
    setUploadProgressSnapshot,
    uploadAbortControllerRef,
  ]);

  // Download is independent of the project data-operation lock: it never
  // writes project data, so it can run alongside an upload or test-data load.
  const handleDownloadTestData = useCallback(async () => {
    if (downloadInFlightRef.current) return;
    downloadInFlightRef.current = true;
    setDownloadingTestData(true);
    setDownloadError(null);
    try {
      const response = await fetchTestDataZipResponse();
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload?.detail || `Download failed (${response.status})`);
      }
      const blob = await readResponseBlobWithProgress(response, null, {
        defaultType: 'application/zip',
      });
      saveBlob(
        blob,
        filenameFromDisposition(response.headers?.get?.('Content-Disposition'), TEST_DATA_ZIP_FILENAME),
      );
    } catch (err) {
      setDownloadError(`Failed to download test data.${err?.message ? ` ${err.message}` : ''}`);
    } finally {
      downloadInFlightRef.current = false;
      setDownloadingTestData(false);
    }
  }, []);

  return {
    loadingTestData,
    testDataResult,
    resetTestDataState,
    handleLoadTestData,
    downloadingTestData,
    downloadError,
    handleDownloadTestData,
  };
}
