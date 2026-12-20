import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import OverlaysTab, { buildOverlayBuckets, deriveBaseFilenameFromOverlaySuffix, findAutoassignments } from '../OverlaysTab';

describe('OverlaysTab', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
  });

  test('renders base images with multiple overlays to the side', () => {
    render(
      <OverlaysTab
        projectId="proj-1"
        parts={[{
          id: 'part-1',
          display_name: 'Part 1',
          metadata: {
            source_images: [
              { filename: 'base.png', image_id: 'base-id', side: 'front', overlay: false },
              { filename: 'heatmap.png', image_id: 'heat-id', side: 'front', overlay: true, overlay_base_filename: 'base.png' },
              { filename: 'mask.png', image_id: 'mask-id', side: 'front', overlay: true, overlay_base_filename: 'base.png' },
            ],
          },
        }]}
        images={[
          { id: 'base-id', filename: 'base.png' },
          { id: 'heat-id', filename: 'heatmap.png' },
          { id: 'mask-id', filename: 'mask.png' },
          { id: 'free-id', filename: 'available.png' },
        ]}
      />
    );

    expect(screen.getByRole('tabpanel', { name: 'Overlays' })).toBeInTheDocument();
    expect(screen.getByText('Image / Overlay Assignments')).toBeInTheDocument();
    expect(screen.getAllByText('base.png').length).toBeGreaterThan(0);
    expect(screen.getByText('heatmap.png')).toBeInTheDocument();
    expect(screen.getByText('mask.png')).toBeInTheDocument();
    expect(screen.getByText('available.png')).toBeInTheDocument();
  });


  test('keeps available overlays sticky and deduplicates assigned overlay records', () => {
    const buckets = buildOverlayBuckets({
      parts: [{
        id: 'part-1',
        display_name: 'Part 1',
        metadata: { source_images: [
          { filename: 'base.png', image_id: 'base-id', overlay: false },
          { filename: 'base.png', image_id: 'base-id', overlay: false },
          { filename: 'overlay.png', image_id: 'overlay-id', overlay: true, overlay_base_image_id: 'base-id', overlay_base_filename: 'base.png' },
          { filename: 'overlay.png', image_id: 'overlay-id', overlay: true, overlay_base_image_id: 'base-id', overlay_base_filename: 'base.png' },
        ] },
      }],
      images: [
        { id: 'base-id', filename: 'base.png' },
        { id: 'base-id', filename: 'base.png' },
        { id: 'overlay-id', filename: 'overlay.png' },
        { id: 'overlay-id', filename: 'overlay.png' },
        { id: 'available-id', filename: 'available.png' },
      ],
    });

    expect(buckets.baseBuckets).toHaveLength(1);
    expect(buckets.baseBuckets[0].overlays.map((image) => image.id)).toEqual(['overlay-id']);
    expect(buckets.unassignedOverlays.map((image) => image.id)).toEqual(['available-id']);

    render(
      <OverlaysTab
        projectId="proj-1"
        parts={Array.from({ length: 12 }, (_, index) => ({
          id: `part-${index + 1}`,
          display_name: `Part ${index + 1}`,
          metadata: { source_images: [{ filename: `base-${index + 1}.png`, image_id: `base-${index + 1}`, overlay: false }] },
        }))}
        images={[
          ...Array.from({ length: 12 }, (_, index) => ({ id: `base-${index + 1}`, filename: `base-${index + 1}.png` })),
          { id: 'available-overlay-id', filename: 'available-overlay.png' },
        ]}
      />
    );

    expect(screen.getByTestId('overlays-unassigned-target')).toHaveClass('sticky-assignment-column');
  });

  test('assigns a dragged overlay image to a base image', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({}) });
    const onAssignmentsChanged = jest.fn().mockResolvedValue();

    render(
      <OverlaysTab
        projectId="proj-1"
        parts={[{
          id: 'part-1',
          display_name: 'Part 1',
          metadata: { source_images: [{ filename: 'base.png', image_id: 'base-id', overlay: false }] },
        }]}
        images={[{ id: 'base-id', filename: 'base.png' }, { id: 'overlay-id', filename: 'overlay.png' }]}
        onAssignmentsChanged={onAssignmentsChanged}
        setError={jest.fn()}
      />
    );

    fireEvent.dragStart(screen.getByRole('button', { name: 'overlay.png' }), { dataTransfer: { setData: jest.fn() } });
    fireEvent.drop(screen.getByTestId('overlay-target-base-id'));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith('/api/projects/proj-1/parts/overlay-assignments', expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ overlay_filename: 'overlay.png', overlay_image_id: 'overlay-id', base_filename: 'base.png', base_image_id: 'base-id' }),
      }));
    });
    await waitFor(() => expect(onAssignmentsChanged).toHaveBeenCalled());
  });

  test('buildOverlayBuckets keeps assigned overlays out of available overlays', () => {
    const buckets = buildOverlayBuckets({
      parts: [{
        id: 'part-1',
        metadata: { source_images: [
          { filename: 'base.png', image_id: 'base-id', overlay: false },
          { filename: 'overlay.png', image_id: 'overlay-id', overlay: true, overlay_base_filename: 'base.png' },
        ] },
      }],
      images: [
        { id: 'base-id', filename: 'base.png' },
        { id: 'overlay-id', filename: 'overlay.png' },
        { id: 'loose-id', filename: 'loose.png' },
      ],
    });

    expect(buckets.baseBuckets).toHaveLength(1);
    expect(buckets.baseBuckets[0].overlays.map((image) => image.filename)).toEqual(['overlay.png']);
    expect(buckets.unassignedOverlays.map((image) => image.filename)).toEqual(['loose.png']);
  });

  test('never infers an overlay base from matching side or from a single base image', () => {
    const buckets = buildOverlayBuckets({
      parts: [{
        id: 'part-1',
        metadata: { source_images: [
          { filename: 'front.png', image_id: 'front-id', side: 'front', overlay: false },
          { filename: 'mask.png', image_id: 'mask-id', side: 'FRONT', overlay: true },
        ] },
      }, {
        id: 'part-2',
        metadata: { source_images: [
          { filename: 'only.png', image_id: 'only-id', overlay: false },
          { filename: 'loose.png', image_id: 'loose-id', overlay: true },
        ] },
      }],
      images: [
        { id: 'front-id', filename: 'front.png' },
        { id: 'mask-id', filename: 'mask.png' },
        { id: 'only-id', filename: 'only.png' },
        { id: 'loose-id', filename: 'loose.png' },
      ],
    });

    expect(buckets.baseBuckets.every((bucket) => bucket.overlays.length === 0)).toBe(true);
    expect(buckets.baseBuckets.map((bucket) => bucket.image)).toEqual(
      expect.arrayContaining([expect.not.objectContaining({ side: expect.anything() })]),
    );
    expect(buckets.unassignedOverlays.map((image) => image.filename).sort()).toEqual(['loose.png', 'mask.png']);
  });

  test('treats Analyze outputs as assigned overlays for their source image', () => {
    const buckets = buildOverlayBuckets({
      parts: [{
        id: 'part-1',
        metadata: {
          source_images: [
            { filename: 'source.png', image_id: 'source-id', overlay: false },
          ],
          analysis_outputs: [
            {
              filename: 'source_analyze-overlay.png',
              image_id: 'analysis-overlay-id',
              overlay: true,
              analysis_output: true,
              overlay_base_image_id: 'source-id',
              overlay_base_filename: 'source.png',
            },
          ],
        },
      }],
      images: [
        { id: 'source-id', filename: 'source.png' },
        { id: 'analysis-overlay-id', filename: 'source_analyze-overlay.png' },
      ],
    });

    expect(buckets.baseBuckets).toHaveLength(1);
    expect(buckets.baseBuckets[0].overlays.map((image) => image.id)).toEqual(['analysis-overlay-id']);
    expect(buckets.unassignedOverlays).toEqual([]);
  });

  test('findAutoassignments matches exact duplicate filenames and _overlay suffix filenames', () => {
    const buckets = buildOverlayBuckets({
      parts: [{
        id: 'part-1',
        display_name: 'Part 1',
        metadata: { source_images: [
          { filename: 'scan.png', image_id: 'scan-base-id', overlay: false },
          { filename: 'camera.png', image_id: 'camera-base-id', overlay: false },
        ] },
      }],
      images: [
        { id: 'scan-base-id', filename: 'scan.png' },
        { id: 'scan-overlay-id', filename: 'scan.png' },
        { id: 'camera-base-id', filename: 'camera.png' },
        { id: 'camera-overlay-id', filename: 'camera_overlay.png' },
        { id: 'loose-id', filename: 'loose_overlay.png' },
      ],
    });

    expect(deriveBaseFilenameFromOverlaySuffix('camera_overlay.png')).toBe('camera.png');
    expect(findAutoassignments(buckets).map(({ overlayImage, baseImage }) => [overlayImage.id, baseImage.id])).toEqual([
      ['camera-overlay-id', 'camera-base-id'],
      ['scan-overlay-id', 'scan-base-id'],
    ]);
  });

  test('autoassign button posts filename matches once and refreshes assignments', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({}) });
    const onAssignmentsChanged = jest.fn().mockResolvedValue();

    render(
      <OverlaysTab
        projectId="proj-auto"
        parts={[{
          id: 'part-1',
          display_name: 'Autoassign Part',
          metadata: { source_images: [
            { filename: 'scan.png', image_id: 'scan-base-id', overlay: false },
            { filename: 'camera.png', image_id: 'camera-base-id', overlay: false },
          ] },
        }]}
        images={[
          { id: 'scan-base-id', filename: 'scan.png' },
          { id: 'scan-overlay-id', filename: 'scan.png' },
          { id: 'camera-base-id', filename: 'camera.png' },
          { id: 'camera-overlay-id', filename: 'camera_overlay.png' },
        ]}
        onAssignmentsChanged={onAssignmentsChanged}
        setError={jest.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Autoassign' }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
    expect(fetchSpy).toHaveBeenNthCalledWith(1, '/api/projects/proj-auto/parts/overlay-assignments', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ overlay_filename: 'camera_overlay.png', overlay_image_id: 'camera-overlay-id', base_filename: 'camera.png', base_image_id: 'camera-base-id' }),
    }));
    expect(fetchSpy).toHaveBeenNthCalledWith(2, '/api/projects/proj-auto/parts/overlay-assignments', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ overlay_filename: 'scan.png', overlay_image_id: 'scan-overlay-id', base_filename: 'scan.png', base_image_id: 'scan-base-id' }),
    }));
    await waitFor(() => expect(onAssignmentsChanged).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole('status')).toHaveTextContent('Autoassigned 2 overlays.');
  });

  test('assigns one duplicate stack as the overlay for the same-name base stack', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({}) });

    render(
      <OverlaysTab
        projectId="proj-pt3"
        parts={[{
          id: 'part-1',
          display_name: 'Image Part',
          metadata: { source_images: [{ filename: 'scan.png', image_id: 'stack-base-id', overlay: false }] },
        }]}
        images={[{ id: 'stack-base-id', filename: 'scan.png' }, { id: 'stack-overlay-id', filename: 'scan.png' }]}
      />
    );

    fireEvent.dragStart(screen.getByRole('button', { name: 'scan (1).png' }), { dataTransfer: { setData: jest.fn() } });
    fireEvent.drop(screen.getByTestId('overlay-target-stack-base-id'));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith('/api/projects/proj-pt3/parts/overlay-assignments', expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ overlay_filename: 'scan.png', overlay_image_id: 'stack-overlay-id', base_filename: 'scan.png', base_image_id: 'stack-base-id' }),
      }));
    });
  });

  test('treats false-string metadata as a base and leaves stale explicit overlays available', () => {
    const buckets = buildOverlayBuckets({
      parts: [{
        id: 'part-1',
        metadata: { source_images: [
          { filename: 'base.png', image_id: 'base-id', overlay: 'false' },
          {
            filename: 'loose.png',
            image_id: 'missing-overlay-id',
            overlay: 'true',
            overlay_base_image_id: 'base-id',
          },
        ] },
      }],
      images: [
        { id: 'base-id', filename: 'base.png' },
        { id: 'loose-id', filename: 'loose.png' },
      ],
    });

    expect(buckets.baseBuckets.map((bucket) => bucket.image.id)).toEqual(['base-id']);
    expect(buckets.baseBuckets[0].overlays).toEqual([]);
    expect(buckets.unassignedOverlays.map((image) => image.id)).toEqual(['loose-id']);
  });

  test('does not filename-fallback when an explicit overlay or base UUID is stale', () => {
    const staleOverlay = buildOverlayBuckets({
      parts: [{
        id: 'part-1',
        metadata: { source_images: [
          { filename: 'base.png', image_id: 'base-id', overlay: false },
          {
            filename: 'overlay.png',
            image_id: 'missing-overlay-id',
            overlay: true,
            overlay_base_image_id: 'base-id',
          },
        ] },
      }],
      images: [
        { id: 'base-id', filename: 'base.png' },
        { id: 'active-overlay-id', filename: 'overlay.png' },
      ],
    });
    expect(staleOverlay.baseBuckets[0].overlays).toEqual([]);
    expect(staleOverlay.unassignedOverlays.map((image) => image.id)).toEqual(['active-overlay-id']);

    const staleBase = buildOverlayBuckets({
      parts: [{
        id: 'part-1',
        metadata: { source_images: [
          { filename: 'base.png', image_id: 'base-id', overlay: false },
          {
            filename: 'overlay.png',
            image_id: 'overlay-id',
            overlay: true,
            overlay_base_image_id: 'missing-base-id',
            overlay_base_filename: 'base.png',
          },
        ] },
      }],
      images: [
        { id: 'base-id', filename: 'base.png' },
        { id: 'overlay-id', filename: 'overlay.png' },
      ],
    });
    expect(staleBase.baseBuckets[0].overlays).toEqual([]);
    expect(staleBase.unassignedOverlays.map((image) => image.id)).toEqual(['overlay-id']);
  });

  test('keeps every ambiguous legacy overlay available with numeric labels', () => {
    const buckets = buildOverlayBuckets({
      parts: [{
        id: 'part-1',
        metadata: { source_images: [
          { filename: 'base.png', image_id: 'base-id', overlay: false },
          { filename: 'mask.png', overlay: true, overlay_base_image_id: 'base-id' },
        ] },
      }],
      images: [
        { id: 'base-id', filename: 'base.png' },
        { id: 'mask-a', filename: 'mask.png', created_at: '2026-01-01T00:00:00Z' },
        { id: 'mask-b', filename: 'mask.png', created_at: '2026-01-02T00:00:00Z' },
      ],
    });

    expect(buckets.baseBuckets[0].overlays).toEqual([]);
    expect(buckets.unassignedOverlays.map((image) => [image.id, image.displayName])).toEqual([
      ['mask-a', 'mask.png'],
      ['mask-b', 'mask (1).png'],
    ]);
  });

  test('autoassign skips ambiguous exact and suffix base candidates', () => {
    const exact = buildOverlayBuckets({
      parts: [
        {
          id: 'part-a',
          metadata: { source_images: [{ filename: 'scan.png', image_id: 'base-a', overlay: false }] },
        },
        {
          id: 'part-b',
          metadata: { source_images: [{ filename: 'scan.png', image_id: 'base-b', overlay: false }] },
        },
      ],
      images: [
        { id: 'base-a', filename: 'scan.png' },
        { id: 'base-b', filename: 'scan.png' },
        { id: 'candidate', filename: 'scan.png' },
      ],
    });
    expect(findAutoassignments(exact)).toEqual([]);

    const suffix = buildOverlayBuckets({
      parts: [
        {
          id: 'part-a',
          metadata: { source_images: [{ filename: 'camera.png', image_id: 'camera-a', overlay: false }] },
        },
        {
          id: 'part-b',
          metadata: { source_images: [{ filename: 'camera.png', image_id: 'camera-b', overlay: false }] },
        },
      ],
      images: [
        { id: 'camera-a', filename: 'camera.png' },
        { id: 'camera-b', filename: 'camera.png' },
        { id: 'overlay-id', filename: 'camera_overlay.png' },
      ],
    });
    expect(findAutoassignments(suffix)).toEqual([]);
  });
});

describe('OverlaysTab: Available overlay thumbnail opens the image viewer', () => {
  const PARTS = [{
    id: 'part-1',
    display_name: 'Part 1',
    metadata: {
      source_images: [
        { filename: 'base.png', image_id: 'base-id', overlay: false },
        { filename: 'assigned.png', image_id: 'assigned-id', overlay: true, overlay_base_image_id: 'base-id' },
      ],
    },
  }];
  const IMAGES = [
    { id: 'base-id', filename: 'base.png' },
    { id: 'assigned-id', filename: 'assigned.png' },
    { id: 'overlay-id', filename: 'overlay.png' },
  ];
  const available = () => within(screen.getByTestId('overlays-unassigned-target'));

  afterEach(() => jest.restoreAllMocks());

  test('clicking an available overlay thumbnail opens the viewer; Escape and close dismiss it', () => {
    render(<OverlaysTab projectId="p" parts={PARTS} images={IMAGES} />);

    fireEvent.click(screen.getByTestId('view-overlay-thumbnail-overlay-id'));
    let dialog = screen.getByRole('dialog', { name: 'overlay.png' });
    expect(within(dialog).getByRole('img', { name: 'overlay.png' })).toHaveAttribute('src', '/api/images/overlay-id/content');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('view-overlay-thumbnail-overlay-id'));
    dialog = screen.getByRole('dialog', { name: 'overlay.png' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close image viewer' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('view-overlay-thumbnail-overlay-id'));
    fireEvent.mouseDown(screen.getByRole('dialog', { name: 'overlay.png' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('clicking the filename part of the chip does not open the viewer', () => {
    render(<OverlaysTab projectId="p" parts={PARTS} images={IMAGES} />);
    const chip = available().getByRole('button', { name: 'overlay.png' });
    fireEvent.click(within(chip).getByText('overlay.png'));
    fireEvent.click(chip);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('only Available overlay images get the viewable thumbnail', () => {
    const { container } = render(<OverlaysTab projectId="p" parts={PARTS} images={IMAGES} />);
    expect(container.querySelectorAll('.image-part-chip-thumbnail.is-viewable')).toHaveLength(1);
    expect(screen.queryByTestId('view-overlay-thumbnail-base-id')).not.toBeInTheDocument();
    expect(screen.queryByTestId('view-overlay-thumbnail-assigned-id')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('overlay-target-base-id').querySelector('img'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('dragging an available overlay by its thumbnail still assigns it', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({}) });
    render(<OverlaysTab projectId="p" parts={PARTS} images={IMAGES} onAssignmentsChanged={jest.fn().mockResolvedValue()} setError={jest.fn()} />);

    fireEvent.dragStart(screen.getByTestId('view-overlay-thumbnail-overlay-id'), { dataTransfer: { setData: jest.fn() } });
    fireEvent.drop(screen.getByTestId('overlay-target-base-id'));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledWith('/api/projects/p/parts/overlay-assignments', expect.objectContaining({
      body: JSON.stringify({ overlay_filename: 'overlay.png', overlay_image_id: 'overlay-id', base_filename: 'base.png', base_image_id: 'base-id' }),
    })));
    await waitFor(() => expect(available().queryByRole('button', { name: 'overlay.png' })).not.toBeInTheDocument());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
