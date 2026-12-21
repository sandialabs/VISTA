import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RolesPanel from '../RolesPanel';
import { fetchMetagroupRoles } from '../../../api/roles';

jest.mock('../../../api/roles');

const ROLES = ['administrator', 'viewer'];
const LABELS = { administrator: 'Administrator', viewer: 'Viewer' };

function renderPanel(data) {
  fetchMetagroupRoles.mockResolvedValue({
    meta_group_id: 'g', default_role: 'engineer', assignments: [], history: [], ...data,
  });
  render(<RolesPanel groupId="g" roles={ROLES} roleLabels={LABELS} onClose={() => {}} />);
}

test('warns when the typed address was not seen in the group', async () => {
  renderPanel({ membership_known: true, known_members: ['in@example.com'] });
  const input = await screen.findByLabelText('User email');
  await userEvent.type(input, 'typo@example.com');
  expect(screen.getByRole('status')).toHaveTextContent('has not been seen');
  await userEvent.clear(input);
  await userEvent.type(input, 'IN@example.com');
  expect(screen.queryByText(/has not been seen/)).toBeNull();
});

test('does not warn when the backend cannot list members', async () => {
  renderPanel({ membership_known: false, known_members: [] });
  await userEvent.type(await screen.findByLabelText('User email'), 'any@example.com');
  expect(screen.queryByText(/has not been seen/)).toBeNull();
});
