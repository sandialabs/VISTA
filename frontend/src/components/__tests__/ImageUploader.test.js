import React from 'react';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import ImageUploader from '../ImageUploader';
import { buildDuplicateFilenameMap, tagDuplicateFilename } from '../../features/imageUpload/filenameAliasing';
import { formatUploadSize } from '../../features/imageUpload/uploadFormatting';
import { BATCH_UPLOAD_MAX_BYTES } from '../imageUploadBatches';

jest.setTimeout(30000);

const makeFile = (name) => new File(['data'], name, { type: 'image/png' });

const batchPayload = (images, failed = []) => ({
  uploaded: images.map((image, clientIndex) => ({ client_index: clientIndex, image })),
  failed,
});

const readBlobText = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.addEventListener('load', () => resolve(reader.result));
  reader.addEventListener('error', () => reject(reader.error));
  reader.readAsText(blob);
});

const batchManifest = async (body) => JSON.parse(await readBlobText(body.get('manifest')));

// Helpers to select files via the hidden input.
function selectFiles(files) {
  const input = document.getElementById('file-input');
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  fireEvent.change(input);
}

// Advanced Settings (S3, Associate Metadata, JSON, Import) is collapsed by default.
function openAdvancedSettings() {
  const toggle = screen.getByRole('button', { name: /Advanced Settings/ });
  if (toggle.getAttribute('aria-expanded') !== 'true') fireEvent.click(toggle);
}

// Simple decoder: type a delimiter, then a key under each piece (empty = skip).
function setDelimiterKeys(delimiter, keys = []) {
  fireEvent.change(screen.getByRole('textbox', { name: 'Delimiter' }), { target: { value: delimiter } });
  keys.forEach((key, index) => {
    if (!key) return;
    fireEvent.change(screen.getByRole('textbox', { name: `Key for Piece ${index + 1}` }), { target: { value: key } });
  });
}

const HIERARCHY_KEYS = ['design_number', 'lot_number', 'set_number', 'serial_number', 'side', 'modality', 'overlay'];

function renderUploader(props = {}, { advanced = true } = {}) {
  const defaultProps = {
    projectId: 'proj-1',
    onUploadComplete: jest.fn(),
    setError: jest.fn(),
    ...props,
  };
  const view = render(<ImageUploader {...defaultProps} />);
  if (advanced) openAdvancedSettings();
  return { ...view, props: defaultProps };
}

const singleS3HierarchyFilename = 'D1001_LOT01_SET01_SN0001_front_visual_false.jpg';

function mockSingleS3HierarchyImport(ingestResponse) {
  return jest.spyOn(global, 'fetch')
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        objects: [{
          key: `incoming/${singleS3HierarchyFilename}`,
          filename: singleS3HierarchyFilename,
          size: 12,
        }],
      }),
    })
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        imported: [{ id: 'img-front', filename: singleS3HierarchyFilename }],
        failed: [],
      }),
    })
    .mockResolvedValueOnce(ingestResponse);
}

async function loadSingleS3HierarchyFile() {
  fireEvent.change(screen.getByLabelText('S3 URL (Optional)'), {
    target: { value: 's3://source-bucket/incoming' },
  });
  fireEvent.click(screen.getByRole('button', { name: /load files from s3/i }));
  await screen.findByTestId('s3-file-picker');
  setDelimiterKeys('_', HIERARCHY_KEYS);
  fireEvent.click(screen.getByRole('button', { name: /load selected s3 files/i }));
}

async function waitForSuccessfulUpload(props) {
  await waitFor(() => {
    expect(props.onUploadComplete).toHaveBeenCalled();
  });
  await waitFor(() => {
    expect(screen.getByRole('button', { name: /upload images/i })).not.toBeDisabled();
  });
}

beforeEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('ImageUploader', () => {

  describe('Duplicate filename tagging', () => {
    test('builds numeric display aliases without changing File names', () => {
      const first = makeFile('overlay.png');
      const second = makeFile('overlay.png');
      const third = makeFile('overlay.png');
      const filenameMap = buildDuplicateFilenameMap([first, second, third]);

      expect(tagDuplicateFilename('part.tif', 1)).toBe('part (1).tif');
      expect(formatUploadSize(1024 ** 2)).toBe('1.00 MB');
      expect(formatUploadSize(1024 ** 3)).toBe('1.00 GB');
      expect(filenameMap.get(first)).toBe('overlay.png');
      expect(filenameMap.get(second)).toBe('overlay (1).png');
      expect(filenameMap.get(third)).toBe('overlay (2).png');
      expect([first.name, second.name, third.name]).toEqual([
        'overlay.png',
        'overlay.png',
        'overlay.png',
      ]);
    });

    test('uploads duplicate selections under their exact original filenames', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async (_url, options) => {
        const manifest = await batchManifest(options.body);
        return {
          ok: true,
          status: 201,
          json: async () => batchPayload(manifest.map((entry) => ({
            id: `img-${entry.client_index}`,
            filename: entry.filename,
          }))),
        };
      });

      const { props } = renderUploader();
      selectFiles([makeFile('overlay.png'), makeFile('overlay.png')]);
      fireEvent.click(screen.getByRole('button', { name: /upload images/i }));

      await waitForSuccessfulUpload(props);

      const body = fetchSpy.mock.calls[0][1].body;
      expect(fetchSpy.mock.calls[0][0]).toBe('/api/projects/proj-1/images/batch');
      expect(body.getAll('files').map((file) => file.name)).toEqual([
        'overlay.png',
        'overlay.png',
      ]);
      const manifest = await batchManifest(body);
      expect(manifest).toEqual([
        { client_index: 0, filename: 'overlay.png', metadata: {} },
        { client_index: 1, filename: 'overlay.png', metadata: {} },
      ]);
      expect(manifest.flatMap((entry) => Object.keys(entry.metadata))).not.toEqual(
        expect.arrayContaining(['original_filename', 'duplicate_filename_tagged']),
      );
    });

    test('extracts metadata from each raw duplicate name and correlates reversed responses by client_index', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async (_url, options) => {
        const manifest = await batchManifest(options.body);
        return {
          ok: true,
          status: 201,
          json: async () => ({
            uploaded: [
              {
                client_index: 1,
                image: { id: 'img-second', filename: manifest[1].filename },
              },
              {
                client_index: 0,
                image: { id: 'img-first', filename: manifest[0].filename },
              },
            ],
            failed: [],
          }),
        };
      });

      const { props } = renderUploader();
      selectFiles([makeFile('lot1_SN001.png'), makeFile('lot1_SN001.png')]);
      setDelimiterKeys('_', ['lot', 'serial']);
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /upload images/i })).not.toBeDisabled();
      });

      fireEvent.click(screen.getByRole('button', { name: /upload images/i }));
      await waitForSuccessfulUpload(props);

      const manifest = await batchManifest(fetchSpy.mock.calls[0][1].body);
      expect(manifest).toEqual([
        {
          client_index: 0,
          filename: 'lot1_SN001.png',
          metadata: { lot: 'lot1', serial: 'SN001' },
        },
        {
          client_index: 1,
          filename: 'lot1_SN001.png',
          metadata: { lot: 'lot1', serial: 'SN001' },
        },
      ]);
      expect(props.onUploadComplete).toHaveBeenCalledWith(
        [
          expect.objectContaining({ id: 'img-first', filename: 'lot1_SN001.png' }),
          expect.objectContaining({ id: 'img-second', filename: 'lot1_SN001.png' }),
        ],
        expect.objectContaining({ confirmedSucceeded: 2 }),
      );
    });


    test('reports selected upload data size and refreshes byte progress every five seconds', async () => {
      jest.useFakeTimers();
      const firstUpload = {};
      const secondUpload = {};
      firstUpload.promise = new Promise((resolve) => { firstUpload.resolve = resolve; });
      secondUpload.promise = new Promise((resolve) => { secondUpload.resolve = resolve; });
      const fetchSpy = jest.spyOn(global, 'fetch')
        .mockReturnValueOnce(firstUpload.promise)
        .mockReturnValueOnce(secondUpload.promise);

      renderUploader();
      const files = Array.from({ length: 101 }, (_, index) => (
        new File(['a'.repeat(1024)], `image-${index}.png`, { type: 'image/png' })
      ));
      selectFiles(files);

      expect(screen.getByText('101 files selected (101.00 KB)')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /upload images/i }));
      expect(screen.getByText('0 B / 101.00 KB uploaded')).toBeInTheDocument();

      await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
      await act(async () => {
        firstUpload.resolve({
          ok: true,
          status: 201,
          json: async () => batchPayload(Array.from({ length: 100 }, (_, index) => ({ id: `img-${index}` }))),
        });
        await Promise.resolve();
      });
      expect(screen.getByText('0 B / 101.00 KB uploaded')).toBeInTheDocument();

      await act(async () => {
        jest.advanceTimersByTime(5000);
      });
      expect(screen.getByText('100.00 KB / 101.00 KB uploaded')).toBeInTheDocument();

      await act(async () => {
        secondUpload.resolve({
          ok: true,
          status: 201,
          json: async () => ({
            uploaded: [{ client_index: 100, image: { id: 'img-100' } }],
            failed: [],
          }),
        });
        await Promise.resolve();
      });
    });
  });
  describe('Upload button disabled state', () => {
    test('upload button is enabled by default', () => {
      renderUploader();
      expect(screen.getByRole('button', { name: /upload images/i })).not.toBeDisabled();
    });

    test('upload button is disabled during upload', async () => {
      // Simulate a slow upload so we can observe the disabled state
      let resolveUpload;
      global.fetch = jest.fn(() => new Promise((resolve) => { resolveUpload = resolve; }));
      renderUploader();
      selectFiles([makeFile('test.png')]);
      fireEvent.click(screen.getByRole('button', { name: /upload images/i }));
      // Button should now show "Uploading..." and be disabled
      expect(screen.getByRole('button', { name: /uploading/i })).toBeDisabled();
      // Resolve the pending upload to clean up
      resolveUpload({ ok: true, json: async () => ({ id: '1', filename: 'test.png' }) });
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /upload images/i })).not.toBeDisabled();
      });
    });

    test('upload button is disabled when two pieces use the same key', async () => {
      renderUploader();
      selectFiles([makeFile('a_b_c.png')]);
      setDelimiterKeys('_', ['same', 'same']);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /upload images/i })).toBeDisabled();
      });
      expect(screen.getByRole('alert')).toHaveTextContent('Each key can only be used once: same');
    });

    test('upload button re-enables when the duplicate key is fixed, and unkeyed pieces are allowed', async () => {
      renderUploader();
      selectFiles([makeFile('a_b_c.png')]);
      setDelimiterKeys('_', ['one', 'one']);
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /upload images/i })).toBeDisabled();
      });

      // Piece 3 has no key; that is fine (it is skipped).
      fireEvent.change(screen.getByRole('textbox', { name: 'Key for Piece 2' }), { target: { value: 'two' } });
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /upload images/i })).not.toBeDisabled();
      });
    });

    test('upload button is disabled for an invalid regex', async () => {
      renderUploader();
      selectFiles([makeFile('a_b.png')]);
      fireEvent.change(screen.getByRole('combobox', { name: 'Parsing method' }), { target: { value: 'regex' } });
      fireEvent.change(screen.getByRole('textbox', { name: 'Regex' }), { target: { value: '(' } });
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /upload images/i })).toBeDisabled();
      });
      expect(screen.getByRole('alert')).toHaveTextContent(/^Invalid regex: /);
    });
  });

  describe('Upload with no extractor pattern', () => {
    test('sends file without metadata when no pattern or manual JSON set', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
        ok: true,
        status: 201,
        json: async () => batchPayload([{ id: 'img-1' }]),
      });

      const { props } = renderUploader();
      selectFiles([makeFile('photo.png')]);

      fireEvent.click(screen.getByRole('button', { name: /upload images/i }));

      await waitForSuccessfulUpload(props);

      const [url, options] = fetchSpy.mock.calls[0];
      expect(url).toBe('/api/projects/proj-1/images/batch');
      expect(options.method).toBe('POST');

      const body = options.body;
      expect(body.getAll('files')).toHaveLength(1);
      expect((await batchManifest(body))[0].metadata).toEqual({});
      expect(props.onUploadComplete).toHaveBeenCalledWith(
        [{ id: 'img-1' }],
        expect.objectContaining({ source: 'local_upload', confirmedSucceeded: 1, completionUnknown: 0 }),
      );
    });
  });



  describe('S3 file loading', () => {
    test('lists S3 files and imports the selected files', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch')
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            bucket: 'source-bucket',
            prefix: 'incoming',
            objects: [
              { key: 'incoming/a.png', filename: 'a.png', size: 12 },
              { key: 'incoming/b.png', filename: 'b.png', size: 34 },
            ],
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            imported: [{ id: 'img-a', filename: 'a.png' }],
            failed: [],
          }),
        });
      const { props } = renderUploader();

      fireEvent.change(screen.getByLabelText('S3 URL (Optional)'), {
        target: { value: 's3://source-bucket/incoming' },
      });
      fireEvent.click(screen.getByRole('button', { name: /load files from s3/i }));

      expect(await screen.findByTestId('s3-file-picker')).toBeInTheDocument();
      expect(within(screen.getByTestId('s3-file-picker')).getByText('a.png')).toBeInTheDocument();
      fireEvent.click(screen.getByLabelText(/b\.png/i));
      fireEvent.click(screen.getByRole('button', { name: /load selected s3 files/i }));

      await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
      expect(fetchSpy.mock.calls[0][0]).toBe('/api/projects/proj-1/s3/list');
      expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toEqual({ s3_url: 's3://source-bucket/incoming' });
      expect(fetchSpy.mock.calls[1][0]).toBe('/api/projects/proj-1/s3/import');
      expect(JSON.parse(fetchSpy.mock.calls[1][1].body)).toEqual({
        s3_url: 's3://source-bucket/incoming',
        keys: ['incoming/a.png'],
        per_file_metadata: {},
        group_identifiers: {},
      });
      expect(props.onUploadComplete).toHaveBeenCalledWith(
        [{ id: 'img-a', filename: 'a.png' }],
        expect.objectContaining({ source: 's3_import', confirmedSucceeded: 1, completionUnknown: 0 }),
      );
      expect(props.setError).toHaveBeenCalledWith(null);
    });

    test('refreshes project metadata after saving an S3-associated metadata file', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch')
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            objects: [{ key: 'incoming/a.png', filename: 'a.png', size: 12 }],
          }),
        })
        .mockResolvedValueOnce({ ok: true, json: async () => ({ key: 'stored-metadata' }) })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ imported: [{ id: 'img-a', filename: 'a.png' }], failed: [] }),
        });
      const onProjectMetadataLoaded = jest.fn();
      renderUploader({ onProjectMetadataLoaded });

      const metadataInput = screen.getByLabelText('Metadata File (Optional)');
      const metadataFile = new File(['{"camera":"S3-A"}'], 'capture.json', { type: 'application/json' });
      Object.defineProperty(metadataInput, 'files', { value: [metadataFile], configurable: true });
      fireEvent.change(metadataInput);
      await screen.findByText(/parsed capture\.json/i);

      fireEvent.change(screen.getByLabelText('S3 URL (Optional)'), {
        target: { value: 's3://source-bucket/incoming' },
      });
      fireEvent.click(screen.getByRole('button', { name: /load files from s3/i }));
      await screen.findByTestId('s3-file-picker');
      fireEvent.click(screen.getByRole('button', { name: /load selected s3 files/i }));

      await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(3));
      expect(fetchSpy.mock.calls[1][0]).toBe('/api/projects/proj-1/metadata');
      expect(onProjectMetadataLoaded).toHaveBeenCalledWith(expect.objectContaining({
        filename: 'capture.json',
        reference_type: 'project_metadata',
      }));
    });

    test('locks before S3 metadata refresh so rapid clicks and other operations cannot overlap', async () => {
      let resolveMetadataRefresh;
      const metadataRefresh = new Promise((resolve) => {
        resolveMetadataRefresh = resolve;
      });
      const onProjectMetadataLoaded = jest.fn(() => metadataRefresh);
      const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async (url) => {
        if (String(url).endsWith('/s3/list')) {
          return {
            ok: true,
            json: async () => ({ objects: [{ key: 'incoming/a.png', filename: 'a.png', size: 12 }] }),
          };
        }
        if (String(url).endsWith('/metadata')) {
          return { ok: true, json: async () => ({ key: 'stored-metadata' }) };
        }
        if (String(url).endsWith('/s3/import')) {
          return {
            ok: true,
            json: async () => ({ imported: [{ id: 'img-a', filename: 'a.png' }], failed: [] }),
          };
        }
        throw new Error(`Unexpected request: ${url}`);
      });
      renderUploader({ onProjectMetadataLoaded });

      const metadataInput = screen.getByLabelText('Metadata File (Optional)');
      Object.defineProperty(metadataInput, 'files', {
        value: [new File(['{"camera":"locked"}'], 'locked.json', { type: 'application/json' })],
        configurable: true,
      });
      fireEvent.change(metadataInput);
      await screen.findByText(/parsed locked\.json/i);
      fireEvent.change(screen.getByLabelText('S3 URL (Optional)'), {
        target: { value: 's3://source-bucket/incoming' },
      });
      fireEvent.click(screen.getByRole('button', { name: /load files from s3/i }));
      await screen.findByTestId('s3-file-picker');

      const importButton = screen.getByRole('button', { name: /load selected s3 files/i });
      fireEvent.click(importButton);
      fireEvent.click(importButton);

      await waitFor(() => expect(onProjectMetadataLoaded).toHaveBeenCalledTimes(1));
      expect(fetchSpy.mock.calls.filter(([url]) => String(url).endsWith('/metadata'))).toHaveLength(1);
      expect(fetchSpy.mock.calls.filter(([url]) => String(url).endsWith('/s3/import'))).toHaveLength(0);
      expect(importButton).toBeDisabled();
      expect(screen.getByRole('button', { name: /^load test data$/i })).toBeDisabled();
      expect(screen.getByRole('button', { name: /upload images/i })).toBeDisabled();
      expect(screen.getByRole('button', { name: /load files from s3/i })).toBeDisabled();

      await act(async () => {
        resolveMetadataRefresh();
        await metadataRefresh;
      });

      await waitFor(() => {
        expect(fetchSpy.mock.calls.filter(([url]) => String(url).endsWith('/s3/import'))).toHaveLength(1);
      });
    });

    test('treats an S3 import network rejection as completion unknown without retrying', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch')
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            objects: [{ key: 'incoming/a.png', filename: 'a.png', size: 12 }],
          }),
        })
        .mockRejectedValueOnce(new TypeError('connection lost'));
      const { props } = renderUploader();

      fireEvent.change(screen.getByLabelText('S3 URL (Optional)'), {
        target: { value: 's3://source-bucket/incoming' },
      });
      fireEvent.click(screen.getByRole('button', { name: /load files from s3/i }));
      expect(await screen.findByTestId('s3-file-picker')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /load selected s3 files/i }));

      await waitFor(() => expect(props.setError).toHaveBeenLastCalledWith(
        'S3 load finished with uncertain results: 0 confirmed succeeded, 1 completion unknown, 0 failed out of 1. Project data was refreshed. Confirmed successes and completion-unknown files were removed from the retry selection; completion-unknown files require manual audit and explicit reselection.',
      ));
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(fetchSpy.mock.calls.filter(([url]) => String(url).endsWith('/s3/import'))).toHaveLength(1);
      expect(fetchSpy.mock.calls.some(([url]) => String(url).endsWith('/ingest'))).toBe(false);
      expect(props.onUploadComplete).toHaveBeenCalledTimes(1);
      expect(props.onUploadComplete).toHaveBeenCalledWith(
        [],
        expect.objectContaining({ source: 's3_import', completionUnknown: 1, requiresAuthoritativeReconciliation: true }),
      );
      expect(screen.getByTestId('s3-file-picker')).toBeInTheDocument();
      expect(screen.getByText(/0 \/ 1 selected/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /load selected s3 files/i })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Select Retryable Failures' })).toBeDisabled();
      const unknownCheckbox = screen.getByLabelText(/a\.png/i);
      expect(unknownCheckbox).not.toBeDisabled();
      fireEvent.click(unknownCheckbox);
      expect(screen.getByText(/1 \/ 1 selected/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /load selected s3 files/i })).not.toBeDisabled();
    });

    test('blocks an uncertain S3 retry until authoritative reconciliation succeeds', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch')
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            objects: [{ key: 'incoming/a.png', filename: 'a.png', size: 12 }],
          }),
        })
        .mockRejectedValueOnce(new TypeError('connection lost'));
      let reconciliationAttempts = 0;
      const onUploadComplete = jest.fn(async () => {
        reconciliationAttempts += 1;
        return { reconciled: reconciliationAttempts > 1 };
      });
      const { props } = renderUploader({ onUploadComplete });

      fireEvent.change(screen.getByLabelText('S3 URL (Optional)'), {
        target: { value: 's3://source-bucket/incoming' },
      });
      fireEvent.click(screen.getByRole('button', { name: /load files from s3/i }));
      await screen.findByTestId('s3-file-picker');
      fireEvent.click(screen.getByRole('button', { name: /load selected s3 files/i }));

      await waitFor(() => expect(props.setError).toHaveBeenLastCalledWith(
        'S3 load finished with uncertain results: 0 confirmed succeeded, 1 completion unknown, 0 failed out of 1. Authoritative project reconciliation failed, so S3 retry is blocked until reconciliation succeeds. Confirmed successes and completion-unknown files were removed from the retry selection; completion-unknown files require manual audit and explicit reselection.',
      ));
      expect(screen.getByRole('button', { name: /load selected s3 files/i })).toBeDisabled();
      expect(screen.getByRole('button', { name: /load files from s3/i })).toBeDisabled();
      expect(fetchSpy.mock.calls.filter(([url]) => String(url).endsWith('/s3/import'))).toHaveLength(1);

      fireEvent.click(screen.getByRole('button', { name: 'Retry Project Reconciliation' }));

      await waitFor(() => expect(props.setError).toHaveBeenLastCalledWith(
        'Project reconciliation succeeded. Completion-unknown S3 files remain unselected; audit project data and explicitly reselect a file only if retrying is safe.',
      ));
      expect(onUploadComplete).toHaveBeenCalledTimes(2);
      expect(onUploadComplete.mock.calls[1][1]).toEqual(expect.objectContaining({
        source: 's3_import',
        retryReconciliation: true,
        requiresAuthoritativeReconciliation: true,
      }));
      expect(screen.getByText(/0 \/ 1 selected/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /load selected s3 files/i })).toBeDisabled();
      fireEvent.click(screen.getByLabelText(/a\.png/i));
      expect(screen.getByRole('button', { name: /load selected s3 files/i })).not.toBeDisabled();
      expect(fetchSpy.mock.calls.filter(([url]) => String(url).endsWith('/s3/import'))).toHaveLength(1);
    });

    test('treats an S3 import HTTP 5xx as completion unknown without retrying', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch')
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            objects: [{ key: 'incoming/a.png', filename: 'a.png', size: 12 }],
          }),
        })
        .mockResolvedValueOnce({
          ok: false,
          status: 500,
          json: async () => ({ detail: 'database response lost' }),
        });
      const { props } = renderUploader();

      fireEvent.change(screen.getByLabelText('S3 URL (Optional)'), {
        target: { value: 's3://source-bucket/incoming' },
      });
      fireEvent.click(screen.getByRole('button', { name: /load files from s3/i }));
      await screen.findByTestId('s3-file-picker');
      fireEvent.click(screen.getByRole('button', { name: /load selected s3 files/i }));

      await waitFor(() => expect(props.setError).toHaveBeenLastCalledWith(
        'S3 load finished with uncertain results: 0 confirmed succeeded, 1 completion unknown, 0 failed out of 1. Project data was refreshed. Confirmed successes and completion-unknown files were removed from the retry selection; completion-unknown files require manual audit and explicit reselection.',
      ));
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(props.onUploadComplete).toHaveBeenCalledTimes(1);
      expect(props.onUploadComplete).toHaveBeenCalledWith(
        [],
        expect.objectContaining({ source: 's3_import', completionUnknown: 1, requiresAuthoritativeReconciliation: true }),
      );
      expect(screen.getByTestId('s3-file-picker')).toBeInTheDocument();
    });

    test('treats an unreadable successful S3 response as completion unknown', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch')
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            objects: [{ key: 'incoming/a.png', filename: 'a.png', size: 12 }],
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => { throw new SyntaxError('invalid JSON'); },
        });
      const { props } = renderUploader();

      fireEvent.change(screen.getByLabelText('S3 URL (Optional)'), {
        target: { value: 's3://source-bucket/incoming' },
      });
      fireEvent.click(screen.getByRole('button', { name: /load files from s3/i }));
      await screen.findByTestId('s3-file-picker');
      fireEvent.click(screen.getByRole('button', { name: /load selected s3 files/i }));

      await waitFor(() => expect(props.setError).toHaveBeenLastCalledWith(
        expect.stringContaining('1 completion unknown'),
      ));
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(props.onUploadComplete).toHaveBeenCalledTimes(1);
      expect(props.onUploadComplete).toHaveBeenCalledWith(
        [],
        expect.objectContaining({ source: 's3_import', completionUnknown: 1, requiresAuthoritativeReconciliation: true }),
      );
    });

    test('treats a key omitted from a successful S3 response as completion unknown and blocks retry when reconciliation fails', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch')
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ objects: [{ key: 'incoming/a.png', filename: 'a.png', size: 12 }] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ imported: [], failed: [] }),
        });
      const onUploadComplete = jest.fn().mockResolvedValue({ reconciled: false });
      const { props } = renderUploader({ onUploadComplete });

      fireEvent.change(screen.getByLabelText('S3 URL (Optional)'), {
        target: { value: 's3://source-bucket/incoming' },
      });
      fireEvent.click(screen.getByRole('button', { name: /load files from s3/i }));
      await screen.findByTestId('s3-file-picker');
      fireEvent.click(screen.getByRole('button', { name: /load selected s3 files/i }));

      await waitFor(() => expect(props.setError).toHaveBeenLastCalledWith(
        'S3 load finished with uncertain results: 0 confirmed succeeded, 1 completion unknown, 0 failed out of 1. Authoritative project reconciliation failed, so S3 retry is blocked until reconciliation succeeds. Confirmed successes and completion-unknown files were removed from the retry selection; completion-unknown files require manual audit and explicit reselection.',
      ));
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(onUploadComplete).toHaveBeenCalledWith(
        [],
        expect.objectContaining({
          source: 's3_import',
          completionUnknown: 1,
          confirmedFailed: 0,
          requiresAuthoritativeReconciliation: true,
        }),
      );
      expect(screen.getByText(/0 \/ 1 selected/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /load selected s3 files/i })).toBeDisabled();
    });

    test('correlates S3 imports with duplicate basenames to distinct selected keys', async () => {
      const objects = [
        { key: 'incoming/left/photo.png', filename: 'photo.png', size: 12 },
        { key: 'incoming/right/photo.png', filename: 'photo.png', size: 13 },
      ];
      const fetchSpy = jest.spyOn(global, 'fetch')
        .mockResolvedValueOnce({ ok: true, json: async () => ({ objects }) })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            imported: [
              {
                id: 'right-image',
                filename: 'photo.png',
                metadata: { source_s3_key: 'incoming/right/photo.png' },
              },
              {
                id: 'left-image',
                filename: 'photo.png',
                metadata: { source_s3_key: 'incoming/left/photo.png' },
              },
            ],
            failed: [],
          }),
        });
      const { props } = renderUploader();

      fireEvent.change(screen.getByLabelText('S3 URL (Optional)'), {
        target: { value: 's3://source-bucket/incoming' },
      });
      fireEvent.click(screen.getByRole('button', { name: /load files from s3/i }));
      expect(await screen.findByText(/2 \/ 2 selected/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /load selected s3 files/i }));

      await waitFor(() => expect(props.onUploadComplete).toHaveBeenCalledTimes(1));
      expect(JSON.parse(fetchSpy.mock.calls[1][1].body).keys).toEqual(objects.map((object) => object.key));
      expect(props.onUploadComplete).toHaveBeenCalledWith([
        expect.objectContaining({ id: 'left-image' }),
        expect.objectContaining({ id: 'right-image' }),
      ], expect.objectContaining({
        source: 's3_import',
        confirmedSucceeded: 2,
        completionUnknown: 0,
      }));
    });

    test('does not infer duplicate-basename S3 success without source-key correlation', async () => {
      const objects = [
        { key: 'incoming/left/photo.png', filename: 'photo.png', size: 12 },
        { key: 'incoming/right/photo.png', filename: 'photo.png', size: 13 },
      ];
      const fetchSpy = jest.spyOn(global, 'fetch')
        .mockResolvedValueOnce({ ok: true, json: async () => ({ objects }) })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            imported: [
              { id: 'uncorrelated-left', filename: 'photo.png' },
              { id: 'uncorrelated-right', filename: 'photo.png' },
            ],
            failed: [],
          }),
        });
      const { props } = renderUploader();

      fireEvent.change(screen.getByLabelText('S3 URL (Optional)'), {
        target: { value: 's3://source-bucket/incoming' },
      });
      fireEvent.click(screen.getByRole('button', { name: /load files from s3/i }));
      await screen.findByText(/2 \/ 2 selected/);
      fireEvent.click(screen.getByRole('button', { name: /load selected s3 files/i }));

      await waitFor(() => expect(props.setError).toHaveBeenLastCalledWith(
        expect.stringContaining('2 completion unknown'),
      ));
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(props.onUploadComplete).toHaveBeenCalledTimes(1);
      expect(props.onUploadComplete).toHaveBeenCalledWith(
        [],
        expect.objectContaining({ source: 's3_import', completionUnknown: 2, requiresAuthoritativeReconciliation: true }),
      );
      expect(screen.getByTestId('s3-file-picker')).toBeInTheDocument();
      expect(screen.getByText(/0 \/ 2 selected/)).toBeInTheDocument();
    });

    test('does not filename-correlate a foreign explicit source key to a duplicate basename', async () => {
      const objects = [
        { key: 'incoming/left/photo.png', filename: 'photo.png', size: 12 },
        { key: 'incoming/right/photo.png', filename: 'photo.png', size: 13 },
      ];
      const fetchSpy = jest.spyOn(global, 'fetch')
        .mockResolvedValueOnce({ ok: true, json: async () => ({ objects }) })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            imported: [
              {
                id: 'left-image',
                filename: 'photo.png',
                metadata: { source_s3_key: objects[0].key },
              },
              {
                id: 'foreign-image',
                filename: 'photo.png',
                metadata: { source_s3_key: 'another-prefix/photo.png' },
              },
            ],
            failed: [],
          }),
        });
      const { props } = renderUploader();

      fireEvent.change(screen.getByLabelText('S3 URL (Optional)'), {
        target: { value: 's3://source-bucket/incoming' },
      });
      fireEvent.click(screen.getByRole('button', { name: /load files from s3/i }));
      await screen.findByText(/2 \/ 2 selected/);
      fireEvent.click(screen.getByRole('button', { name: /load selected s3 files/i }));

      await waitFor(() => expect(props.onUploadComplete).toHaveBeenCalledTimes(1));
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(props.onUploadComplete).toHaveBeenCalledWith(
        [expect.objectContaining({ id: 'left-image' })],
        expect.objectContaining({
          confirmedSucceeded: 1,
          confirmedFailed: 0,
          completionUnknown: 1,
          requiresAuthoritativeReconciliation: true,
        }),
      );
      expect(props.setError).toHaveBeenLastCalledWith(expect.stringContaining('1 completion unknown'));
      expect(screen.getByText(/0 \/ 2 selected/)).toBeInTheDocument();
    });

    test('treats duplicate and conflicting response outcomes as completion unknown', async () => {
      const objects = [
        { key: 'incoming/a.png', filename: 'a.png', size: 12 },
        { key: 'incoming/b.png', filename: 'b.png', size: 13 },
      ];
      jest.spyOn(global, 'fetch')
        .mockResolvedValueOnce({ ok: true, json: async () => ({ objects }) })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            imported: [
              { id: 'a-first', filename: 'a.png', metadata: { source_s3_key: objects[0].key } },
              { id: 'a-duplicate', filename: 'a.png', metadata: { source_s3_key: objects[0].key } },
              { id: 'b-imported', filename: 'b.png', metadata: { source_s3_key: objects[1].key } },
            ],
            failed: [{ key: objects[1].key, error: 'copy was rejected' }],
          }),
        });
      const { props } = renderUploader();

      fireEvent.change(screen.getByLabelText('S3 URL (Optional)'), {
        target: { value: 's3://source-bucket/incoming' },
      });
      fireEvent.click(screen.getByRole('button', { name: /load files from s3/i }));
      await screen.findByText(/2 \/ 2 selected/);
      fireEvent.click(screen.getByRole('button', { name: /load selected s3 files/i }));

      await waitFor(() => expect(props.onUploadComplete).toHaveBeenCalledTimes(1));
      expect(props.onUploadComplete).toHaveBeenCalledWith(
        [],
        expect.objectContaining({
          confirmedSucceeded: 0,
          confirmedFailed: 0,
          completionUnknown: 2,
          requiresAuthoritativeReconciliation: true,
        }),
      );
      expect(props.setError).toHaveBeenLastCalledWith(expect.stringContaining('2 completion unknown'));
      expect(screen.getByText(/0 \/ 2 selected/)).toBeInTheDocument();
    });

    test('bounds and formats a structured S3 import rejection in the failure summary', async () => {
      const longReason = `invalid key ${'x'.repeat(500)}`;
      const importJson = jest.fn().mockResolvedValue({
        detail: [{
          loc: ['body', 'keys', 0],
          msg: longReason,
          type: 'value_error',
        }],
      });
      jest.spyOn(global, 'fetch')
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            objects: [{ key: 'incoming/a.png', filename: 'a.png', size: 12 }],
          }),
        })
        .mockResolvedValueOnce({
          ok: false,
          status: 422,
          statusText: 'Unprocessable Entity',
          json: importJson,
        });
      const { props } = renderUploader();

      fireEvent.change(screen.getByLabelText('S3 URL (Optional)'), {
        target: { value: 's3://source-bucket/incoming' },
      });
      fireEvent.click(screen.getByRole('button', { name: /load files from s3/i }));
      await screen.findByTestId('s3-file-picker');
      fireEvent.click(screen.getByRole('button', { name: /load selected s3 files/i }));

      await waitFor(() => expect(props.onUploadComplete).toHaveBeenCalledTimes(1));
      const finalError = props.setError.mock.calls.at(-1)[0];
      expect(finalError).toContain('S3 load complete: 0 succeeded, 1 failed out of 1.');
      expect(finalError).toContain('First confirmed failure: body.keys.0: invalid key');
      expect(finalError).toContain('...');
      expect(finalError).not.toContain('[object Object]');
      expect(finalError.length).toBeLessThan(450);
      expect(importJson).toHaveBeenCalledTimes(1);
      expect(props.onUploadComplete).toHaveBeenCalledWith(
        [],
        expect.objectContaining({
          confirmedFailed: 1,
          completionUnknown: 0,
          requiresAuthoritativeReconciliation: false,
        }),
      );
    });

    test('accumulates confirmed successes and preserves unattempted definite failures across retries', async () => {
      const objects = [
        { key: 'incoming/a.png', filename: 'a.png', size: 12 },
        { key: 'incoming/b.png', filename: 'b.png', size: 13 },
        { key: 'incoming/c.png', filename: 'c.png', size: 14 },
      ];
      const importBodies = [];
      let importAttempt = 0;
      jest.spyOn(global, 'fetch').mockImplementation(async (url, options) => {
        if (String(url).endsWith('/s3/list')) {
          return { ok: true, json: async () => ({ objects }) };
        }
        if (String(url).endsWith('/s3/import')) {
          const body = JSON.parse(options.body);
          importBodies.push(body);
          importAttempt += 1;
          if (importAttempt === 1) {
            return {
              ok: true,
              json: async () => ({
                imported: [{
                  id: 'image-a',
                  filename: 'a.png',
                  metadata: { source_s3_key: objects[0].key },
                }],
                failed: [
                  { key: objects[1].key, error: 'retry b' },
                  { key: objects[2].key, error: 'retry c' },
                ],
              }),
            };
          }
          return {
            ok: true,
            json: async () => ({
              imported: [{
                id: 'image-b',
                filename: 'b.png',
                metadata: { source_s3_key: objects[1].key },
              }],
              failed: [],
            }),
          };
        }
        throw new Error(`Unexpected request: ${url}`);
      });
      const { props } = renderUploader();

      fireEvent.change(screen.getByLabelText('S3 URL (Optional)'), {
        target: { value: 's3://source-bucket/incoming' },
      });
      fireEvent.click(screen.getByRole('button', { name: /load files from s3/i }));
      await screen.findByText(/3 \/ 3 selected/);
      fireEvent.click(screen.getByRole('button', { name: /load selected s3 files/i }));

      await waitFor(() => expect(props.onUploadComplete).toHaveBeenCalledTimes(1));
      expect(screen.getByText(/2 \/ 3 selected/)).toBeInTheDocument();
      expect(screen.getByLabelText(/a\.png/i)).toBeDisabled();
      expect(screen.getByLabelText(/b\.png/i)).not.toBeDisabled();
      expect(screen.getByLabelText(/c\.png/i)).not.toBeDisabled();

      fireEvent.click(screen.getByLabelText(/c\.png/i));
      expect(screen.getByText(/1 \/ 3 selected/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /load selected s3 files/i }));

      await waitFor(() => expect(props.onUploadComplete).toHaveBeenCalledTimes(2));
      expect(importBodies.map((body) => body.keys)).toEqual([
        objects.map((object) => object.key),
        [objects[1].key],
      ]);
      expect(screen.getByTestId('s3-file-picker')).toBeInTheDocument();
      expect(screen.getByText(/0 \/ 3 selected/)).toBeInTheDocument();
      expect(screen.getByLabelText(/a\.png/i)).toBeDisabled();
      expect(screen.getByLabelText(/b\.png/i)).toBeDisabled();
      expect(screen.getByLabelText(/c\.png/i)).not.toBeDisabled();

      fireEvent.click(screen.getByRole('button', { name: 'Select Retryable Failures' }));
      expect(screen.getByText(/1 \/ 3 selected/)).toBeInTheDocument();
      expect(screen.getByLabelText(/a\.png/i)).not.toBeChecked();
      expect(screen.getByLabelText(/b\.png/i)).not.toBeChecked();
      expect(screen.getByLabelText(/c\.png/i)).toBeChecked();
    });

    test('keeps S3 hierarchy imports unassigned until Images to Parts assignment', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch')
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            objects: [{
              key: `incoming/${singleS3HierarchyFilename}`,
              filename: singleS3HierarchyFilename,
              size: 12,
            }],
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            imported: [{ id: 'img-front', filename: singleS3HierarchyFilename }],
            failed: [],
          }),
        });
      const { props } = renderUploader();

      await loadSingleS3HierarchyFile();

      await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
      expect(JSON.parse(fetchSpy.mock.calls[1][1].body).per_file_metadata).toEqual({
        [`incoming/${singleS3HierarchyFilename}`]: {
          design_number: 'D1001',
          lot_number: 'LOT01',
          set_number: 'SET01',
          serial_number: 'SN0001',
          side: 'front',
          modality: 'visual',
          overlay: false,
        },
      });
      expect(fetchSpy.mock.calls.some(([url]) => String(url).endsWith('/ingest'))).toBe(false);
      expect(props.onUploadComplete).toHaveBeenCalledWith(
        [{ id: 'img-front', filename: singleS3HierarchyFilename }],
        expect.objectContaining({
          source: 's3_import',
          confirmedSucceeded: 1,
          partsMayHaveChanged: false,
        }),
      );
    });

    test('imports 2,000 returned S3 objects in bounded chunks with stable partial results', async () => {
      const objects = Array.from({ length: 2000 }, (_, index) => ({
        key: `incoming/D1001_LOT01_SET01_SN${String(index).padStart(4, '0')}_front_visual_false.jpg`,
        filename: `D1001_LOT01_SET01_SN${String(index).padStart(4, '0')}_front_visual_false.jpg`,
        size: 1,
      }));
      const importBodies = [];
      const ingestBodies = [];
      let activeImports = 0;
      let maximumActiveImports = 0;
      const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async (url, options) => {
        if (String(url).endsWith('/s3/list')) {
          return {
            ok: true,
            json: async () => ({ objects, truncated: true }),
          };
        }
        if (String(url).endsWith('/s3/import')) {
          const body = JSON.parse(options.body);
          importBodies.push(body);
          activeImports += 1;
          maximumActiveImports = Math.max(maximumActiveImports, activeImports);
          await Promise.resolve();
          activeImports -= 1;
          const failedKey = objects[1137].key;
          return {
            ok: true,
            json: async () => ({
              imported: body.keys
                .filter((key) => key !== failedKey)
                .reverse()
                .map((key) => ({
                  id: `id-${key}`,
                  filename: key.split('/').pop(),
                  metadata: { source_s3_key: key },
                })),
              failed: body.keys.includes(failedKey)
                ? [{ key: failedKey, error: 'unreadable object' }]
                : [],
            }),
          };
        }
        if (String(url).endsWith('/ingest')) {
          ingestBodies.push(JSON.parse(options.body));
          return {
            ok: true,
            json: async () => ({ counters: { parts_created: 1999 } }),
          };
        }
        throw new Error(`Unexpected request: ${url}`);
      });
      const { props } = renderUploader();

      fireEvent.change(screen.getByLabelText('S3 URL (Optional)'), {
        target: { value: 's3://source-bucket/incoming' },
      });
      fireEvent.click(screen.getByRole('button', { name: /load files from s3/i }));

      expect(await screen.findByText(/2000 \/ 2000 selected/)).toBeInTheDocument();
      const picker = screen.getByTestId('s3-file-picker');
      expect(within(picker).getAllByTestId('s3-object-row')).toHaveLength(100);
      expect(within(picker).getAllByRole('checkbox')).toHaveLength(100);
      expect(screen.getByTestId('s3-pagination-status')).toHaveTextContent('Page 1 of 20 · Showing 1-100 of 2000 objects');
      expect(screen.getByText(/listing was truncated/)).toBeInTheDocument();

      const firstKeyCheckbox = within(picker).getAllByRole('checkbox')[0];
      fireEvent.click(firstKeyCheckbox);
      expect(screen.getByText(/1999 \/ 2000 selected/)).toBeInTheDocument();
      fireEvent.click(within(picker).getByRole('button', { name: 'Next' }));
      expect(screen.getByTestId('s3-pagination-status')).toHaveTextContent('Page 2 of 20 · Showing 101-200 of 2000 objects');
      expect(within(picker).getAllByTestId('s3-object-row')).toHaveLength(100);
      expect(within(picker).getAllByRole('checkbox')[0]).toBeChecked();
      fireEvent.click(within(picker).getByRole('button', { name: 'Previous' }));
      expect(screen.getByTestId('s3-pagination-status')).toHaveTextContent('Page 1 of 20 · Showing 1-100 of 2000 objects');
      expect(within(picker).getAllByRole('checkbox')[0]).not.toBeChecked();
      fireEvent.click(within(picker).getAllByRole('checkbox')[0]);
      expect(screen.getByText(/2000 \/ 2000 selected/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /load selected s3 files/i }));

      await waitFor(() => expect(props.onUploadComplete).toHaveBeenCalledTimes(1));
      expect(importBodies).toHaveLength(20);
      expect(importBodies.map((body) => body.keys.length)).toEqual(Array(20).fill(100));
      expect(maximumActiveImports).toBe(2);
      expect(props.onUploadComplete.mock.calls[0][0]).toHaveLength(1999);
      expect(props.onUploadComplete.mock.calls[0][0][0].metadata.source_s3_key).toBe(objects[0].key);
      expect(props.onUploadComplete.mock.calls[0][0].at(-1).metadata.source_s3_key).toBe(objects[1999].key);
      // Image projects never create parts on import.
      expect(ingestBodies).toHaveLength(0);
      expect(props.setError).toHaveBeenLastCalledWith(
        'S3 load complete: 1999 succeeded, 1 failed out of 2000. First confirmed failure: unreadable object.',
      );
      expect(screen.getByText(/1 \/ 2000 selected/)).toBeInTheDocument();
      expect(screen.getByTestId('s3-pagination-status')).toHaveTextContent(
        'Page 12 of 20 · Showing 1101-1200 of 2000 objects',
      );
      const retryPageCheckboxes = within(picker).getAllByRole('checkbox');
      const confirmedCheckbox = retryPageCheckboxes[0];
      const failureCheckbox = retryPageCheckboxes[37];
      expect(confirmedCheckbox).toBeDisabled();
      expect(confirmedCheckbox).not.toBeChecked();
      expect(failureCheckbox).not.toBeDisabled();
      expect(failureCheckbox).toBeChecked();

      fireEvent.click(within(picker).getByRole('button', { name: 'Clear Retryable Failures' }));
      expect(screen.getByText(/0 \/ 2000 selected/)).toBeInTheDocument();
      expect(failureCheckbox).not.toBeChecked();
      fireEvent.click(confirmedCheckbox);
      expect(confirmedCheckbox).not.toBeChecked();

      fireEvent.click(within(picker).getByRole('button', { name: 'Select Retryable Failures' }));
      expect(screen.getByText(/1 \/ 2000 selected/)).toBeInTheDocument();
      expect(failureCheckbox).toBeChecked();
      expect(confirmedCheckbox).not.toBeChecked();
      expect(fetchSpy).toHaveBeenCalledTimes(21);
    });

    test('globally selects a partial final S3 page, sends a final one-key chunk, and resets on reload', async () => {
      const firstListing = Array.from({ length: 2001 }, (_, index) => ({
        key: `incoming/object-${index}.png`,
        filename: `object-${index}.png`,
        size: 1,
      }));
      const secondListing = Array.from({ length: 2 }, (_, index) => ({
        key: `replacement/object-${index}.png`,
        filename: `replacement-${index}.png`,
        size: 1,
      }));
      const importBodies = [];
      let listingRequestCount = 0;
      jest.spyOn(global, 'fetch').mockImplementation(async (url, options) => {
        if (String(url).endsWith('/s3/list')) {
          const objects = listingRequestCount === 0 ? firstListing : secondListing;
          listingRequestCount += 1;
          return { ok: true, json: async () => ({ objects }) };
        }
        if (String(url).endsWith('/s3/import')) {
          const body = JSON.parse(options.body);
          importBodies.push(body);
          return {
            ok: true,
            json: async () => ({
              imported: body.keys.map((key) => ({
                id: `id-${key}`,
                filename: key.split('/').pop(),
                metadata: { source_s3_key: key },
              })),
              failed: [],
            }),
          };
        }
        throw new Error(`Unexpected request: ${url}`);
      });
      const { rerender, props } = renderUploader();

      fireEvent.change(screen.getByLabelText('S3 URL (Optional)'), {
        target: { value: 's3://source-bucket/first' },
      });
      fireEvent.click(screen.getByRole('button', { name: /load files from s3/i }));
      const picker = await screen.findByTestId('s3-file-picker');

      for (let page = 1; page < 21; page += 1) {
        fireEvent.click(within(picker).getByRole('button', { name: 'Next' }));
      }
      expect(screen.getByTestId('s3-pagination-status')).toHaveTextContent('Page 21 of 21 · Showing 2001-2001 of 2001 objects');
      expect(within(picker).getAllByTestId('s3-object-row')).toHaveLength(1);
      expect(within(picker).getByRole('button', { name: 'Next' })).toBeDisabled();
      expect(within(picker).getByRole('checkbox')).toBeChecked();

      fireEvent.click(within(picker).getByRole('button', { name: 'Clear Selection' }));
      expect(screen.getByText(/0 \/ 2001 selected/)).toBeInTheDocument();
      expect(within(picker).getByRole('checkbox')).not.toBeChecked();
      fireEvent.click(within(picker).getByRole('button', { name: 'Select All' }));
      expect(screen.getByText(/2001 \/ 2001 selected/)).toBeInTheDocument();
      expect(within(picker).getByRole('checkbox')).toBeChecked();
      fireEvent.click(within(picker).getByRole('button', { name: /load selected s3 files/i }));

      await waitFor(() => expect(props.onUploadComplete).toHaveBeenCalledTimes(1));
      expect(importBodies).toHaveLength(21);
      expect(importBodies.filter((body) => body.keys.length === 100)).toHaveLength(20);
      expect(importBodies.filter((body) => body.keys.length === 1)).toEqual([
        expect.objectContaining({ keys: [firstListing[2000].key] }),
      ]);
      expect(props.onUploadComplete.mock.calls[0][0]).toHaveLength(2001);
      expect(screen.queryByTestId('s3-file-picker')).not.toBeInTheDocument();

      fireEvent.change(screen.getByLabelText('S3 URL (Optional)'), {
        target: { value: 's3://source-bucket/replacement' },
      });
      fireEvent.click(screen.getByRole('button', { name: /load files from s3/i }));
      expect(await screen.findByText(/2 \/ 2 selected/)).toBeInTheDocument();
      expect(screen.getByTestId('s3-pagination-status')).toHaveTextContent('Page 1 of 1 · Showing 1-2 of 2 objects');
      expect(within(screen.getByTestId('s3-file-picker')).getAllByTestId('s3-object-row')).toHaveLength(2);

      rerender(<ImageUploader {...props} projectId="proj-2" />);
      expect(screen.queryByTestId('s3-file-picker')).not.toBeInTheDocument();
    });
  });

  describe('Load Test Data', () => {
    const manifestOf = (count, size = 100) => ({
      dataset: 'VISTA_default_dataset',
      total: count,
      total_bytes: count * size,
      files: Array.from({ length: count }, (_, index) => ({ path: `optical_AB/f${index}.jpg`, size })),
    });

    // Routes fetches by URL: manifest -> manifestBody, load-test-data -> batch().
    function mockTestDataFetch({ manifest = manifestOf(3), batch } = {}) {
      return jest.spyOn(global, 'fetch').mockImplementation(async (url, init = {}) => {
        if (String(url).startsWith('/api/test-data/manifest')) {
          return { ok: true, status: 200, json: async () => manifest };
        }
        if (String(url).includes('/load-test-data')) {
          const params = new URLSearchParams(String(url).split('?')[1] || '');
          return batch(Number(params.get('offset')), Number(params.get('limit')), init);
        }
        return { ok: true, status: 200, json: async () => ({}) };
      });
    }

    const okBatch = (manifest, createdFor = (n) => n) => async (offset, limit) => {
      const received = Math.max(0, Math.min(limit, manifest.total - offset));
      const next = offset + received < manifest.total ? offset + received : null;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          total: manifest.total,
          offset,
          next_offset: next,
          images_received: received,
          images_created: createdFor(received, offset),
          bytes_received: received * 100,
          ingest: { counters: { parts_created: 0 } },
        }),
      };
    };

    test('loads the dataset in manifest batches and reports totals once', async () => {
      const manifest = manifestOf(120);
      const fetchSpy = mockTestDataFetch({ manifest, batch: okBatch(manifest) });
      const { props } = renderUploader();

      fireEvent.click(screen.getByRole('button', { name: /^load test data$/i }));
      expect(screen.getByRole('button', { name: /loading test data/i })).toBeDisabled();

      expect(await screen.findByTestId('load-test-data-result')).toHaveTextContent('Loaded 120 new test images.');
      expect(screen.getByTestId('load-test-data-result')).not.toHaveTextContent('parts');
      const loadCalls = fetchSpy.mock.calls.filter(([url]) => String(url).includes('/load-test-data'));
      expect(loadCalls.map(([url]) => url)).toEqual([
        '/api/projects/proj-1/load-test-data?offset=0&limit=50',
        '/api/projects/proj-1/load-test-data?offset=50&limit=50',
        '/api/projects/proj-1/load-test-data?offset=100&limit=50',
      ]);
      loadCalls.forEach(([, init]) => {
        expect(init).toEqual(expect.objectContaining({ method: 'POST', signal: expect.any(AbortSignal) }));
      });
      expect(props.onUploadComplete).toHaveBeenCalledTimes(1);
      expect(props.onUploadComplete).toHaveBeenCalledWith(
        expect.objectContaining({ total: 120, images_received: 120, images_created: 120 }),
        expect.objectContaining({
          source: 'test_data',
          total: 120,
          confirmedSucceeded: 120,
          cancelled: false,
          partsMayHaveChanged: false,
        }),
      );
      expect(props.setError).toHaveBeenCalledWith(null);
      await waitFor(() => expect(screen.queryByRole('progressbar', { name: /image upload data progress/i })).not.toBeInTheDocument());
    });

    test('shows the shared upload progress bar while batches load', async () => {
      const manifest = manifestOf(100);
      let releaseSecond;
      const batch = okBatch(manifest);
      mockTestDataFetch({
        manifest,
        batch: async (offset, limit, init) => {
          if (offset === 50) await new Promise((resolve) => { releaseSecond = resolve; });
          return batch(offset, limit, init);
        },
      });
      renderUploader();

      fireEvent.click(screen.getByRole('button', { name: /^load test data$/i }));
      const bar = await screen.findByRole('progressbar', { name: /image upload data progress/i });
      await waitFor(() => expect(bar).toHaveAttribute('aria-valuenow', '50'));
      expect(screen.getByText(/4\.88 KB \/ 9\.77 KB uploaded/)).toBeInTheDocument();

      await waitFor(() => expect(releaseSecond).toEqual(expect.any(Function)));
      releaseSecond();
      expect(await screen.findByTestId('load-test-data-result')).toHaveTextContent('Loaded 100 new test images.');
    });

    test('reports images already in the project on a repeat load', async () => {
      const manifest = manifestOf(4);
      mockTestDataFetch({ manifest, batch: okBatch(manifest, () => 0) });
      renderUploader();

      fireEvent.click(screen.getByRole('button', { name: /^load test data$/i }));

      expect(await screen.findByTestId('load-test-data-result')).toHaveTextContent(
        'Loaded 0 new test images (4 already in the project).',
      );
    });

    test('keeps loading state until test data refresh completes', async () => {
      const manifest = manifestOf(3);
      mockTestDataFetch({ manifest, batch: okBatch(manifest) });
      let resolveRefresh;
      const onUploadComplete = jest.fn(() => new Promise((resolve) => {
        resolveRefresh = resolve;
      }));

      renderUploader({ onUploadComplete });
      fireEvent.click(screen.getByRole('button', { name: /^load test data$/i }));

      await waitFor(() => expect(onUploadComplete).toHaveBeenCalledWith(
        expect.objectContaining({ images_created: 3 }),
        expect.objectContaining({ source: 'test_data', confirmedSucceeded: 3 }),
      ));
      expect(screen.getByRole('button', { name: /loading test data/i })).toBeDisabled();

      resolveRefresh();

      await waitFor(() => expect(screen.getByRole('button', { name: /^load test data$/i })).not.toBeDisabled());
    });

    test('Cancel stops between batches and keeps finished batches', async () => {
      const manifest = manifestOf(150);
      const batch = okBatch(manifest);
      mockTestDataFetch({
        manifest,
        batch: (offset, limit, init) => {
          if (offset === 0) return batch(offset, limit, init);
          return new Promise((resolve, reject) => {
            init.signal.addEventListener('abort', () => {
              const error = new Error('aborted');
              error.name = 'AbortError';
              reject(error);
            });
          });
        },
      });
      const { props } = renderUploader();

      fireEvent.click(screen.getByRole('button', { name: /^load test data$/i }));
      const bar = await screen.findByRole('progressbar', { name: /image upload data progress/i });
      await waitFor(() => expect(bar).toHaveAttribute('aria-valuenow', '33'));
      fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }));

      await waitFor(() => expect(props.setError).toHaveBeenCalledWith(
        expect.stringMatching(/Test data load cancelled: 50 of 150 images loaded \(50 new\)/),
      ));
      expect(props.onUploadComplete).toHaveBeenCalledWith(
        expect.objectContaining({ images_received: 50 }),
        expect.objectContaining({ cancelled: true, requiresAuthoritativeReconciliation: true, notStarted: 100 }),
      );
      expect(screen.queryByTestId('load-test-data-result')).not.toBeInTheDocument();
      await waitFor(() => expect(screen.getByRole('button', { name: /^load test data$/i })).not.toBeDisabled());
      expect(screen.queryByRole('progressbar', { name: /image upload data progress/i })).not.toBeInTheDocument();
    });

    test('surfaces backend detail when the manifest is missing', async () => {
      jest.spyOn(global, 'fetch').mockResolvedValue({
        ok: false,
        status: 404,
        json: async () => ({ detail: 'Image test data not found' }),
      });

      const { props } = renderUploader();
      fireEvent.click(screen.getByRole('button', { name: /^load test data$/i }));

      await waitFor(() => {
        expect(props.setError).toHaveBeenCalledWith('Failed to load test data. Image test data not found');
      });
      expect(props.onUploadComplete).not.toHaveBeenCalled();
    });

    test('reports partial progress when a later batch fails', async () => {
      const manifest = manifestOf(80);
      const batch = okBatch(manifest);
      mockTestDataFetch({
        manifest,
        batch: async (offset, limit, init) => (offset === 0
          ? batch(offset, limit, init)
          : { ok: false, status: 500, json: async () => ({ detail: 'Failed to upload test data image' }) }),
      });
      const { props } = renderUploader();

      fireEvent.click(screen.getByRole('button', { name: /^load test data$/i }));

      await waitFor(() => expect(props.setError).toHaveBeenCalledWith(
        'Failed to load test data. Failed to upload test data image 50 of 80 images were loaded; click Load Test Data again to finish.',
      ));
      expect(props.onUploadComplete).toHaveBeenCalledWith(
        expect.objectContaining({ images_received: 50 }),
        expect.objectContaining({ requiresAuthoritativeReconciliation: true }),
      );
      expect(screen.queryByTestId('load-test-data-result')).not.toBeInTheDocument();
    });

    test('explains deleted test images that were not re-created', async () => {
      const manifest = manifestOf(5);
      mockTestDataFetch({
        manifest,
        batch: async (offset) => ({
          ok: true,
          status: 200,
          json: async () => ({
            offset, next_offset: null, images_received: 5, images_created: 1, images_deleted_skipped: 2, images_purged_skipped: 1, bytes_received: 400,
          }),
        }),
      });
      renderUploader();

      fireEvent.click(screen.getByRole('button', { name: /^load test data$/i }));

      expect(await screen.findByTestId('load-test-data-result')).toHaveTextContent(
        'Loaded 1 new test images (1 already in the project). 2 deleted test images were not re-created; restore them from Recently Deleted. 1 permanently deleted test images were not re-created.',
      );
    });

    test('unmounting mid-load stops batching and still requests a refresh', async () => {
      const manifest = manifestOf(150);
      const batch = okBatch(manifest);
      let releaseSecond;
      const fetchSpy = mockTestDataFetch({
        manifest,
        batch: async (offset, limit, init) => {
          if (offset === 50) await new Promise((resolve) => { releaseSecond = resolve; });
          return batch(offset, limit, init);
        },
      });
      const { props, unmount } = renderUploader();

      fireEvent.click(screen.getByRole('button', { name: /^load test data$/i }));
      await waitFor(() => expect(releaseSecond).toEqual(expect.any(Function)));
      unmount();
      releaseSecond();

      await waitFor(() => expect(props.onUploadComplete).toHaveBeenCalledWith(
        expect.objectContaining({ images_received: 100 }),
        expect.objectContaining({ cancelled: true, requiresAuthoritativeReconciliation: true }),
      ));
      expect(fetchSpy.mock.calls.filter(([url]) => String(url).includes('/load-test-data'))).toHaveLength(2);
    });

    test('stops when the server reports a non-advancing next_offset', async () => {
      const manifest = manifestOf(100);
      const fetchSpy = mockTestDataFetch({
        manifest,
        batch: async (offset) => ({
          ok: true,
          status: 200,
          json: async () => ({ offset, next_offset: 0, images_received: 50, images_created: 50, bytes_received: 5000 }),
        }),
      });
      renderUploader();

      fireEvent.click(screen.getByRole('button', { name: /^load test data$/i }));

      await screen.findByTestId('load-test-data-result');
      expect(fetchSpy.mock.calls.filter(([url]) => String(url).includes('/load-test-data'))).toHaveLength(1);
    });
  });

  describe('Download Test Data', () => {
    let createObjectURL;
    let revokeObjectURL;
    let clickSpy;

    beforeEach(() => {
      createObjectURL = jest.fn(() => 'blob:dataset');
      revokeObjectURL = jest.fn();
      window.URL.createObjectURL = createObjectURL;
      window.URL.revokeObjectURL = revokeObjectURL;
      clickSpy = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    });

    afterEach(() => {
      clickSpy.mockRestore();
    });

    test('downloads the dataset zip with the server filename', async () => {
      const blob = new Blob(['PK'], { type: 'application/zip' });
      const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: (name) => (name.toLowerCase() === 'content-disposition'
          ? 'attachment; filename="VISTA_default_dataset.zip"'
          : '') },
        blob: async () => blob,
      });
      let downloadName;
      clickSpy.mockImplementation(function captureClick() { downloadName = this.download; });
      renderUploader();

      const button = screen.getByRole('button', { name: /download test data \(\.zip\)/i });
      fireEvent.click(button);
      expect(screen.getByRole('button', { name: /downloading test data/i })).toBeDisabled();

      await waitFor(() => expect(clickSpy).toHaveBeenCalledTimes(1));
      expect(fetchSpy.mock.calls[0][0]).toBe('/api/test-data/download');
      expect(createObjectURL).toHaveBeenCalledWith(blob);
      expect(downloadName).toBe('VISTA_default_dataset.zip');
      await waitFor(() => expect(screen.getByRole('button', { name: /download test data \(\.zip\)/i })).not.toBeDisabled());
    });

    test('shows an error when the download fails', async () => {
      jest.spyOn(global, 'fetch').mockResolvedValue({
        ok: false,
        status: 404,
        headers: { get: () => '' },
        json: async () => ({ detail: 'Image test data not found' }),
      });
      renderUploader();

      fireEvent.click(screen.getByRole('button', { name: /download test data \(\.zip\)/i }));

      expect(await screen.findByTestId('download-test-data-error')).toHaveTextContent(
        'Failed to download test data. Image test data not found',
      );
      expect(clickSpy).not.toHaveBeenCalled();
    });

    test('a double click starts only one download', async () => {
      let resolveDownload;
      const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(() => new Promise((resolve) => {
        resolveDownload = resolve;
      }));
      renderUploader();

      const button = screen.getByRole('button', { name: /download test data \(\.zip\)/i });
      fireEvent.click(button);
      fireEvent.click(button);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      resolveDownload({ ok: true, status: 200, headers: { get: () => '' }, blob: async () => new Blob(['PK']) });
      await waitFor(() => expect(clickSpy).toHaveBeenCalledTimes(1));
    });

    test('download does not take the upload lock', async () => {
      let resolveDownload;
      jest.spyOn(global, 'fetch').mockImplementation(() => new Promise((resolve) => {
        resolveDownload = resolve;
      }));
      renderUploader();

      fireEvent.click(screen.getByRole('button', { name: /download test data \(\.zip\)/i }));
      expect(screen.getByRole('button', { name: /^load test data$/i })).not.toBeDisabled();
      expect(screen.getByRole('button', { name: /upload images/i })).not.toBeDisabled();

      resolveDownload({ ok: true, status: 200, headers: { get: () => '' }, blob: async () => new Blob(['PK']) });
      await waitFor(() => expect(clickSpy).toHaveBeenCalled());
    });
  });

  describe('Project-level metadata loading', () => {
    test('loads a selected metadata file without uploading images', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => ({ key: 'saved' }),
      });
      const onProjectMetadataLoaded = jest.fn();
      renderUploader({ onProjectMetadataLoaded });

      const metadataInput = screen.getByLabelText(/metadata file/i);
      const metadataFile = new File([JSON.stringify({ operator: 'qa', lot: 42 })], 'project.json', {
        type: 'application/json',
      });
      Object.defineProperty(metadataInput, 'files', { value: [metadataFile], configurable: true });
      fireEvent.change(metadataInput);

      expect(await screen.findByText(/parsed project\.json/i)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /load metadata/i }));

      await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
      expect(fetchSpy.mock.calls[0][0]).toBe('/api/projects/proj-1/metadata');
      expect(fetchSpy.mock.calls[0][1].method).toBe('POST');
      const payload = JSON.parse(fetchSpy.mock.calls[0][1].body);
      expect(payload.key).toMatch(/^associated_upload_metadata:project\.json:/);
      expect(payload.value.metadata).toEqual({ operator: 'qa', lot: 42 });
      expect(await screen.findByText(/Loaded project\.json as project metadata/i)).toBeInTheDocument();
      expect(onProjectMetadataLoaded).toHaveBeenCalledWith(expect.objectContaining({
        filename: 'project.json',
        reference_type: 'project_metadata',
      }));
    });
  });

  describe('Upload with manual metadata only', () => {
    test('sends manual JSON metadata in FormData', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
        ok: true,
        status: 201,
        json: async () => batchPayload([{ id: 'img-1' }]),
      });

      const { props } = renderUploader();
      selectFiles([makeFile('photo.png')]);

      fireEvent.change(screen.getByLabelText('Metadata (Optional JSON)'), {
        target: { value: '{"source": "manual"}' },
      });

      fireEvent.click(screen.getByRole('button', { name: /upload images/i }));

      await waitForSuccessfulUpload(props);

      const body = fetchSpy.mock.calls[0][1].body;
      expect((await batchManifest(body))[0].metadata).toEqual({ source: 'manual' });
    });
  });

  describe('Upload with extracted metadata', () => {
    test('sends extracted metadata from filename in FormData', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
        ok: true,
        status: 201,
        json: async () => batchPayload([{ id: 'img-1' }]),
      });

      const { props } = renderUploader();
      const files = [makeFile('lot1_SN001.png')];
      selectFiles(files);

      setDelimiterKeys('_', ['lot', 'serial']);
      expect(screen.queryByLabelText('Use as Group Identifier (Optional)')).not.toBeInTheDocument();

      // Wait for the config to settle (isValid=true, preview matches).
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /upload images/i })).not.toBeDisabled();
      });

      fireEvent.click(screen.getByRole('button', { name: /upload images/i }));

      await waitForSuccessfulUpload(props);

      const body = fetchSpy.mock.calls[0][1].body;
      const [entry] = await batchManifest(body);
      expect(entry).toEqual(expect.objectContaining({
        metadata: {
          lot: 'lot1',
          serial: 'SN001',
        },
      }));
      expect(entry).not.toHaveProperty('group_identifier');
    });

    test('keeps hierarchy uploads unassigned until Images to Parts assignment', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => batchPayload([{ id: 'img-front', filename: 'D1001_LOT01_SET01_SN0001_front_visual_false.jpg' }]),
      });

      const { props } = renderUploader();
      selectFiles([makeFile('D1001_LOT01_SET01_SN0001_front_visual_false.jpg')]);

      setDelimiterKeys('_', HIERARCHY_KEYS);
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /upload images/i })).not.toBeDisabled();
      });
      expect(screen.queryByLabelText('Use as Group Identifier (Optional)')).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /upload images/i }));

      await waitForSuccessfulUpload(props);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect((await batchManifest(fetchSpy.mock.calls[0][1].body))[0].metadata).toEqual({
        design_number: 'D1001',
        lot_number: 'LOT01',
        set_number: 'SET01',
        serial_number: 'SN0001',
        side: 'front',
        modality: 'visual',
        overlay: false,
      });
      expect(fetchSpy.mock.calls.some(([url]) => String(url).endsWith('/ingest'))).toBe(false);
      expect(props.onUploadComplete).toHaveBeenCalledWith([
        { id: 'img-front', filename: 'D1001_LOT01_SET01_SN0001_front_visual_false.jpg' },
      ], expect.objectContaining({
        source: 'local_upload',
        confirmedSucceeded: 1,
        partsMayHaveChanged: false,
      }));
    });

  });

  describe('Metadata merge precedence', () => {
    test('manual metadata overrides extracted metadata on key collision', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
        ok: true,
        status: 201,
        json: async () => batchPayload([{ id: 'img-1' }]),
      });

      const { props } = renderUploader();
      const files = [makeFile('lot1_SN001.png')];
      selectFiles(files);

      // Set up extractor: keys "lot" and "serial".
      setDelimiterKeys('_', ['lot', 'serial']);

      // Manual metadata with an overlapping "lot" key and extra "source" key.
      fireEvent.change(screen.getByLabelText('Metadata (Optional JSON)'), {
        target: { value: '{"lot": "OVERRIDE", "source": "manual"}' },
      });

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /upload images/i })).not.toBeDisabled();
      });

      fireEvent.click(screen.getByRole('button', { name: /upload images/i }));

      await waitForSuccessfulUpload(props);

      const body = fetchSpy.mock.calls[0][1].body;
      const metadata = (await batchManifest(body))[0].metadata;
      expect(metadata).toEqual({
        lot: 'OVERRIDE',
        serial: 'SN001',
        source: 'manual',
      });
    });
  });

  describe('Validation errors', () => {
    test('sets error when submitting with no files', () => {
      const { props } = renderUploader();
      fireEvent.click(screen.getByRole('button', { name: /upload images/i }));
      expect(props.setError).toHaveBeenCalledWith(
        'Please select at least one file to upload.'
      );
    });

    test('sets error when submitting with invalid manual JSON', () => {
      const { props } = renderUploader();
      selectFiles([makeFile('photo.png')]);

      fireEvent.change(screen.getByLabelText('Metadata (Optional JSON)'), {
        target: { value: 'not valid json' },
      });

      fireEvent.click(screen.getByRole('button', { name: /upload images/i }));
      expect(props.setError).toHaveBeenCalledWith('Invalid JSON format for metadata.');
    });
  });

  describe('Upload failure handling', () => {
    test('treats an item omitted from a successful batch response as completion unknown', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
        ok: true,
        status: 201,
        json: async () => ({ uploaded: [], failed: [] }),
      });
      const { props } = renderUploader();
      selectFiles([makeFile('omitted.png')]);

      fireEvent.click(screen.getByRole('button', { name: /upload images/i }));

      await waitFor(() => expect(props.setError).toHaveBeenCalledWith(
        'Upload finished with uncertain results: 0 confirmed succeeded, 1 completion unknown, 0 failed out of 1. Project data was refreshed. Completion-unknown files were removed from the retry selection; audit project data and explicitly reselect them only if retrying is safe.',
      ));
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(props.onUploadComplete).toHaveBeenCalledWith(
        [],
        expect.objectContaining({
          source: 'local_upload',
          completionUnknown: 1,
          confirmedFailed: 0,
          requiresAuthoritativeReconciliation: true,
        }),
      );
      expect(screen.getByText('No files selected')).toBeInTheDocument();
    });

    test('reports a batch network rejection as completion unknown and refreshes once', async () => {
      jest.spyOn(global, 'fetch').mockRejectedValue(new Error('Network error'));
      jest.spyOn(console, 'error').mockImplementation(() => {});

      const { props } = renderUploader();
      selectFiles([makeFile('photo.png')]);

      fireEvent.click(screen.getByRole('button', { name: /upload images/i }));

      await waitFor(() => {
        expect(props.setError).toHaveBeenCalledWith(
          'Upload finished with uncertain results: 0 confirmed succeeded, 1 completion unknown, 0 failed out of 1. Project data was refreshed. Completion-unknown files were removed from the retry selection; audit project data and explicitly reselect them only if retrying is safe.'
        );
      });
      expect(props.onUploadComplete).toHaveBeenCalledTimes(1);
      expect(props.onUploadComplete).toHaveBeenCalledWith(
        [],
        expect.objectContaining({ source: 'local_upload', completionUnknown: 1, requiresAuthoritativeReconciliation: true }),
      );
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    test('reports a legacy network rejection as completion unknown and refreshes once', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('Network error'));
      const { props } = renderUploader();
      const file = makeFile('large-volume.npy');
      Object.defineProperty(file, 'size', { value: BATCH_UPLOAD_MAX_BYTES + 1 });
      selectFiles([file]);

      fireEvent.click(screen.getByRole('button', { name: /upload images/i }));

      await waitFor(() => expect(props.setError).toHaveBeenCalledWith(
        'Upload finished with uncertain results: 0 confirmed succeeded, 1 completion unknown, 0 failed out of 1. Project data was refreshed. Completion-unknown files were removed from the retry selection; audit project data and explicitly reselect them only if retrying is safe.',
      ));
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy.mock.calls[0][0]).toBe('/api/projects/proj-1/images');
      expect(props.onUploadComplete).toHaveBeenCalledTimes(1);
      expect(props.onUploadComplete).toHaveBeenCalledWith(
        [],
        expect.objectContaining({ source: 'local_upload', completionUnknown: 1, requiresAuthoritativeReconciliation: true }),
      );
    });

    test('reports a legacy HTTP 5xx as completion unknown and refreshes once', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
        ok: false,
        status: 502,
        json: async () => ({ detail: 'upstream response lost' }),
      });
      const { props } = renderUploader();
      const file = makeFile('large-volume.npy');
      Object.defineProperty(file, 'size', { value: BATCH_UPLOAD_MAX_BYTES + 1 });
      selectFiles([file]);

      fireEvent.click(screen.getByRole('button', { name: /upload images/i }));

      await waitFor(() => expect(props.setError).toHaveBeenCalledWith(
        'Upload finished with uncertain results: 0 confirmed succeeded, 1 completion unknown, 0 failed out of 1. Project data was refreshed. Completion-unknown files were removed from the retry selection; audit project data and explicitly reselect them only if retrying is safe.',
      ));
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy.mock.calls[0][0]).toBe('/api/projects/proj-1/images');
      expect(props.onUploadComplete).toHaveBeenCalledTimes(1);
      expect(props.onUploadComplete).toHaveBeenCalledWith(
        [],
        expect.objectContaining({ source: 'local_upload', completionUnknown: 1, requiresAuthoritativeReconciliation: true }),
      );
    });

    test('reports a batch HTTP 5xx as completion unknown and refreshes once', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
        ok: false,
        status: 500,
      });
      jest.spyOn(console, 'error').mockImplementation(() => {});

      const { props } = renderUploader();
      selectFiles([makeFile('photo.png')]);

      fireEvent.click(screen.getByRole('button', { name: /upload images/i }));

      await waitFor(() => {
        expect(props.setError).toHaveBeenCalledWith(
          'Upload finished with uncertain results: 0 confirmed succeeded, 1 completion unknown, 0 failed out of 1. Project data was refreshed. Completion-unknown files were removed from the retry selection; audit project data and explicitly reselect them only if retrying is safe.'
        );
      });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(props.onUploadComplete).toHaveBeenCalledTimes(1);
      expect(props.onUploadComplete).toHaveBeenCalledWith(
        [],
        expect.objectContaining({ source: 'local_upload', completionUnknown: 1, requiresAuthoritativeReconciliation: true }),
      );
    });

    test('keeps a batch HTTP 4xx as a definite failure without refresh', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
        ok: false,
        status: 413,
        json: async () => ({ detail: 'built-in batch size limit exceeded' }),
      });

      const { props } = renderUploader();
      selectFiles([makeFile('photo.png')]);
      fireEvent.click(screen.getByRole('button', { name: /upload images/i }));

      await waitFor(() => expect(props.setError).toHaveBeenCalledWith(
        'Upload complete: 0 succeeded, 1 failed out of 1.',
      ));
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(props.onUploadComplete).not.toHaveBeenCalled();
      expect(screen.getByText(/1 file selected/)).toBeInTheDocument();
    });

    test('surfaces the built-in manifest limit without sending an oversized request', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch');
      const { props } = renderUploader();
      selectFiles([makeFile('metadata-heavy.png')]);
      fireEvent.change(screen.getByLabelText('Metadata (Optional JSON)'), {
        target: { value: JSON.stringify({ payload: 'x'.repeat((8 * 1024 * 1024) + 1) }) },
      });

      fireEvent.click(screen.getByRole('button', { name: /upload images/i }));

      await waitFor(() => expect(props.setError).toHaveBeenCalledWith(
        expect.stringContaining('metadata-heavy.png: Upload metadata exceeds the 8388608-byte batch manifest limit'),
      ));
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    test('reports only successful images from a partial batch without creating parts', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch')
        .mockResolvedValueOnce({
          ok: true,
          status: 201,
          json: async () => ({
            uploaded: [{
              client_index: 0,
              image: {
                id: 'img-front',
                filename: 'D1001_LOT01_SET01_SN0001_front_visual_false.jpg',
              },
            }],
            failed: [{
              client_index: 1,
              filename: 'D1001_LOT01_SET01_SN0001_back_visual_false.jpg',
              code: 'validation_failed',
              detail: 'bad image',
            }],
          }),
        })
      const { props } = renderUploader();
      selectFiles([
        makeFile('D1001_LOT01_SET01_SN0001_front_visual_false.jpg'),
        makeFile('D1001_LOT01_SET01_SN0001_back_visual_false.jpg'),
      ]);

      setDelimiterKeys('_', HIERARCHY_KEYS);
      fireEvent.click(screen.getByRole('button', { name: /upload images/i }));

      await waitFor(() => expect(props.onUploadComplete).toHaveBeenCalledTimes(1));
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy.mock.calls.some(([url]) => String(url).endsWith('/ingest'))).toBe(false);
      expect(props.onUploadComplete).toHaveBeenCalledWith([
        expect.objectContaining({ id: 'img-front' }),
      ], expect.objectContaining({
        source: 'local_upload',
        confirmedSucceeded: 1,
        confirmedFailed: 1,
      }));
      expect(props.setError).toHaveBeenLastCalledWith('Upload complete: 1 succeeded, 1 failed out of 2.');
    });

    test('Cancel aborts the active request, reports unknown completion, and refreshes without ingesting', async () => {
      let capturedSignal;
      const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation((_url, options) => {
        capturedSignal = options.signal;
        return new Promise((_resolve, reject) => {
          options.signal.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        });
      });
      const { props } = renderUploader();
      selectFiles([makeFile('photo.png')]);
      fireEvent.click(screen.getByRole('button', { name: /upload images/i }));

      await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

      await waitFor(() => expect(props.setError).toHaveBeenCalledWith(
        'Upload cancelled: 0 confirmed succeeded, 1 completion unknown, 0 not started out of 1. Project data was refreshed. Completion-unknown files were removed from the retry selection; audit project data and explicitly reselect them only if retrying is safe.'
      ));
      expect(capturedSignal.aborted).toBe(true);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(props.onUploadComplete).toHaveBeenCalledTimes(1);
      expect(props.onUploadComplete).toHaveBeenCalledWith(
        [],
        expect.objectContaining({ source: 'local_upload', cancelled: true, completionUnknown: 1 }),
      );
      expect(screen.getByText('No files selected')).toBeInTheDocument();
    });

  });
  describe('Associated metadata file upload', () => {
    test('keeps the newest metadata selection when an older file read finishes last', async () => {
      let resolveOlderRead;
      const olderRead = new Promise((resolve) => {
        resolveOlderRead = resolve;
      });
      renderUploader();
      const metadataInput = screen.getByLabelText('Metadata File (Optional)');
      const olderFile = {
        name: 'older.json',
        text: () => olderRead,
      };
      const newerFile = {
        name: 'newer.json',
        text: async () => '{"selection":"newer"}',
      };

      Object.defineProperty(metadataInput, 'files', { value: [olderFile], configurable: true });
      fireEvent.change(metadataInput);
      Object.defineProperty(metadataInput, 'files', { value: [newerFile], configurable: true });
      fireEvent.change(metadataInput);

      expect(await screen.findByText(/parsed newer\.json/i)).toBeInTheDocument();
      await act(async () => {
        resolveOlderRead('{"selection":"older"}');
        await olderRead;
      });

      expect(screen.getByText(/parsed newer\.json/i)).toBeInTheDocument();
      expect(screen.queryByText(/parsed older\.json/i)).not.toBeInTheDocument();
      expect(screen.getByText('newer.json')).toBeInTheDocument();
    });

    test('stores parsed JSON once as project metadata and references it from each uploaded image', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch')
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ key: 'stored-metadata' }),
        })
        .mockResolvedValue({
          ok: true,
          status: 201,
          json: async () => batchPayload([{ id: 'img-1', filename: 'photo.png' }]),
        });

      const onProjectMetadataLoaded = jest.fn();
      const { props } = renderUploader({ onProjectMetadataLoaded });
      selectFiles([makeFile('photo.png')]);
      const metadataFile = new File(['{"camera":"A1","exposure":10}'], 'capture.json', { type: 'application/json' });
      const metadataInput = screen.getByLabelText('Metadata File (Optional)');
      Object.defineProperty(metadataInput, 'files', { value: [metadataFile], configurable: true });
      fireEvent.change(metadataInput);

      expect(await screen.findByText(/Parsed capture\.json as associated_upload_metadata:/i)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /upload images/i }));

      await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
      expect(fetchSpy.mock.calls[0][0]).toBe('/api/projects/proj-1/metadata');
      expect(fetchSpy.mock.calls[0][1].method).toBe('POST');
      const projectMetadataPayload = JSON.parse(fetchSpy.mock.calls[0][1].body);
      expect(projectMetadataPayload.key).toMatch(/^associated_upload_metadata:capture\.json:/);
      expect(projectMetadataPayload.value).toEqual(expect.objectContaining({
        kind: 'associated_image_upload_metadata',
        filename: 'capture.json',
        file_type: 'json',
        parser: 'json',
        metadata: { camera: 'A1', exposure: 10 },
      }));

      const uploadBody = fetchSpy.mock.calls[1][1].body;
      const imageMetadata = (await batchManifest(uploadBody))[0].metadata;
      expect(imageMetadata.associated_metadata_ref).toBe(projectMetadataPayload.key);
      expect(imageMetadata.associated_metadata).toEqual(expect.objectContaining({
        reference_type: 'project_metadata',
        project_metadata_key: projectMetadataPayload.key,
        filename: 'capture.json',
        file_type: 'json',
        parser: 'json',
      }));
      expect(imageMetadata.associated_metadata.metadata).toBeUndefined();
      expect(props.onProjectMetadataLoaded).toHaveBeenCalledTimes(1);
      expect(props.onProjectMetadataLoaded).toHaveBeenCalledWith(expect.objectContaining({
        project_metadata_key: projectMetadataPayload.key,
        filename: 'capture.json',
      }));
    });

    test('treats a .json selected with image files as associated metadata instead of an upload image', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch')
        .mockResolvedValueOnce({ ok: true, json: async () => ({ key: 'stored-json-metadata' }) })
        .mockResolvedValueOnce({
          ok: true,
          status: 201,
          json: async () => batchPayload([{ id: 'img-1', filename: 'photo.png' }]),
        });

      renderUploader();
      const metadataFile = new File(['{"capture":{"operator":"alice","exposure":12}}'], 'scan.json', { type: 'application/json' });
      selectFiles([makeFile('photo.png'), metadataFile]);

      expect(await screen.findByText(/Parsed scan\.json as associated_upload_metadata:/i)).toBeInTheDocument();
      expect(screen.getByText(/1 file selected/i)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /upload images/i }));

      await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
      const projectMetadataPayload = JSON.parse(fetchSpy.mock.calls[0][1].body);
      expect(projectMetadataPayload.value).toEqual(expect.objectContaining({
        filename: 'scan.json',
        file_type: 'json',
        parser: 'json',
        metadata: { capture: { operator: 'alice', exposure: 12 } },
      }));
      expect(projectMetadataPayload.value).not.toHaveProperty('parser_id');
      const uploadBody = fetchSpy.mock.calls[1][1].body;
      expect(uploadBody.getAll('files').map((file) => file.name)).toEqual(['photo.png']);
      const imageMetadata = (await batchManifest(uploadBody))[0].metadata;
      expect(imageMetadata.associated_metadata_ref).toBe(projectMetadataPayload.key);
      expect(imageMetadata.associated_metadata).toEqual(expect.objectContaining({
        filename: 'scan.json',
        parser: 'json',
        content_hash: projectMetadataPayload.value.content_hash,
      }));
      expect(imageMetadata.associated_metadata.metadata).toBeUndefined();
      expect(fetchSpy.mock.calls.some(([url]) => String(url).endsWith('/ingest'))).toBe(false);
    });

    test('accepts only .json associated metadata files', () => {
      renderUploader();
      expect(screen.getByText('Supports image files and one associated .json metadata file')).toBeInTheDocument();
      expect(screen.getByLabelText('Metadata File (Optional)')).toHaveAttribute('accept', '.json,application/json');
      expect(document.getElementById('file-input')).toHaveAttribute(
        'accept',
        'image/*,image/tiff,.tiff,.tif,.json,application/json',
      );
    });

    test('blocks upload when associated metadata has an unsupported type', async () => {
      const { props } = renderUploader();
      selectFiles([makeFile('photo.png')]);
      const metadataFile = new File(['x'], 'notes.txt', { type: 'text/plain' });
      const metadataInput = screen.getByLabelText('Metadata File (Optional)');
      Object.defineProperty(metadataInput, 'files', { value: [metadataFile], configurable: true });
      fireEvent.change(metadataInput);

      expect(await screen.findByRole('alert')).toHaveTextContent('Unsupported metadata file type');
      expect(screen.getByRole('button', { name: /upload images/i })).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: /upload images/i }));
      expect(props.setError).not.toHaveBeenCalledWith(null);
    });
  });

  describe('Retry selection characterization', () => {
    test('keeps only definite local failures selected and preserves manual metadata for the retry', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
        ok: true,
        status: 201,
        json: async () => ({
          uploaded: [{ client_index: 0, image: { id: 'img-ok', filename: 'ok.png' } }],
          failed: [{ client_index: 1, filename: 'bad.png', code: 'validation_failed', detail: 'bad image' }],
        }),
      });
      const { props } = renderUploader();
      fireEvent.change(screen.getByLabelText('Metadata (Optional JSON)'), { target: { value: '{"lot":"L1"}' } });
      selectFiles([makeFile('ok.png'), makeFile('bad.png'), makeFile('omitted.png')]);
      fireEvent.click(screen.getByRole('button', { name: /upload images/i }));

      await waitFor(() => expect(props.setError).toHaveBeenCalledWith(
        'Upload finished with uncertain results: 1 confirmed succeeded, 1 completion unknown, 1 failed out of 3. Project data was refreshed. Completion-unknown files were removed from the retry selection; audit project data and explicitly reselect them only if retrying is safe.',
      ));
      await waitFor(() => expect(screen.getByRole('button', { name: /upload images/i })).not.toBeDisabled());
      expect(screen.getByText(/^1 file selected/)).toBeInTheDocument();
      expect(screen.getByLabelText('Metadata (Optional JSON)')).toHaveValue('{"lot":"L1"}');

      fireEvent.click(screen.getByRole('button', { name: /upload images/i }));
      await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
      const retryBody = fetchSpy.mock.calls[1][1].body;
      expect(retryBody.getAll('files').map((file) => file.name)).toEqual(['bad.png']);
    });

    test('clears the local selection and manual metadata after every file is confirmed', async () => {
      jest.spyOn(global, 'fetch').mockResolvedValue({
        ok: true,
        status: 201,
        json: async () => batchPayload([{ id: 'img-ok', filename: 'ok.png' }]),
      });
      const { props } = renderUploader();
      fireEvent.change(screen.getByLabelText('Metadata (Optional JSON)'), { target: { value: '{"lot":"L1"}' } });
      selectFiles([makeFile('ok.png')]);
      fireEvent.click(screen.getByRole('button', { name: /upload images/i }));

      await waitForSuccessfulUpload(props);
      expect(screen.getByText('No files selected')).toBeInTheDocument();
      expect(screen.getByLabelText('Metadata (Optional JSON)')).toHaveValue('');
    });

    test('closes the S3 picker once every selected file is confirmed', async () => {
      jest.spyOn(global, 'fetch')
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ objects: [{ key: 'incoming/a.png', filename: 'a.png', size: 12 }] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ imported: [{ id: 'img-a', filename: 'a.png' }], failed: [] }),
        });
      const { props } = renderUploader();
      fireEvent.change(screen.getByLabelText('S3 URL (Optional)'), {
        target: { value: 's3://source-bucket/incoming' },
      });
      fireEvent.click(screen.getByRole('button', { name: /load files from s3/i }));
      await screen.findByTestId('s3-file-picker');
      fireEvent.click(screen.getByRole('button', { name: /load selected s3 files/i }));

      await waitFor(() => expect(props.onUploadComplete).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(screen.queryByTestId('s3-file-picker')).not.toBeInTheDocument());
    });
  });

  describe('Project route changes', () => {
    test('aborts a local upload and ignores its late outcome when projectId changes', async () => {
      let capturedSignal;
      const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation((_url, options) => {
        capturedSignal = options.signal;
        return new Promise((_resolve, reject) => {
          options.signal.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        });
      });
      const onUploadComplete = jest.fn();
      const setError = jest.fn();
      const { rerender } = render(
        <ImageUploader projectId="project-a" onUploadComplete={onUploadComplete} setError={setError} />,
      );
      selectFiles([makeFile('route-change.png')]);
      fireEvent.click(screen.getByRole('button', { name: /upload images/i }));
      await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));

      rerender(<ImageUploader projectId="project-b" onUploadComplete={onUploadComplete} setError={setError} />);

      await waitFor(() => expect(capturedSignal.aborted).toBe(true));
      await waitFor(() => expect(screen.getByText('No files selected')).toBeInTheDocument());
      expect(onUploadComplete).not.toHaveBeenCalled();
      expect(setError).not.toHaveBeenCalled();
    });

    test('aborts an S3 listing and ignores project A results after projectId changes', async () => {
      let capturedSignal;
      const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation((_url, options) => {
        capturedSignal = options.signal;
        return new Promise((_resolve, reject) => {
          options.signal.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        });
      });
      const setError = jest.fn();
      const { rerender } = render(<ImageUploader projectId="project-a" setError={setError} />);
      openAdvancedSettings();
      fireEvent.change(screen.getByLabelText('S3 URL (Optional)'), {
        target: { value: 's3://source-bucket/project-a' },
      });
      fireEvent.click(screen.getByRole('button', { name: /load files from s3/i }));
      await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));

      rerender(<ImageUploader projectId="project-b" setError={setError} />);

      await waitFor(() => expect(capturedSignal.aborted).toBe(true));
      expect(screen.queryByTestId('s3-file-picker')).not.toBeInTheDocument();
      // Project B starts fresh: Advanced Settings collapsed, S3 URL empty.
      expect(screen.getByRole('button', { name: /Advanced Settings/ })).toHaveAttribute('aria-expanded', 'false');
      openAdvancedSettings();
      expect(screen.getByLabelText('S3 URL (Optional)')).toHaveValue('');
      expect(setError).not.toHaveBeenCalled();
    });

    test('aborts an S3 import and never reports project A completion after projectId changes', async () => {
      let importSignal;
      const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation((url, options) => {
        if (String(url).endsWith('/s3/list')) {
          return Promise.resolve({
            ok: true,
            json: async () => ({ objects: [{ key: 'project-a/a.png', filename: 'a.png', size: 12 }] }),
          });
        }
        importSignal = options.signal;
        return new Promise((_resolve, reject) => {
          options.signal.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        });
      });
      const onUploadComplete = jest.fn();
      const setError = jest.fn();
      const { rerender } = render(
        <ImageUploader projectId="project-a" onUploadComplete={onUploadComplete} setError={setError} />,
      );
      openAdvancedSettings();
      fireEvent.change(screen.getByLabelText('S3 URL (Optional)'), {
        target: { value: 's3://source-bucket/project-a' },
      });
      fireEvent.click(screen.getByRole('button', { name: /load files from s3/i }));
      await screen.findByTestId('s3-file-picker');
      setError.mockClear();
      fireEvent.click(screen.getByRole('button', { name: /load selected s3 files/i }));
      await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));

      rerender(
        <ImageUploader projectId="project-b" onUploadComplete={onUploadComplete} setError={setError} />,
      );

      await waitFor(() => expect(importSignal.aborted).toBe(true));
      expect(onUploadComplete).not.toHaveBeenCalled();
      expect(screen.queryByTestId('s3-file-picker')).not.toBeInTheDocument();
      expect(setError).not.toHaveBeenCalled();
    });
  });
});

describe('ImageUploader: layout and filename decoder', () => {
  const okUpload = () => jest.spyOn(global, 'fetch').mockImplementation(async (_url, options) => {
    const manifest = await batchManifest(options.body);
    return { ok: true, status: 201, json: async () => batchPayload(manifest.map((entry) => ({ id: `img-${entry.client_index}`, filename: entry.filename }))) };
  });

  test('decoder is shown; S3, Associate Metadata, JSON and Import are hidden in a collapsed Advanced Settings', () => {
    renderUploader({}, { advanced: false });
    expect(screen.getByRole('heading', { name: 'Metadata extraction (optional)' })).toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: /Advanced Settings/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByLabelText('S3 URL (Optional)')).not.toBeInTheDocument();
    expect(screen.queryByText('Associate Metadata')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Metadata (Optional JSON)')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Import Data' })).not.toBeInTheDocument();
    // The action buttons are always visible.
    expect(screen.getByRole('button', { name: /upload images/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^load test data$/i })).toBeInTheDocument();
    // No old radios or comma-separated keys box.
    expect(screen.queryByLabelText('Advanced (Regex)')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Keys (comma-separated)')).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const body = document.getElementById('upload-advanced-settings-body');
    const order = ['S3 URL (Optional)', 'Associate Metadata', 'Metadata (Optional JSON)', 'Import Data']
      .map((text) => body.innerHTML.indexOf(text));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // The decoder comes before Advanced Settings.
    const decoder = screen.getByRole('heading', { name: 'Metadata extraction (optional)' });
    expect(decoder.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(toggle);
    expect(screen.queryByLabelText('S3 URL (Optional)')).not.toBeInTheDocument();
  });

  test('Advanced Settings stays open while something inside is in use', () => {
    renderUploader({}, { advanced: false });
    fireEvent.click(screen.getByRole('button', { name: /Advanced Settings/ }));
    fireEvent.change(screen.getByLabelText('Metadata (Optional JSON)'), { target: { value: '{"a": 1}' } });
    fireEvent.click(screen.getByRole('button', { name: /Advanced Settings/ }));
    // Still open because the JSON box has text.
    expect(screen.getByLabelText('Metadata (Optional JSON)')).toHaveValue('{"a": 1}');
    expect(screen.getByText('Kept open because a setting inside is in use.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Metadata (Optional JSON)'), { target: { value: '' } });
    expect(screen.queryByLabelText('Metadata (Optional JSON)')).not.toBeInTheDocument();
  });

  test('the decoder starts empty and the sample dropdown lists the files being uploaded', () => {
    renderUploader({}, { advanced: false });
    expect(screen.getByRole('combobox', { name: 'Parsing method' })).toHaveValue('simple');
    expect(within(screen.getByRole('combobox', { name: 'Parsing method' })).getAllByRole('option').map((option) => option.textContent))
      .toEqual(['Simple (delimiter)', 'Pattern', 'Regex']);
    expect(screen.getByRole('textbox', { name: 'Delimiter' })).toHaveValue('');
    expect(screen.getByRole('combobox', { name: 'Sample filename' })).toBeDisabled();

    selectFiles([makeFile('a_1.png'), makeFile('b_2_x.png')]);
    const sample = screen.getByRole('combobox', { name: 'Sample filename' });
    expect(within(sample).getAllByRole('option').map((option) => option.textContent)).toEqual(['a_1.png', 'b_2_x.png']);
    setDelimiterKeys('_', ['name']);
    expect(screen.getAllByRole('textbox', { name: /^Key for Piece/ })).toHaveLength(2);
    fireEvent.change(sample, { target: { value: 'b_2_x.png' } });
    expect(screen.getAllByRole('textbox', { name: /^Key for Piece/ })).toHaveLength(3);
    expect(screen.getByText(/Key-Value Preview/).nextSibling).toHaveTextContent('"name": "b"');
  });

  test('the help is collapsed and explains the selected method with an example', () => {
    renderUploader({}, { advanced: false });
    const toggle = screen.getByRole('button', { name: /How does this work\?/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(screen.getByRole('note')).toHaveTextContent('D1001_LOT01_SN0001_front.png');
    fireEvent.change(screen.getByRole('combobox', { name: 'Parsing method' }), { target: { value: 'pattern' } });
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /How does this work\?/ }));
    expect(screen.getByRole('note')).toHaveTextContent('MC5007 LOT-06 SN 06001_V1.jpg');
  });

  test('Pattern: {names} are the keys and upload sends the extracted values', async () => {
    const fetchSpy = okUpload();
    const { props } = renderUploader({}, { advanced: false });
    selectFiles([makeFile('MC5007 LOT-06 SN 06001_V1.jpg')]);
    fireEvent.change(screen.getByRole('combobox', { name: 'Parsing method' }), { target: { value: 'pattern' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Pattern' }), { target: { value: '{design_number} LOT-{lot_number} SN {serial_number}_{*}' } });
    expect(screen.queryByRole('textbox', { name: /^Key for/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /upload images/i }));
    await waitForSuccessfulUpload(props);
    const manifest = await batchManifest(fetchSpy.mock.calls[0][1].body);
    expect(manifest[0].metadata).toEqual(expect.objectContaining({ design_number: 'MC5007', lot_number: '06', serial_number: '06001' }));
  });

  test('Regex: named groups pre-fill their keys, unnamed groups need a typed key', async () => {
    const fetchSpy = okUpload();
    const { props } = renderUploader({}, { advanced: false });
    selectFiles([makeFile('scan-serialAB12C-cam3.png')]);
    fireEvent.change(screen.getByRole('combobox', { name: 'Parsing method' }), { target: { value: 'regex' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Regex' }), { target: { value: 'serial(?<serial_number>[A-Z0-9]+)-cam(\\d)' } });
    expect(screen.getByRole('textbox', { name: 'Key for serial_number' })).toHaveValue('serial_number');
    expect(screen.getByRole('textbox', { name: 'Key for Group 2' })).toHaveValue('');
    fireEvent.change(screen.getByRole('textbox', { name: 'Key for Group 2' }), { target: { value: 'camera' } });

    fireEvent.click(screen.getByRole('button', { name: /upload images/i }));
    await waitForSuccessfulUpload(props);
    const manifest = await batchManifest(fetchSpy.mock.calls[0][1].body);
    expect(manifest[0].metadata).toEqual(expect.objectContaining({ serial_number: 'AB12C', camera: '3' }));
  });

  test('files that do not match still upload, with a warning count', async () => {
    const fetchSpy = okUpload();
    const { props } = renderUploader({}, { advanced: false });
    selectFiles([makeFile('lot-06.png'), makeFile('calibration.png')]);
    fireEvent.change(screen.getByRole('combobox', { name: 'Parsing method' }), { target: { value: 'pattern' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Pattern' }), { target: { value: 'lot-{lot}' } });
    expect(screen.getByText("1 of 2 files doesn't match and will upload without extracted metadata.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /upload images/i })).not.toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /upload images/i }));
    await waitForSuccessfulUpload(props);
    const manifest = await batchManifest(fetchSpy.mock.calls[0][1].body);
    expect(manifest.map((entry) => entry.metadata)).toEqual([expect.objectContaining({ lot: '06' }), {}]);
  });
});
