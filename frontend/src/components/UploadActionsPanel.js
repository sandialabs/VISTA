import React from 'react';
import { progressLabel, progressPercent } from '../features/imageUpload/uploadFormatting';

// Upload/cancel/test-data action buttons, the shared upload progress bar
// (local uploads, S3 imports and Load Test Data), and the resulting test-data
// alerts. State is owned by ImageUploader.
function UploadActionsPanel({
  dataOperationBusy,
  extractorValid,
  associatedMetadataParsing,
  associatedMetadataError,
  uploading,
  loadingTestData,
  onLoadTestData,
  onCancel,
  uploadProgress,
  testDataResult,
  downloadingTestData = false,
  onDownloadTestData,
  downloadError = null,
}) {
  const testDataCreated = Number(testDataResult?.images_created) || 0;
  const testDataDeletedSkipped = Number(testDataResult?.images_deleted_skipped) || 0;
  const testDataPurgedSkipped = Number(testDataResult?.images_purged_skipped) || 0;
  const testDataReceived = Math.max(
    0,
    (Number(testDataResult?.images_received) || 0) - testDataDeletedSkipped - testDataPurgedSkipped,
  );
  const partsCreated = Number(testDataResult?.ingest?.counters?.parts_created) || 0;
  return (
    <>
      <div className="form-group">
        <button
          type="submit"
          className="btn btn-success"
          disabled={dataOperationBusy || !extractorValid || associatedMetadataParsing || Boolean(associatedMetadataError)}
        >
          {uploading ? 'Uploading...' : 'Upload Images'}
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          style={{ marginLeft: '8px' }}
          disabled={dataOperationBusy}
          onClick={onLoadTestData}
        >
          {loadingTestData ? 'Loading Test Data...' : 'Load Test Data'}
        </button>
        {onDownloadTestData && (
          <button
            type="button"
            className="btn btn-secondary"
            style={{ marginLeft: '8px' }}
            disabled={downloadingTestData}
            onClick={onDownloadTestData}
            title="Download the built-in test dataset as a .zip to try Upload Images and filename metadata extraction"
          >
            {downloadingTestData ? 'Downloading Test Data...' : 'Download Test Data (.zip)'}
          </button>
        )}
        {(uploading || loadingTestData) && (
          <button
            type="button"
            className="btn btn-secondary"
            style={{ marginLeft: '8px' }}
            onClick={onCancel}
          >
            Cancel
          </button>
        )}
      </div>
      {uploadProgress && (
        <div style={{ marginTop: '12px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '4px' }}>
            <span>{progressLabel(uploadProgress)}</span>
            {uploadProgress.failed > 0 && (
              <span style={{ color: '#dc3545' }}>{uploadProgress.failed} failed</span>
            )}
          </div>
          <div
            role="progressbar"
            aria-label="Image upload data progress"
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow={progressPercent(uploadProgress)}
            style={{ width: '100%', height: '8px', backgroundColor: '#e9ecef', borderRadius: '4px', overflow: 'hidden' }}
          >
            <div
              style={{
                width: `${progressPercent(uploadProgress)}%`,
                height: '100%',
                backgroundColor: uploadProgress.failed > 0 ? '#ffc107' : '#28a745',
                transition: 'width 0.2s',
              }}
            />
          </div>
        </div>
      )}
      {testDataResult && (
        <div className="alert alert-success" data-testid="load-test-data-result">
          Loaded {testDataCreated} new test images
          {testDataReceived > testDataCreated
            ? ` (${testDataReceived - testDataCreated} already in the project)`
            : ''}
          {partsCreated > 0 ? `; created ${partsCreated} parts` : ''}.
          {testDataDeletedSkipped > 0 && (
            <>
              {' '}
              {testDataDeletedSkipped} deleted test images were not re-created; restore them from
              {' '}
              Recently Deleted.
            </>
          )}
          {testDataPurgedSkipped > 0 && (
            <>
              {' '}
              {testDataPurgedSkipped} permanently deleted test images were not re-created.
            </>
          )}
        </div>
      )}
      {downloadError && (
        <div className="alert alert-danger" role="alert" data-testid="download-test-data-error">
          {downloadError}
        </div>
      )}
    </>
  );
}

export default UploadActionsPanel;
