import React from 'react';
import { act, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import ImagesToPartsTab, { buildBuckets } from '../ImagesToPartsTab';
import { DEMO_FILENAME_SETS } from '../imagesToParts/demoFilenames';

beforeEach(() => window.localStorage.clear());

// Grouping setup helpers for the Filename/Metadata grouping controls.
const setMethod = (method) => fireEvent.change(screen.getByRole('combobox', { name: 'Parsing method' }), { target: { value: method } });
const setDelimiter = (value) => fireEvent.change(screen.getByRole('textbox', { name: 'Delimiter' }), { target: { value } });
const setPattern = (value) => { setMethod('pattern'); fireEvent.change(screen.getByRole('textbox', { name: 'Pattern' }), { target: { value } }); };
const setRegex = (value) => { setMethod('regex'); fireEvent.change(screen.getByRole('textbox', { name: 'Regex' }), { target: { value } }); };
// Pattern/Regex: click the extracted piece chip whose field name is `label`.
const escapeLabel = (label) => label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const clickField = (label) => fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${escapeLabel(label)}: `) }));
// Metadata: choose `key` in the trailing empty "Choose a key…" dropdown.
const addMetadataKey = (key) => {
  const selects = within(screen.getByRole('group', { name: 'Metadata keys' })).getAllByRole('combobox');
  fireEvent.change(selects[selects.length - 1], { target: { value: key } });
};
const addGroupField = (label) => (screen.queryByRole('group', { name: 'Metadata keys' }) ? addMetadataKey(label) : clickField(label));
const clickPiece = (index) => fireEvent.click(screen.getByRole('button', { name: new RegExp(`^Piece ${index}:`) }));
// Simple delimiter + click pieces (1-based) in order.
const groupBySimple = (delimiter, ...pieces) => { setDelimiter(delimiter); pieces.forEach(clickPiece); };
const useMetadata = () => setMethod('metadata');
const unassignedPanel = () => within(screen.getByTestId('images-to-parts-unassigned-target'));

// Autoassign preview helpers: one part is shown at a time, so the full list of
// previewed parts is read from the "Preview part" dropdown.
const previewPartOptions = () => {
  const select = screen.queryByRole('combobox', { name: 'Preview part' });
  return select ? within(select).getAllByRole('option').map((option) => option.textContent) : [];
};
const previewFiles = () => {
  const list = screen.queryByRole('list', { name: /^Files for part / });
  return list ? within(list).getAllByRole('button').map((button) => button.textContent) : [];
};
const showPreviewPart = (partKey) => {
  fireEvent.change(screen.getByRole('combobox', { name: 'Preview part' }), { target: { value: partKey } });
};

describe('ImagesToPartsTab', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
  });

  test('renders unassigned and per-part image hierarchy', () => {
    render(
      <ImagesToPartsTab
        projectId="proj-1"
        parts={[
          {
            id: 'part-1',
            serial_number: 'SN-001',
            display_name: 'Part 1',
            metadata: { source_images: [{ filename: 'assigned-a.png', image_id: 'img-assigned-a' }] },
          },
        ]}
        images={[
          { id: 'img-assigned-a', filename: 'assigned-a.png' },
          { id: 'img-unassigned-z', filename: 'unassigned-z.png' },
        ]}
      />
    );

    expect(screen.getByText('Images to Parts')).toBeInTheDocument();
    expect(within(screen.getByTestId('images-to-parts-target-part-1')).getByText('assigned-a.png')).toBeInTheDocument();
    expect(unassignedPanel().getByText('unassigned-z.png')).toBeInTheDocument();
    expect(screen.queryByText('Serial: SN-001')).not.toBeInTheDocument();
  });


  test('keeps the unassigned assignment source column sticky while parts scroll', () => {
    render(
      <ImagesToPartsTab
        projectId="proj-1"
        parts={Array.from({ length: 12 }, (_, index) => ({
          id: `part-${index + 1}`,
          serial_number: `SN-${index + 1}`,
          display_name: `Part ${index + 1}`,
          metadata: { source_images: [] },
        }))}
        images={[{ id: 'unassigned-1', filename: 'unassigned-1.png' }]}
      />
    );

    expect(screen.getByTestId('images-to-parts-unassigned-target')).toHaveClass('sticky-assignment-column');
  });

  test('moves an unassigned image into a part and calls backend assignment API', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({}) });
    const onAssignmentsChanged = jest.fn().mockResolvedValue();

    render(
      <ImagesToPartsTab
        projectId="proj-1"
        parts={[
          {
            id: 'part-1',
            serial_number: 'SN-001',
            display_name: 'Part 1',
            metadata: { source_images: [] },
          },
        ]}
        images={[{ filename: 'unassigned-z.png' }]}
        onAssignmentsChanged={onAssignmentsChanged}
        setError={jest.fn()}
      />
    );

    fireEvent.dragStart(screen.getByRole('button', { name: 'unassigned-z.png' }));
    fireEvent.drop(screen.getByTestId('images-to-parts-target-part-1'));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith('/api/projects/proj-1/parts/image-assignments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: 'unassigned-z.png', image_id: null, to_part_id: 'part-1' }),
      });
    });
    await waitFor(() => {
      expect(onAssignmentsChanged).toHaveBeenCalled();
    });
  });

  test('opens a single-image modal when an image is clicked', () => {
    render(
      <ImagesToPartsTab
        projectId="proj-1"
        parts={[
          {
            id: 'part-1',
            serial_number: 'SN-001',
            display_name: 'Part 1',
            metadata: { source_images: [{ filename: 'assigned-a.png', image_id: 'img-assigned-a' }] },
          },
        ]}
        images={[{ id: 'img-assigned-a', filename: 'assigned-a.png' }]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'assigned-a.png' }));

    const dialog = screen.getByRole('dialog', { name: 'assigned-a.png' });
    expect(dialog).toBeInTheDocument();
    expect(screen.queryByText('Serial: SN-001')).not.toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'assigned-a.png' })).toHaveAttribute(
      'src',
      '/api/images/img-assigned-a/content'
    );
  });

  test('opens a tiled part modal when a part heading is clicked', () => {
    render(
      <ImagesToPartsTab
        projectId="proj-1"
        parts={[
          {
            id: 'part-1',
            serial_number: 'SN-001',
            display_name: 'Part 1',
            metadata: {
              source_images: [
                { filename: 'assigned-a.png', image_id: 'img-assigned-a' },
                { filename: 'assigned-b.png', image_id: 'img-assigned-b' },
              ],
            },
          },
        ]}
        images={[
          { id: 'img-assigned-a', filename: 'assigned-a.png' },
          { id: 'img-assigned-b', filename: 'assigned-b.png' },
        ]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Part 1' }));

    const dialog = screen.getByRole('dialog', { name: 'Part 1' });
    expect(dialog).toBeInTheDocument();
    expect(screen.queryByText('Serial: SN-001')).not.toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'assigned-a.png' })).toHaveAttribute(
      'src',
      '/api/images/img-assigned-a/content'
    );
    expect(screen.getByRole('img', { name: 'assigned-b.png' })).toHaveAttribute(
      'src',
      '/api/images/img-assigned-b/content'
    );
  });


  test('creates a new part from the parts section button', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({}) });
    const onAssignmentsChanged = jest.fn().mockResolvedValue();
    const promptSpy = jest.spyOn(window, 'prompt')
      .mockReturnValueOnce('New Part Name');

    render(
      <ImagesToPartsTab
        projectId="proj-1"
        parts={[]}
        images={[]}
        onAssignmentsChanged={onAssignmentsChanged}
        setError={jest.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Create new part' }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith('/api/projects/proj-1/parts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serial_number: 'New Part Name', display_name: 'New Part Name' }),
      });
    });
    expect(promptSpy).toHaveBeenCalledTimes(1);
    expect(promptSpy).toHaveBeenCalledWith('Enter a name for the new part:');
    await waitFor(() => {
      expect(onAssignmentsChanged).toHaveBeenCalled();
    });
  });

  test('does not create a new part when the name prompt is blank', () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({}) });
    const promptSpy = jest.spyOn(window, 'prompt').mockReturnValueOnce('   ');

    render(<ImagesToPartsTab projectId="proj-1" parts={[]} images={[]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Create new part' }));

    expect(promptSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('adds an empty new part above existing parts after creating a part', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ id: 'part-new', serial_number: 'SN-NEW-001', display_name: 'New Part Name' }),
    });
    jest.spyOn(window, 'prompt')
      .mockReturnValueOnce('New Part Name');

    const { container } = render(
      <ImagesToPartsTab
        projectId="proj-1"
        parts={[
          { id: 'part-1', serial_number: 'SN-001', display_name: 'Part 1', metadata: { source_images: [] } },
          { id: 'part-2', serial_number: 'SN-002', display_name: 'Part 2', metadata: { source_images: [] } },
        ]}
        images={[]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Create new part' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'New Part Name' })).toBeInTheDocument();
    });
    expect(screen.queryByText('Serial: SN-NEW-001')).not.toBeInTheDocument();
    expect(screen.getAllByText('No mapped images.')[0]).toBeInTheDocument();

    const partHeadings = Array.from(container.querySelectorAll('.parts-column .part-heading-button')).map((node) =>
      node.textContent?.trim()
    );
    expect(partHeadings).toEqual(['New Part Name', 'Part 1', 'Part 2']);
  });



  test('supports All and None selection controls in Unassigned panel', () => {
    render(
      <ImagesToPartsTab
        projectId="proj-1"
        parts={[]}
        images={[
          { id: 'img-a', filename: 'unassigned-a.png' },
          { id: 'img-b', filename: 'unassigned-b.png' },
        ]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(document.querySelectorAll('.image-part-chip.selected')).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'None' }));
    expect(document.querySelectorAll('.image-part-chip.selected')).toHaveLength(0);
  });

  test('drags multiple selected unassigned images to a part', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({}) });
    render(
      <ImagesToPartsTab
        projectId="proj-1"
        parts={[{ id: 'part-1', serial_number: 'SN-001', display_name: 'Part 1', metadata: { source_images: [] } }]}
        images={[{ filename: 'unassigned-a.png' }, { filename: 'unassigned-b.png' }]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    fireEvent.dragStart(screen.getByRole('button', { name: 'unassigned-a.png' }));
    fireEvent.drop(screen.getByTestId('images-to-parts-target-part-1'));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith('/api/projects/proj-1/parts/image-assignments', expect.objectContaining({
        method: 'POST',
      }));
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });
  });


  test('filters unloaded images out of part buckets', () => {
    render(
      <ImagesToPartsTab
        projectId="proj-1"
        parts={[{
          id: 'part-1',
          serial_number: 'SN-001',
          display_name: 'Part 1',
          metadata: { source_images: [{ filename: 'unloaded.png', image_id: 'img-unloaded' }] },
        }]}
        images={[{ id: 'img-unloaded', filename: 'unloaded.png', deleted_at: '2026-05-29T00:00:00Z' }]}
      />
    );

    expect(screen.queryByText('unloaded.png')).not.toBeInTheDocument();
    expect(screen.getByText('No mapped images.')).toBeInTheDocument();
  });

  test('drags an image from a part back to unassigned', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({}) });

    render(
      <ImagesToPartsTab
        projectId="proj-1"
        parts={[{
          id: 'part-1',
          serial_number: 'SN-001',
          display_name: 'Part 1',
          metadata: { source_images: [{ filename: 'assigned-a.png', image_id: 'img-assigned-a' }] },
        }]}
        images={[{ id: 'img-assigned-a', filename: 'assigned-a.png' }]}
      />
    );

    fireEvent.dragStart(screen.getByRole('button', { name: 'assigned-a.png' }));
    fireEvent.drop(screen.getByTestId('images-to-parts-unassigned-target'));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith('/api/projects/proj-1/parts/image-assignments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: 'assigned-a.png', image_id: 'img-assigned-a', to_part_id: null }),
      });
    });
    await waitFor(() => expect(screen.getByTestId('images-to-parts-unassigned-target')).toHaveTextContent('assigned-a.png'));
  });

  test('deletes a part and moves its images to unassigned', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({}) });
    jest.spyOn(window, 'confirm').mockReturnValue(true);

    render(
      <ImagesToPartsTab
        projectId="proj-1"
        parts={[{
          id: 'part-1',
          serial_number: 'SN-001',
          display_name: 'Part 1',
          metadata: { source_images: [{ filename: 'assigned-a.png', image_id: 'img-assigned-a' }] },
        }]}
        images={[{ id: 'img-assigned-a', filename: 'assigned-a.png' }]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Delete part Part 1' }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith('/api/projects/proj-1/parts/part-1', { method: 'DELETE' });
    });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Part 1' })).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId('images-to-parts-unassigned-target')).toHaveTextContent('assigned-a.png'));
  });

  test('reports the attempted HTTP call when part deletion fails', async () => {
    const setError = jest.fn();
    const failedResponse = {
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
      headers: { get: (name) => (name === 'x-request-id' ? 'request-123' : null) },
      clone: () => ({
        json: async () => ({
          detail: 'Unexpected server error.',
          error_context: {
            method: 'DELETE',
            path: '/api/projects/proj-1/parts/part-1',
            request_id: 'context-request-123',
          },
        }),
      }),
    };
    jest.spyOn(global, 'fetch').mockResolvedValue(failedResponse);
    jest.spyOn(window, 'confirm').mockReturnValue(true);

    render(
      <ImagesToPartsTab
        projectId="proj-1"
        parts={[{
          id: 'part-1',
          serial_number: 'SN-001',
          display_name: 'Part 1',
          metadata: { source_images: [{ filename: 'assigned-a.png', image_id: 'img-assigned-a' }] },
        }]}
        images={[{ id: 'img-assigned-a', filename: 'assigned-a.png' }]}
        setError={setError}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Delete part Part 1' }));

    await waitFor(() => {
      expect(setError).toHaveBeenLastCalledWith(expect.stringContaining('Failed to delete part (500 Internal Server Error)'));
      expect(setError).toHaveBeenLastCalledWith(expect.stringContaining('attempted=DELETE /api/projects/proj-1/parts/part-1'));
      expect(setError).toHaveBeenLastCalledWith(expect.stringContaining('request_id=request-123'));
      expect(setError).toHaveBeenLastCalledWith(expect.stringContaining('details=Unexpected server error.'));
    });
  });

  test('always shows image chip thumbnails and has no Thumbnails switch', () => {
    const { container } = render(
      <ImagesToPartsTab
        projectId="proj-1"
        parts={[]}
        images={[
          { id: 'img-a', filename: 'unassigned-a.png' },
          { id: 'img-b', filename: 'unassigned-b.png' },
        ]}
      />
    );

    expect(container.querySelectorAll('.image-part-chip-thumbnail')).toHaveLength(2);
    expect(screen.queryByLabelText('Show image thumbnails')).not.toBeInTheDocument();
    expect(screen.queryByText('Thumbnails')).not.toBeInTheDocument();
  });

  test('keeps same-name images distinct and moves only the dragged duplicate to a part', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({}) });

    render(
      <ImagesToPartsTab
        projectId="proj-img"
        parts={[{ id: 'part-1', serial_number: 'IMG-001', display_name: 'Image Part', metadata: { source_images: [] } }]}
        images={[
          { id: 'scan-a-id', filename: 'scan.png' },
          { id: 'scan-b-id', filename: 'scan.png' },
        ]}
      />
    );

    expect(screen.getByRole('button', { name: 'scan.png' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'scan (1).png' })).toBeInTheDocument();

    fireEvent.dragStart(screen.getByRole('button', { name: 'scan.png' }));
    fireEvent.drop(screen.getByTestId('images-to-parts-target-part-1'));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith('/api/projects/proj-img/parts/image-assignments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: 'scan.png', image_id: 'scan-a-id', to_part_id: 'part-1' }),
      });
    });

    await waitFor(() => expect(screen.getByTestId('images-to-parts-unassigned-target')).toHaveTextContent('scan (1).png'));
    await waitFor(() => expect(screen.getByTestId('images-to-parts-unassigned-target')).not.toHaveTextContent('scan.png'));
  });

  test('claims exact-name files only by UUID and leaves same-name twins unassigned', () => {
    const buckets = buildBuckets({
      parts: [{
        id: 'part-1',
        display_name: 'Part 1',
        metadata: { source_images: [{ image_id: 'scan-a', filename: 'scan.png' }] },
      }],
      images: [
        { id: 'scan-a', filename: 'scan.png', created_at: '2026-01-01T00:00:00Z' },
        { id: 'scan-b', filename: 'scan.png', created_at: '2026-01-02T00:00:00Z' },
      ],
    });

    expect(buckets.partBuckets[0].images.map((image) => image.id)).toEqual(['scan-a']);
    expect(buckets.unassigned.map((image) => [image.id, image.displayName])).toEqual([
      ['scan-b', 'scan (1).png'],
    ]);
  });

  test('keeps ambiguous legacy and stale explicit assignments visible as unassigned', () => {
    const ambiguous = buildBuckets({
      parts: [{
        id: 'part-legacy',
        metadata: { source_images: [{ id: 'unrelated-record-id', filename: 'scan.png' }] },
      }],
      images: [
        { id: 'scan-a', filename: 'scan.png', created_at: '2026-01-01T00:00:00Z' },
        { id: 'scan-b', filename: 'scan.png', created_at: '2026-01-02T00:00:00Z' },
      ],
    });
    expect(ambiguous.partBuckets[0].images).toEqual([]);
    expect(ambiguous.unassigned.map((image) => image.id)).toEqual(['scan-a', 'scan-b']);

    const stale = buildBuckets({
      parts: [{
        id: 'part-stale',
        metadata: { source_images: [{ image_id: 'missing-id', filename: 'unique.png' }] },
      }],
      images: [{ id: 'active-id', filename: 'unique.png' }],
    });
    expect(stale.partBuckets[0].images).toEqual([]);
    expect(stale.unassigned.map((image) => image.id)).toEqual(['active-id']);
  });

  test('ignores unrelated source record ids when resolving a unique legacy filename', () => {
    const buckets = buildBuckets({
      parts: [{
        id: 'part-legacy',
        metadata: { source_images: [{ id: 'source-row-id', filename: 'unique.png' }] },
      }],
      images: [{ id: 'image-uuid', filename: 'unique.png' }],
    });

    expect(buckets.partBuckets[0].images.map((image) => image.id)).toEqual(['image-uuid']);
    expect(buckets.unassigned).toEqual([]);
  });

  test('Simple: groups by a clicked piece and Assign Parts creates parts named with the captured value', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async (url, options = {}) => {
      if (url === '/api/projects/proj-1/parts') {
        const payload = JSON.parse(options.body);
        return { ok: true, json: async () => ({ id: `part-${payload.serial_number}`, serial_number: payload.serial_number, display_name: payload.display_name }) };
      }
      return { ok: true, json: async () => ({}) };
    });
    const onAssignmentsChanged = jest.fn().mockResolvedValue();

    render(
      <ImagesToPartsTab
        projectId="proj-1"
        parts={[]}
        images={[
          { id: 'img-1', filename: 'L1_SN1_front.png' },
          { id: 'img-2', filename: 'L1_SN1_back.png' },
          { id: 'img-3', filename: 'L1_SN2_front.png' },
          { id: 'img-4', filename: 'L1_SN2_back.png' },
          { id: 'img-5', filename: 'L2_SN1_front.png' },
          { id: 'img-6', filename: 'L2_SN1_back.png' },
          { id: 'img-7', filename: 'L2_SN2_front.png' },
          { id: 'img-8', filename: 'L2_SN2_back.png' },
        ]}
        onAssignmentsChanged={onAssignmentsChanged}
        setError={jest.fn()}
      />
    );

    // Nothing is grouped until a delimiter and a piece are chosen.
    expect(screen.getByRole('textbox', { name: 'Delimiter' })).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Assign Parts' })).toBeDisabled();
    groupBySimple('_', 2);

    expect(previewPartOptions()).toEqual(['Part SN1 (4 images)', 'Part SN2 (4 images)']);
    expect(screen.getByRole('heading', { name: 'Part SN1' })).toBeInTheDocument();
    expect(previewFiles()).toContain('L2_SN1_back.png');
    showPreviewPart('sn2');
    expect(previewFiles()).toContain('L2_SN2_back.png');

    fireEvent.click(screen.getByRole('button', { name: 'Assign Parts' }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledWith('/api/projects/proj-1/parts', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ serial_number: 'SN1', display_name: 'SN1' }),
    })));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledWith('/api/projects/proj-1/parts/image-assignments', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ filename: 'L2_SN2_back.png', image_id: 'img-8', to_part_id: 'part-SN2' }),
    })));
    await waitFor(() => expect(onAssignmentsChanged).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'SN1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'SN2' })).toBeInTheDocument();
  });

  test('Simple: any delimiter text works, including spaces and multi-character delimiters', () => {
    render(
      <ImagesToPartsTab
        projectId="proj-1"
        parts={[]}
        images={[
          { id: 'a', filename: 'Bracket A12 SN 3301 top.png' },
          { id: 'b', filename: 'Bracket A12 SN 3301 side.png' },
          { id: 'c', filename: 'Bracket A12 SN 3302 top.png' },
        ]}
      />
    );
    groupBySimple(' ', 4);
    expect(previewPartOptions()).toEqual(['Part 3301 (2 images)', 'Part 3302 (1 image)']);

    setDelimiter('A12 ');
    // The sample is the first unassigned image (sorted): "Bracket A12 SN 3301 side".
    expect(screen.getByRole('button', { name: /^Piece 2:/ })).toHaveTextContent('SN 3301 side');
  });

  test('Pattern: click order of extracted pieces sets grouping and naming order', () => {
    render(
      <ImagesToPartsTab
        projectId="proj-1"
        parts={[]}
        images={[
          { id: '1', filename: 'MC5007 LOT-06 SN 06001_V1.jpg' },
          { id: '2', filename: 'MC5007  lot-06  sn 06001_V2.jpg' },
          { id: '3', filename: 'MC5007 LOT-06 SN 06002_V1.jpg' },
          { id: '4', filename: 'notes-overview.png' },
        ]}
      />
    );
    setPattern('{model} LOT-{lot} SN {serial}_{view}');

    const values = within(screen.getByRole('group', { name: 'Sample filename values' }));
    expect(values.getAllByRole('button').map((chip) => chip.getAttribute('aria-label')))
      // Sample = first unassigned image in sorted order: "MC5007  lot-06  sn 06001_V2".
      .toEqual(['model: MC5007', 'lot: 06', 'serial: 06001', 'view: V2']);
    expect(screen.queryByText('Group parts by')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Add field to group parts by' })).not.toBeInTheDocument();

    clickField('lot');
    clickField('serial');
    expect(values.getByRole('button', { name: 'lot: 06' })).toHaveTextContent('#1');
    expect(values.getByRole('button', { name: 'serial: 06001' })).toHaveTextContent('#2');
    expect(values.getByRole('button', { name: 'lot: 06' })).toHaveAttribute('aria-pressed', 'true');
    expect(previewPartOptions()).toEqual(['Part 06-06001 (2 images)', 'Part 06-06002 (1 image)']);
    expect(screen.getByText('06-06001', { selector: 'strong' })).toBeInTheDocument();
    expect(screen.getByText('Matched 3 of 4 unassigned images')).toBeInTheDocument();

    // Unclick lot: serial becomes #1. Click lot again: it goes to the end.
    clickField('lot');
    expect(values.getByRole('button', { name: 'serial: 06001' })).toHaveTextContent('#1');
    expect(previewPartOptions()).toEqual(['Part 06001 (2 images)', 'Part 06002 (1 image)']);
    clickField('lot');
    expect(values.getByRole('button', { name: 'lot: 06' })).toHaveTextContent('#2');
    expect(previewPartOptions()).toEqual(['Part 06001-06 (2 images)', 'Part 06002-06 (1 image)']);

    fireEvent.click(screen.getByRole('button', { name: 'Show 1 unmatched' }));
    expect(within(screen.getByRole('list', { name: 'Unmatched images' })).getByText('notes-overview.png')).toBeInTheDocument();
  });

  test('Pattern: shows clear errors and does not group while the pattern is invalid', () => {
    render(<ImagesToPartsTab projectId="proj-1" parts={[]} images={[{ id: '1', filename: 'a_b.png' }]} />);
    setPattern('{a}{b}');
    expect(screen.getByRole('alert')).toHaveTextContent('nothing between them');
    expect(screen.queryByRole('group', { name: 'Sample filename values' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Assign Parts' })).toBeDisabled();

    // A valid pattern that doesn't fit the sample still offers its pieces, with no value.
    fireEvent.change(screen.getByRole('textbox', { name: 'Pattern' }), { target: { value: '{a}-{b}' } });
    expect(screen.getByRole('alert')).toHaveTextContent('Pattern does not match filename "a_b"');
    const values = within(screen.getByRole('group', { name: 'Sample filename values' }));
    expect(values.getByRole('button', { name: 'a: —' })).toBeInTheDocument();
    clickField('b');
    expect(values.getByRole('button', { name: 'b: —' })).toHaveTextContent('#1');
    expect(screen.queryByText('Part name for sample:')).not.toBeInTheDocument();
  });

  test('Regex: named and numbered groups, ignore case, and upload-style errors', () => {
    render(
      <ImagesToPartsTab
        projectId="proj-1"
        parts={[]}
        images={[
          { id: '1', filename: 'scan-2026-12-20T101500Z-serialAB12C-cam3.png' },
          { id: '2', filename: 'scan-2026-12-20T101530Z-SERIALAB12C-cam4.png' },
        ]}
      />
    );
    setRegex('(');
    expect(screen.getByRole('alert')).toHaveTextContent(/^Invalid regex: /);

    fireEvent.change(screen.getByRole('textbox', { name: 'Regex' }), { target: { value: 'serial(?<serial>[A-Z0-9]+)-cam(\\d)' } });
    addGroupField('serial');
    expect(previewPartOptions()).toEqual(['Part AB12C (1 image)']);
    expect(screen.getByText('Matched 1 of 2 unassigned images')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Ignore case' }));
    expect(previewPartOptions()).toEqual(['Part AB12C (2 images)']);
    // Numbered groups appear as chips too; click order applies.
    clickField('Group 2');
    expect(previewPartOptions()).toEqual(['Part AB12C-3 (1 image)', 'Part AB12C-4 (1 image)']);
  });

  test('Regex: a pattern with no capture groups offers a single Whole match piece', () => {
    render(<ImagesToPartsTab projectId="proj-1" parts={[]} images={[{ id: '1', filename: 'A_SN12_b.png' }]} />);
    setRegex('SN\\d+');
    clickField('Whole match');
    expect(previewPartOptions()).toEqual(['Part SN12 (1 image)']);
  });

  test('Metadata is the last parsing method and the Filename/Metadata switch is gone', () => {
    render(<ImagesToPartsTab projectId="proj-1" parts={[]} images={[{ id: '1', filename: 'a.png', metadata: { lot: '1' } }]} />);
    const options = within(screen.getByRole('combobox', { name: 'Parsing method' })).getAllByRole('option').map((option) => option.textContent);
    expect(options).toEqual(['Simple (delimiter)', 'Pattern', 'Regex', 'Metadata']);
    expect(screen.queryByRole('checkbox', { name: 'Use metadata labels for autoassign' })).not.toBeInTheDocument();
    expect(document.querySelector('.auto-assign-source-switch')).toBeNull();
  });

  test('Metadata: groups by several keys in the chosen order', () => {
    render(
      <ImagesToPartsTab
        projectId="proj-1"
        parts={[]}
        images={[
          { id: '1', filename: 'a.png', metadata: { lot_number: '06', serial_number: '001' } },
          { id: '2', filename: 'b.png', metadata: { lot_number: '06', serial_number: '001' } },
          { id: '3', filename: 'c.png', metadata: { lot_number: '07' } },
        ]}
      />
    );
    useMetadata();
    expect(screen.getByRole('combobox', { name: 'Parsing method' })).toHaveValue('metadata');
    addGroupField('serial_number');
    addGroupField('lot_number');
    expect(previewPartOptions()).toEqual(['Part 001-06 (2 images)']);
    expect(screen.getByText('Matched 2 of 3 unassigned images')).toBeInTheDocument();
    expect(screen.getByText('001-06', { selector: 'strong' })).toBeInTheDocument();
  });

  test('Metadata: "Metadata key" starts empty; the Sample filename picker previews that image\'s values and part name', () => {
    render(
      <ImagesToPartsTab
        projectId="proj-1"
        parts={[]}
        images={[
          { id: '1', filename: 'a.png', metadata: { lot_number: '06', serial_number: 'SN-06001-A' } },
          { id: '2', filename: 'b.png', metadata: { lot_number: '07', serial_number: 'SN-07001-B' } },
          { id: '3', filename: 'c.png', metadata: { lot_number: '08' } },
        ]}
      />
    );
    useMetadata();
    expect(screen.getByText('Metadata key', { selector: 'label' })).toBeInTheDocument();
    const first = screen.getByRole('combobox', { name: 'Metadata key 1' });
    expect(first).toHaveValue('');
    expect(within(first).getAllByRole('option').map((option) => option.textContent)).toEqual(['Choose a key…', 'lot_number', 'serial_number']);
    expect(screen.queryByRole('textbox', { name: 'Sample value' })).not.toBeInTheDocument();
    const sample = screen.getByRole('combobox', { name: 'Sample filename' });
    expect(within(sample).getAllByRole('option').map((option) => option.textContent)).toEqual(['a.png', 'b.png', 'c.png']);
    expect(sample).toHaveValue('a.png');
    expect(previewPartOptions()).toEqual([]);
    expect(screen.queryByText('Part name for sample:')).not.toBeInTheDocument();

    addMetadataKey('lot_number');
    expect(screen.getByRole('combobox', { name: 'Metadata key 2' })).toHaveValue('');
    addMetadataKey('serial_number');
    const values = () => within(screen.getByRole('list', { name: 'Sample metadata values' }));
    expect(values().getAllByRole('listitem').map((item) => item.textContent)).toEqual(['#1lot_number06', '#2serial_numberSN-06001-A']);
    expect(screen.getByText('06-SN-06001-A', { selector: 'strong' })).toBeInTheDocument();
    // Every key is used, so no empty dropdown is offered.
    expect(screen.queryByRole('combobox', { name: 'Metadata key 3' })).not.toBeInTheDocument();

    // Choosing another sample previews that image's part name.
    fireEvent.change(sample, { target: { value: 'b.png' } });
    expect(values().getAllByRole('listitem').map((item) => item.textContent)).toEqual(['#1lot_number07', '#2serial_numberSN-07001-B']);
    expect(screen.getByText('07-SN-07001-B', { selector: 'strong' })).toBeInTheDocument();

    // An image missing a key shows "—", a warning, and no part name.
    fireEvent.change(sample, { target: { value: 'c.png' } });
    expect(values().getAllByRole('listitem')[1]).toHaveTextContent('serial_number—');
    expect(screen.getByRole('alert')).toHaveTextContent("This image has no value for serial_number, so it won't be grouped.");
    expect(screen.queryByText('Part name for sample:')).not.toBeInTheDocument();
    expect(screen.getByText('Matched 2 of 3 unassigned images')).toBeInTheDocument();
  });

  test('Metadata: keys can be removed with ×, including the first, and the rest shift left', () => {
    const images = [{ id: '1', filename: 'a.png', metadata: { lot: '06', serial: '1', view: 'top' } }];
    render(<ImagesToPartsTab projectId="proj-1" parts={[]} images={images} />);
    useMetadata();
    addMetadataKey('lot');
    addMetadataKey('serial');
    addMetadataKey('view');
    expect(previewPartOptions()).toEqual(['Part 06-1-top (1 image)']);

    fireEvent.click(screen.getByRole('button', { name: 'Remove metadata key lot' }));
    expect(screen.getByRole('combobox', { name: 'Metadata key 1' })).toHaveValue('serial');
    expect(screen.getByRole('combobox', { name: 'Metadata key 2' })).toHaveValue('view');
    expect(previewPartOptions()).toEqual(['Part 1-top (1 image)']);

    // "Choose a key…" also clears a key.
    fireEvent.change(screen.getByRole('combobox', { name: 'Metadata key 1' }), { target: { value: '' } });
    expect(screen.getByRole('combobox', { name: 'Metadata key 1' })).toHaveValue('view');
    fireEvent.click(screen.getByRole('button', { name: 'Remove metadata key view' }));
    expect(screen.getByRole('combobox', { name: 'Metadata key 1' })).toHaveValue('');
    expect(screen.queryByRole('button', { name: /^Remove metadata key/ })).not.toBeInTheDocument();
    expect(previewPartOptions()).toEqual([]);
  });

  test('Metadata: a chosen key can be replaced, and keys in use are hidden from the other dropdowns', () => {
    render(<ImagesToPartsTab projectId="proj-1" parts={[]} images={[{ id: '1', filename: 'a.png', metadata: { lot: '06', serial: '1', view: 'top' } }]} />);
    useMetadata();
    addMetadataKey('lot');
    addMetadataKey('serial');
    const optionsOf = (name) => within(screen.getByRole('combobox', { name })).getAllByRole('option').map((option) => option.value);
    expect(optionsOf('Metadata key 1')).toEqual(['', 'lot', 'view']);
    expect(optionsOf('Metadata key 2')).toEqual(['', 'serial', 'view']);
    expect(optionsOf('Metadata key 3')).toEqual(['', 'view']);

    fireEvent.change(screen.getByRole('combobox', { name: 'Metadata key 1' }), { target: { value: 'view' } });
    expect(previewPartOptions()).toEqual(['Part top-1 (1 image)']);
  });

  test('Metadata: the sample picker is shared with the filename methods', () => {
    render(<ImagesToPartsTab projectId="proj-1" parts={[]} images={[{ id: '1', filename: 'a_1.png', metadata: { k: 'x' } }, { id: '2', filename: 'b_2.png', metadata: { k: 'y' } }]} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Sample filename' }), { target: { value: 'b_2.png' } });
    useMetadata();
    expect(screen.getByRole('combobox', { name: 'Sample filename' })).toHaveValue('b_2.png');
    addMetadataKey('k');
    expect(screen.getByText('y', { selector: 'strong' })).toBeInTheDocument();
  });

  test('Metadata: Ignore case is on by default; turning it off splits values that differ only in case', () => {
    render(
      <ImagesToPartsTab
        projectId="proj-1"
        parts={[]}
        images={[
          { id: '1', filename: 'a.png', metadata: { serial: 'SN06001' } },
          { id: '2', filename: 'b.png', metadata: { serial: 'sn06001' } },
        ]}
      />
    );
    useMetadata();
    addGroupField('serial');
    const ignoreCase = screen.getByRole('checkbox', { name: 'Ignore case' });
    expect(ignoreCase).toBeChecked();
    expect(previewPartOptions()).toEqual(['Part SN06001 (2 images)']);
    fireEvent.click(ignoreCase);
    expect(previewPartOptions()).toEqual(['Part sn06001 (1 image)', 'Part SN06001 (1 image)']);
  });

  test('Metadata with Ignore case off matches existing parts exactly', () => {
    render(
      <ImagesToPartsTab
        projectId="proj-1"
        parts={[{ id: 'x', serial_number: 'SN06001', display_name: 'SN06001', metadata: { source_images: [] } }]}
        images={[{ id: '1', filename: 'a.png', metadata: { serial: 'sn06001' } }]}
      />
    );
    useMetadata();
    addGroupField('serial');
    const preview = () => within(screen.getByRole('region', { name: 'Autoassign part preview' }));
    expect(preview().getByText('Existing')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ignore case' }));
    expect(preview().getByText('New')).toBeInTheDocument();
  });

  test('the four methods keep the same rows in the same order, so the layout does not jump', () => {
    const { container } = render(<ImagesToPartsTab projectId="proj-1" parts={[]} images={[{ id: '1', filename: 'a_b.png', metadata: { lot: '1' } }]} />);
    const rowLabels = () => Array.from(container.querySelectorAll('.filename-grouping > .filename-grouping-row > label:first-child, .filename-grouping > .filename-grouping-method > .filename-grouping-row > label:first-child'))
      .map((label) => label.textContent);
    const expected = {
      simple: ['Parsing method', 'Sample filename', 'Delimiter'],
      pattern: ['Parsing method', 'Sample filename', 'Pattern'],
      regex: ['Parsing method', 'Sample filename', 'Regex'],
      metadata: ['Parsing method', 'Metadata key', 'Sample filename'],
    };
    Object.entries(expected).forEach(([method, labels]) => {
      setMethod(method);
      expect(rowLabels()).toEqual(labels);
      expect(screen.getByRole('button', { name: /How does this work\?/ })).toBeInTheDocument();
    });
  });

  test('the help toggle is collapsed by default and shows an example for the selected method', () => {
    render(<ImagesToPartsTab projectId="proj-1" parts={[]} images={[{ id: '1', filename: 'a_b.png' }]} />);
    const toggle = screen.getByRole('button', { name: /How does this work\?/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('note')).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(screen.getByRole('note')).toHaveTextContent('D1001_LOT01_SN0001_front.png');
    expect(screen.getByRole('note')).toHaveTextContent('06-06001');

    setMethod('pattern');
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /How does this work\?/ }));
    expect(screen.getByRole('note')).toHaveTextContent('{model} LOT-{lot} SN {serial}_{view}');

    setMethod('regex');
    fireEvent.click(screen.getByRole('button', { name: /How does this work\?/ }));
    expect(screen.getByRole('note')).toHaveTextContent('serial(?<serial>[A-Z0-9]+)-cam');

    setMethod('metadata');
    fireEvent.click(screen.getByRole('button', { name: /How does this work\?/ }));
    expect(screen.getByRole('note')).toHaveTextContent('lot_number');
    expect(screen.getByRole('note')).toHaveTextContent('06-06001');
  });

  test('the sample filename can be changed and drives the pieces shown', () => {
    render(<ImagesToPartsTab projectId="proj-1" parts={[]} images={[{ id: '1', filename: 'a_b.png' }, { id: '2', filename: 'x_y_z.png' }]} />);
    setDelimiter('_');
    expect(screen.getAllByRole('button', { name: /^Piece \d:/ })).toHaveLength(2);
    fireEvent.change(screen.getByRole('combobox', { name: 'Sample filename' }), { target: { value: 'x_y_z.png' } });
    expect(screen.getAllByRole('button', { name: /^Piece \d:/ })).toHaveLength(3);
  });

  test('settings are remembered per project in this browser', () => {
    const { unmount } = render(<ImagesToPartsTab projectId="proj-1" parts={[]} images={[{ id: '1', filename: 'MC5007 LOT-06 SN 06001_V1.jpg' }]} />);
    setPattern('{model} LOT-{lot} SN {serial}_{view}');
    addGroupField('serial');
    unmount();

    const view = render(<ImagesToPartsTab projectId="proj-1" parts={[]} images={[{ id: '1', filename: 'MC5007 LOT-06 SN 06001_V1.jpg' }]} />);
    expect(screen.getByRole('combobox', { name: 'Parsing method' })).toHaveValue('pattern');
    expect(screen.getByRole('textbox', { name: 'Pattern' })).toHaveValue('{model} LOT-{lot} SN {serial}_{view}');
    expect(previewPartOptions()).toEqual(['Part 06001 (1 image)']);

    view.rerender(<ImagesToPartsTab projectId="proj-2" parts={[]} images={[{ id: '1', filename: 'MC5007 LOT-06 SN 06001_V1.jpg' }]} />);
    expect(screen.getByRole('combobox', { name: 'Parsing method' })).toHaveValue('simple');
    expect(previewPartOptions()).toEqual([]);
  });

  test('existing parts match regardless of case and punctuation, so no duplicate is created', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({}) });
    render(
      <ImagesToPartsTab
        projectId="proj-1"
        parts={[{ id: 'part-x', serial_number: 'SN-12', display_name: 'SN-12', metadata: { source_images: [] } }]}
        images={[{ id: '1', filename: 'L1_sn12_front.png' }]}
        onAssignmentsChanged={jest.fn().mockResolvedValue()}
      />
    );
    groupBySimple('_', 2);
    expect(within(screen.getByRole('region', { name: 'Autoassign part preview' })).getByText('Existing')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Assign Parts' }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledWith('/api/projects/proj-1/parts/image-assignments', expect.objectContaining({
      body: JSON.stringify({ filename: 'L1_sn12_front.png', image_id: '1', to_part_id: 'part-x' }),
    })));
    expect(fetchSpy).not.toHaveBeenCalledWith('/api/projects/proj-1/parts', expect.anything());
  });

});

test('opens a single-image viewer for a one-frame TIFF instead of a stack preview', async () => {
  const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
    ok: true,
    json: async () => ({}),
  });

  render(
    <ImagesToPartsTab
      projectId="proj-1"
      parts={[{ id: 'part-1', serial_number: 'SN-001', display_name: 'Part 1', metadata: { source_images: [{ filename: 'slice.tif', image_id: 'img-tiff' }] } }]}
      images={[{ id: 'img-tiff', filename: 'slice.tif', metadata: { tiff_dimensionality: '2d', load_mode: 'single_image', frame_count: 1 } }]}
    />
  );

  fireEvent.click(screen.getByRole('button', { name: 'slice.tif' }));

  const dialog = await screen.findByRole('dialog', { name: 'slice.tif' });
  expect(within(dialog).getByRole('img', { name: 'slice.tif' })).toHaveAttribute('src', '/api/images/img-tiff/content');
  expect(within(dialog).queryByText('Multi-image volume preview')).not.toBeInTheDocument();
  expect(fetchSpy).not.toHaveBeenCalled();
});

// Red team: legacy volume records (and multi-frame TIFFs from before volume
// uploads were rejected) must open the plain single-image viewer. No volume
// metadata or slice requests are made and no slice controls are shown.
test.each([
  ['legacy.npy', { load_mode: 'volume', volume_shape: [4, 8, 8] }],
  ['legacy.npz', {}],
  ['legacy.inspiro', {}],
  ['stack.tif', { tiff_dimensionality: '3d', load_mode: 'volume', frame_count: 12 }],
])('opens the single-image viewer for legacy volume image %s', async (filename, metadata) => {
  const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({}) });

  render(
    <ImagesToPartsTab
      projectId="proj-1"
      parts={[{ id: 'part-1', serial_number: 'SN-001', display_name: 'Part 1', metadata: { source_images: [{ filename, image_id: 'img-legacy' }] } }]}
      images={[{ id: 'img-legacy', filename, metadata }]}
    />
  );

  fireEvent.click(screen.getByRole('button', { name: filename }));

  const dialog = await screen.findByRole('dialog', { name: filename });
  expect(within(dialog).getByRole('img', { name: filename })).toHaveAttribute('src', '/api/images/img-legacy/content');
  expect(within(dialog).queryByText('Multi-image volume preview')).not.toBeInTheDocument();
  expect(within(dialog).queryByLabelText('Slice axis')).not.toBeInTheDocument();
  expect(screen.queryByTestId('volume-slice-stage')).not.toBeInTheDocument();
  expect(fetchSpy).not.toHaveBeenCalled();
});

describe('ImagesToPartsTab: Unload All Parts', () => {
  const originalFetch = global.fetch;
  const UNLOAD_PARTS = [
    { id: 'part-1', serial_number: 'SN-001', display_name: 'Part 1', metadata: { source_images: [{ filename: 'assigned-a.png', image_id: 'img-a' }] } },
    { id: 'part-2', serial_number: 'SN-002', display_name: 'Part 2', metadata: { source_images: [] } },
  ];
  const UNLOAD_IMAGES = [
    { id: 'img-a', filename: 'assigned-a.png' },
    { id: 'img-b', filename: 'unassigned-b.png' },
  ];
  const REFRESH_WARNING = 'Unloaded 2 parts, but project data could not be refreshed. Reload the project to verify its current parts before trying again.';

  function deferred() {
    let resolve;
    const promise = new Promise((resolvePromise) => { resolve = resolvePromise; });
    return { promise, resolve };
  }

  function renderTab(props = {}) {
    return render(
      <ImagesToPartsTab projectId="project-1" parts={UNLOAD_PARTS} images={UNLOAD_IMAGES} {...props} />,
    );
  }

  afterEach(() => {
    jest.restoreAllMocks();
    if (originalFetch) global.fetch = originalFetch;
    else delete global.fetch;
  });

  test('renders the button directly to the right of Assign Parts, not in the parts column header', () => {
    renderTab();
    const assignButton = screen.getByRole('button', { name: 'Assign Parts' });
    const unloadButton = screen.getByRole('button', { name: 'Unload All Parts (2)' });
    expect(unloadButton).toBeEnabled();
    expect(unloadButton).toHaveClass('btn-danger');
    expect(assignButton.parentElement).toBe(unloadButton.parentElement);
    expect(assignButton.nextElementSibling).toBe(unloadButton);
    expect(within(screen.getByRole('region', { name: 'Automatically assign images to parts' })).getByRole('button', { name: 'Unload All Parts (2)' })).toBe(unloadButton);

    const header = screen.getByRole('heading', { name: 'Parts', level: 3 }).closest('.parts-column-header');
    expect(within(header).getByRole('button', { name: 'Create new part' })).toBeEnabled();
    expect(within(header).queryByRole('button', { name: /Unload All Parts/ })).not.toBeInTheDocument();
  });

  test('does nothing when the native confirmation is cancelled', () => {
    const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(false);
    global.fetch = jest.fn();
    const onPartsUnloaded = jest.fn();
    renderTab({ onPartsUnloaded });

    fireEvent.click(screen.getByRole('button', { name: 'Unload All Parts (2)' }));

    expect(confirmSpy).toHaveBeenCalledWith(
      'Unload all 2 parts from this project?\n\nImages and batches will be preserved. This cannot be undone.',
    );
    expect(global.fetch).not.toHaveBeenCalled();
    expect(onPartsUnloaded).not.toHaveBeenCalled();
    expect(screen.getByText('Part 1')).toBeInTheDocument();
  });

  test('disables unloading when the project has zero parts', () => {
    const confirmSpy = jest.spyOn(window, 'confirm');
    global.fetch = jest.fn();
    renderTab({ parts: [] });

    const unloadButton = screen.getByRole('button', { name: 'Unload All Parts (0)' });
    expect(unloadButton).toBeDisabled();
    fireEvent.click(unloadButton);
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('locked projects show Create new part and Unload All Parts disabled and inert', () => {
    const confirmSpy = jest.spyOn(window, 'confirm');
    const promptSpy = jest.spyOn(window, 'prompt');
    global.fetch = jest.fn();
    renderTab({ readOnly: true });

    const createButton = screen.getByRole('button', { name: 'Create new part' });
    const unloadButton = screen.getByRole('button', { name: 'Unload All Parts (2)' });
    expect(createButton).toBeDisabled();
    expect(unloadButton).toBeDisabled();
    expect(unloadButton).toHaveAttribute('title', 'This project is read-only.');
    fireEvent.click(createButton);
    fireEvent.click(unloadButton);
    expect(promptSpy).not.toHaveBeenCalled();
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('unloads all parts with one DELETE, moves images to Unassigned, and refreshes', async () => {
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 204 });
    const setError = jest.fn();
    const onPartsUnloaded = jest.fn().mockResolvedValue('fresh');
    renderTab({ onPartsUnloaded, setError });

    fireEvent.click(screen.getByRole('button', { name: 'Unload All Parts (2)' }));

    await waitFor(() => expect(onPartsUnloaded).toHaveBeenCalledTimes(1));
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledWith('/api/projects/project-1/parts', { method: 'DELETE' });
    expect(setError).toHaveBeenLastCalledWith(null);
    expect(screen.queryByText('Part 1')).not.toBeInTheDocument();
    expect(screen.queryByText('Part 2')).not.toBeInTheDocument();
    const unassigned = screen.getByTestId('images-to-parts-unassigned-target');
    expect(within(unassigned).getByRole('button', { name: 'assigned-a.png' })).toBeInTheDocument();
    expect(within(unassigned).getByRole('button', { name: 'unassigned-b.png' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unload All Parts (0)' })).toBeDisabled();
  });

  test('reports a failed delete through setError and leaves parts and refresh untouched', async () => {
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 503 });
    const setError = jest.fn();
    const onPartsUnloaded = jest.fn();
    renderTab({ onPartsUnloaded, setError });

    fireEvent.click(screen.getByRole('button', { name: 'Unload All Parts (2)' }));

    await waitFor(() => expect(setError).toHaveBeenLastCalledWith(
      'Failed to unload all parts (503) | attempted=DELETE /api/projects/project-1/parts',
    ));
    expect(onPartsUnloaded).not.toHaveBeenCalled();
    expect(screen.getByText('Part 1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unload All Parts (2)' })).toBeEnabled();
  });

  test('includes server detail and request id when bulk deletion returns a 500', async () => {
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
      headers: { get: (name) => (name === 'x-request-id' ? 'bulk-request-123' : null) },
      clone: () => ({
        json: async () => ({
          detail: 'Unexpected server error.',
          error_context: { method: 'DELETE', path: '/api/projects/project-1/parts', request_id: 'context-bulk-request-123' },
        }),
      }),
    });
    const setError = jest.fn();
    renderTab({ onPartsUnloaded: jest.fn(), setError });

    fireEvent.click(screen.getByRole('button', { name: 'Unload All Parts (2)' }));

    await waitFor(() => expect(setError).toHaveBeenCalledWith(expect.stringContaining('request_id=bulk-request-123')));
    const message = setError.mock.calls[setError.mock.calls.length - 1][0];
    expect(message).toContain('Failed to unload all parts (500 Internal Server Error)');
    expect(message).toContain('attempted=DELETE /api/projects/project-1/parts');
    expect(message).toContain('details=Unexpected server error.');
  });

  test.each([false, 'error', 'stale'])(
    'reports refresh outcome %p after deletion and blocks a repeat against stale props',
    async (refreshOutcome) => {
      const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);
      global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 204 });
      const setError = jest.fn();
      const onPartsUnloaded = jest.fn().mockResolvedValue(refreshOutcome);
      const { rerender } = renderTab({ onPartsUnloaded, setError });

      fireEvent.click(screen.getByRole('button', { name: 'Unload All Parts (2)' }));

      await waitFor(() => expect(setError).toHaveBeenLastCalledWith(REFRESH_WARNING));
      const unloadButton = screen.getByRole('button', { name: 'Unload All Parts (0)' });
      expect(unloadButton).toBeDisabled();
      fireEvent.click(unloadButton);
      expect(confirmSpy).toHaveBeenCalledTimes(1);
      expect(global.fetch).toHaveBeenCalledTimes(1);

      rerender(
        <ImagesToPartsTab
          projectId="project-1"
          parts={[{ id: 'part-3', serial_number: 'SN-003', display_name: 'Part 3', metadata: { source_images: [] } }]}
          images={UNLOAD_IMAGES}
          onPartsUnloaded={onPartsUnloaded}
          setError={setError}
        />,
      );
      expect(screen.getByRole('button', { name: 'Unload All Parts (1)' })).toBeEnabled();
    },
  );

  test('reports a refresh exception as a post-delete warning, not a delete failure', async () => {
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 204 });
    const setError = jest.fn();
    renderTab({ onPartsUnloaded: jest.fn().mockRejectedValue(new Error('refresh unavailable')), setError });

    fireEvent.click(screen.getByRole('button', { name: 'Unload All Parts (2)' }));

    await waitFor(() => expect(setError).toHaveBeenLastCalledWith(REFRESH_WARNING));
    expect(setError).not.toHaveBeenCalledWith(expect.stringContaining('Failed to unload all parts'));
    expect(screen.getByRole('button', { name: 'Unload All Parts (0)' })).toBeDisabled();
  });

  test('blocks repeat submissions while the first deletion is in flight', async () => {
    const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);
    const pendingDelete = deferred();
    global.fetch = jest.fn().mockReturnValue(pendingDelete.promise);
    const onPartsUnloaded = jest.fn().mockResolvedValue('fresh');
    renderTab({ onPartsUnloaded });

    const unloadButton = screen.getByRole('button', { name: 'Unload All Parts (2)' });
    fireEvent.click(unloadButton);
    fireEvent.click(unloadButton);

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Unloading All Parts...' })).toBeDisabled();

    pendingDelete.resolve({ ok: true, status: 204 });
    await waitFor(() => expect(onPartsUnloaded).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: 'Unload All Parts (0)' })).toBeDisabled();
  });

  test('ignores a delete that resolves after the user switched projects', async () => {
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    const pendingDelete = deferred();
    global.fetch = jest.fn().mockReturnValue(pendingDelete.promise);
    const setError = jest.fn();
    const onPartsUnloaded = jest.fn();
    const { rerender } = renderTab({ onPartsUnloaded, setError });

    fireEvent.click(screen.getByRole('button', { name: 'Unload All Parts (2)' }));
    rerender(
      <ImagesToPartsTab projectId="project-2" parts={UNLOAD_PARTS} images={UNLOAD_IMAGES} onPartsUnloaded={onPartsUnloaded} setError={setError} />,
    );
    expect(screen.getByRole('button', { name: 'Unload All Parts (2)' })).toBeEnabled();

    pendingDelete.resolve({ ok: true, status: 204 });
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(onPartsUnloaded).not.toHaveBeenCalled();
    expect(screen.getByText('Part 1')).toBeInTheDocument();
  });
});

describe('ImagesToPartsTab: background refresh after assignments', () => {
  const originalFetch = global.fetch;
  const BASE_IMAGES = [
    { id: 'img-1', filename: 'SN1_a.png' },
    { id: 'img-2', filename: 'SN1_b.png' },
    { id: 'img-3', filename: 'SN2_a.png' },
  ];
  const partWith = (id, name, imageIds = []) => ({
    id,
    serial_number: name,
    display_name: name,
    metadata: { source_images: imageIds.map((imageId) => ({ image_id: imageId, filename: BASE_IMAGES.find((img) => img.id === imageId).filename })) },
  });

  function deferred() {
    let resolve;
    const promise = new Promise((resolvePromise) => { resolve = resolvePromise; });
    return { promise, resolve };
  }

  afterEach(() => {
    jest.restoreAllMocks();
    if (originalFetch) global.fetch = originalFetch;
    else delete global.fetch;
  });

  const dragTo = (filename, targetTestId) => {
    fireEvent.dragStart(screen.getByRole('button', { name: filename }));
    const target = screen.getByTestId(targetTestId);
    const dropEvent = createEvent.drop(target);
    fireEvent(target, dropEvent);
    return dropEvent;
  };

  test('drops call preventDefault so the browser never navigates to the dragged image', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    render(<ImagesToPartsTab projectId="p" parts={[partWith('part-1', 'Part 1')]} images={BASE_IMAGES} onAssignmentsChanged={jest.fn().mockResolvedValue('fresh')} />);

    const toPart = dragTo('SN1_a.png', 'images-to-parts-target-part-1');
    expect(toPart.defaultPrevented).toBe(true);
    await waitFor(() => expect(within(screen.getByTestId('images-to-parts-target-part-1')).getByRole('button', { name: 'SN1_a.png' })).toBeInTheDocument());

    const toUnassigned = dragTo('SN1_a.png', 'images-to-parts-unassigned-target');
    expect(toUnassigned.defaultPrevented).toBe(true);
    await waitFor(() => expect(within(screen.getByTestId('images-to-parts-unassigned-target')).getByRole('button', { name: 'SN1_a.png' })).toBeInTheDocument());
  });

  test('keeps autoassign settings and the Unassigned selection when parts reload after an assignment', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    const onAssignmentsChanged = jest.fn().mockResolvedValue('fresh');
    const parts = [partWith('part-1', 'Part 1')];
    const { rerender } = render(
      <ImagesToPartsTab projectId="p" parts={parts} images={BASE_IMAGES} onAssignmentsChanged={onAssignmentsChanged} />,
    );

    setRegex('SN(\\d+)');
    addGroupField('Group 1');
    const unassigned = () => within(screen.getByTestId('images-to-parts-unassigned-target'));
    fireEvent.click(unassigned().getByRole('button', { name: 'SN2_a.png' }));
    expect(unassigned().getByRole('button', { name: 'SN2_a.png' })).toHaveClass('selected');
    fireEvent.change(screen.getByRole('combobox', { name: 'Preview part' }), { target: { value: '2' } });

    dragTo('SN1_a.png', 'images-to-parts-target-part-1');
    await waitFor(() => expect(onAssignmentsChanged).toHaveBeenCalledTimes(1));

    // The parent delivers the reloaded parts (new array reference, same project).
    rerender(
      <ImagesToPartsTab projectId="p" parts={[partWith('part-1', 'Part 1', ['img-1'])]} images={BASE_IMAGES} onAssignmentsChanged={onAssignmentsChanged} />,
    );

    expect(screen.getByRole('textbox', { name: 'Regex' })).toHaveValue('SN(\\d+)');
    expect(unassigned().getByRole('button', { name: 'SN2_a.png' })).toHaveClass('selected');
    // The previewed part is kept too.
    expect(screen.getByRole('combobox', { name: 'Preview part' })).toHaveValue('2');
    expect(within(screen.getByTestId('images-to-parts-target-part-1')).getByRole('button', { name: 'SN1_a.png' })).toBeInTheDocument();
  });

  test('a reload that lands between fast successive drags does not snap moved images back', async () => {
    const assignResponses = [];
    global.fetch = jest.fn(() => {
      const next = deferred();
      assignResponses.push(next);
      return next.promise;
    });
    const refreshes = [];
    const onAssignmentsChanged = jest.fn(() => {
      const next = deferred();
      refreshes.push(next);
      return next.promise;
    });
    const parts = [partWith('part-1', 'Part 1')];
    const { rerender } = render(
      <ImagesToPartsTab projectId="p" parts={parts} images={BASE_IMAGES} onAssignmentsChanged={onAssignmentsChanged} />,
    );
    const partCard = () => within(screen.getByTestId('images-to-parts-target-part-1'));

    dragTo('SN1_a.png', 'images-to-parts-target-part-1');
    await act(async () => { assignResponses[0].resolve({ ok: true, json: async () => ({}) }); });
    expect(partCard().getByRole('button', { name: 'SN1_a.png' })).toBeInTheDocument();
    expect(onAssignmentsChanged).toHaveBeenCalledTimes(1);

    // Second drag starts while the first refresh is still loading.
    dragTo('SN1_b.png', 'images-to-parts-target-part-1');

    // The first refresh lands with server data that predates the second drag.
    rerender(
      <ImagesToPartsTab projectId="p" parts={[partWith('part-1', 'Part 1', ['img-1'])]} images={BASE_IMAGES} onAssignmentsChanged={onAssignmentsChanged} />,
    );
    await act(async () => { refreshes[0].resolve('fresh'); });
    await act(async () => { assignResponses[1].resolve({ ok: true, json: async () => ({}) }); });

    // Both moved images are still in the part; nothing snapped back to Unassigned.
    expect(partCard().getByRole('button', { name: 'SN1_a.png' })).toBeInTheDocument();
    expect(partCard().getByRole('button', { name: 'SN1_b.png' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Saving…');

    // One more refresh is requested after the last save and applies the final server state.
    await waitFor(() => expect(onAssignmentsChanged).toHaveBeenCalledTimes(2));
    rerender(
      <ImagesToPartsTab projectId="p" parts={[partWith('part-1', 'Part 1', ['img-1', 'img-2'])]} images={BASE_IMAGES} onAssignmentsChanged={onAssignmentsChanged} />,
    );
    await act(async () => { refreshes[1].resolve('fresh'); });
    expect(partCard().getByRole('button', { name: 'SN1_a.png' })).toBeInTheDocument();
    expect(partCard().getByRole('button', { name: 'SN1_b.png' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('');
  });

  test('keeps the local view when the background refresh fails', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    const onAssignmentsChanged = jest.fn().mockResolvedValue('error');
    const { rerender } = render(
      <ImagesToPartsTab projectId="p" parts={[partWith('part-1', 'Part 1')]} images={BASE_IMAGES} onAssignmentsChanged={onAssignmentsChanged} />,
    );

    dragTo('SN1_a.png', 'images-to-parts-target-part-1');
    await waitFor(() => expect(onAssignmentsChanged).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(''));
    expect(within(screen.getByTestId('images-to-parts-target-part-1')).getByRole('button', { name: 'SN1_a.png' })).toBeInTheDocument();

    // A later successful reload from the parent is applied normally.
    rerender(
      <ImagesToPartsTab projectId="p" parts={[partWith('part-1', 'Part 1', ['img-1', 'img-3'])]} images={BASE_IMAGES} onAssignmentsChanged={onAssignmentsChanged} />,
    );
    expect(within(screen.getByTestId('images-to-parts-target-part-1')).getByRole('button', { name: 'SN2_a.png' })).toBeInTheDocument();
  });
});

describe('ImagesToPartsTab: single-part autoassign preview', () => {
  // 12 parts (more than the old 8-card limit); SN1 gets 3 images.
  const PREVIEW_IMAGES = [
    { id: 'img-1a', filename: 'L1_SN1_front.png' },
    { id: 'img-1b', filename: 'L1_SN1_back.png' },
    { id: 'img-1c', filename: 'L1_SN1_side.png' },
    ...Array.from({ length: 11 }, (_, index) => ({ id: `img-${index + 2}`, filename: `L1_SN${index + 2}_front.png` })),
  ];
  const optionKeys = () => within(screen.getByRole('combobox', { name: 'Preview part' }))
    .getAllByRole('option').map((option) => option.value);

  function renderPreview(props = {}) {
    const view = render(<ImagesToPartsTab projectId="p" parts={[]} images={PREVIEW_IMAGES} {...props} />);
    setRegex('SN(\\d+)');
    addGroupField('Group 1');
    return view;
  }

  test('replaces the old preview cards with one part at a time', () => {
    const { container } = renderPreview();

    expect(container.querySelector('.auto-assign-preview-list')).toBeNull();
    expect(container.querySelector('.auto-assign-preview-card')).toBeNull();
    const preview = screen.getByRole('region', { name: 'Autoassign part preview' });
    expect(within(preview).getAllByRole('heading')).toHaveLength(1);
    expect(within(preview).getByRole('heading', { name: 'Part 1' })).toBeInTheDocument();
    expect(within(preview).getByText('3 images')).toBeInTheDocument();
    expect(previewFiles()).toEqual(['L1_SN1_back.png', 'L1_SN1_front.png', 'L1_SN1_side.png']);
    // Overall summary next to Assign Parts is kept.
    expect(screen.getByText('12 parts will be updated from 14 images.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Assign Parts' })).toBeEnabled();
  });

  test('every part, including those past the old 8-card limit, is reachable from the dropdown', () => {
    renderPreview();
    expect(optionKeys()).toHaveLength(12);
    expect(previewPartOptions()[0]).toBe('Part 1 (3 images)');

    const last = optionKeys()[11];
    showPreviewPart(last);
    expect(screen.getByRole('heading', { name: `Part ${last}` })).toBeInTheDocument();
    expect(screen.getByText('12 of 12')).toBeInTheDocument();
  });

  test('previous and next step through parts and are disabled at the ends', () => {
    renderPreview();
    const previous = screen.getByRole('button', { name: 'Previous part' });
    const next = screen.getByRole('button', { name: 'Next part' });
    const keys = optionKeys();

    expect(previous).toBeDisabled();
    expect(next).toBeEnabled();
    expect(screen.getByText('1 of 12')).toBeInTheDocument();

    fireEvent.click(next);
    expect(screen.getByRole('combobox', { name: 'Preview part' })).toHaveValue(keys[1]);
    expect(screen.getByText('2 of 12')).toBeInTheDocument();
    expect(previous).toBeEnabled();

    fireEvent.click(previous);
    expect(screen.getByRole('combobox', { name: 'Preview part' })).toHaveValue(keys[0]);

    for (let index = 0; index < 11; index += 1) fireEvent.click(next);
    expect(screen.getByText('12 of 12')).toBeInTheDocument();
    expect(next).toBeDisabled();
    fireEvent.click(next);
    expect(screen.getByText('12 of 12')).toBeInTheDocument();
  });

  test('shows thumbnails for every file and marks parts as New or Existing', () => {
    const { container } = renderPreview({
      parts: [{ id: 'part-sn2', serial_number: '2', display_name: '2', metadata: { source_images: [] } }],
    });
    const preview = screen.getByRole('region', { name: 'Autoassign part preview' });

    expect(container.querySelectorAll('.auto-assign-part-preview-files img.auto-assign-part-preview-thumb')).toHaveLength(3);
    expect(within(preview).getByText('New')).toBeInTheDocument();

    showPreviewPart('2');
    expect(within(preview).getByText('Existing')).toBeInTheDocument();
  });

  test('keeps the selected part when the preview groups change, and falls back when it disappears', () => {
    const partWithImage = (imageId, filename) => [{
      id: 'part-x', serial_number: 'X', display_name: 'X', metadata: { source_images: [{ image_id: imageId, filename }] },
    }];
    const { rerender } = renderPreview();
    showPreviewPart('5');
    expect(screen.getByRole('heading', { name: 'Part 5' })).toBeInTheDocument();

    // Another part's image is assigned elsewhere: groups change, Part 5 stays selected.
    rerender(<ImagesToPartsTab projectId="p" parts={partWithImage('img-1a', 'L1_SN1_front.png')} images={PREVIEW_IMAGES} />);
    expect(screen.getByRole('heading', { name: 'Part 5' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Preview part' })).toHaveValue('5');
    expect(previewPartOptions()[0]).toBe('Part 1 (2 images)');

    // Part 5's only image gets assigned: it leaves the preview and the first part is shown.
    rerender(<ImagesToPartsTab projectId="p" parts={partWithImage('img-5', 'L1_SN5_front.png')} images={PREVIEW_IMAGES} />);
    expect(screen.queryByRole('heading', { name: 'Part 5' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Part 1' })).toBeInTheDocument();
    expect(screen.getByText('1 of 11')).toBeInTheDocument();
  });

  test('clicking a filename opens it in the image viewer with previous/next image navigation', () => {
    renderPreview();
    fireEvent.click(within(screen.getByRole('list', { name: 'Files for part 1' })).getByRole('button', { name: 'L1_SN1_front.png' }));

    let dialog = screen.getByRole('dialog', { name: 'L1_SN1_front.png' });
    expect(within(dialog).getByRole('img', { name: 'L1_SN1_front.png' })).toHaveAttribute('src', '/api/images/img-1a/content');
    expect(within(dialog).getByText('Part 1')).toBeInTheDocument();
    expect(within(dialog).getByText('2 of 3')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Next image' }));
    dialog = screen.getByRole('dialog', { name: 'L1_SN1_side.png' });
    expect(within(dialog).getByText('3 of 3')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Next image' })).toBeDisabled();

    fireEvent.keyDown(document, { key: 'ArrowLeft' });
    fireEvent.keyDown(document, { key: 'ArrowLeft' });
    dialog = screen.getByRole('dialog', { name: 'L1_SN1_back.png' });
    expect(within(dialog).getByText('1 of 3')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Previous image' })).toBeDisabled();
    fireEvent.keyDown(document, { key: 'ArrowLeft' });
    expect(screen.getByRole('dialog', { name: 'L1_SN1_back.png' })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(screen.getByRole('dialog', { name: 'L1_SN1_front.png' })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('image chips outside the preview still open a plain single-image viewer', () => {
    renderPreview();
    fireEvent.click(within(screen.getByTestId('images-to-parts-unassigned-target')).getByRole('button', { name: 'L1_SN1_front.png' }));
    // Clicking an Unassigned chip selects it; double-click opens it.
    fireEvent.doubleClick(within(screen.getByTestId('images-to-parts-unassigned-target')).getByRole('button', { name: 'L1_SN1_front.png' }));
    const dialog = screen.getByRole('dialog', { name: 'L1_SN1_front.png' });
    expect(within(dialog).queryByRole('button', { name: 'Next image' })).not.toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(screen.getByRole('dialog', { name: 'L1_SN1_front.png' })).toBeInTheDocument();
  });

  test('hides the preview when no images match', () => {
    render(<ImagesToPartsTab projectId="p" parts={[]} images={[{ id: 'x', filename: 'nomatch.png' }]} />);
    groupBySimple('_', 1);
    setDelimiter('-');
    setRegex('SN(\\d+)');
    addGroupField('Group 1');
    expect(screen.queryByRole('region', { name: 'Autoassign part preview' })).not.toBeInTheDocument();
    expect(screen.getByText('0 parts will be updated from 0 images.')).toBeInTheDocument();
  });
});

describe('ImagesToPartsTab: Unassigned thumbnail opens the image viewer', () => {
  const IMAGES = [
    { id: 'img-a', filename: 'unassigned-a.png' },
    { id: 'img-b', filename: 'unassigned-b.png' },
  ];
  const unassigned = () => within(screen.getByTestId('images-to-parts-unassigned-target'));
  const chip = (name) => unassigned().getByRole('button', { name });

  afterEach(() => jest.restoreAllMocks());

  test('clicking the thumbnail opens the viewer without changing the selection', () => {
    render(<ImagesToPartsTab projectId="p" parts={[]} images={IMAGES} />);
    fireEvent.click(chip('unassigned-b.png'));
    expect(chip('unassigned-b.png')).toHaveClass('selected');

    fireEvent.click(screen.getByTestId('view-thumbnail-img-a'));

    const dialog = screen.getByRole('dialog', { name: 'unassigned-a.png' });
    expect(within(dialog).getByRole('img', { name: 'unassigned-a.png' })).toHaveAttribute('src', '/api/images/img-a/content');
    expect(chip('unassigned-a.png')).not.toHaveClass('selected');
    expect(chip('unassigned-b.png')).toHaveClass('selected');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('clicking the filename or chip padding still toggles selection and does not open the viewer', () => {
    render(<ImagesToPartsTab projectId="p" parts={[]} images={IMAGES} />);

    fireEvent.click(within(chip('unassigned-a.png')).getByText('unassigned-a.png'));
    expect(chip('unassigned-a.png')).toHaveClass('selected');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(chip('unassigned-a.png'));
    expect(chip('unassigned-a.png')).not.toHaveClass('selected');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('All / None and drag of a selection still work after viewing a thumbnail', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({}) });
    render(
      <ImagesToPartsTab
        projectId="p"
        parts={[{ id: 'part-1', serial_number: 'P1', display_name: 'Part 1', metadata: { source_images: [] } }]}
        images={IMAGES}
        onAssignmentsChanged={jest.fn().mockResolvedValue('fresh')}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    fireEvent.click(screen.getByTestId('view-thumbnail-img-a'));
    fireEvent.click(screen.getByRole('button', { name: 'Close image viewer' }));
    expect(chip('unassigned-a.png')).toHaveClass('selected');
    expect(chip('unassigned-b.png')).toHaveClass('selected');

    // Dragging a selected chip by its thumbnail moves the whole selection.
    fireEvent.dragStart(screen.getByTestId('view-thumbnail-img-a'));
    fireEvent.drop(screen.getByTestId('images-to-parts-target-part-1'));
    const part = within(screen.getByTestId('images-to-parts-target-part-1'));
    await waitFor(() => expect(part.getByRole('button', { name: 'unassigned-b.png' })).toBeInTheDocument());
    expect(part.getByRole('button', { name: 'unassigned-a.png' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'None' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('pressing on a thumbnail does not start a rubber-band selection', () => {
    render(<ImagesToPartsTab projectId="p" parts={[]} images={IMAGES} />);
    const thumbnail = screen.getByTestId('view-thumbnail-img-a');
    fireEvent.mouseDown(thumbnail, { clientX: 5, clientY: 5 });
    fireEvent.mouseMove(window, { clientX: 300, clientY: 300 });
    expect(document.querySelector('.selection-rect')).toBeNull();
    fireEvent.mouseUp(window);
  });

  test('thumbnails in parts keep opening the viewer like the rest of the chip', () => {
    render(
      <ImagesToPartsTab
        projectId="p"
        parts={[{ id: 'part-1', serial_number: 'P1', display_name: 'Part 1', metadata: { source_images: [{ image_id: 'img-a', filename: 'unassigned-a.png' }] } }]}
        images={IMAGES}
      />,
    );
    expect(screen.queryByTestId('view-thumbnail-img-a')).not.toBeInTheDocument();
    const partChip = within(screen.getByTestId('images-to-parts-target-part-1')).getByRole('button', { name: 'unassigned-a.png' });
    fireEvent.click(partChip.querySelector('img'));
    expect(screen.getByRole('dialog', { name: 'unassigned-a.png' })).toBeInTheDocument();
  });

  test('the Some selection modal keeps click-to-select', () => {
    render(<ImagesToPartsTab projectId="p" parts={[]} images={IMAGES} />);
    fireEvent.click(screen.getByRole('button', { name: 'Some' }));
    const someDialog = screen.getByRole('dialog', { name: 'Some selection modal' });
    fireEvent.click(within(someDialog).getByText('unassigned-b.png'));
    expect(chip('unassigned-b.png')).toHaveClass('selected');
  });
});

describe('ImagesToPartsTab: grouping controls details', () => {
  test('pieces show surrounding spaces and their pick order; clicking again unpicks', () => {
    render(<ImagesToPartsTab projectId="g" parts={[]} images={[{ id: '1', filename: 'A - B - C.png' }]} />);
    setDelimiter('-');
    const piece2 = screen.getByRole('button', { name: /^Piece 2:/ });
    expect(piece2).toHaveTextContent('␣B␣');
    clickPiece(3);
    clickPiece(1);
    expect(screen.getByRole('button', { name: /^Piece 3:/ })).toHaveTextContent('#1');
    expect(screen.getByRole('button', { name: /^Piece 1:/ })).toHaveTextContent('#2');
    expect(screen.getByText('C-A', { selector: 'strong' })).toBeInTheDocument();
    clickPiece(3);
    expect(screen.getByRole('button', { name: /^Piece 3:/ })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: /^Piece 1:/ })).toHaveTextContent('#1');
  });

  test('each method keeps its own group-by fields when switching', () => {
    render(<ImagesToPartsTab projectId="g" parts={[]} images={[{ id: '1', filename: 'MC5007 LOT-06 SN 06001_V1.jpg' }]} />);
    groupBySimple(' ', 1);
    expect(previewPartOptions()).toEqual(['Part MC5007 (1 image)']);
    setPattern('{model} LOT-{lot} SN {serial}_{view}');
    expect(previewPartOptions()).toEqual([]);
    addGroupField('serial');
    expect(previewPartOptions()).toEqual(['Part 06001 (1 image)']);
    setMethod('simple');
    expect(previewPartOptions()).toEqual(['Part MC5007 (1 image)']);
  });

  test('switching to Metadata and back keeps the Simple settings', () => {
    render(<ImagesToPartsTab projectId="g" parts={[]} images={[{ id: '1', filename: 'a_b.png', metadata: { lot: '1' } }]} />);
    groupBySimple('_', 2);
    useMetadata();
    expect(screen.queryByRole('textbox', { name: 'Delimiter' })).not.toBeInTheDocument();
    addGroupField('lot');
    expect(previewPartOptions()).toEqual(['Part 1 (1 image)']);
    setMethod('simple');
    expect(screen.getByRole('textbox', { name: 'Delimiter' })).toHaveValue('_');
    expect(previewPartOptions()).toEqual(['Part b (1 image)']);
  });

  test('a filename with too few pieces for the chosen position is listed as unmatched', () => {
    render(<ImagesToPartsTab projectId="g" parts={[]} images={[{ id: '1', filename: 'a_b_c.png' }, { id: '2', filename: 'calibration.png' }]} />);
    groupBySimple('_', 3);
    expect(screen.getByText('Matched 1 of 2 unassigned images')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show 1 unmatched' }));
    expect(within(screen.getByRole('list', { name: 'Unmatched images' })).getByText('calibration.png')).toBeInTheDocument();
  });

  test('demo filename sets group as documented through the UI', () => {
    const set = DEMO_FILENAME_SETS.mixedPattern;
    render(<ImagesToPartsTab projectId="g" parts={[]} images={set.filenames.map((filename, index) => ({ id: `m${index}`, filename }))} />);
    setPattern(set.pattern);
    set.groupByFields.forEach(addGroupField);
    expect(previewPartOptions()).toEqual(Object.entries(set.expectedParts).map(([name, count]) => `Part ${name} (${count} image${count === 1 ? '' : 's'})`));
  });
});
