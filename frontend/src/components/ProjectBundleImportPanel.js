import React, { useRef, useState } from 'react';
import { importProjectBundle, importProjectBundleFromS3 } from '../api/exports';

// Imports a VISTA project bundle (file or S3) into the active project. Lives in
// Load Images -> Advanced Settings; export lives in the Export Data tab.
function ProjectBundleImportPanel({ projectId, counts = {}, setError, onImportComplete, onBusyChange }) {
  const [s3ImportUrl, setS3ImportUrl] = useState('');
  const [importState, setImportState] = useState({ loading: false, detail: null, file: null, mode: null, modalOpen: false });
  const importInputRef = useRef(null);

  const hasProjectData = (counts.rawImages || 0) > 0
    || (counts.overlayImages || 0) > 0
    || (counts.annotations || 0) > 0
    || (counts.partsLoaded || 0) > 0
    || (counts.imageMetadata || 0) > 0;

  React.useEffect(() => {
    onBusyChange?.(importState.loading || importState.modalOpen);
  }, [importState.loading, importState.modalOpen, onBusyChange]);

  const resetImportSelection = () => {
    setImportState({ loading: false, detail: null, file: null, mode: null, modalOpen: false });
    if (importInputRef.current) importInputRef.current.value = '';
  };

  const runImportProjectData = async (file, mode) => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('mode', mode);
    formData.append('confirmation', 'IMPORT');

    try {
      setImportState((prev) => ({ ...prev, loading: true, detail: null, modalOpen: false, mode }));
      const payload = await importProjectBundle(projectId, formData);
      const projectResult = payload.project || {};
      setImportState({
        loading: false,
        detail: `${mode === 'overwrite_active' ? 'Overwrote' : 'Appended'} project bundle: ${projectResult.images_created || 0} images imported.`,
        file: null,
        mode,
        modalOpen: false,
      });
      if (importInputRef.current) importInputRef.current.value = '';
      if (setError) setError(null);
      await onImportComplete?.(payload);
    } catch (err) {
      setImportState((prev) => ({ ...prev, loading: false, detail: null, modalOpen: false }));
      if (setError) setError(err.message || 'Failed to import project data');
    }
  };

  const handleImportFileSelected = (event) => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    if (hasProjectData) {
      setImportState({ loading: false, detail: null, file, mode: null, modalOpen: true });
      return;
    }
    runImportProjectData(file, 'append_active');
  };

  const confirmImportMode = (mode) => {
    if (!importState.file) return;
    runImportProjectData(importState.file, mode);
  };

  const importProjectDataFromS3 = async (mode) => {
    const trimmed = s3ImportUrl.trim();
    if (!trimmed) {
      if (setError) setError('Enter an S3 URL before importing.');
      return;
    }
    try {
      setImportState((prev) => ({ ...prev, loading: true, detail: null, modalOpen: false, mode }));
      const payload = await importProjectBundleFromS3(projectId, { s3_url: trimmed, mode, confirmation: 'IMPORT' });
      const projectResult = payload.project || {};
      setImportState({ loading: false, detail: `${mode === 'overwrite_active' ? 'Overwrote' : 'Appended'} S3 project bundle: ${projectResult.images_created || 0} images imported.`, file: null, mode, modalOpen: false });
      if (setError) setError(null);
      await onImportComplete?.(payload);
    } catch (err) {
      setImportState((prev) => ({ ...prev, loading: false, detail: null, modalOpen: false }));
      if (setError) setError(err.message || 'Failed to import project bundle from S3');
    }
  };

  return (
    <div className="project-data-import-section" aria-label="Project data import">
      <h3>Import Data</h3>
      <p>Load a VISTA project bundle into this active project.</p>
      <input
        ref={importInputRef}
        type="file"
        accept=".zip,.vistabundle,application/zip"
        aria-label="Choose project bundle to import"
        onChange={handleImportFileSelected}
        disabled={importState.loading}
      />
      <small>Supported formats: project export .zip or VISTA .vistabundle with one project.</small>
      <div className="form-group project-data-s3-section">
        <label htmlFor="project-import-s3-url">Import project bundle from S3</label>
        <input
          id="project-import-s3-url"
          type="text"
          className="form-control"
          value={s3ImportUrl}
          onChange={(event) => setS3ImportUrl(event.target.value)}
          placeholder="s3://bucket/path/project.vistabundle"
        />
        <button type="button" className="btn btn-secondary" disabled={importState.loading || !s3ImportUrl.trim()} onClick={() => importProjectDataFromS3('append_active')}>
          Import from S3
        </button>
      </div>
      {importState.loading && (
        <div role="status" className="export-data-status">Importing project bundle...</div>
      )}
      {importState.detail && (
        <div className="alert alert-success export-data-status" data-testid="project-data-import-result">
          {importState.detail}
        </div>
      )}

      {importState.modalOpen && (
        <div className="modal-backdrop" role="presentation">
          <div className="modal-content" role="dialog" aria-modal="true" aria-labelledby="project-import-mode-title">
            <h2 id="project-import-mode-title">Import into non-blank project?</h2>
            <p>
              This project already has data. Choose whether the bundle should replace the current active project data
              or be appended alongside it. Appended duplicate filenames are tagged with “(duplicate)”.
            </p>
            <div className="modal-actions">
              <button type="button" className="btn btn-danger" onClick={() => confirmImportMode('overwrite_active')}>
                Overwrite Current Project
              </button>
              <button type="button" className="btn btn-primary" onClick={() => confirmImportMode('append_active')}>
                Append to Current Project
              </button>
              <button type="button" className="btn btn-secondary" onClick={resetImportSelection}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default ProjectBundleImportPanel;
