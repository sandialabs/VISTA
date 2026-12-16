import React from 'react';
import { render, screen } from '@testing-library/react';
import TextFileView from '../TextFileView';
import { fetchImageText } from '../../api/images';

jest.mock('../../api/images', () => ({ fetchImageText: jest.fn() }));

test('shows the decoded text with its line count', async () => {
  fetchImageText.mockResolvedValue({
    filename: 'seg.txt', content_type: 'text/plain; charset=utf-8', text: '0 0.5 0.5\n1 0.2 0.3\n',
    truncated: false, line_count: 2, encoding: 'utf-8',
  });
  render(<TextFileView imageId="img-1" />);
  expect(screen.getByText('Loading text...')).toBeInTheDocument();
  expect(await screen.findByText(/0 0\.5 0\.5/)).toBeInTheDocument();
  expect(screen.getByText('2 lines')).toBeInTheDocument();
  expect(screen.queryByRole('status')).toBeNull();
  expect(fetchImageText).toHaveBeenCalledWith('img-1');
});

test('notes truncation and reports errors', async () => {
  fetchImageText.mockResolvedValueOnce({ filename: 'big.txt', text: 'x', truncated: true, line_count: 1, encoding: 'utf-8' });
  const { unmount } = render(<TextFileView imageId="img-2" />);
  expect(await screen.findByRole('status')).toHaveTextContent('Showing the first 256 KB');
  expect(screen.getByText('1 line')).toBeInTheDocument();
  unmount();
  fetchImageText.mockRejectedValueOnce(new Error('Image is not a text file'));
  render(<TextFileView imageId="img-3" />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Image is not a text file');
});
