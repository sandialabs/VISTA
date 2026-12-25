import React, { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';

// Text fields save when they lose focus, like a user leaving the field.
function commitText(element, value) {
  fireEvent.focus(element);
  fireEvent.change(element, { target: { value } });
  fireEvent.blur(element);
}
import ProjectCalibrationControl from '../ProjectCalibrationControl';

const rule = (id, key, value, pixelsPerMm, unit = 'mm') => ({
  id,
  metadata_key: key,
  metadata_value: value,
  pixels_per_mm: pixelsPerMm,
  pixels_per_inch: pixelsPerMm * 25.4,
  unit,
});

function Harness({
  initialCalibration = null,
  initialSettings,
  images = [],
  conflicts = [],
  onChangeSpy,
  onValidityChange = () => {},
  disabled = false,
}) {
  const [calibration, setCalibration] = useState(initialCalibration);
  const [settings, setSettings] = useState(initialSettings || { suppress_missing_calibration_warning: false });
  return (
    <ProjectCalibrationControl
      calibration={calibration}
      calibrationSettings={settings}
      disabled={disabled}
      onChange={(next) => {
        onChangeSpy?.(next);
        setCalibration(next);
      }}
      onSettingsChange={setSettings}
      onValidityChange={onValidityChange}
      conflicts={conflicts}
      images={images}
    />
  );
}

describe('Advanced Calibration inside Project Calibration', () => {
  test('shows the advanced calibration section open, with a summary of the setup', () => {
    render(
      <Harness
        initialCalibration={{ rules: [rule('a', 'modality', 'optical', 5)] }}
        images={[{ id: 1, metadata: { modality: 'optical' } }, { id: 2, metadata: { modality: 'thermal' } }]}
      />,
    );
    expect(screen.getByRole('heading', { name: /Advanced Calibration/ })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Advanced calibration' })).toBeInTheDocument();
    expect(screen.getByText('ADVANCED ONLY')).toBeInTheDocument();
    const summary = screen.getByLabelText('Calibration summary');
    expect(summary).toHaveTextContent('Global calibration settingNot set');
    expect(summary).toHaveTextContent('Advanced calibrations1');
    expect(summary).toHaveTextContent('Images with an advanced calibration1 of 2');
    expect(summary).toHaveTextContent('Images using the global calibration setting1 (in px)');
    expect(summary).toHaveTextContent('Conflicts0');
  });

  test('names the global section and orders the guide pixels, global, then advanced', () => {
    render(<Harness />);
    expect(screen.getByRole('heading', { name: 'Global Project Calibration' })).toBeInTheDocument();
    const guide = screen.getByRole('heading', { name: 'How calibration works' }).closest('aside');
    const steps = [...guide.querySelectorAll('ol > li > strong')].map((node) => node.textContent);
    expect(steps).toEqual(['No Calibration: Pixels', 'Global Project Calibration', 'Advanced calibration']);
    expect(document.body).not.toHaveTextContent(/project scale/i);
  });

  test('shows an empty advanced calibration list with an Add button', () => {
    render(<Harness />);
    expect(screen.getByText('No advanced calibrations configured.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add Calibration' })).toBeInTheDocument();
  });

  test('adds a calibration with all four fields and removes it', () => {
    const onChangeSpy = jest.fn();
    render(<Harness onChangeSpy={onChangeSpy} images={[{ id: 1, metadata: { modality: 'optical' } }]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add Calibration' }));
    const row = screen.getByTestId('advanced-calibration-rule-1');
    // No key is preselected; the value list waits for a key.
    expect(within(row).getByLabelText('Calibration 1 metadata key')).toHaveValue('');
    expect(within(row).getByLabelText('Calibration 1 metadata value')).toBeDisabled();

    fireEvent.change(within(row).getByLabelText('Calibration 1 unit'), { target: { value: 'inches' } });
    commitText(within(row).getByLabelText('Calibration 1 pixels per inch'), '127');
    fireEvent.change(within(row).getByLabelText('Calibration 1 metadata key'), { target: { value: 'modality' } });
    fireEvent.change(within(row).getByLabelText('Calibration 1 metadata value'), { target: { value: 'optical' } });

    const saved = onChangeSpy.mock.calls.at(-1)[0];
    expect(saved.rules).toHaveLength(1);
    expect(saved.rules[0]).toEqual(expect.objectContaining({
      metadata_key: 'modality',
      metadata_value: 'optical',
      unit: 'inches',
      pixels_per_inch: 127,
      pixels_per_mm: 5,
    }));
    expect(saved.pixels_per_mm).toBeUndefined();
    expect(within(row).getByText('1 image matched')).toBeInTheDocument();

    fireEvent.click(within(row).getByRole('button', { name: 'Remove Calibration 1' }));
    expect(onChangeSpy.mock.calls.at(-1)[0]).toBeNull();
    expect(screen.getByText('No advanced calibrations configured.')).toBeInTheDocument();
  });

  test('changing the key clears the value chosen for the previous key', () => {
    const onChangeSpy = jest.fn();
    render(
      <Harness
        onChangeSpy={onChangeSpy}
        initialCalibration={{ rules: [rule('a', 'modality', 'optical', 5)] }}
        images={[{ id: 1, metadata: { modality: 'optical', sensor: 'cam-1' } }]}
      />,
    );
    fireEvent.change(screen.getByLabelText('Calibration 1 metadata key'), { target: { value: 'sensor' } });
    expect(onChangeSpy.mock.calls.at(-1)[0].rules[0]).toEqual(expect.objectContaining({
      metadata_key: 'sensor',
      metadata_value: '',
    }));
  });

  test('removing the last rule keeps the simple calibration', () => {
    const onChangeSpy = jest.fn();
    render(
      <Harness
        onChangeSpy={onChangeSpy}
        initialCalibration={{ pixels_per_mm: 10, pixels_per_inch: 254, unit: 'mm', rules: [rule('a', 'modality', 'optical', 5)] }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove Calibration 1' }));
    expect(onChangeSpy.mock.calls.at(-1)[0]).toEqual({ pixels_per_mm: 10, pixels_per_inch: 254, unit: 'mm' });
  });

  test('clearing the simple calibration keeps advanced rules', () => {
    const onChangeSpy = jest.fn();
    render(
      <Harness
        onChangeSpy={onChangeSpy}
        initialCalibration={{ pixels_per_mm: 10, pixels_per_inch: 254, unit: 'mm', rules: [rule('a', 'modality', 'optical', 5)] }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Clear Calibration' }));
    expect(onChangeSpy.mock.calls.at(-1)[0]).toEqual({ rules: [rule('a', 'modality', 'optical', 5)] });
    expect(screen.getByText('ADVANCED ONLY')).toBeInTheDocument();
  });

  test('blanking the simple scale removes it and keeps advanced calibrations', () => {
    const onChangeSpy = jest.fn();
    const onValidityChange = jest.fn();
    render(
      <ProjectCalibrationControl
        calibration={{
          pixels_per_mm: 10,
          pixels_per_inch: 254,
          unit: 'inches',
          rules: [rule('a', 'modality', 'acoustic', 500)],
        }}
        calibrationSettings={{ suppress_missing_calibration_warning: false }}
        onChange={onChangeSpy}
        onSettingsChange={() => {}}
        onValidityChange={onValidityChange}
      />,
    );
    fireEvent.change(screen.getByLabelText('Pixels per inch'), { target: { value: '' } });
    fireEvent.blur(screen.getByLabelText('Pixels per inch'));
    expect(onChangeSpy).toHaveBeenLastCalledWith({ rules: [rule('a', 'modality', 'acoustic', 500)] });
    expect(onValidityChange).toHaveBeenLastCalledWith(true);
    expect(screen.queryByText('Calibration must be a positive finite number.')).not.toBeInTheDocument();
  });

  test('blanking the simple scale with no advanced calibrations clears calibration', () => {
    const onChangeSpy = jest.fn();
    render(<Harness onChangeSpy={onChangeSpy} initialCalibration={{ pixels_per_mm: 10, pixels_per_inch: 254, unit: 'inches' }} />);
    fireEvent.change(screen.getByLabelText('Pixels per inch'), { target: { value: '' } });
    fireEvent.blur(screen.getByLabelText('Pixels per inch'));
    expect(onChangeSpy).toHaveBeenLastCalledWith(null);
    expect(screen.getByText('NOT SET')).toBeInTheDocument();
    // The chosen unit is kept for the next scale typed in.
    expect(screen.getByLabelText('Project calibration unit')).toHaveValue('inches');
    expect(screen.getByLabelText('Pixels per inch')).toHaveValue(null);
  });

  test('editing the simple scale preserves rules', () => {
    const onChangeSpy = jest.fn();
    render(<Harness onChangeSpy={onChangeSpy} initialCalibration={{ rules: [rule('a', 'modality', 'optical', 5)] }} />);
    fireEvent.change(screen.getByLabelText('Pixels per millimeter'), { target: { value: '10' } });
    fireEvent.blur(screen.getByLabelText('Pixels per millimeter'));
    expect(onChangeSpy.mock.calls.at(-1)[0]).toEqual(expect.objectContaining({
      pixels_per_mm: 10,
      rules: [rule('a', 'modality', 'optical', 5)],
    }));
  });

  test('typing in the simple scale does not apply it until the field is left', () => {
    const onChangeSpy = jest.fn();
    render(<Harness onChangeSpy={onChangeSpy} />);
    const input = screen.getByLabelText('Pixels per millimeter');
    input.focus();
    fireEvent.change(input, { target: { value: '1' } });
    fireEvent.change(input, { target: { value: '12' } });
    fireEvent.change(input, { target: { value: '12.5' } });
    expect(onChangeSpy).not.toHaveBeenCalled();
    expect(input).toHaveFocus();
    expect(input).toHaveValue(12.5);
    fireEvent.blur(input);
    expect(onChangeSpy).toHaveBeenCalledTimes(1);
    expect(onChangeSpy.mock.calls[0][0]).toEqual(expect.objectContaining({ pixels_per_mm: 12.5, unit: 'mm' }));
  });

  test('pressing Enter applies the simple scale', () => {
    const onChangeSpy = jest.fn();
    render(<Harness onChangeSpy={onChangeSpy} />);
    const input = screen.getByLabelText('Pixels per millimeter');
    fireEvent.change(input, { target: { value: '8' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChangeSpy).toHaveBeenCalledTimes(1);
    expect(onChangeSpy.mock.calls[0][0]).toEqual(expect.objectContaining({ pixels_per_mm: 8 }));
    // Leaving afterwards without further edits does not apply it again.
    fireEvent.blur(input);
    expect(onChangeSpy).toHaveBeenCalledTimes(1);
  });

  test('leaving the simple scale unchanged or invalid does not apply it', () => {
    const onChangeSpy = jest.fn();
    const onValidityChange = jest.fn();
    render(
      <ProjectCalibrationControl
        calibration={{ pixels_per_mm: 10, pixels_per_inch: 254, unit: 'mm' }}
        calibrationSettings={{}}
        onChange={onChangeSpy}
        onSettingsChange={() => {}}
        onValidityChange={onValidityChange}
      />,
    );
    const input = screen.getByLabelText('Pixels per millimeter');
    fireEvent.blur(input);
    fireEvent.change(input, { target: { value: '1' } });
    fireEvent.change(input, { target: { value: '10' } });
    fireEvent.blur(input);
    expect(onChangeSpy).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '-3' } });
    expect(onValidityChange).toHaveBeenLastCalledWith(false);
    fireEvent.blur(input);
    expect(onChangeSpy).not.toHaveBeenCalled();
  });

  test('an unfinished simple scale is applied when the control unmounts', () => {
    const onChangeSpy = jest.fn();
    const { unmount } = render(<Harness onChangeSpy={onChangeSpy} />);
    fireEvent.change(screen.getByLabelText('Pixels per millimeter'), { target: { value: '4' } });
    expect(onChangeSpy).not.toHaveBeenCalled();
    unmount();
    expect(onChangeSpy).toHaveBeenCalledTimes(1);
    expect(onChangeSpy.mock.calls[0][0]).toEqual(expect.objectContaining({ pixels_per_mm: 4 }));
  });

  test('text and unit fields stay editable while other controls are disabled for a save', () => {
    render(
      <ProjectCalibrationControl
        calibration={{ rules: [rule('a', 'modality', 'optical', 5)] }}
        calibrationSettings={{}}
        disabled
        scaleInputDisabled={false}
        onChange={() => {}}
        onSettingsChange={() => {}}
        onValidityChange={() => {}}
      />,
    );
    expect(screen.getByLabelText('Pixels per millimeter')).toBeEnabled();
    expect(screen.getByLabelText('Project calibration unit')).toBeEnabled();
    expect(screen.getByLabelText('Calibration 1 pixels per millimeter')).toBeEnabled();
    expect(screen.getByLabelText('Calibration 1 unit')).toBeEnabled();
    // Buttons and the warning toggle still wait for the save.
    expect(screen.getByRole('button', { name: 'Add Calibration' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Remove Calibration 1' })).toBeDisabled();
  });

  test('flags duplicate key/value pairs case-insensitively', () => {
    render(
      <Harness
        initialCalibration={{ rules: [rule('a', 'modality', 'optical', 5), rule('b', 'Modality', ' OPTICAL', 6)] }}
      />,
    );
    expect(screen.getAllByText('This metadata key and value is already used by another calibration.')).toHaveLength(2);
  });

  test('shows conflicting images and highlights the conflicting rules', () => {
    render(
      <Harness
        initialCalibration={{ rules: [rule('a', 'modality', 'optical', 5), rule('b', 'sensor', 'cam-1', 6)] }}
        conflicts={[{ imageId: '1', filename: 'part_optical_cam-1.png', ruleIds: ['a', 'b'] }]}
      />,
    );
    expect(screen.getByText('CONFLICT', { exact: true })).toBeInTheDocument();
    const alert = screen.getByText(/1 image matches/).closest('[role="alert"]');
    expect(within(alert).getByText('part_optical_cam-1.png')).toBeInTheDocument();
    expect(screen.getByTestId('advanced-calibration-rule-1')).toHaveClass('has-error');
    expect(screen.getByTestId('advanced-calibration-rule-2')).toHaveClass('has-error');
  });

  test('lists every image metadata key and its values as dropdown options', () => {
    render(
      <Harness
        initialCalibration={{ rules: [rule('a', 'modality', 'optical', 5)] }}
        images={[
          { id: 1, metadata: { modality: 'Thermal', sensor: 'cam-1', measurements: [1], nested: { a: 1 } } },
          { id: 2, metadata: { modality: 'optical', exposure_ms: 12, operator: 'jdoe' } },
          { id: 3, deleted_at: '2026-01-01', metadata: { deleted_only: 'x' } },
        ]}
      />,
    );
    const keySelect = screen.getByLabelText('Calibration 1 metadata key');
    expect(keySelect.tagName).toBe('SELECT');
    const keyOptions = [...keySelect.querySelectorAll('option')].map((o) => o.value).filter(Boolean);
    // Only keys that exist on images; nothing implied by configuration.
    expect(keyOptions).toEqual(['exposure_ms', 'modality', 'operator', 'sensor']);
    expect(keySelect).toHaveValue('modality');
    const valueSelect = screen.getByLabelText('Calibration 1 metadata value');
    expect(valueSelect.tagName).toBe('SELECT');
    expect([...valueSelect.querySelectorAll('option')].map((o) => o.value).filter(Boolean))
      .toEqual(['optical', 'Thermal']);
    expect(valueSelect).toHaveValue('optical');
  });

  test('keeps a saved key/value selectable when no image has it any more', () => {
    render(
      <Harness
        initialCalibration={{ rules: [rule('a', 'lens', 'wide', 5)] }}
        images={[{ id: 1, metadata: { modality: 'optical' } }]}
      />,
    );
    expect(screen.getByLabelText('Calibration 1 metadata key')).toHaveValue('lens');
    expect(screen.getByLabelText('Calibration 1 metadata value')).toHaveValue('wide');
  });

  test('uses the same dropdown control for unit, key, and value', () => {
    render(
      <Harness
        initialCalibration={{ rules: [rule('a', 'modality', 'optical', 5)] }}
        images={[{ id: 1, metadata: { modality: 'optical' } }]}
      />,
    );
    const row = screen.getByTestId('advanced-calibration-rule-1');
    const controls = ['unit', 'metadata key', 'metadata value']
      .map((name) => within(row).getByLabelText(`Calibration 1 ${name}`));
    controls.forEach((control) => {
      expect(control.tagName).toBe('SELECT');
      expect(control.parentElement).toHaveClass('project-calibration-controls');
    });
  });

  test('an advanced scale saves only when the field loses focus or on Enter', () => {
    const onChangeSpy = jest.fn();
    render(<Harness onChangeSpy={onChangeSpy} initialCalibration={{ rules: [rule('a', 'modality', 'optical', 5)] }} />);
    const input = screen.getByLabelText('Calibration 1 pixels per millimeter');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '7' } });
    expect(onChangeSpy).not.toHaveBeenCalled();
    fireEvent.blur(input);
    expect(onChangeSpy).toHaveBeenCalledTimes(1);
    expect(onChangeSpy.mock.calls[0][0].rules[0]).toEqual(expect.objectContaining({ pixels_per_mm: 7, pixels_per_inch: 7 * 25.4 }));

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '8' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChangeSpy).toHaveBeenCalledTimes(2);
    expect(onChangeSpy.mock.calls[1][0].rules[0].pixels_per_mm).toBe(8);

    // Leaving it unchanged saves nothing.
    fireEvent.focus(input);
    fireEvent.blur(input);
    expect(onChangeSpy).toHaveBeenCalledTimes(2);
  });

  test('an invalid advanced scale stays visible, is never saved, and reports itself invalid', () => {
    const onChangeSpy = jest.fn();
    const onValidityChange = jest.fn();
    render(
      <Harness
        onChangeSpy={onChangeSpy}
        onValidityChange={onValidityChange}
        initialCalibration={{ rules: [rule('a', 'modality', 'optical', 5)] }}
      />,
    );
    const input = screen.getByLabelText('Calibration 1 pixels per millimeter');
    commitText(input, '-3');
    expect(input).toHaveValue(-3);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Pixels per unit must be a positive number (at most 1,000,000 px/mm).')).toBeInTheDocument();
    expect(onChangeSpy).not.toHaveBeenCalled();
    expect(onValidityChange).toHaveBeenLastCalledWith(false);

    commitText(input, '6');
    expect(onChangeSpy).toHaveBeenCalledTimes(1);
    expect(onChangeSpy.mock.calls[0][0].rules[0].pixels_per_mm).toBe(6);
    expect(onValidityChange).toHaveBeenLastCalledWith(true);
  });

  test('blanking an advanced scale clears it', () => {
    const onChangeSpy = jest.fn();
    render(<Harness onChangeSpy={onChangeSpy} initialCalibration={{ rules: [rule('a', 'modality', 'optical', 5)] }} />);
    commitText(screen.getByLabelText('Calibration 1 pixels per millimeter'), '');
    expect(onChangeSpy.mock.calls.at(-1)[0].rules[0]).toEqual(expect.objectContaining({
      pixels_per_mm: null,
      pixels_per_inch: null,
    }));
  });

  test('removing a row with an invalid scale stops blocking saves', () => {
    const onValidityChange = jest.fn();
    render(
      <Harness
        onValidityChange={onValidityChange}
        initialCalibration={{ rules: [rule('a', 'modality', 'optical', 5)] }}
      />,
    );
    commitText(screen.getByLabelText('Calibration 1 pixels per millimeter'), '-1');
    expect(onValidityChange).toHaveBeenLastCalledWith(false);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Calibration 1' }));
    expect(onValidityChange).toHaveBeenLastCalledWith(true);
  });

  test('the global and advanced scales both have to be valid', () => {
    const onValidityChange = jest.fn();
    render(
      <Harness
        onValidityChange={onValidityChange}
        initialCalibration={{ rules: [rule('a', 'modality', 'optical', 5)] }}
      />,
    );
    commitText(screen.getByLabelText('Calibration 1 pixels per millimeter'), '-1');
    fireEvent.change(screen.getByLabelText('Pixels per millimeter'), { target: { value: '4' } });
    // The valid global scale does not hide the invalid advanced one.
    expect(onValidityChange).toHaveBeenLastCalledWith(false);
    commitText(screen.getByLabelText('Calibration 1 pixels per millimeter'), '5');
    expect(onValidityChange).toHaveBeenLastCalledWith(true);
  });

  test('an unfinished advanced scale is applied when the control unmounts', () => {
    const onChangeSpy = jest.fn();
    const { unmount } = render(
      <Harness onChangeSpy={onChangeSpy} initialCalibration={{ rules: [rule('a', 'modality', 'optical', 5)] }} />,
    );
    const input = screen.getByLabelText('Calibration 1 pixels per millimeter');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '9' } });
    expect(onChangeSpy).not.toHaveBeenCalled();
    unmount();
    expect(onChangeSpy).toHaveBeenCalledTimes(1);
    expect(onChangeSpy.mock.calls[0][0].rules[0].pixels_per_mm).toBe(9);
  });

  test('toggles the missing-calibration warning setting', () => {
    render(<Harness />);
    const checkbox = screen.getByRole('checkbox', { name: /Disable the missing-calibration warning/ });
    expect(checkbox).not.toBeChecked();
    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();
  });

  test('disables every control when read-only', () => {
    render(<Harness disabled initialCalibration={{ rules: [rule('a', 'modality', 'optical', 5)] }} />);
    expect(screen.getByRole('button', { name: 'Add Calibration' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Remove Calibration 1' })).toBeDisabled();
    expect(screen.getByLabelText('Calibration 1 metadata key')).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: /Disable the missing-calibration warning/ })).toBeDisabled();
  });
});
