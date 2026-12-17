import { renderHook, waitFor } from '@testing-library/react';

import { fetchProjectConfiguration } from '../../../api/projects';
import useProjectDataSensitivity from '../useProjectDataSensitivity';
import { DEFAULT_DATA_SENSITIVITY } from '../dataSensitivity';

jest.mock('../../../api/projects', () => ({ fetchProjectConfiguration: jest.fn() }));

const MARKING = { enabled: true, text: 'CUI', color: '#502B85' };

describe('useProjectDataSensitivity', () => {
  test('loads the marking from the project configuration', async () => {
    fetchProjectConfiguration.mockResolvedValue({ config: { data_sensitivity: MARKING } });
    const { result } = renderHook(() => useProjectDataSensitivity('proj-1'));
    expect(result.current).toEqual(DEFAULT_DATA_SENSITIVITY);
    await waitFor(() => expect(result.current).toEqual(MARKING));
    expect(fetchProjectConfiguration).toHaveBeenCalledWith('proj-1', expect.objectContaining({ signal: expect.anything() }));
  });

  test('shows no marking when the request fails', async () => {
    fetchProjectConfiguration.mockRejectedValue(new Error('boom'));
    const { result } = renderHook(() => useProjectDataSensitivity('proj-1'));
    await waitFor(() => expect(fetchProjectConfiguration).toHaveBeenCalled());
    expect(result.current).toEqual(DEFAULT_DATA_SENSITIVITY);
  });

  test('does not request without a project id', () => {
    const { result } = renderHook(() => useProjectDataSensitivity(null));
    expect(fetchProjectConfiguration).not.toHaveBeenCalled();
    expect(result.current).toEqual(DEFAULT_DATA_SENSITIVITY);
  });

  test('hides the previous project marking while the next one loads', async () => {
    fetchProjectConfiguration.mockResolvedValueOnce({ config: { data_sensitivity: MARKING } });
    const { result, rerender } = renderHook(({ id }) => useProjectDataSensitivity(id), { initialProps: { id: 'proj-1' } });
    await waitFor(() => expect(result.current).toEqual(MARKING));
    fetchProjectConfiguration.mockReturnValueOnce(new Promise(() => {}));
    rerender({ id: 'proj-2' });
    expect(result.current).toEqual(DEFAULT_DATA_SENSITIVITY);
  });
});
