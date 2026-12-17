import {
  buildInspectionAnnotationItems,
  filterSupportedInspectionAnnotations,
  getInspectionAnnotationDisplayName,
  getInspectionAnnotationKind,
  getInspectionAnnotationTypeLabel,
  isRetiredInspectionAnnotation,
} from '../inspectionAnnotationAdapter';

describe('inspectionAnnotationAdapter', () => {
  test('infers legacy annotation kinds without rewriting them', () => {
    expect(getInspectionAnnotationKind({ geometry: { line: {} } })).toBe('measurement');
    expect(getInspectionAnnotationKind({ geometry: { box: {} } })).toBe('annotation');
    expect(getInspectionAnnotationKind({ annotation_kind: 'vista_segment' })).toBe('annotation');
  });

  test('combines annotations and deduplicated assigned overlays', () => {
    const items = buildInspectionAnnotationItems(
      [{
        id: 'a-1',
        annotation_kind: 'measurement',
        defect_class: 'Measurement',
        comment: 'Bearing width',
        measurements: { length_mm: 4.2 },
        hidden: true,
      }],
      [
        { overlay: true, imageId: 'overlay-1', label: 'Pore mask' },
        { overlay: true, imageId: 'overlay-1', label: 'Pore mask duplicate' },
        { overlay: false, imageId: 'source-1' },
      ],
    );
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      key: 'annotation:a-1',
      kind: 'measurement',
      typeLabel: 'Measurement',
      displayName: '4.20 mm',
      visible: false,
    });
    expect(items[1]).toMatchObject({
      key: 'overlay:overlay-1',
      kind: 'external_overlay',
      typeLabel: 'External overlay',
      displayName: 'External: Pore mask',
      visible: true,
    });
  });

  test('lists Anomalib heatmap analysis output as an Analysis overlay', () => {
    const items = buildInspectionAnnotationItems([], [{
      filename: 'sample_image_ab12cd34_analyze-overlay.png',
      image_id: 'anomalib-overlay-image',
      imageId: 'anomalib-overlay-image',
      label: 'Anomaly Heatmap :: Anomalib',
      overlay: true,
      analysis_output: true,
      analysis_method_id: 'segmentation.anomalib.placeholder',
      analysis_method_name: 'Anomalib',
      analysis_overlay_type: 'heatmap',
      analysis_source_image_id: 'source-image-1',
      overlay_base_image_id: 'source-image-1',
      metadata: { analysis_overlay_type: 'heatmap' },
    }]);

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      key: 'overlay:anomalib-overlay-image',
      kind: 'external_overlay',
      label: 'Anomaly Heatmap :: Anomalib',
      typeLabel: 'Analysis overlay',
      displayName: 'Analysis: Anomaly Heatmap :: Anomalib',
      visible: true,
      source: { resource: 'source_image', resourceId: 'anomalib-overlay-image' },
    });
  });

  test('uses one canonical presentation for measurements, boxes, comments, and fallback labels', () => {
    expect(getInspectionAnnotationTypeLabel({
      defect_class: 'Porosity',
      bbox: { width: 8, height: 4 },
    })).toBe('Porosity');
    expect(getInspectionAnnotationDisplayName({
      measurements: { width_mm: 7.5, height_mm: 3.25 },
    })).toBe('7.50 x 3.25 mm');
    expect(getInspectionAnnotationDisplayName({
      comment: 'Surface indication',
    })).toBe('Surface indication');
    expect(getInspectionAnnotationDisplayName({
      defect_class: 'Crack',
    })).toBe('Crack');
  });

  test('formats calibrated display names in the calibration unit', () => {
    expect(getInspectionAnnotationDisplayName({
      measurements: { length_mm: 25.4, length_px: 100 },
    }, { unit: 'inches' })).toBe('1.000"');
    expect(getInspectionAnnotationDisplayName({
      measurements: { width_mm: 50.8, height_mm: 12.7 },
    }, { unit: 'inches' })).toBe('2.000" x 0.500"');
    expect(getInspectionAnnotationDisplayName({
      measurements: { length_mm: 25.4 },
    }, { unit: 'bogus' })).toBe('25.40 mm');
    expect(getInspectionAnnotationDisplayName({
      measurements: { length_px: 12.34 },
    }, { unit: 'inches' })).toBe('12.3 px');

    const items = buildInspectionAnnotationItems(
      [
        { id: 'in', image_id: 'img-in', measurements: { length_mm: 25.4 } },
        { id: 'mm', image_id: 'img-mm', measurements: { length_mm: 25.4 } },
      ],
      [],
      { getUnitForAnnotation: (annotation) => (annotation.image_id === 'img-in' ? 'inches' : 'mm') },
    );
    expect(items.map((item) => item.displayName)).toEqual(['1.000"', '25.40 mm']);
  });

  test('trims semantic names and falls back when defect and comment labels are blank', () => {
    const named = buildInspectionAnnotationItems([{
      id: 'named',
      defect_class: '  Porosity  ',
      comment: '  Surface indication  ',
    }])[0];
    expect(named).toMatchObject({
      label: 'Surface indication',
      typeLabel: 'Porosity',
      displayName: 'Surface indication',
    });

    const unnamed = buildInspectionAnnotationItems([{
      id: 'unnamed',
      defect_class: '   ',
      comment: '\t',
    }])[0];
    expect(unnamed).toMatchObject({
      label: 'Annotation',
      typeLabel: 'Annotation',
      displayName: 'Annotation',
    });

    const overlay = buildInspectionAnnotationItems([], [{
      overlay: true,
      imageId: 'overlay-blank-label',
      label: '  ',
      filename: '  pore-mask.png  ',
    }])[0];
    expect(overlay).toMatchObject({
      label: 'pore-mask.png',
      displayName: 'External: pore-mask.png',
    });
  });

  test('assigns deterministic unique React keys without changing duplicate or empty resource IDs', () => {
    const annotations = [
      { id: 'duplicate', comment: 'First' },
      { id: 'duplicate', comment: 'Second' },
      { id: '', comment: 'Missing one' },
      { comment: 'Missing two' },
      { id: 'duplicate', comment: 'Third' },
    ];
    const first = buildInspectionAnnotationItems(annotations);
    const second = buildInspectionAnnotationItems(
      annotations.map((annotation) => ({ ...annotation })),
    );

    expect(first.map((item) => item.key)).toEqual([
      'annotation:duplicate',
      'annotation:duplicate::2',
      'annotation:<missing>::1',
      'annotation:<missing>::2',
      'annotation:duplicate::3',
    ]);
    expect(new Set(first.map((item) => item.key)).size).toBe(first.length);
    expect(second.map((item) => item.key)).toEqual(first.map((item) => item.key));
    expect(first.map((item) => item.id)).toEqual(['duplicate', 'duplicate', '', '', 'duplicate']);
    expect(first.map((item) => item.source.resourceId))
      .toEqual(['duplicate', 'duplicate', '', '', 'duplicate']);
  });

  // Red team: part data saved by the retired 3D workbench may still carry
  // VISTA segment annotations. The 2D UI must ignore them without crashing.
  describe('legacy vista_segment annotations', () => {
    const legacySegment = {
      id: 'seg-1',
      annotation_kind: 'vista_segment',
      image_id: null,
      defect_class: 'Pore',
      modality: 'volume',
      geometry: {
        segment: {
          version: 2,
          axis: 'axial',
          min_slice: 3,
          max_slice: 9,
          image_width: 64,
          image_height: 64,
          volume_dimensions: [64, 64, 16],
          areas: [{ tool: 'brush', points: [{ x: 1, y: 1 }], volumeRuns: [[1, 1, 0, 4]] }],
        },
      },
    };
    const box = {
      id: 'box-1',
      image_id: 'img-1',
      defect_class: 'Crack',
      bbox: { x: 1, y: 1, width: 4, height: 4 },
      geometry: { box: { x: 1, y: 1, width: 4, height: 4, imageWidth: 10, imageHeight: 10 } },
    };

    test('are recognized by explicit kind or by a stored segment geometry', () => {
      expect(isRetiredInspectionAnnotation(legacySegment)).toBe(true);
      expect(isRetiredInspectionAnnotation({ id: 'x', annotation_kind: ' VISTA_SEGMENT ' })).toBe(true);
      expect(isRetiredInspectionAnnotation({ id: 'y', geometry: { segment: {} } })).toBe(true);
      expect(isRetiredInspectionAnnotation(box)).toBe(false);
      expect(isRetiredInspectionAnnotation({ id: 'z', annotation_kind: 'measurement', geometry: { line: {} } })).toBe(false);
    });

    test('are dropped from the annotation items while 2D annotations are kept', () => {
      const items = buildInspectionAnnotationItems([legacySegment, box]);
      expect(items.map((item) => item.id)).toEqual(['box-1']);
      expect(items.some((item) => item.kind === 'vista_segment')).toBe(false);
    });

    test('filtering tolerates malformed entries and non-array input', () => {
      expect(filterSupportedInspectionAnnotations(null)).toEqual([]);
      expect(filterSupportedInspectionAnnotations('nope')).toEqual([]);
      expect(filterSupportedInspectionAnnotations([null, 7, 'x', legacySegment, box])).toEqual([box]);
      expect(filterSupportedInspectionAnnotations([{ id: 'odd', geometry: 'segment' }]))
        .toEqual([{ id: 'odd', geometry: 'segment' }]);
    });
  });
});
