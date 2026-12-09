import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import App from '../../../App';
import { setSimulatedRole } from '../../../api/simulatedRole';
import { createDashboardBackend } from '../../dashboard/__fixtures__/dashboardBackend';

jest.setTimeout(30000);

function json(body, status = 200) {
  return Promise.resolve({ ok: status < 300, status, json: async () => body });
}

// A tiny in-memory role store behind /api/metagroups/{id}/roles.
function rolesFallback() {
  const assignments = [];
  const history = [];
  const body = (group) => ({
    meta_group_id: group, default_role: 'engineer', assignments: [...assignments], history: [...history],
  });
  const calls = [];
  const handler = (raw, init = {}) => {
    const url = new URL(raw, 'http://localhost');
    const match = url.pathname.match(/^\/api\/metagroups\/([^/]+)\/roles$/);
    if (!match) return null;
    const group = decodeURIComponent(match[1]);
    const method = (init.method || 'GET').toUpperCase();
    calls.push({ method, headers: init.headers || {} });
    if (method === 'PUT') {
      const { user_email: email, role } = JSON.parse(init.body);
      const existing = assignments.find((a) => a.user_email === email);
      history.unshift({ id: `h${history.length}`, user_email: email, actor: 'tester@example.com', from_role: existing?.role || null, to_role: role, at: '2026-12-09T10:00:00Z' });
      if (existing) existing.role = role;
      else assignments.push({ id: `a${assignments.length}`, meta_group_id: group, user_email: email, role, assigned_by: 'tester@example.com', assigned_at: '2026-12-09T10:00:00Z' });
    }
    if (method === 'DELETE') {
      const email = url.searchParams.get('user_email');
      const index = assignments.findIndex((a) => a.user_email === email);
      history.unshift({ id: `h${history.length}`, user_email: email, actor: 'tester@example.com', from_role: assignments[index].role, to_role: null, at: '2026-12-09T11:00:00Z' });
      assignments.splice(index, 1);
    }
    return json(body(group));
  };
  return { handler, calls };
}

function renderDashboard(role = 'administrator') {
  const roles = rolesFallback();
  const backend = createDashboardBackend({
    role,
    groups: ['group-a'],
    projects: [{ id: 'p-1', meta_group_id: 'group-a', name: 'Root Project' }],
    fallback: roles.handler,
  });
  global.fetch = backend.fetch;
  render(
    <MemoryRouter>
      <Routes><Route path="/*" element={<App />} /></Routes>
    </MemoryRouter>,
  );
  return { backend, roles };
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  setSimulatedRole(null);
});

test('an Administrator assigns, changes and removes roles for the access group', async () => {
  const user = userEvent.setup();
  renderDashboard();
  await screen.findByText('Root Project');
  await user.click(screen.getByRole('button', { name: 'Account menu' }));
  await user.click(screen.getByRole('menuitem', { name: 'Manage roles' }));

  const dialog = await screen.findByRole('dialog', { name: 'Roles in group-a' });
  expect(await within(dialog).findByText('No assigned roles. Everyone is an Engineer.')).toBeInTheDocument();
  await user.type(within(dialog).getByLabelText('User email'), 'op@example.com');
  await user.selectOptions(within(dialog).getByLabelText('Role for new assignment'), 'operator');
  await user.click(within(dialog).getByRole('button', { name: 'Assign' }));

  const roleSelect = await within(dialog).findByLabelText('Role for op@example.com');
  expect(roleSelect).toHaveValue('operator');
  await user.selectOptions(roleSelect, 'viewer');
  await waitFor(() => expect(within(dialog).getByLabelText('Role for op@example.com')).toHaveValue('viewer'));
  expect(within(dialog).getByText(/changed op@example.com from Operator to Viewer/)).toBeInTheDocument();

  await user.click(within(dialog).getByRole('button', { name: 'Remove role for op@example.com' }));
  expect(await within(dialog).findByText(/from Viewer to Engineer \(default\)/)).toBeInTheDocument();
  expect(within(dialog).queryByLabelText('Role for op@example.com')).not.toBeInTheDocument();
});

test('only an Administrator sees role management and the view-as control', async () => {
  const user = userEvent.setup();
  renderDashboard('engineer');
  await screen.findByText('Root Project');
  await user.click(screen.getByRole('button', { name: 'Account menu' }));
  expect(screen.getByText('Role in group-a: Engineer')).toBeInTheDocument();
  expect(screen.queryByRole('menuitem', { name: 'Manage roles' })).not.toBeInTheDocument();
  expect(screen.queryByLabelText('View as role')).not.toBeInTheDocument();
});

test('an Administrator can view the app as another role and stop', async () => {
  const user = userEvent.setup();
  const { backend } = renderDashboard();
  await screen.findByText('Root Project');
  await user.click(screen.getByRole('button', { name: 'Account menu' }));
  await user.selectOptions(screen.getByLabelText('View as role'), 'operator');

  const banner = (await screen.findByText(/Viewing VISTA as/)).closest('.role-simulation-banner');
  expect(banner).toHaveTextContent('Viewing VISTA as Operator');
  expect(window.sessionStorage.getItem('vista.simulatedRole')).toBe('operator');
  // The next requests carry the simulated role.
  await waitFor(() => {
    const call = backend.fetch.mock.calls.find(([url, init]) => String(url).includes('/api/me/roles')
      && init?.headers?.['X-Simulate-Role'] === 'operator');
    expect(call).toBeTruthy();
  });

  await user.click(screen.getByRole('button', { name: 'Stop viewing as Operator' }));
  await waitFor(() => expect(screen.queryByText(/Viewing VISTA as/)).not.toBeInTheDocument());
  expect(window.sessionStorage.getItem('vista.simulatedRole')).toBeNull();
});
