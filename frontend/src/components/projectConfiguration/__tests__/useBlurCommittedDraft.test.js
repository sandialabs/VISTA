import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

import { useBlurCommittedDraft } from '../useBlurCommittedDraft';

function Field({ value, commit, options, multiline = false }) {
  const field = useBlurCommittedDraft(value, commit, options);
  return multiline
    ? <textarea aria-label="field" {...field.inputProps} />
    : <input aria-label="field" {...field.inputProps} />;
}

const type = (value) => {
  const input = screen.getByLabelText('field');
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value } });
  return input;
};

describe('useBlurCommittedDraft', () => {
  test('commits on blur and Enter, never while typing', () => {
    const commit = jest.fn();
    render(<Field value="a" commit={commit} />);
    const input = type('ab');
    expect(commit).not.toHaveBeenCalled();
    fireEvent.blur(input);
    expect(commit).toHaveBeenLastCalledWith('ab');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'abc' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(commit).toHaveBeenLastCalledWith('abc');
  });

  test('does not commit an unchanged value, or the same draft twice', () => {
    const commit = jest.fn();
    render(<Field value="a" commit={commit} />);
    const input = screen.getByLabelText('field');
    fireEvent.focus(input);
    fireEvent.blur(input);
    type('a');
    fireEvent.blur(input);
    expect(commit).not.toHaveBeenCalled();
    type('b');
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.blur(input);
    expect(commit).toHaveBeenCalledTimes(1);
  });

  test('Enter does not commit when commitOnEnter is false', () => {
    const commit = jest.fn();
    render(<Field value="" commit={commit} options={{ commitOnEnter: false }} multiline />);
    const input = type('line');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(commit).not.toHaveBeenCalled();
    fireEvent.blur(input);
    expect(commit).toHaveBeenCalledWith('line');
  });

  test('a focused draft survives outside changes; a blurred field follows the value', () => {
    const { rerender } = render(<Field value="a" commit={() => {}} />);
    const input = type('typing');
    rerender(<Field value="server" commit={() => {}} />);
    expect(input).toHaveValue('typing');
    fireEvent.blur(input);
    rerender(<Field value="reloaded" commit={() => {}} />);
    expect(input).toHaveValue('reloaded');
  });

  test('commits an unsaved draft when the field unmounts', () => {
    const commit = jest.fn();
    const { unmount } = render(<Field value="a" commit={commit} />);
    type('draft');
    unmount();
    expect(commit).toHaveBeenCalledWith('draft');
  });

  test('does not commit on unmount when nothing was typed', () => {
    const commit = jest.fn();
    const { unmount } = render(<Field value="a" commit={commit} />);
    unmount();
    expect(commit).not.toHaveBeenCalled();
  });

  test('normalize tidies the committed value and the text shown', () => {
    const commit = jest.fn();
    const normalize = (draft) => (draft.trim() ? { value: draft.trim().toUpperCase() } : null);
    render(<Field value="A" commit={commit} options={{ normalize }} />);
    const input = type('  b ');
    fireEvent.blur(input);
    expect(commit).toHaveBeenCalledWith('B');
    expect(input).toHaveValue('B');
  });

  test('normalize returning null restores the stored value without committing', () => {
    const commit = jest.fn();
    render(<Field value="keep" commit={commit} options={{ normalize: () => null }} />);
    const input = type('bad');
    fireEvent.blur(input);
    expect(commit).not.toHaveBeenCalled();
    expect(input).toHaveValue('keep');
  });

  test('a rejected commit keeps the draft and retries on the next blur', () => {
    const commit = jest.fn().mockReturnValueOnce(false).mockReturnValue(true);
    render(<Field value="a" commit={commit} />);
    const input = type('bad');
    fireEvent.blur(input);
    expect(input).toHaveValue('bad');
    fireEvent.focus(input);
    fireEvent.blur(input);
    expect(commit).toHaveBeenCalledTimes(2);
  });

  test('shows numbers and null values as text', () => {
    const { rerender } = render(<Field value={8} commit={() => {}} />);
    expect(screen.getByLabelText('field')).toHaveValue('8');
    rerender(<Field value={null} commit={() => {}} />);
    expect(screen.getByLabelText('field')).toHaveValue('');
  });
});
