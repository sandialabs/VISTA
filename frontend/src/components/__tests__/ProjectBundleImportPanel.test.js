import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ProjectBundleImportPanel from '../ProjectBundleImportPanel';

describe('ProjectBundleImportPanel', () => {
  jest.setTimeout(10000);
  afterEach(() => {
    jest.resetAllMocks();
  });

  test('asks whether to overwrite or append when importing into a non-blank project', async () => {
    const setError = jest.fn();
    const onImportComplete = jest.fn();
    global.fetch = jest.fn(() => Promise.resolve({
      ok: true,
      json: async () => ({ project: { images_created: 3 } }),
    }));

    render(
      <ProjectBundleImportPanel
        projectId="project-123"
        counts={{ rawImages: 5, overlayImages: 2, annotations: 7 }}
        setError={setError}
        onImportComplete={onImportComplete}
      />
    );

    fireEvent.change(screen.getByLabelText(/Choose project bundle to import/i), {
      target: {
        files: [new File(['zip-bytes'], 'bundle.zip', { type: 'application/zip' })],
      },
    });

    expect(screen.getByRole('dialog', { name: /Import into non-blank project/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Append to Current Project/i }));

    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(
      '/api/projects/project-123/import',
      expect.objectContaining({ method: 'POST' })
    ));
    const [, options] = global.fetch.mock.calls.find(([url]) => url === '/api/projects/project-123/import');
    expect(options.method).toBe('POST');
    expect(options.body.get('mode')).toBe('append_active');
    expect(options.body.get('confirmation')).toBe('IMPORT');
    expect(await screen.findByTestId('project-data-import-result')).toHaveTextContent('Appended project bundle: 3 images imported');
    expect(onImportComplete).toHaveBeenCalled();
  }, 10000);

  test('imports blank projects without prompting and uses append mode', async () => {
    global.fetch = jest.fn(() => Promise.resolve({
      ok: true,
      json: async () => ({ project: { images_created: 1 } }),
    }));

    render(
      <ProjectBundleImportPanel
        projectId="project-blank"
        counts={{ rawImages: 0, overlayImages: 0, annotations: 0 }}
      />
    );

    fireEvent.change(screen.getByLabelText(/Choose project bundle to import/i), {
      target: {
        files: [new File(['zip-bytes'], 'bundle.zip', { type: 'application/zip' })],
      },
    });

    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(
      '/api/projects/project-blank/import',
      expect.objectContaining({ method: 'POST' })
    ));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const [, options] = global.fetch.mock.calls.find(([url]) => url === '/api/projects/project-blank/import');
    expect(options.body.get('mode')).toBe('append_active');
  }, 10000);

  test('imports project bundles from S3 in append mode', async () => {
    const setError = jest.fn();
    const onImportComplete = jest.fn();
    global.fetch = jest.fn(() => Promise.resolve({ ok: true, json: async () => ({ project: { images_created: 2 } }) }));
    render(<ProjectBundleImportPanel projectId="project-123" counts={{}} setError={setError} onImportComplete={onImportComplete} />);

    expect(screen.getByRole('button', { name: 'Import from S3' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Import project bundle from S3'), {
      target: { value: 's3://bucket/project.vistabundle' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Import from S3' }));

    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(
      '/api/projects/project-123/import/s3',
      expect.objectContaining({ method: 'POST', body: expect.stringContaining('append_active') })
    ));
    expect(await screen.findByTestId('project-data-import-result')).toHaveTextContent('Appended S3 project bundle: 2 images imported');
    expect(setError).toHaveBeenLastCalledWith(null);
    expect(onImportComplete).toHaveBeenCalled();
  });

  test('reports busy while an import is running or the mode dialog is open', async () => {
    const onBusyChange = jest.fn();
    render(<ProjectBundleImportPanel projectId="p" counts={{ rawImages: 1 }} onBusyChange={onBusyChange} />);
    expect(onBusyChange).toHaveBeenLastCalledWith(false);
    fireEvent.change(screen.getByLabelText(/Choose project bundle to import/i), {
      target: { files: [new File(['z'], 'bundle.zip', { type: 'application/zip' })] },
    });
    expect(onBusyChange).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(onBusyChange).toHaveBeenLastCalledWith(false));
  });
});
