import { act, renderHook, waitFor } from '@testing-library/react';
import { fetchProjectClasses } from '../../../api/classes';
import {
  createImageClassification,
  deleteImageClassification,
  queryProjectImageClassifications,
} from '../../../api/images';
import useInspectionImageClasses, {
  IMAGE_CLASSIFICATION_QUERY_BATCH_SIZE,
  chunkIds,
  groupClassificationsByImage,
} from '../useInspectionImageClasses';

jest.mock('../../../api/classes', () => ({
  fetchProjectClasses: jest.fn(),
}));

jest.mock('../../../api/images', () => ({
  createImageClassification: jest.fn(),
  deleteImageClassification: jest.fn(),
  queryProjectImageClassifications: jest.fn(),
}));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const httpError = (status, detail) => Object.assign(new Error(`HTTP ${status}`), {
  status,
  payload: detail === undefined ? undefined : { detail },
});

const CLASSES = [
  { id: 'c1', name: 'Porosity', description: 'Gas pockets' },
  { id: 'c2', name: 'Crack', description: null },
];

const record = (id, imageId, classId) => ({ id, image_id: imageId, class_id: classId, created_by_id: 'u1' });

const renderClasses = (initialProps) => renderHook(
  (props) => useInspectionImageClasses(props),
  {
    initialProps: {
      projectId: 'p1', projectConfiguration: {}, imageIds: ['img-1'], readOnly: false, ...initialProps,
    },
  },
);

describe('chunkIds', () => {
  test('splits into batches of the backend limit', () => {
    const ids = Array.from({ length: IMAGE_CLASSIFICATION_QUERY_BATCH_SIZE * 2 + 1 }, (_, i) => `i${i}`);
    const chunks = chunkIds(ids);
    expect(chunks.map((chunk) => chunk.length)).toEqual([500, 500, 1]);
    expect(chunks.flat()).toEqual(ids);
    expect(chunkIds([])).toEqual([]);
  });
});

describe('groupClassificationsByImage', () => {
  test('seeds every requested id, groups records and drops malformed or duplicate ones', () => {
    const grouped = groupClassificationsByImage([
      record('r1', 'a', 'c1'),
      record('r2', 'a', 'c1'), // duplicate class on the same image
      record('r3', 'a', 'c2'),
      { id: 'r4', image_id: 'b' }, // no class_id
      null,
      record('r5', 'z', 'c1'), // not requested but returned
    ], ['a', 'b']);
    expect(grouped.a.map((entry) => entry.id)).toEqual(['r1', 'r3']);
    expect(grouped.b).toEqual([]);
    expect(grouped.z.map((entry) => entry.id)).toEqual(['r5']);
  });

  test('handles non-array input', () => {
    expect(groupClassificationsByImage(undefined, ['a'])).toEqual({ a: [] });
  });
});

describe('useInspectionImageClasses', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    fetchProjectClasses.mockResolvedValue(CLASSES);
    queryProjectImageClassifications.mockResolvedValue([]);
  });

  test('does nothing when the inspection.image_classes section is disabled', async () => {
    const { result } = renderClasses({
      projectConfiguration: { ui_sections: { 'inspection.image_classes': false } },
    });
    expect(result.current.enabled).toBe(false);
    await act(async () => {});
    expect(fetchProjectClasses).not.toHaveBeenCalled();
    expect(queryProjectImageClassifications).not.toHaveBeenCalled();
  });

  test('does not load classes until there is an image to label', async () => {
    const { result, rerender } = renderClasses({ imageIds: [] });
    await act(async () => {});
    expect(fetchProjectClasses).not.toHaveBeenCalled();

    rerender({ projectId: 'p1', projectConfiguration: {}, imageIds: ['img-1'] });
    await waitFor(() => expect(result.current.classesLoaded).toBe(true));
    expect(fetchProjectClasses).toHaveBeenCalledTimes(1);
    expect(result.current.classes).toEqual(CLASSES);
  });

  test('loads classifications for the requested images and exposes them per image', async () => {
    queryProjectImageClassifications.mockResolvedValue([record('r1', 'img-1', 'c1')]);
    const { result } = renderClasses({ imageIds: ['img-1', 'img-2'] });

    await waitFor(() => expect(result.current.getImageClassifications('img-1')).toHaveLength(1));
    expect(queryProjectImageClassifications).toHaveBeenCalledWith('p1', ['img-1', 'img-2']);
    expect(result.current.getImageClassifications('img-2')).toEqual([]);
    expect(result.current.getImageClassifications('never-requested')).toBeNull();
  });

  test('skips the classification query when the project has no classes', async () => {
    fetchProjectClasses.mockResolvedValue([]);
    const { result } = renderClasses();
    await waitFor(() => expect(result.current.classesLoaded).toBe(true));
    await act(async () => {});
    expect(queryProjectImageClassifications).not.toHaveBeenCalled();
  });

  test('normalizes ids (dedupe, trim, drop blanks) and only fetches newly visible images', async () => {
    const { result, rerender } = renderClasses({ imageIds: [' img-2 ', 'img-1', 'img-1', '', null] });
    await waitFor(() => expect(queryProjectImageClassifications).toHaveBeenCalledTimes(1));
    expect(queryProjectImageClassifications).toHaveBeenLastCalledWith('p1', ['img-1', 'img-2']);

    // Same set in another order: no new request.
    rerender({ projectId: 'p1', projectConfiguration: {}, imageIds: ['img-2', 'img-1'] });
    await act(async () => {});
    expect(queryProjectImageClassifications).toHaveBeenCalledTimes(1);

    // One new image: only it is requested.
    rerender({ projectId: 'p1', projectConfiguration: {}, imageIds: ['img-1', 'img-2', 'img-3'] });
    await waitFor(() => expect(queryProjectImageClassifications).toHaveBeenCalledTimes(2));
    expect(queryProjectImageClassifications).toHaveBeenLastCalledWith('p1', ['img-3']);
    await waitFor(() => expect(result.current.getImageClassifications('img-3')).toEqual([]));
  });

  test('requests more than 500 images in sequential batches', async () => {
    const ids = Array.from({ length: 501 }, (_, i) => `img-${String(i).padStart(4, '0')}`);
    const { result } = renderClasses({ imageIds: ids });
    await waitFor(() => expect(queryProjectImageClassifications).toHaveBeenCalledTimes(2));
    expect(queryProjectImageClassifications.mock.calls[0][1]).toHaveLength(500);
    expect(queryProjectImageClassifications.mock.calls[1][1]).toEqual([ids[500]]);
    await waitFor(() => expect(result.current.getImageClassifications(ids[500])).toEqual([]));
  });

  test('reports a classification load failure and retries those images later', async () => {
    queryProjectImageClassifications
      .mockRejectedValueOnce(httpError(500))
      .mockResolvedValueOnce([record('r1', 'img-1', 'c2')]);
    const { result, rerender } = renderClasses();
    await waitFor(() => expect(result.current.error).toBe('Failed to load image class labels.'));
    expect(result.current.getImageClassifications('img-1')).toBeNull();

    rerender({ projectId: 'p1', projectConfiguration: {}, imageIds: ['img-1', 'img-9'] });
    await waitFor(() => expect(result.current.getImageClassifications('img-1')).toHaveLength(1));
    expect(queryProjectImageClassifications).toHaveBeenLastCalledWith('p1', ['img-1', 'img-9']);
  });

  test('reports a class list load failure', async () => {
    fetchProjectClasses.mockRejectedValue(httpError(403));
    const { result } = renderClasses();
    await waitFor(() => expect(result.current.classesLoaded).toBe(true));
    expect(result.current.error).toBe('This project is read-only.');
    expect(result.current.classes).toEqual([]);
  });

  test('applies a class and then removes it', async () => {
    createImageClassification.mockResolvedValue(record('new-1', 'img-1', 'c2'));
    deleteImageClassification.mockResolvedValue(null);
    const { result } = renderClasses();
    await waitFor(() => expect(result.current.getImageClassifications('img-1')).toEqual([]));

    await act(async () => { await result.current.toggleImageClass('img-1', 'c2'); });
    expect(createImageClassification).toHaveBeenCalledWith('img-1', 'c2');
    expect(result.current.getImageClassifications('img-1').map((entry) => entry.class_id)).toEqual(['c2']);

    await act(async () => { await result.current.toggleImageClass('img-1', 'c2'); });
    expect(deleteImageClassification).toHaveBeenCalledWith('new-1');
    expect(result.current.getImageClassifications('img-1')).toEqual([]);
  });

  test('supports several classes on one image', async () => {
    createImageClassification
      .mockResolvedValueOnce(record('n1', 'img-1', 'c1'))
      .mockResolvedValueOnce(record('n2', 'img-1', 'c2'));
    const { result } = renderClasses();
    await waitFor(() => expect(result.current.getImageClassifications('img-1')).toEqual([]));
    await act(async () => { await result.current.toggleImageClass('img-1', 'c1'); });
    await act(async () => { await result.current.toggleImageClass('img-1', 'c2'); });
    expect(result.current.getImageClassifications('img-1').map((entry) => entry.class_id)).toEqual(['c1', 'c2']);
  });

  test('ignores a second toggle while the first is pending and exposes the pending state', async () => {
    const create = deferred();
    createImageClassification.mockReturnValue(create.promise);
    const { result } = renderClasses();
    await waitFor(() => expect(result.current.getImageClassifications('img-1')).toEqual([]));

    let first;
    act(() => { first = result.current.toggleImageClass('img-1', 'c1'); });
    expect(result.current.isPending('img-1', 'c1')).toBe(true);
    expect(result.current.isPending('img-1', 'c2')).toBe(false);
    await act(async () => { await result.current.toggleImageClass('img-1', 'c1'); });
    expect(createImageClassification).toHaveBeenCalledTimes(1);

    await act(async () => {
      create.resolve(record('n1', 'img-1', 'c1'));
      await first;
    });
    expect(result.current.isPending('img-1', 'c1')).toBe(false);
    expect(result.current.getImageClassifications('img-1')).toHaveLength(1);
  });

  test('does not call the API when read-only or given blank ids', async () => {
    const { result } = renderClasses({ readOnly: true });
    await waitFor(() => expect(result.current.getImageClassifications('img-1')).toEqual([]));
    await act(async () => { await result.current.toggleImageClass('img-1', 'c1'); });
    await act(async () => { await result.current.toggleImageClass('', 'c1'); });
    expect(createImageClassification).not.toHaveBeenCalled();
    expect(result.current.readOnly).toBe(true);
  });

  test('treats a 404 on removal as already removed', async () => {
    queryProjectImageClassifications.mockResolvedValue([record('r1', 'img-1', 'c1')]);
    deleteImageClassification.mockRejectedValue(httpError(404, 'Classification not found'));
    const { result } = renderClasses();
    await waitFor(() => expect(result.current.getImageClassifications('img-1')).toHaveLength(1));
    await act(async () => { await result.current.toggleImageClass('img-1', 'c1'); });
    expect(result.current.getImageClassifications('img-1')).toEqual([]);
    expect(result.current.error).toBe('');
  });

  test('keeps the label and reports an error when removal fails', async () => {
    queryProjectImageClassifications.mockResolvedValue([record('r1', 'img-1', 'c1')]);
    deleteImageClassification.mockRejectedValue(httpError(500));
    const { result } = renderClasses();
    await waitFor(() => expect(result.current.getImageClassifications('img-1')).toHaveLength(1));
    await act(async () => { await result.current.toggleImageClass('img-1', 'c1'); });
    expect(result.current.getImageClassifications('img-1')).toHaveLength(1);
    expect(result.current.error).toBe('Failed to remove the image class label.');
    act(() => result.current.clearError());
    expect(result.current.error).toBe('');
  });

  test('refreshes the class list when applying a class that was deleted elsewhere', async () => {
    createImageClassification.mockRejectedValue(httpError(404, 'Image class not found'));
    const { result } = renderClasses();
    await waitFor(() => expect(result.current.getImageClassifications('img-1')).toEqual([]));
    fetchProjectClasses.mockResolvedValue([CLASSES[1]]);

    await act(async () => { await result.current.toggleImageClass('img-1', 'c1'); });
    expect(result.current.error).toBe('Image class not found');
    await waitFor(() => expect(result.current.classes).toEqual([CLASSES[1]]));
    expect(fetchProjectClasses).toHaveBeenCalledTimes(2);
  });

  test('hides labels whose class is no longer in the class list', async () => {
    queryProjectImageClassifications.mockResolvedValue([
      record('r1', 'img-1', 'c1'),
      record('r2', 'img-1', 'gone'),
    ]);
    const { result } = renderClasses();
    await waitFor(() => expect(result.current.getImageClassifications('img-1')).not.toBeNull());
    expect(result.current.getImageClassifications('img-1').map((entry) => entry.id)).toEqual(['r1']);
  });

  test('drops late responses from a previous project', async () => {
    const oldClasses = deferred();
    fetchProjectClasses.mockReturnValueOnce(oldClasses.promise);
    const { result, rerender } = renderClasses();

    fetchProjectClasses.mockResolvedValueOnce([{ id: 'b1', name: 'Beta class' }]);
    rerender({ projectId: 'p2', projectConfiguration: {}, imageIds: ['img-b'] });
    await waitFor(() => expect(result.current.classes).toEqual([{ id: 'b1', name: 'Beta class' }]));

    await act(async () => { oldClasses.resolve(CLASSES); });
    expect(result.current.classes).toEqual([{ id: 'b1', name: 'Beta class' }]);
    expect(fetchProjectClasses).toHaveBeenLastCalledWith('p2');
  });

  test('ignores a toggle response that arrives after a project switch', async () => {
    const create = deferred();
    createImageClassification.mockReturnValue(create.promise);
    const { result, rerender } = renderClasses();
    await waitFor(() => expect(result.current.getImageClassifications('img-1')).toEqual([]));

    let pending;
    act(() => { pending = result.current.toggleImageClass('img-1', 'c1'); });
    rerender({ projectId: 'p2', projectConfiguration: {}, imageIds: ['img-1'] });
    await act(async () => {
      create.resolve(record('n1', 'img-1', 'c1'));
      await pending;
    });
    await waitFor(() => expect(result.current.classesLoaded).toBe(true));
    // Project p2 loads its own data; the p1 response is not merged in.
    await waitFor(() => expect(result.current.getImageClassifications('img-1')).toEqual([]));
  });
});
