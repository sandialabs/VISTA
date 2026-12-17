import { buildFullscreenModalModel } from '../fullscreenModalModel';

const baseInput = (overrides = {}) => ({
  fullscreenImageModal: { label: 'front view', baseImageId: '' },
  fullscreenBackingImageId: 'img-1',
  projectImageLookup: { 'img-1': { id: 'img-1' } },
  getAnnotationSourceImageIdForImage: (imageId) => imageId,
  inspectionAnnotationItems: [],
  annotationsVisible: true,
  annotationLayerVisible: true,
  measurementLinesByImageId: {},
  boxAnnotationsByImageId: {},
  fullscreenMeasurements: [],
  fullscreenGeometryDragPreview: null,
  fullscreenAnnotationPreview: null,
  getBoxWithDerivedDimensions: (box) => box,
  ...overrides,
});

const line = { id: 'line-1', name: 'Gap', x1: 0, y1: 0, x2: 100, y2: 0, imageWidth: 200, imageHeight: 100, color: '#f00' };
const box = { id: 'box-1', x: 10, y: 10, width: 50, height: 20, imageWidth: 200, imageHeight: 100, color: '#0f0' };

describe('buildFullscreenModalModel', () => {
  test('derives a plain image model with saved geometry and overlay sizing', () => {
    const model = buildFullscreenModalModel(baseInput({
      measurementLinesByImageId: { 'img-1': [line] },
      boxAnnotationsByImageId: { 'img-1': [box] },
    }));

    expect(model).not.toHaveProperty('isMprFullscreen');
    expect(model.fullscreenImageId).toBe('img-1');
    expect(model.fullscreenBaseImageId).toBe('');
    expect(model.fullscreenImageRecord).toEqual({ id: 'img-1' });
    expect(model.fullscreenShowsExternalOverlay).toBe(false);
    expect(model.renderedFullscreenMeasurementLines).toEqual([line]);
    expect(model.renderedFullscreenBoxAnnotations).toEqual([box]);
    expect(model.fullscreenAnnotationItems.map((item) => [item.annotationType, item.title])).toEqual([
      ['measurement', 'Gap'],
      ['box', 'Box 1'],
    ]);
    expect(model.fullscreenOverlayViewBox).toBe('0 0 200 100');
    expect(model).not.toHaveProperty('fullscreenSegmentAnnotations');
  });

  test('substitutes drag previews and appends draft previews', () => {
    const moved = { ...line, x2: 150 };
    const draftBox = { ...box, id: 'draft' };
    const model = buildFullscreenModalModel(baseInput({
      measurementLinesByImageId: { 'img-1': [line] },
      fullscreenGeometryDragPreview: { kind: 'line', geometry: moved },
      fullscreenAnnotationPreview: { mode: 'crop', box: draftBox },
    }));

    expect(model.renderedFullscreenMeasurementLines).toEqual([moved]);
    expect(model.fullscreenPreviewLines).toEqual([]);
    expect(model.fullscreenPreviewBoxes).toEqual([draftBox]);
  });

  test('lists non-geometry inspection items and shows assigned external overlays', () => {
    const overlayItem = { id: 'ov-1', kind: 'external_overlay', label: 'Heat', visible: true, color: '#00f', source: { resourceId: 'img-1' } };
    const model = buildFullscreenModalModel(baseInput({
      fullscreenImageModal: { label: 'front view', baseImageId: 'base-1' },
      inspectionAnnotationItems: [overlayItem],
    }));

    expect(model.fullscreenBaseImageId).toBe('base-1');
    expect(model.fullscreenExternalOverlayItem).toBe(overlayItem);
    expect(model.fullscreenShowsExternalOverlay).toBe(true);
    expect(model.fullscreenAnnotationItems).toEqual([expect.objectContaining({
      id: 'ov-1',
      title: 'External: Heat',
      summary: 'Assigned external image',
      inspectionItem: overlayItem,
    })]);
  });

  test('lists only inspection items for the opened image (and its base image)', () => {
    const item = (id, imageId) => ({
      id, kind: 'annotation', label: id, visible: true, source: { resource: 'annotation' }, annotation: { id, image_id: imageId },
    });
    const items = [item('own', 'img-1'), item('base', 'base-1'), item('other', 'img-2')];
    const ids = (model) => model.fullscreenAnnotationItems.map((row) => row.id);

    expect(ids(buildFullscreenModalModel(baseInput({ inspectionAnnotationItems: items })))).toEqual(['own']);
    expect(ids(buildFullscreenModalModel(baseInput({
      fullscreenImageModal: { label: 'overlay', baseImageId: 'base-1' },
      inspectionAnnotationItems: items,
    })))).toEqual(['own', 'base']);
  });

  test('treats a legacy MPR modal like a plain image keyed by its backing image', () => {
    const model = buildFullscreenModalModel(baseInput({
      fullscreenImageModal: { label: 'XY', sourceKind: 'mpr', axis: 'axial', sliceIndex: 2 },
      measurementLinesByImageId: { 'img-1': [line] },
    }));

    expect(model.fullscreenAnnotationLookupKey).toBe('img-1');
    expect(model.renderedFullscreenMeasurementLines).toEqual([line]);
  });
});
