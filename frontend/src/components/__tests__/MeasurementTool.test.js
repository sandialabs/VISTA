import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import MeasurementTool, { getOverlayCoordinatesFromClientPoint } from '../MeasurementTool';

describe('MeasurementTool', () => {
  const defaultProps = {
    containerSize: { width: 800, height: 600 },
    naturalSize: { width: 1600, height: 1200 },
    zoomLevel: 1,
    calibration: {
      pixels_per_mm: 10,
      pixels_per_inch: 254,
      unit: 'mm'
    },
    onSaveMeasurement: jest.fn(),
    onCancel: jest.fn(),
    existingMeasurementCount: 0
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('when no calibration is set', () => {
    it('allows measuring and saves pixel distances only', () => {
      const onSaveMeasurement = jest.fn();
      const { container } = render(
        <MeasurementTool
          {...defaultProps}
          calibration={null}
          leftClickEnabled={true}
          onSaveMeasurement={onSaveMeasurement}
        />,
      );

      expect(screen.queryByText('No Calibration Set')).not.toBeInTheDocument();
      const overlay = container.querySelector('div[style*="cursor"]');
      overlay.getBoundingClientRect = jest.fn(() => ({ left: 0, top: 0, width: 800, height: 600 }));
      fireEvent.mouseDown(overlay, { clientX: 100, clientY: 100, button: 0 });
      fireEvent.mouseUp(overlay, { clientX: 200, clientY: 100, button: 0 });

      expect(screen.getAllByText('200.0 px (no calibration)').length).toBeGreaterThan(0);
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      expect(onSaveMeasurement).toHaveBeenCalledWith(expect.objectContaining({
        distance_pixels: 200,
        distance_mm: null,
        distance_inches: null,
      }));
    });
  });

  describe('when calibration is set', () => {
    it('renders the drawing overlay', () => {
      const { container } = render(<MeasurementTool {...defaultProps} />);

      const svg = container.querySelector('svg');
      expect(svg).toBeInTheDocument();
      expect(svg).toHaveAttribute('width', '800');
      expect(svg).toHaveAttribute('height', '600');
    });

    it('has crosshair cursor on the overlay when in measure mode', () => {
      const { container } = render(<MeasurementTool {...defaultProps} leftClickEnabled={true} />);

      const overlay = container.querySelector('div[style*="cursor: crosshair"]');
      expect(overlay).toBeInTheDocument();
    });

    it('uses inherit cursor when not in measure mode (pan cursor shows through)', () => {
      const { container } = render(<MeasurementTool {...defaultProps} />);

      const overlay = container.querySelector('div[style*="cursor: inherit"]');
      expect(overlay).toBeInTheDocument();
    });
  });

  describe('keyboard shortcuts', () => {
    it('calls onCancel when Escape is pressed and no dialog is open', () => {
      render(<MeasurementTool {...defaultProps} />);

      fireEvent.keyDown(window, { key: 'Escape' });

      expect(defaultProps.onCancel).toHaveBeenCalledTimes(1);
    });
  });

  describe('drawing interaction', () => {
    it('does not show line before drawing', () => {
      const { container } = render(<MeasurementTool {...defaultProps} />);

      const line = container.querySelector('line');
      expect(line).not.toBeInTheDocument();
    });

    it('discards measurements shorter than 1 pixel', () => {
      const { container } = render(<MeasurementTool {...defaultProps} />);

      const overlay = container.querySelector('div[style*="cursor"]');

      // Mock getBoundingClientRect
      overlay.getBoundingClientRect = jest.fn(() => ({
        left: 0,
        top: 0,
        width: 800,
        height: 600
      }));

      // Click without dragging (0-pixel line)
      fireEvent.mouseDown(overlay, { clientX: 100, clientY: 100, button: 2 });
      fireEvent.mouseUp(overlay, { clientX: 100, clientY: 100 });

      // Save dialog should not appear
      expect(screen.queryByText('Save Measurement')).not.toBeInTheDocument();
    });

    it('shows save dialog after valid measurement', () => {
      const { container } = render(<MeasurementTool {...defaultProps} />);

      const overlay = container.querySelector('div[style*="cursor"]');

      overlay.getBoundingClientRect = jest.fn(() => ({
        left: 0,
        top: 0,
        width: 800,
        height: 600
      }));

      // Draw a line longer than 5 pixels
      fireEvent.mouseDown(overlay, { clientX: 100, clientY: 100, button: 2 });
      fireEvent.mouseMove(overlay, { clientX: 200, clientY: 100 });
      fireEvent.mouseUp(overlay, { clientX: 200, clientY: 100 });

      expect(screen.getByText('Save Measurement')).toBeInTheDocument();
    });

    it('sets default measurement name based on existing count', () => {
      const { container } = render(
        <MeasurementTool {...defaultProps} existingMeasurementCount={5} />
      );

      const overlay = container.querySelector('div[style*="cursor"]');

      overlay.getBoundingClientRect = jest.fn(() => ({
        left: 0,
        top: 0,
        width: 800,
        height: 600
      }));

      fireEvent.mouseDown(overlay, { clientX: 100, clientY: 100, button: 2 });
      fireEvent.mouseUp(overlay, { clientX: 200, clientY: 100 });

      const input = screen.getByRole('textbox');
      expect(input.value).toBe('Measurement 6');
    });
  });

  describe('save dialog', () => {
    const openSaveDialog = (container) => {
      const overlay = container.querySelector('div[style*="cursor"]');

      overlay.getBoundingClientRect = jest.fn(() => ({
        left: 0,
        top: 0,
        width: 800,
        height: 600
      }));

      fireEvent.mouseDown(overlay, { clientX: 100, clientY: 100, button: 2 });
      fireEvent.mouseUp(overlay, { clientX: 200, clientY: 100 });
    };

    it('shows validation error when name is empty', () => {
      const { container } = render(<MeasurementTool {...defaultProps} />);
      openSaveDialog(container);

      // Clear the default name
      const input = screen.getByRole('textbox');
      fireEvent.change(input, { target: { value: '' } });

      // Click save
      const saveButton = screen.getByRole('button', { name: 'Save' });
      fireEvent.click(saveButton);

      expect(screen.getByText('Please enter a name for this measurement')).toBeInTheDocument();
      expect(defaultProps.onSaveMeasurement).not.toHaveBeenCalled();
    });

    it('calls onSaveMeasurement with correct data when saved', () => {
      const { container } = render(<MeasurementTool {...defaultProps} />);
      openSaveDialog(container);

      const input = screen.getByRole('textbox');
      fireEvent.change(input, { target: { value: 'Test Measurement' } });

      const saveButton = screen.getByRole('button', { name: 'Save' });
      fireEvent.click(saveButton);

      expect(defaultProps.onSaveMeasurement).toHaveBeenCalledTimes(1);
      expect(defaultProps.onSaveMeasurement).toHaveBeenCalledWith(
        expect.objectContaining({
          id: expect.any(String),
          name: 'Test Measurement',
          distance_pixels: expect.any(Number),
          distance_mm: expect.any(Number),
          distance_inches: expect.any(Number),
          created_at: expect.any(String),
          x1: expect.any(Number),
          y1: expect.any(Number),
          x2: expect.any(Number),
          y2: expect.any(Number)
        })
      );
    });

    it('closes dialog when Cancel is clicked', () => {
      const { container } = render(<MeasurementTool {...defaultProps} />);
      openSaveDialog(container);

      expect(screen.getByText('Save Measurement')).toBeInTheDocument();

      const cancelButton = screen.getByRole('button', { name: 'Cancel' });
      fireEvent.click(cancelButton);

      expect(screen.queryByText('Save Measurement')).not.toBeInTheDocument();
    });

    it('closes dialog when Escape is pressed', () => {
      const { container } = render(<MeasurementTool {...defaultProps} />);
      openSaveDialog(container);

      expect(screen.getByText('Save Measurement')).toBeInTheDocument();

      fireEvent.keyDown(window, { key: 'Escape' });

      expect(screen.queryByText('Save Measurement')).not.toBeInTheDocument();
      // Should not call onCancel when dialog is open
      expect(defaultProps.onCancel).not.toHaveBeenCalled();
    });

    it('saves when Enter is pressed in the input', () => {
      const { container } = render(<MeasurementTool {...defaultProps} />);
      openSaveDialog(container);

      const input = screen.getByRole('textbox');
      fireEvent.change(input, { target: { value: 'Enter Test' } });
      fireEvent.keyDown(input, { key: 'Enter' });

      expect(defaultProps.onSaveMeasurement).toHaveBeenCalledTimes(1);
    });

    it('clears validation error when user starts typing', () => {
      const { container } = render(<MeasurementTool {...defaultProps} />);
      openSaveDialog(container);

      const input = screen.getByRole('textbox');
      fireEvent.change(input, { target: { value: '' } });

      const saveButton = screen.getByRole('button', { name: 'Save' });
      fireEvent.click(saveButton);

      expect(screen.getByText('Please enter a name for this measurement')).toBeInTheDocument();

      // Start typing
      fireEvent.change(input, { target: { value: 'N' } });

      expect(screen.queryByText('Please enter a name for this measurement')).not.toBeInTheDocument();
    });
  });

  describe('coordinate scaling', () => {
    it('maps zoomed visual clicks to the exact underlying overlay pixel from rendered bounds', () => {
      const containerSize = { width: 800, height: 600 };
      const renderedRect = {
        left: 25,
        top: 40,
        width: 1600,
        height: 1200
      };

      expect(getOverlayCoordinatesFromClientPoint(25, 40, renderedRect, containerSize)).toEqual({ x: 0, y: 0 });
      expect(getOverlayCoordinatesFromClientPoint(825, 640, renderedRect, containerSize)).toEqual({ x: 400, y: 300 });
      expect(getOverlayCoordinatesFromClientPoint(1625, 1240, renderedRect, containerSize)).toEqual({ x: 800, y: 600 });
    });

    it('saves the endpoint at the exact clicked image pixel when zoomed and the rendered scale is authoritative', () => {
      const onSaveMeasurement = jest.fn();
      const { container } = render(
        <MeasurementTool
          {...defaultProps}
          zoomLevel={3}
          leftClickEnabled={true}
          onSaveMeasurement={onSaveMeasurement}
        />
      );

      const overlay = container.querySelector('div[style*="cursor"]');
      overlay.getBoundingClientRect = jest.fn(() => ({
        left: 25,
        top: 40,
        width: 1600,
        height: 1200
      }));

      // The rendered overlay is 1600x1200 for an 800x600 image area (2x visual zoom).
      // The clicked visual endpoint at (825, 640) must therefore land on image pixel (400, 300),
      // even if the zoom prop is stale or rounded differently during an interaction.
      fireEvent.mouseDown(overlay, { clientX: 225, clientY: 240, button: 0 });
      fireEvent.mouseUp(overlay, { clientX: 825, clientY: 640, button: 0 });

      const input = screen.getByRole('textbox');
      fireEvent.change(input, { target: { value: 'Zoom endpoint exactness' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));

      const savedMeasurement = onSaveMeasurement.mock.calls[0][0];
      expect(savedMeasurement.x1).toBe(200);
      expect(savedMeasurement.y1).toBe(200);
      expect(savedMeasurement.x2).toBe(800);
      expect(savedMeasurement.y2).toBe(600);
    });

    it('scales coordinates from container to natural size', () => {
      const { container } = render(<MeasurementTool {...defaultProps} />);

      const overlay = container.querySelector('div[style*="cursor"]');

      overlay.getBoundingClientRect = jest.fn(() => ({
        left: 0,
        top: 0,
        width: 800,
        height: 600
      }));

      // Draw at container coords (100, 100) to (200, 200)
      fireEvent.mouseDown(overlay, { clientX: 100, clientY: 100, button: 2 });
      fireEvent.mouseUp(overlay, { clientX: 200, clientY: 200 });

      const input = screen.getByRole('textbox');
      fireEvent.change(input, { target: { value: 'Scale Test' } });

      const saveButton = screen.getByRole('button', { name: 'Save' });
      fireEvent.click(saveButton);

      const savedMeasurement = defaultProps.onSaveMeasurement.mock.calls[0][0];

      // Container is 800x600, natural is 1600x1200 (2x scale)
      // So container (100, 100) -> natural (200, 200)
      // And container (200, 200) -> natural (400, 400)
      expect(savedMeasurement.x1).toBe(200);
      expect(savedMeasurement.y1).toBe(200);
      expect(savedMeasurement.x2).toBe(400);
      expect(savedMeasurement.y2).toBe(400);
    });
  });

  describe('left-click vs right-click interaction modes', () => {
    const getOverlay = (container) => {
      const overlay = container.querySelector('div[style*="cursor"]');
      overlay.getBoundingClientRect = jest.fn(() => ({
        left: 0, top: 0, width: 800, height: 600
      }));
      return overlay;
    };

    it('right-click draws measurement without measure mode active', () => {
      const { container } = render(<MeasurementTool {...defaultProps} leftClickEnabled={false} />);
      const overlay = getOverlay(container);

      fireEvent.mouseDown(overlay, { clientX: 100, clientY: 100, button: 2 });
      fireEvent.mouseUp(overlay, { clientX: 200, clientY: 100 });

      expect(screen.getByText('Save Measurement')).toBeInTheDocument();
    });

    it('left-click does NOT draw measurement when measure mode is inactive', () => {
      const { container } = render(<MeasurementTool {...defaultProps} leftClickEnabled={false} />);
      const overlay = getOverlay(container);

      fireEvent.mouseDown(overlay, { clientX: 100, clientY: 100, button: 0 });
      fireEvent.mouseUp(overlay, { clientX: 200, clientY: 100 });

      expect(screen.queryByText('Save Measurement')).not.toBeInTheDocument();
    });

    it('left-click draws measurement when measure mode is active (leftClickEnabled)', () => {
      const { container } = render(<MeasurementTool {...defaultProps} leftClickEnabled={true} />);
      const overlay = getOverlay(container);

      fireEvent.mouseDown(overlay, { clientX: 100, clientY: 100, button: 0 });
      fireEvent.mouseUp(overlay, { clientX: 200, clientY: 100 });

      expect(screen.getByText('Save Measurement')).toBeInTheDocument();
    });

    it('ctrl+left-click draws measurement (trackpad support)', () => {
      const { container } = render(<MeasurementTool {...defaultProps} leftClickEnabled={false} />);
      const overlay = getOverlay(container);

      fireEvent.mouseDown(overlay, { clientX: 100, clientY: 100, button: 0, ctrlKey: true });
      fireEvent.mouseUp(overlay, { clientX: 200, clientY: 100 });

      expect(screen.getByText('Save Measurement')).toBeInTheDocument();
    });
  });

  describe('context menu prevention', () => {
    const getOverlay = (container) => {
      const overlay = container.querySelector('div[style*="cursor"]');
      overlay.getBoundingClientRect = jest.fn(() => ({
        left: 0, top: 0, width: 800, height: 600
      }));
      return overlay;
    };

    it('prevents context menu on the overlay div', () => {
      const { container } = render(<MeasurementTool {...defaultProps} />);
      const overlay = getOverlay(container);

      const contextMenuEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      overlay.dispatchEvent(contextMenuEvent);

      expect(contextMenuEvent.defaultPrevented).toBe(true);
    });

    it('blocks the first contextmenu event on document after right-click measurement starts', () => {
      const { container } = render(<MeasurementTool {...defaultProps} />);
      const overlay = getOverlay(container);

      fireEvent.mouseDown(overlay, { clientX: 100, clientY: 100, button: 2 });

      const contextMenuEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      document.dispatchEvent(contextMenuEvent);

      expect(contextMenuEvent.defaultPrevented).toBe(true);
    });

    it('blocks only the first contextmenu per gesture (one-shot)', () => {
      const { container } = render(<MeasurementTool {...defaultProps} />);
      const overlay = getOverlay(container);

      fireEvent.mouseDown(overlay, { clientX: 100, clientY: 100, button: 2 });

      const firstEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      document.dispatchEvent(firstEvent);
      expect(firstEvent.defaultPrevented).toBe(true);

      const secondEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      document.dispatchEvent(secondEvent);
      expect(secondEvent.defaultPrevented).toBe(false);
    });

    it('does not prevent context menu on document when idle (not drawing, no dialog)', () => {
      render(<MeasurementTool {...defaultProps} />);

      const contextMenuEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      document.dispatchEvent(contextMenuEvent);

      expect(contextMenuEvent.defaultPrevented).toBe(false);
    });

    it('blocks contextmenu for ctrl+click measurements (trackpad support)', () => {
      const { container } = render(<MeasurementTool {...defaultProps} />);
      const overlay = getOverlay(container);

      fireEvent.mouseDown(overlay, { clientX: 100, clientY: 100, button: 0, ctrlKey: true });

      const contextMenuEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      document.dispatchEvent(contextMenuEvent);

      expect(contextMenuEvent.defaultPrevented).toBe(true);
    });

    it('does not block contextmenu for left-click measurements', () => {
      const { container } = render(<MeasurementTool {...defaultProps} leftClickEnabled={true} />);
      const overlay = getOverlay(container);

      fireEvent.mouseDown(overlay, { clientX: 100, clientY: 100, button: 0 });

      const contextMenuEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      document.dispatchEvent(contextMenuEvent);

      expect(contextMenuEvent.defaultPrevented).toBe(false);
    });

    it('keeps rendering line and completes measurement when mouseup occurs outside the overlay', () => {
      const { container } = render(<MeasurementTool {...defaultProps} leftClickEnabled={true} />);
      const overlay = getOverlay(container);

      fireEvent.mouseDown(overlay, { clientX: 120, clientY: 160, button: 0 });
      fireEvent.mouseMove(window, { clientX: 360, clientY: 160, button: 0 });

      const drawnLine = container.querySelector('line');
      expect(drawnLine).toHaveAttribute('x1', '120');
      expect(drawnLine).toHaveAttribute('x2', '360');
      expect(drawnLine).toHaveAttribute('y1', '160');
      expect(drawnLine).toHaveAttribute('y2', '160');

      fireEvent.mouseUp(window, { clientX: 360, clientY: 160, button: 0 });
      expect(screen.getByText('Save Measurement')).toBeInTheDocument();
    });
  });
});