import {
  ANNOTATION_DRAFT_SURFACES,
  FULLSCREEN_MIN_MEASURE_LENGTH_PX,
  annotationDraftReducer,
  createInitialAnnotationDraftState,
  getDraftBox,
  getDraftLine,
  isCommittableDraftBox,
  isCommittableDraftLine,
} from '../annotationDraftReducer';

const point = (x, y, extra = {}) => ({ x, y, imageWidth: 100, imageHeight: 80, ...extra });
const reduce = (actions, state = createInitialAnnotationDraftState()) => actions.reduce(annotationDraftReducer, state);

describe('annotationDraftReducer', () => {
  test('starts with empty slots for every surface', () => {
    const state = createInitialAnnotationDraftState();
    expect(Object.keys(state)).toEqual(ANNOTATION_DRAFT_SURFACES);
    ANNOTATION_DRAFT_SURFACES.forEach((surface) => {
      expect(state[surface]).toEqual({ measure: null, drag: null, preview: null });
    });
  });

  test('ignores unknown surfaces and actions without changing identity', () => {
    const state = createInitialAnnotationDraftState();
    expect(annotationDraftReducer(state, { type: 'start', surface: 'gallery', slot: 'measure', point: point(1, 1) })).toBe(state);
    expect(annotationDraftReducer(state, { type: 'unknown', surface: 'tile' })).toBe(state);
    expect(annotationDraftReducer(state, { type: 'cancel', surface: 'tile' })).toBe(state);
  });

  test('keeps surfaces independent', () => {
    const state = reduce([
      { type: 'start', surface: 'tile', slot: 'measure', point: point(1, 2, { imageId: 'a' }) },
      { type: 'start', surface: 'fullscreen', slot: 'drag', point: point(3, 4) },
    ]);
    expect(state.tile.measure).toEqual(point(1, 2, { imageId: 'a' }));
    expect(state.fullscreen.drag).toEqual(point(3, 4));
    expect(state.tile.drag).toBeNull();
  });

  describe('tile surface', () => {
    test('measure: start, move, finish clears anchor and preview', () => {
      const anchor = point(10, 10, { mode: 'measure', imageId: 'img-1' });
      let state = reduce([{ type: 'start', surface: 'tile', slot: 'measure', point: anchor }]);
      expect(state.tile.measure).toBe(anchor);
      const preview = { mode: 'measure', imageId: 'img-1', line: getDraftLine(anchor, point(20, 10)) };
      state = annotationDraftReducer(state, { type: 'move', surface: 'tile', preview });
      expect(state.tile.preview).toBe(preview);
      expect(state.tile.measure).toBe(anchor);
      state = annotationDraftReducer(state, { type: 'finish', surface: 'tile' });
      expect(state.tile).toEqual({ measure: null, drag: null, preview: null });
    });

    test('box: drag start replaces a measure anchor and cancel clears everything', () => {
      let state = reduce([
        { type: 'start', surface: 'tile', slot: 'measure', point: point(1, 1) },
        { type: 'start', surface: 'tile', slot: 'drag', point: point(5, 5, { mode: 'box' }) },
      ]);
      expect(state.tile.measure).toBeNull();
      expect(state.tile.drag).toEqual(point(5, 5, { mode: 'box' }));
      state = annotationDraftReducer(state, { type: 'move', surface: 'tile', preview: { mode: 'crop', box: {} } });
      state = annotationDraftReducer(state, { type: 'cancel', surface: 'tile' });
      expect(state.tile).toEqual({ measure: null, drag: null, preview: null });
    });

    test('box drag committing requires a positive finite box', () => {
      const anchor = point(10, 10);
      expect(isCommittableDraftBox(getDraftBox(anchor, point(10, 30)))).toBe(false);
      expect(isCommittableDraftBox(getDraftBox(anchor, point(30, 10)))).toBe(false);
      const box = getDraftBox(anchor, point(4, 30));
      expect(box).toEqual({ x: 4, y: 10, width: 6, height: 20, imageWidth: 100, imageHeight: 80 });
      expect(isCommittableDraftBox(box)).toBe(true);
    });
  });

  test('rejects the retired mpr surface without changing state', () => {
    const state = createInitialAnnotationDraftState();
    expect(state).not.toHaveProperty('mpr');
    expect(annotationDraftReducer(state, { type: 'start', surface: 'mpr', slot: 'drag', point: point(1, 1) })).toBe(state);
  });

  test('accepts every line without a minimum length', () => {
    expect(isCommittableDraftLine(getDraftLine(point(2, 3), point(2, 3)))).toBe(true);
  });

  describe('fullscreen surface', () => {
    test('measure: start, move, finish', () => {
      let state = reduce([
        { type: 'start', surface: 'fullscreen', slot: 'measure', point: point(0, 0) },
        { type: 'move', surface: 'fullscreen', preview: { mode: 'measure', line: {} } },
      ]);
      expect(state.fullscreen.preview).toEqual({ mode: 'measure', line: {} });
      state = annotationDraftReducer(state, { type: 'finish', surface: 'fullscreen' });
      expect(state.fullscreen.measure).toBeNull();
      expect(state.fullscreen.preview).toBeNull();
    });

    test('measure lines shorter than the minimum drag length are not committable', () => {
      const anchor = point(10, 10);
      expect(FULLSCREEN_MIN_MEASURE_LENGTH_PX).toBe(2);
      const shortLine = getDraftLine(anchor, point(11, 11));
      expect(Math.hypot(1, 1)).toBeLessThan(2);
      expect(isCommittableDraftLine(shortLine, { minLength: FULLSCREEN_MIN_MEASURE_LENGTH_PX })).toBe(false);
      expect(isCommittableDraftLine(getDraftLine(anchor, point(12, 10)), { minLength: FULLSCREEN_MIN_MEASURE_LENGTH_PX })).toBe(true);
      expect(isCommittableDraftLine(getDraftLine(anchor, point(Number.NaN, 10)), { minLength: FULLSCREEN_MIN_MEASURE_LENGTH_PX })).toBe(false);
      expect(isCommittableDraftLine(null)).toBe(false);
    });

    test('selective cancel keeps unrelated slots', () => {
      const state = reduce([
        { type: 'start', surface: 'fullscreen', slot: 'drag', point: point(4, 4) },
        { type: 'move', surface: 'fullscreen', preview: { mode: 'box', box: {} } },
        { type: 'cancel', surface: 'fullscreen', slots: ['preview'] },
      ]);
      expect(state.fullscreen.drag).toEqual(point(4, 4));
      expect(state.fullscreen.preview).toBeNull();
    });
  });

  test('resetAll clears every surface', () => {
    const state = reduce([
      { type: 'start', surface: 'tile', slot: 'measure', point: point(1, 1) },
      { type: 'start', surface: 'fullscreen', slot: 'drag', point: point(1, 1) },
      { type: 'resetAll' },
    ]);
    expect(state).toEqual(createInitialAnnotationDraftState());
  });
});
