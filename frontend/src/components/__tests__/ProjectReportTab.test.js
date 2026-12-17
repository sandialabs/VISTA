import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import ProjectReportTab, {
  REPORT_COLUMNS,
  productionReportFilename,
} from '../ProjectReportTab';

const PROJECT_ID = 'project-123';
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const DEFAULT_KEYS = [
  'part_identifier',
  'part_disposition',
  'disposition_by',
  'ncr_identifier',
  'ncr_comment',
  'ncr_failure_code',
  'ncr_disposition_code',
  'ncr_status',
  'ncr_approver',
  'ncr_count',
];

function fileResponse(contentType, { size = 12, ok = true, status = 200, json } = {}) {
  const blob = new Blob(['x'.repeat(size)], { type: contentType });
  const response = {
    ok,
    status,
    blob: jest.fn().mockResolvedValue(blob),
    headers: { get: jest.fn(() => contentType) },
  };
  response.clone = () => ({ json: json || jest.fn().mockRejectedValue(new Error('not json')) });
  return response;
}

function requestedUrl(callIndex = 0) {
  return new URL(global.fetch.mock.calls[callIndex][0], 'http://localhost');
}

function exportButton() {
  return screen.getByRole('button', { name: /export production report/i });
}

function openAdvanced() {
  fireEvent.click(screen.getByText('Advanced options'));
}

describe('ProjectReportTab', () => {
  let originalCreateObjectURL;
  let originalRevokeObjectURL;
  let clickSpy;

  beforeEach(() => {
    global.fetch = jest.fn();
    originalCreateObjectURL = window.URL.createObjectURL;
    originalRevokeObjectURL = window.URL.revokeObjectURL;
    window.URL.createObjectURL = jest.fn(() => 'blob:production-report');
    window.URL.revokeObjectURL = jest.fn();
    clickSpy = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });

  afterEach(() => {
    window.URL.createObjectURL = originalCreateObjectURL;
    window.URL.revokeObjectURL = originalRevokeObjectURL;
    jest.restoreAllMocks();
    delete global.fetch;
  });

  test('uses the Project Configuration layout and omits the removed copy', () => {
    const { container } = render(<ProjectReportTab projectId={PROJECT_ID} projectName="Turbine Cell A" />);

    const panel = screen.getByRole('region', { name: 'Project Report' });
    expect(panel).toHaveClass('workbench-panel', 'project-configuration-panel');
    expect(within(panel).getByRole('heading', { level: 2, name: 'Project Report' })).toBeInTheDocument();
    expect(panel.querySelector('.workbench-header')).not.toBeNull();
    expect(screen.getByRole('region', { name: 'Export Production Report' })).toHaveClass('part-detail-panel');

    const text = container.textContent;
    expect(text).not.toMatch(/inspection record/i);
    expect(text).not.toMatch(/export station/i);
    expect(text).not.toMatch(/schema 03/i);
    expect(text).not.toMatch(/generate a concise part disposition record/i);
  });

  test('offers only the production report export with Excel first, then csv and pdf', () => {
    render(<ProjectReportTab projectId={PROJECT_ID} projectName="P" />);

    const buttons = screen.getAllByRole('button').map((button) => button.textContent);
    expect(buttons).toEqual(['Export Production Report', 'Reset to defaults']);
    expect(screen.queryByText(/export data/i)).toBeNull();
    expect(screen.queryByText(/bundle/i)).toBeNull();
    expect(screen.queryByText(/with images/i)).toBeNull();

    const select = screen.getByLabelText('File format');
    expect(within(select).getAllByRole('option').map((option) => option.textContent))
      .toEqual(['Excel (.xlsx)', '.csv', '.pdf']);
    expect(select).toHaveValue('xlsx');
  });

  test('advanced options are collapsed and have the issue defaults', () => {
    render(<ProjectReportTab projectId={PROJECT_ID} projectName="P" />);

    const details = screen.getByText('Advanced options').closest('details');
    expect(details).not.toHaveAttribute('open');
    openAdvanced();
    expect(details).toHaveAttribute('open');

    const boxes = within(details).getAllByRole('checkbox');
    expect(boxes.map((box) => box.name)).toEqual(REPORT_COLUMNS.map((column) => column.key));
    expect(boxes.map((box) => box.name)).toEqual([
      'part_identifier', 'part_disposition', 'disposition_by', 'ncr_identifier', 'ncr_comment',
      'ncr_failure_code', 'ncr_disposition_code', 'ncr_status', 'ncr_approver', 'images',
      'annotations', 'ncr_count',
    ]);
    expect(within(details).getByLabelText('NCR identifier')).toBeChecked();
    expect(within(details).getByLabelText('Number of NCRs')).toBeChecked();
    // Each column option is a direct, single-line item of one vertical list.
    const list = details.querySelector('.production-report-columns');
    boxes.forEach((box) => expect(box.closest('label').parentElement).toBe(list));
    const checked = boxes.filter((box) => box.checked).map((box) => box.name);
    expect(checked).toEqual(DEFAULT_KEYS);
    expect(within(details).getByLabelText(/images \/ filenames/i)).not.toBeChecked();
    expect(within(details).getByLabelText(/annotations affiliated/i)).not.toBeChecked();
  });

  test('exports Excel by default with the default columns and downloads it', async () => {
    global.fetch.mockResolvedValueOnce(fileResponse(XLSX_TYPE));
    render(<ProjectReportTab projectId={PROJECT_ID} projectName="Turbine Cell A" />);

    fireEvent.click(exportButton());

    expect(await screen.findByText('Production report downloaded (.xlsx).')).toBeInTheDocument();
    const url = requestedUrl();
    expect(url.pathname).toBe(`/api/projects/${PROJECT_ID}/production-report`);
    expect(url.searchParams.get('format')).toBe('xlsx');
    expect(url.searchParams.get('columns').split(',')).toEqual(DEFAULT_KEYS);
    expect(global.fetch.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(window.URL.revokeObjectURL).toHaveBeenCalledWith('blob:production-report');
    expect(document.querySelector('a[download]')).toBeNull();
  });

  test.each([
    ['csv', 'text/csv; charset=utf-8', '.csv'],
    ['pdf', 'application/pdf', '.pdf'],
  ])('exports %s with custom columns in canonical order', async (format, contentType, label) => {
    global.fetch.mockResolvedValueOnce(fileResponse(contentType));
    const createElement = jest.spyOn(document, 'createElement');
    render(<ProjectReportTab projectId={PROJECT_ID} projectName="Line/7" />);

    fireEvent.change(screen.getByLabelText('File format'), { target: { value: format } });
    openAdvanced();
    fireEvent.click(screen.getByLabelText(/annotations affiliated/i));
    fireEvent.click(screen.getByLabelText(/images \/ filenames/i));
    fireEvent.click(screen.getByLabelText('NCR comment'));
    fireEvent.click(exportButton());

    expect(await screen.findByText(`Production report downloaded (${label}).`)).toBeInTheDocument();
    const url = requestedUrl();
    expect(url.searchParams.get('format')).toBe(format);
    expect(url.searchParams.get('columns').split(',')).toEqual([
      ...DEFAULT_KEYS.filter((key) => key !== 'ncr_comment' && key !== 'ncr_count'),
      'images',
      'annotations',
      'ncr_count',
    ]);
    const anchor = createElement.mock.results
      .map((result) => result.value)
      .find((element) => element instanceof HTMLAnchorElement);
    expect(anchor.download).toBe(`Line_7-production-report.${format}`);
  });

  test('disables export when every column is unchecked, and reset restores defaults', () => {
    render(<ProjectReportTab projectId={PROJECT_ID} projectName="P" />);
    openAdvanced();
    REPORT_COLUMNS.filter((column) => column.defaultChecked)
      .forEach((column) => fireEvent.click(screen.getByRole('checkbox', { name: column.label })));

    expect(exportButton()).toBeDisabled();
    expect(screen.getByText('Select at least one column to export.')).toBeInTheDocument();
    fireEvent.click(exportButton());
    expect(global.fetch).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Reset to defaults' }));
    expect(exportButton()).toBeEnabled();
    expect(screen.getAllByRole('checkbox').filter((box) => box.checked)).toHaveLength(DEFAULT_KEYS.length);
  });

  test('shows the server error detail and does not download', async () => {
    global.fetch.mockResolvedValueOnce(fileResponse('application/json', {
      ok: false,
      status: 422,
      json: jest.fn().mockResolvedValue({ detail: 'Unknown report column(s): x' }),
    }));
    render(<ProjectReportTab projectId={PROJECT_ID} projectName="P" />);

    fireEvent.click(exportButton());

    expect(await screen.findByRole('alert')).toHaveTextContent('Unknown report column(s): x');
    expect(clickSpy).not.toHaveBeenCalled();
    expect(exportButton()).toBeEnabled();
  });

  test('falls back to a status message for non-JSON errors', async () => {
    global.fetch.mockResolvedValueOnce(fileResponse('text/html', { ok: false, status: 503 }));
    render(<ProjectReportTab projectId={PROJECT_ID} projectName="P" />);
    fireEvent.click(exportButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to export production report (503)');
  });

  test('rejects a response whose content type does not match the format', async () => {
    global.fetch.mockResolvedValueOnce(fileResponse('text/html'));
    render(<ProjectReportTab projectId={PROJECT_ID} projectName="P" />);
    fireEvent.change(screen.getByLabelText('File format'), { target: { value: 'pdf' } });
    fireEvent.click(exportButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('The server did not return a valid production report.');
    expect(clickSpy).not.toHaveBeenCalled();
  });

  test('rejects an empty file', async () => {
    global.fetch.mockResolvedValueOnce(fileResponse(XLSX_TYPE, { size: 0 }));
    render(<ProjectReportTab projectId={PROJECT_ID} projectName="P" />);
    fireEvent.click(exportButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('empty production report');
  });

  test('shows network failures', async () => {
    global.fetch.mockRejectedValueOnce(new Error('network down'));
    render(<ProjectReportTab projectId={PROJECT_ID} projectName="P" />);
    fireEvent.click(exportButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('network down');
  });

  test('ignores repeated clicks while an export is running', async () => {
    let resolveFetch;
    global.fetch.mockImplementationOnce(() => new Promise((resolve) => { resolveFetch = resolve; }));
    render(<ProjectReportTab projectId={PROJECT_ID} projectName="P" />);

    const button = exportButton();
    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.click(button);

    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Exporting…' })).toBeDisabled();
    expect(screen.getByLabelText('File format')).toBeDisabled();

    await act(async () => resolveFetch(fileResponse(XLSX_TYPE)));
    expect(await screen.findByText('Production report downloaded (.xlsx).')).toBeInTheDocument();
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  test('aborts an in-flight export when the project changes and ignores its result', async () => {
    let resolveFetch;
    global.fetch.mockImplementationOnce((_, init) => new Promise((resolve, reject) => {
      resolveFetch = resolve;
      init.signal.addEventListener('abort', () => {
        const error = new Error('aborted');
        error.name = 'AbortError';
        reject(error);
      });
    }));
    const { rerender } = render(<ProjectReportTab projectId={PROJECT_ID} projectName="P" />);

    fireEvent.click(exportButton());
    const { signal } = global.fetch.mock.calls[0][1];
    rerender(<ProjectReportTab projectId="project-456" projectName="Q" />);

    expect(signal.aborted).toBe(true);
    await act(async () => resolveFetch?.(fileResponse(XLSX_TYPE)));
    await waitFor(() => expect(exportButton()).toBeEnabled());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(clickSpy).not.toHaveBeenCalled();

    global.fetch.mockResolvedValueOnce(fileResponse(XLSX_TYPE));
    fireEvent.click(exportButton());
    expect(await screen.findByText('Production report downloaded (.xlsx).')).toBeInTheDocument();
    expect(requestedUrl(1).pathname).toBe('/api/projects/project-456/production-report');
  });

  test('renders hostile project names as plain filenames', () => {
    expect(productionReportFilename('<b>x</b>\u0000..', 'csv')).toBe('_b_x__b__-production-report.csv');
    expect(productionReportFilename('', 'pdf')).toBe('project-production-report.pdf');
    expect(productionReportFilename('a'.repeat(300), 'xlsx')).toHaveLength(120 + '-production-report.xlsx'.length);
  });
});
