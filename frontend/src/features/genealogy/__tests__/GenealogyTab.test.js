import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import GenealogyTab from '../GenealogyTab';
import { fetchProjectGenealogy } from '../../../api/projects';
import { GENEALOGY } from '../__fixtures__/genealogyFixture';

jest.mock('../../../api/projects', () => ({ fetchProjectGenealogy: jest.fn() }));

function renderTab() {
  return render(<MemoryRouter><GenealogyTab projectId="root" projectName="Root" /></MemoryRouter>);
}

beforeEach(() => {
  window.localStorage.clear();
  fetchProjectGenealogy.mockReset();
  fetchProjectGenealogy.mockImplementation((id) => Promise.resolve({ ...GENEALOGY, root_id: id }));
});

test('offers five visualizations and remembers the choice', async () => {
  renderTab();
  const group = screen.getByRole('radiogroup', { name: 'Visualization' });
  const options = within(group).getAllByRole('radio').map((r) => r.textContent);
  expect(options).toEqual(['Vertical tree', 'Horizontal tree', 'Ego graph', 'Outline', 'Link matrix']);
  expect(await screen.findByRole('group', { name: 'Vertical genealogy tree' })).toBeInTheDocument();
  expect(fetchProjectGenealogy).toHaveBeenCalledWith('root', 3, expect.anything());

  await userEvent.click(screen.getByRole('radio', { name: 'Horizontal tree' }));
  expect(screen.getByRole('group', { name: 'Horizontal genealogy tree' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('radio', { name: 'Ego graph' }));
  expect(screen.getByRole('group', { name: 'Ego-centric genealogy graph' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('radio', { name: 'Outline' }));
  expect(screen.getByRole('tree', { name: 'Ancestors' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('radio', { name: 'Link matrix' }));
  expect(screen.getByRole('table')).toBeInTheDocument();
  expect(window.localStorage.getItem('vista.genealogy.view')).toBe('matrix');
});

test('warns about one-sided links and shows restricted projects without names', async () => {
  renderTab();
  expect(await screen.findByText(/1 link is recorded on one project only/)).toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: /Restricted project, ancestor/ }).length).toBeGreaterThan(0);
});

test('selecting a project shows details and can re-center the graph', async () => {
  renderTab();
  await userEvent.click(await screen.findByRole('button', { name: 'Parent, ancestor' }));
  const details = screen.getByRole('complementary', { name: 'Selected project' });
  expect(within(details).getByRole('heading', { name: 'Parent' })).toBeInTheDocument();
  expect(within(details).getByRole('link', { name: 'Open project' })).toHaveAttribute('href', '/project/parent?tab=project_data&dataTab=genealogy');
  await userEvent.click(within(details).getByRole('button', { name: 'Center on this project' }));
  expect(fetchProjectGenealogy).toHaveBeenLastCalledWith('parent', 3, expect.anything());
  expect(await screen.findByRole('option', { name: 'Root (this project)' })).toBeInTheDocument();
});

test('depth selector refetches', async () => {
  renderTab();
  await screen.findByRole('group', { name: 'Vertical genealogy tree' });
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Depth' }), '6');
  expect(fetchProjectGenealogy).toHaveBeenLastCalledWith('root', 6, expect.anything());
});

test('explains an unlinked project and reports load errors', async () => {
  fetchProjectGenealogy.mockResolvedValueOnce({ root_id: 'root', depth: 3, truncated: false, nodes: [{ id: 'root', name: 'Root', status: 'ok', distance: 0 }], edges: [] });
  const { unmount } = renderTab();
  expect(await screen.findByText(/has no parent or child projects yet/)).toBeInTheDocument();
  unmount();
  fetchProjectGenealogy.mockRejectedValueOnce(new Error('boom'));
  renderTab();
  expect(await screen.findByRole('alert')).toHaveTextContent('boom');
});
