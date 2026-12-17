import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import PartMetadataSources from '../project/PartMetadataSources';

const nsiproProjectMetadata = {
  filename: 'sample.nsipro',
  file_type: 'nsipro',
  parser: 'nsipro-key-value',
  parser_id: 'default',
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

  test('associates a loaded sample .nsipro source to an assigned part', async () => {
    let parts = [buildPart()];
    const metadata = { 'associated_upload_metadata:sample.nsipro': nsiproProjectMetadata };

    global.fetch = jest.fn((url, options = {}) => {
      if (url.includes('/metadata-sources') && options.method === 'PUT') {
        const payload = JSON.parse(options.body || '{}');
        parts = parts.map((part) => (part.id === 'part-img-1'
          ? buildPart({
            associated_metadata_refs: payload.metadata_source_keys,
            associated_metadata_ref: payload.metadata_source_keys[0],
            associated_metadata_sources: [{ project_metadata_key: payload.metadata_source_keys[0], filename: 'sample.nsipro', file_type: 'nsipro' }],
            nsipro_metadata_sources: [{ key: payload.metadata_source_keys[0], ...nsiproProjectMetadata }],
            nsipro_metadata: nsiproProjectMetadata.metadata,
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

    fireEvent.click(screen.getByRole('button', { name: /associated_upload_metadata:sample\.nsipro/i }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Assigned part/i }));

    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith('/api/projects/proj-1/parts/part-img-1/metadata-sources', expect.objectContaining({ method: 'PUT' })));
    expect(parts[0].metadata.nsipro_metadata.capture.scanner).toBe('CT-9');
    unmount();
  });

  test('project links are not offered as metadata sources', () => {
    render(<PartMetadataSources projectId="proj-1" metadata={{ parent_projects: ['p-2'], sample: nsiproProjectMetadata }} parts={[]} />);
    expect(screen.getByRole('button', { name: /^sample/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /parent_projects/ })).toBeNull();
  });

  test('view opens a user-friendly field table for a project-level metadata source', async () => {
    render(
      <PartMetadataSources
        projectId="proj-1"
        metadata={{ sample: nsiproProjectMetadata }}
        parts={[buildPart()]}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'View' }));
    const dialog = await screen.findByRole('dialog', { name: /Metadata source sample/i });
    expect(within(dialog).getByText('metadata.capture.operator')).toBeInTheDocument();
    expect(within(dialog).getByText('alice')).toBeInTheDocument();
  });
});
