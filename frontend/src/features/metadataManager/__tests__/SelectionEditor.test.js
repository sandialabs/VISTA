import React, { useState } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SelectionEditor from '../selection/SelectionEditor';
import SelectionSummary from '../selection/SelectionSummary';
import useSelectionCount from '../selection/useSelectionCount';
import { ALL_IMAGES } from '../selection/selectionTree';
import { evaluateSelection } from '../../../api/metadataManager';

jest.mock('../../../api/metadataManager', () => ({ evaluateSelection: jest.fn() }));

let latest = null;
function Harness({ initial = ALL_IMAGES }) {
  const [tree, setTree] = useState(initial);
  latest = tree;
  const count = useSelectionCount('p-1', tree);
  return (
    <>
      <SelectionEditor tree={tree} onChange={setTree} keys={['grade', 'status']} />
      <SelectionSummary count={count} />
    </>
  );
}

beforeEach(() => {
  jest.useFakeTimers();
  evaluateSelection.mockResolvedValue({ total: 10, matched: 4, sample: [{ id: 'i1', filename: 'lot7_a.png' }] });
});

afterEach(() => {
  jest.useRealTimers();
});

const flush = async () => { await act(async () => { jest.advanceTimersByTime(400); }); };

test('simple mode edits one condition and counts the matches', async () => {
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  render(<Harness />);
  await flush();
  expect(evaluateSelection).toHaveBeenLastCalledWith('p-1', { type: 'all' }, expect.anything());
  expect(await screen.findByRole('status')).toHaveTextContent('4 of 10 images match');

  await user.click(screen.getByLabelText('All images'));
  expect(screen.getByRole('status')).toHaveTextContent('Choose a metadata key.');
  await user.type(screen.getByLabelText('Metadata key'), 'grade');
  await user.type(screen.getByLabelText('Value'), 'A');
  await flush();
  expect(evaluateSelection).toHaveBeenLastCalledWith(
    'p-1', { type: 'metadata', key: 'grade', op: 'equals', value: 'A' }, expect.anything(),
  );
});

test('the text form and the builder stay in sync both ways', async () => {
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  render(<Harness />);
  await user.click(screen.getByRole('button', { name: 'Advanced' }));
  const text = screen.getByLabelText('Selection as text');

  fireEvent.change(text, { target: { value: '(key:grade = A OR filename ~ "lot7") AND NOT key:status = scrap' } });
  expect(latest).toEqual({
    type: 'and',
    children: [
      { type: 'or', children: [{ type: 'metadata', key: 'grade', op: 'equals', value: 'A' }, { type: 'filename', op: 'contains', value: 'lot7' }] },
      { type: 'not', child: { type: 'metadata', key: 'status', op: 'equals', value: 'scrap' } },
    ],
  });
  const groups = screen.getAllByRole('group', { name: /^Condition/ });
  expect(groups).toHaveLength(3);
  expect(within(groups[1]).getByLabelText('Match on')).toHaveValue('filename');

  await user.selectOptions(screen.getByLabelText('Combine conditions root'), 'or');
  expect(text).toHaveValue('(key:grade = A OR filename ~ lot7) OR NOT key:status = scrap');

  fireEvent.change(text, { target: { value: 'key:grade = ' } });
  expect(screen.getByRole('alert')).toHaveTextContent('Expected a value');
  expect(text).toHaveValue('key:grade = ');
  expect(latest.type).toBe('or');

  expect(screen.getByRole('button', { name: 'Simple' })).toBeDisabled();
  fireEvent.change(text, { target: { value: 'filename $= .png' } });
  expect(screen.getByRole('button', { name: 'Simple' })).toBeEnabled();
  await user.click(screen.getByRole('button', { name: 'Simple' }));
  expect(screen.getByLabelText('Match on')).toHaveValue('filename');
});

test('an invalid regex is reported before any request', async () => {
  render(<Harness initial={{ type: 'filename', op: 'regex', value: '(' }} />);
  await flush();
  expect(screen.getByRole('status')).toHaveTextContent('Invalid regex');
  expect(evaluateSelection).not.toHaveBeenCalled();
});
