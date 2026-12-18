import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ProjectScope from '../project/ProjectScope';
import {
  applyProjectChanges, applyRevert, fetchBatchItems, fetchHistory, fetchProjectMetadata, previewProjectChanges, previewRevert,
} from '../../../api/metadataManager';
import { fetchProjects } from '../../../api/projects';
import {
  duplicateLinkProblems, projectOperationProblems, toProjectRequestOperation,
} from '../project/projectOperations';

jest.mock('../../../api/metadataManager', () => ({
  applyProjectChanges: jest.fn(),
  applyRevert: jest.fn(),
  fetchBatchItems: jest.fn(),
  fetchHistory: jest.fn(),
  fetchProjectMetadata: jest.fn(),
  previewProjectChanges: jest.fn(),
  previewRevert: jest.fn(),
}));
jest.mock('../../../api/projects', () => ({ fetchProjects: jest.fn() }));
jest.mock('../project/PartMetadataSources', () => () => <div>part associations</div>);

const METADATA = { program: 'X', parent_projects: ['p-2'] };
const linkedBatch = {
  id: 'b1', project_id: 'p-3', project_name: 'Gamma', scope: 'project', version: 4, kind: 'change',
  actor: 'eng@example.com', at: '2026-12-01T12:00:00Z', summary: { changed: 2 },
  operations: [{ op: 'link', relation: 'child', project_id: 'p-1' }], revert_info: null, reverted_by: [], item_count: 2,
};

beforeEach(() => {
  fetchProjects.mockResolvedValue([
    { id: 'p-1', name: 'Alpha', meta_group_id: 'g' },
    { id: 'p-2', name: 'Beta', meta_group_id: 'g' },
    { id: 'p-3', name: 'Gamma', meta_group_id: 'h' },
  ]);
  fetchHistory.mockResolvedValue({ batches: [linkedBatch], total: 1 });
  fetchProjectMetadata.mockResolvedValue({ entries: [{ key: 'program', value: 'X', truncated: false, category: 'user' }] });
  fetchBatchItems.mockResolvedValue({
    items: [{ id: 'it1', batch_id: 'b1', project_id: 'p-1', project_name: 'Alpha', project_key: 'parent_projects', image_id: null,
      filename: 'Alpha', changes: { parent_projects: { to: ['p-3'] } }, reverted: false }],
    total: 1,
  });
  previewProjectChanges.mockResolvedValue({
    token: 'tok-123', blocking: false, conflicts: [],
    changes: [{ project_id: 'p-1', project_name: 'Alpha', key: 'child_projects', change: { to: ['p-3'] } }],
    linked_changes: [{ project_id: 'p-3', project_name: 'Gamma', key: 'parent_projects', change: { to: ['p-1'] } }],
    links: [{ project_id: 'p-3', project_name: 'Gamma', relation: 'child', action: 'add', error: null }],
  });
  applyProjectChanges.mockResolvedValue({ batch: { version: 5, summary: { linked_projects: ['p-3'] } }, changed: 2 });
  previewRevert.mockResolvedValue({
    token: 'rt', deleted: 0, batches: [4], notes: ['Gamma: archived'],
    summary: { selected: 1, changed: 1, unchanged: 0, added: 0, modified: 0, removed: 1, conflicts: 0 },
    items: [{ image_id: null, filename: 'Alpha', changes: { parent_projects: { from: ['p-3'] } }, conflicts: [] }],
    item_total: 1, offset: 0, limit: 100,
  });
  applyRevert.mockResolvedValue({ batch: { version: 6, kind: 'revert' }, changed: 1, skipped: 0 });
});

test('shows links by name, previews a reciprocal link and applies it', async () => {
  const user = userEvent.setup();
  const reload = jest.fn();
  render(<ProjectScope projectId="p-1" metadata={METADATA} parts={[]} canEdit onAssociationsChanged={reload} />);
  expect(await screen.findByText('Beta')).toBeInTheDocument();
  const userTable = await screen.findByRole('table', { name: 'User supplied metadata' });
  expect(userTable).toHaveTextContent('program');
  expect(userTable).not.toHaveTextContent('parent_projects');

  await user.selectOptions(screen.getByLabelText('Kind of change'), 'link');
  await user.click(screen.getByRole('button', { name: 'Add change' }));
  expect(screen.getByRole('status')).toHaveTextContent('choose Parent or Child');
  await user.selectOptions(screen.getByLabelText('Relation'), 'child');
  const picker = screen.getByLabelText('Project to link');
  expect(within(picker).queryByText(/^Alpha/)).toBeNull();
  await user.selectOptions(picker, 'p-3');
  await user.click(screen.getByRole('button', { name: 'Preview changes' }));
  expect(previewProjectChanges).toHaveBeenCalledWith('p-1', { operations: [{ op: 'link', relation: 'child', project_id: 'p-3' }] });
  expect(await screen.findByText(/Links Gamma as a child; this project is added as its parent/)).toBeInTheDocument();
  expect(screen.getByRole('list', { name: 'Changes to linked projects' })).toHaveTextContent('Gamma: parent_projects: added ["Alpha"]');

  await user.click(screen.getByRole('button', { name: 'Confirm and apply' }));
  expect(applyProjectChanges).toHaveBeenCalledWith('p-1', expect.objectContaining({ token: 'tok-123' }));
  expect(await screen.findByText(/Recorded version 5: 2 value\(s\) changed, including 1 linked project/)).toBeInTheDocument();
  expect(reload).toHaveBeenCalled();
});

test('blocks confirm when a link check fails', async () => {
  const user = userEvent.setup();
  previewProjectChanges.mockResolvedValueOnce({
    token: 'tok-123', blocking: true, conflicts: [], changes: [], linked_changes: [],
    links: [{ project_id: 'p-3', project_name: 'Gamma', relation: 'parent', action: 'none', error: 'Gamma is archived.' }],
  });
  render(<ProjectScope projectId="p-1" metadata={METADATA} parts={[]} canEdit />);
  await user.selectOptions(screen.getByLabelText('Kind of change'), 'link');
  await user.click(screen.getByRole('button', { name: 'Add change' }));
  await user.selectOptions(screen.getByLabelText('Relation'), 'parent');
  await user.selectOptions(await screen.findByLabelText('Project to link'), 'p-3');
  await user.click(screen.getByRole('button', { name: 'Preview changes' }));
  expect(await screen.findByText('Gamma is archived.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Confirm and apply' })).toBeDisabled();
});

test('project history shows linked batches and reverts with the project scope', async () => {
  const user = userEvent.setup();
  render(<ProjectScope projectId="p-1" metadata={METADATA} parts={[]} canEdit onAssociationsChanged={jest.fn()} />);
  expect(fetchHistory).toHaveBeenCalledWith('p-1', { scope: 'project', limit: 50 });
  const entry = await screen.findByRole('listitem', { name: 'Version 4' });
  expect(entry).toHaveTextContent('Gamma Version 4');
  expect(entry).toHaveTextContent('Made in the linked project');
  expect(within(entry).queryByRole('button', { name: 'Go back to this version' })).toBeNull();
  await user.click(within(entry).getByRole('button', { name: 'Show changes (2)' }));
  expect(await within(entry).findByText('Alpha')).toBeInTheDocument();
  expect(within(entry).queryByRole('button', { name: /^History of/ })).toBeNull();
  await user.click(within(entry).getByRole('button', { name: 'Revert this version' }));
  const dialog = await screen.findByRole('dialog');
  expect(await within(dialog).findByText('Gamma: archived')).toBeInTheDocument();
  expect(previewRevert).toHaveBeenCalledWith('p-1', { scope: 'project', target: { type: 'batch', batch_id: 'b1' }, limit: 100 });
  await user.click(within(dialog).getByRole('button', { name: 'Revert' }));
  expect(applyRevert).toHaveBeenCalledWith('p-1', { scope: 'project', target: { type: 'batch', batch_id: 'b1' }, token: 'rt', policy: 'skip' });
  expect(await screen.findByText('Recorded version 6: 1 value(s) restored.')).toBeInTheDocument();
});

test('read-only roles see metadata and history without editors', async () => {
  render(<ProjectScope projectId="p-1" metadata={METADATA} parts={[]} canEdit={false} />);
  expect(await screen.findByRole('note')).toHaveTextContent('Your role can view metadata');
  expect(screen.queryByRole('button', { name: 'Add change' })).toBeNull();
  expect(await screen.findByRole('listitem', { name: 'Version 4' })).toBeInTheDocument();
});

test('operation model validates and converts', () => {
  expect(projectOperationProblems({ op: 'set', key: 'parent_projects', value_type: 'text', value: '' }, 0)[0])
    .toMatch('changed through Link and Unlink');
  expect(projectOperationProblems({ op: 'set', key: 'k', value_type: 'json', value: '{bad' }, 1)[0]).toMatch('Change 2: invalid JSON');
  expect(toProjectRequestOperation({ op: 'set', key: ' k ', value_type: 'json', value: '{"a": [1]}' }))
    .toEqual({ op: 'set', key: 'k', value: { a: [1] } });
  expect(duplicateLinkProblems([{ op: 'link', project_id: 'x' }, { op: 'unlink', project_id: 'x' }])).toHaveLength(1);
});
