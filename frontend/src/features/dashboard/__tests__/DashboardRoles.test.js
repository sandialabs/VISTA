import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import App from '../../../App';
import { createDashboardBackend } from '../__fixtures__/dashboardBackend';

jest.setTimeout(30000);

function renderAs(role, groups = ['group-a']) {
  const backend = createDashboardBackend({
    role,
    groups,
    folders: [{ id: 'f-1', meta_group_id: 'group-a', name: 'Line 1' }],
    projects: [{ id: 'p-1', meta_group_id: 'group-a', name: 'Root Project' }],
  });
  global.fetch = backend.fetch;
  render(
    <MemoryRouter>
      <Routes>
        <Route path="/*" element={<App />} />
      </Routes>
    </MemoryRouter>,
  );
  return backend;
}

beforeEach(() => {
  window.localStorage.clear();
});

async function openProjectMenu(user) {
  await screen.findByText('Root Project');
  await user.click(screen.getByRole('button', { name: 'Project options for Root Project' }));
  return screen.getByRole('menu');
}

test('an Operator cannot create projects or folders and the edit menu is grayed out', async () => {
  const user = userEvent.setup();
  renderAs('operator');
  const menu = await openProjectMenu(user);
  expect(within(menu).getByRole('menuitem', { name: 'Edit' })).toBeDisabled();
  expect(within(menu).getByRole('menuitem', { name: 'Delete' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'New Project' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'New Folder' })).toBeDisabled();
});

test('a Technologist can create projects but not edit them', async () => {
  const user = userEvent.setup();
  renderAs('technologist');
  const menu = await openProjectMenu(user);
  const edit = within(menu).getByRole('menuitem', { name: 'Edit' });
  expect(edit).toBeDisabled();
  expect(edit).toHaveAttribute('title', 'Your role in this group cannot edit projects or folders.');
  expect(within(menu).getByRole('menuitem', { name: 'Move to...' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'New Project' })).toBeEnabled();
});

test('an Engineer can edit but only an Administrator can delete', async () => {
  const user = userEvent.setup();
  renderAs('engineer');
  let menu = await openProjectMenu(user);
  expect(within(menu).getByRole('menuitem', { name: 'Edit' })).toBeEnabled();
  const del = within(menu).getByRole('menuitem', { name: 'Delete' });
  expect(del).toBeDisabled();
  expect(del).toHaveAttribute('title', 'Only an Administrator of this group can delete.');
  await user.keyboard('{Escape}');
  await user.click(screen.getByRole('button', { name: 'Folder options for Line 1' }));
  menu = screen.getByRole('menu');
  expect(within(menu).getByRole('menuitem', { name: 'Delete...' })).toBeDisabled();
});

test('an Administrator can delete', async () => {
  const user = userEvent.setup();
  renderAs('administrator');
  const menu = await openProjectMenu(user);
  expect(within(menu).getByRole('menuitem', { name: 'Delete' })).toBeEnabled();
});

test('only an Administrator sees Change access group, and it posts the new group', async () => {
  const user = userEvent.setup();
  renderAs('engineer', ['group-a', 'group-b']);
  const menu = await openProjectMenu(user);
  expect(within(menu).queryByRole('menuitem', { name: 'Change access group...' })).toBeNull();
});

test('an Administrator moves a project to another access group', async () => {
  const user = userEvent.setup();
  const backend = renderAs('administrator', ['group-a', 'group-b']);
  const menu = await openProjectMenu(user);
  await user.click(within(menu).getByRole('menuitem', { name: 'Change access group...' }));
  const dialog = screen.getByRole('dialog', { name: 'Change access group of "Root Project"' });
  expect(within(dialog).getByLabelText('New access group')).toHaveValue('group-b');
  await user.click(within(dialog).getByRole('button', { name: 'Change group' }));
  expect(await screen.findByText('Moved "Root Project" to access group group-b.')).toBeInTheDocument();
  const calls = backend.callsTo('POST', '/api/projects/p-1/change-group');
  expect(calls).toHaveLength(1);
  expect(backend.state.projects[0].meta_group_id).toBe('group-b');
});
