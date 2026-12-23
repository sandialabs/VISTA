import { fireEvent, render, screen } from '@testing-library/react';

import { InspectionPartHeader } from '../InspectionPartHeader';
import { CAP } from '../../roles/capabilities';

const part = { id: 'part-b', serial_number: 'SN-B', display_name: 'Part B', review_state: 'pass' };
const renderHeader = (props = {}) => {
  const updatePartReviewState = jest.fn();
  render(
    <InspectionPartHeader
      part={part}
      readOnly={false}
      savingPartId=""
      roleCapabilities={new Set([CAP.INSPECTION_WORK])}
      updatePartReviewState={updatePartReviewState}
      filteredPartCount={2}
      {...props}
    />,
  );
  return updatePartReviewState;
};

test('review buttons act on the given part', () => {
  const update = renderHeader();
  expect(screen.getByRole('heading', { name: 'Part B' })).toBeInTheDocument();
  expect(screen.queryByText('Part of the selected image')).not.toBeInTheDocument();
  // Resetting a decided part needs reviews.reset, which this role lacks.
  expect(screen.getByRole('button', { name: 'Reset' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Pass' }));
  fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
  expect(update).toHaveBeenNthCalledWith(1, part, 'pass');
  expect(update).toHaveBeenNthCalledWith(2, part, 'reject_confirmed');
});

test('View All Images labels the part as the selected image\'s part', () => {
  renderHeader({ isAllImagesSelection: true });
  expect(screen.getByText('Part of the selected image')).toBeInTheDocument();
});

test('empty states differ between View Parts and View All Images', () => {
  const { unmount } = render(<InspectionPartHeader part={null} filteredPartCount={2} />);
  expect(screen.getByTestId('inspection-empty-state')).toHaveTextContent('No part selectedSelect a part from the summary panel');
  unmount();
  render(<InspectionPartHeader part={null} isAllImagesSelection filteredPartCount={2} />);
  expect(screen.getByTestId('inspection-empty-state')).toHaveTextContent('No image selectedSelect an image to see its part.');
});

test('saving or read-only disables the buttons', () => {
  renderHeader({ savingPartId: 'part-b' });
  expect(screen.getByRole('button', { name: 'Pass' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Reject' })).toBeDisabled();
});
