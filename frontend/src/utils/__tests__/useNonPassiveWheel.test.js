import React from 'react';
import { render, fireEvent } from '@testing-library/react';
import useNonPassiveWheel from '../useNonPassiveWheel';

function WheelArea({ onWheel, children }) {
  const wheelRef = useNonPassiveWheel(onWheel);
  return <div data-testid="area" ref={wheelRef}>{children}</div>;
}

describe('useNonPassiveWheel', () => {
  test('registers a non-passive native listener so preventDefault takes effect', () => {
    const addSpy = jest.spyOn(HTMLElement.prototype, 'addEventListener');
    const onWheel = jest.fn((event) => event.preventDefault());
    const { getByTestId } = render(<WheelArea onWheel={onWheel} />);

    const area = getByTestId('area');
    const callIndex = addSpy.mock.calls.findIndex(
      ([type], index) => type === 'wheel' && addSpy.mock.contexts[index] === area,
    );
    expect(callIndex).toBeGreaterThanOrEqual(0);
    expect(addSpy.mock.calls[callIndex][2]).toEqual({ passive: false });

    const event = new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true });
    getByTestId('area').dispatchEvent(event);
    expect(onWheel).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
    addSpy.mockRestore();
  });

  test('calls the latest handler after a rerender', () => {
    const first = jest.fn();
    const second = jest.fn();
    const { getByTestId, rerender } = render(<WheelArea onWheel={first} />);
    rerender(<WheelArea onWheel={second} />);
    fireEvent.wheel(getByTestId('area'), { deltaY: 50 });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  test('ignores wheel events that start inside a data-wheel-isolated element', () => {
    const onWheel = jest.fn();
    const { getByTestId } = render(
      <WheelArea onWheel={onWheel}>
        <div data-wheel-isolated="true"><span data-testid="inner">panel</span></div>
        <span data-testid="plain">image</span>
      </WheelArea>,
    );
    fireEvent.wheel(getByTestId('inner'), { deltaY: 50 });
    expect(onWheel).not.toHaveBeenCalled();
    fireEvent.wheel(getByTestId('plain'), { deltaY: 50 });
    expect(onWheel).toHaveBeenCalledTimes(1);
  });

  test('keeps the listener under StrictMode double-mounting', () => {
    const onWheel = jest.fn();
    const { getByTestId } = render(
      <React.StrictMode>
        <WheelArea onWheel={onWheel} />
      </React.StrictMode>,
    );
    fireEvent.wheel(getByTestId('area'), { deltaY: 50 });
    expect(onWheel).toHaveBeenCalledTimes(1);
  });

  test('removes the listener on unmount', () => {
    const onWheel = jest.fn();
    const { getByTestId, unmount } = render(<WheelArea onWheel={onWheel} />);
    const node = getByTestId('area');
    unmount();
    fireEvent.wheel(node, { deltaY: 50 });
    expect(onWheel).not.toHaveBeenCalled();
  });

  test('tolerates a missing handler', () => {
    const { getByTestId } = render(<WheelArea onWheel={undefined} />);
    expect(() => fireEvent.wheel(getByTestId('area'), { deltaY: 50 })).not.toThrow();
  });
});
