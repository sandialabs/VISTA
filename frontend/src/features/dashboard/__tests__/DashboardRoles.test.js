import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import App from '../../../App';
import { createDashboardBackend } from '../__fixtures__/dashboardBackend';

jest.setTimeout(30000);

function renderAs(role) {
  const backend = createDashboardBackend({
    role,
    groups: ['group-a'],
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
