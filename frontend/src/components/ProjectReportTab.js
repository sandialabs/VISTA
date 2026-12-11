import React, { useEffect, useRef, useState } from 'react';
import { fetchProductionReportResponse } from '../api/exports';

export const REPORT_FORMATS = [
  {
    value: 'xlsx',
    label: 'Excel (.xlsx)',
    extension: '.xlsx',
    mimePattern: /^application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet(?:\s*;|$)/i,
  },
  { value: 'csv', label: '.csv', extension: '.csv', mimePattern: /^text\/csv(?:\s*;|$)/i },
  { value: 'pdf', label: '.pdf', extension: '.pdf', mimePattern: /^application\/pdf(?:\s*;|$)/i },
];

// Order matches the backend column order; the report always uses this order.
export const REPORT_COLUMNS = [
  { key: 'part_identifier', label: 'Part identifier', defaultChecked: true },
  { key: 'part_disposition', label: 'Part disposition (Pass / Reject / Not reviewed)', defaultChecked: true },
  { key: 'disposition_by', label: 'Username of person who made disposition decision', defaultChecked: true },
  { key: 'ncr_identifier', label: 'NCR identifier', defaultChecked: true },
  { key: 'ncr_comment', label: 'NCR comment', defaultChecked: true },
  { key: 'ncr_failure_code', label: 'NCR failure code', defaultChecked: true },
  { key: 'ncr_disposition_code', label: 'NCR disposition code', defaultChecked: true },
  { key: 'ncr_status', label: 'NCR status (Open / Approved)', defaultChecked: true },
  { key: 'ncr_approver', label: 'Username of NCR approver', defaultChecked: true },
  { key: 'images', label: 'Images / filenames affiliated with part', defaultChecked: false },
  { key: 'annotations', label: 'Annotations affiliated with part', defaultChecked: false },
  { key: 'ncr_count', label: 'Number of NCRs', defaultChecked: true },
];

function defaultSelection() {
  return Object.fromEntries(REPORT_COLUMNS.map((column) => [column.key, column.defaultChecked]));
}

export function productionReportFilename(projectName, extension) {
  const sanitized = Array.from(String(projectName || 'project')
    .trim()
    .replace(/[<>:"/\\|?*]/g, '_'))
    .map((character) => (character.charCodeAt(0) < 32 ? '_' : character))
    .join('')
    .replace(/[.\s]+$/g, '')
    .slice(0, 120);
  return `${sanitized || 'project'}-production-report.${extension}`;
}

async function responseErrorMessage(resp) {
  try {
    const body = await resp.clone().json();
    if (typeof body?.detail === 'string' && body.detail) return body.detail;
  } catch {
    // Non-JSON error body; fall through to the status message.
  }
  return `Failed to export production report (${resp.status})`;
}

function triggerDownload(blob, filename) {
  let objectUrl = null;
  let link = null;
  try {
    objectUrl = window.URL.createObjectURL(blob);
    link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
  } finally {
    if (link?.parentNode) link.parentNode.removeChild(link);
    if (objectUrl) window.URL.revokeObjectURL(objectUrl);
  }
}

function ProjectReportTab({ projectId, projectName }) {
  const [format, setFormat] = useState(REPORT_FORMATS[0].value);
  const [selection, setSelection] = useState(defaultSelection);
  const [status, setStatus] = useState({ loading: false, error: null, success: null });
  const pendingRef = useRef(false);
  const controllerRef = useRef(null);

  useEffect(() => {
    setStatus({ loading: false, error: null, success: null });
    pendingRef.current = false;
    return () => {
      controllerRef.current?.abort();
      controllerRef.current = null;
      pendingRef.current = false;
    };
  }, [projectId]);

  const selectedColumns = REPORT_COLUMNS.filter((column) => selection[column.key]).map((column) => column.key);
  const noColumns = selectedColumns.length === 0;
  const formatInfo = REPORT_FORMATS.find((entry) => entry.value === format) || REPORT_FORMATS[0];

  const toggleColumn = (key) => {
    setSelection((previous) => ({ ...previous, [key]: !previous[key] }));
  };

  const handleExport = async () => {
    if (pendingRef.current || noColumns) return;
    pendingRef.current = true;
    const controller = new AbortController();
    controllerRef.current = controller;
    const isCurrent = () => controllerRef.current === controller && !controller.signal.aborted;
    setStatus({ loading: true, error: null, success: null });
    try {
      const resp = await fetchProductionReportResponse(
        projectId,
        { format: formatInfo.value, columns: selectedColumns },
        { signal: controller.signal },
      );
      if (!isCurrent()) return;
      if (!resp.ok) throw new Error(await responseErrorMessage(resp));
      const contentType = resp.headers.get('content-type') || '';
      if (!formatInfo.mimePattern.test(contentType)) {
        throw new Error('The server did not return a valid production report.');
      }
      const blob = await resp.blob();
      if (!isCurrent()) return;
      if (blob.size === 0) throw new Error('The server returned an empty production report.');
      triggerDownload(blob, productionReportFilename(projectName, formatInfo.value));
      setStatus({ loading: false, error: null, success: `Production report downloaded (${formatInfo.extension}).` });
    } catch (err) {
      if (!isCurrent() || err?.name === 'AbortError') return;
      setStatus({ loading: false, error: err?.message || 'Failed to export production report', success: null });
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        pendingRef.current = false;
      }
    }
  };

  return (
    <section className="workbench-panel project-configuration-panel project-report-panel" aria-label="Project Report">
      <header className="workbench-header">
        <div>
          <h2>Project Report</h2>
        </div>
      </header>

      <section className="part-detail-panel" aria-label="Export Production Report">
        <h3>Export Production Report</h3>
        <p>One row per part, text only.</p>
        <div className="workbench-controls-row">
          <label htmlFor="production-report-format">File format</label>
          <select
            id="production-report-format"
            className="form-control"
            value={format}
            onChange={(event) => setFormat(event.target.value)}
            disabled={status.loading}
          >
            {REPORT_FORMATS.map((entry) => (
              <option key={entry.value} value={entry.value}>{entry.label}</option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleExport}
            disabled={status.loading || noColumns}
          >
            {status.loading ? 'Exporting…' : 'Export Production Report'}
          </button>
        </div>

        <details className="production-report-advanced">
          <summary>Advanced options</summary>
          <fieldset className="production-report-columns">
            <legend>Report columns</legend>
            {REPORT_COLUMNS.map((column) => (
              <label key={column.key}>
                <input
                  type="checkbox"
                  name={column.key}
                  checked={Boolean(selection[column.key])}
                  onChange={() => toggleColumn(column.key)}
                  disabled={status.loading}
                />
                {column.label}
              </label>
            ))}
          </fieldset>
          <div className="workbench-controls-row">
            <button
              type="button"
              className="btn btn-secondary btn-small"
              onClick={() => setSelection(defaultSelection())}
              disabled={status.loading}
            >
              Reset to defaults
            </button>
          </div>
        </details>

        <div aria-live="polite">
          {noColumns && (
            <p className="muted" role="status">Select at least one column to export.</p>
          )}
          {status.error && <div className="alert alert-error" role="alert">{status.error}</div>}
          {status.success && <div className="alert alert-success" role="status">{status.success}</div>}
        </div>
      </section>
    </section>
  );
}

export default ProjectReportTab;
