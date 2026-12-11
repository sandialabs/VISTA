import { apiFetch, apiJson } from '../../../api/client';
import { getSimulatedRole, setSimulatedRole } from '../../../api/simulatedRole';

function okJson(body = {}) {
  return Promise.resolve({ ok: true, status: 200, json: async () => body });
}

afterEach(() => {
  setSimulatedRole(null);
});

test('no simulation header is sent unless a role is simulated', async () => {
  global.fetch = jest.fn(() => okJson());
  await apiJson('/api/projects/');
  expect(global.fetch.mock.calls[0][1].headers).toBeUndefined();
});

test('a simulated role is sent with every API request and kept for the tab', async () => {
  setSimulatedRole('operator');
  expect(getSimulatedRole()).toBe('operator');
  expect(window.sessionStorage.getItem('vista.simulatedRole')).toBe('operator');
  global.fetch = jest.fn(() => okJson());
  await apiJson('/api/projects/', { method: 'POST', body: '{}' });
  await apiFetch('/api/images/1', { headers: { Accept: 'image/png' } });
  expect(global.fetch.mock.calls[0][1].headers).toMatchObject({ 'X-Simulate-Role': 'operator' });
  expect(global.fetch.mock.calls[1][1].headers).toMatchObject({
    Accept: 'image/png',
    'X-Simulate-Role': 'operator',
  });
  setSimulatedRole(null);
  expect(window.sessionStorage.getItem('vista.simulatedRole')).toBeNull();
});
