import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import PartMetadataSources from '../project/PartMetadataSources';

const jsonProjectMetadata = {
  filename: 'sample.json',
  file_type: 'json',
  parser: 'json',
  metadata: {
    capture: {
      operator: 'alice',
      scanner: 'CT-9',
      exposure: 12,
    },
  },
};

function buildPart(metadataPatch = {}) {
  return {
    id: 'part-img-1',
    batch_id: 'batch-img',
    serial_number: 'SN-IMG-001',
    display_name: 'Assigned part',
    review_state: 'unreviewed',
    metadata: {
      source_images: [
        { filename: 'front-001.png', image_id: 'img-front-1', side: 'front', modality: 'visual', overlay: false },
      ],
      ...metadataPatch,
    },
  };
}

describe('PartMetadataSources', () => {
  afterEach(() => {
    delete global.fetch;
  });

  test('associates a loaded sample .json source to an assigned part', async () => {
    let parts = [buildPart()];
    const metadata = { 'associated_upload_metadata:sample.json': jsonProjectMetadata };

    global.fetch = jest.fn((url, options = {}) => {
      if (url.includes('/metadata-sources') && options.method === 'PUT') {
        const payload = JSON.parse(options.body || '{}');
        parts = parts.map((part) => (part.id === 'part-img-1'
          ? buildPart({
            associated_metadata_refs: payload.metadata_source_keys,
            associated_metadata_ref: payload.metadata_source_keys[0],
            associated_metadata_sources: [{ project_metadata_key: payload.metadata_source_keys[0], filename: 'sample.json', file_type: 'json' }],
          })
          : part));
        return Promise.resolve({ ok: true, json: async () => parts.find((part) => part.id === 'part-img-1') });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });

    const { unmount } = render(
      <PartMetadataSources
        projectId="proj-1"
        metadata={metadata}
        parts={parts}
        onAssociationsChanged={jest.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /associated_upload_metadata:sample\.json/i }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Assigned part/i }));

    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith('/api/projects/proj-1/parts/part-img-1/metadata-sources', expect.objectContaining({ method: 'PUT' })));
    expect(parts[0].metadata.associated_metadata_refs).toEqual(['associated_upload_metadata:sample.json']);
    unmount();
  });

  test('project links are not offered as metadata sources', () => {
    render(<PartMetadataSources projectId="proj-1" metadata={{ parent_projects: ['p-2'], sample: jsonProjectMetadata }} parts={[]} />);
    expect(screen.getByRole('button', { name: /^sample/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /parent_projects/ })).toBeNull();
  });

  test('view opens a user-friendly field table for a project-level metadata source', async () => {
    render(
      <PartMetadataSources
        projectId="proj-1"
        metadata={{ sample: jsonProjectMetadata }}
        parts={[buildPart()]}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'View' }));
    const dialog = await screen.findByRole('dialog', { name: /Metadata source sample/i });
    expect(within(dialog).getByText('metadata.capture.operator')).toBeInTheDocument();
    expect(within(dialog).getByText('alice')).toBeInTheDocument();
  });

  test('legacy .nsipro project metadata and parts carrying nsipro fields render as generic metadata', async () => {
    const legacySource = {
      filename: 'legacy.nsipro',
      file_type: 'nsipro',
      parser: 'nsipro-key-value',
      parser_id: 'default',
      nsipro_metadata: { capture: { scanner: 'CT-9' } },
    };
    const legacyPart = buildPart({
      associated_metadata_ref: 'legacy',
      associated_metadata: { project_metadata_key: 'legacy', file_type: 'nsipro', nsipro_payload: { raw: 'x' } },
      nsipro_metadata: { capture: { scanner: 'CT-9' } },
      nsipro_payload: { raw: 'x' },
    });
    render(<PartMetadataSources projectId="proj-1" metadata={{ legacy: legacySource }} parts={[legacyPart]} />);

    expect(screen.getByRole('button', { name: 'legacy (legacy.nsipro)' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Assigned part/i })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'View' }));
    const dialog = await screen.findByRole('dialog', { name: /Metadata source legacy/i });
    expect(within(dialog).getByText('CT-9')).toBeInTheDocument();
  });
});
