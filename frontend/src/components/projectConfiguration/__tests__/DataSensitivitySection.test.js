import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

import DataSensitivitySection from '../DataSensitivitySection';

let latestConfig;

function Harness({ initial = {}, disabled = false }) {
  const [config, setConfig] = useState(initial);
  latestConfig = config;
  return <DataSensitivitySection config={config} setConfig={setConfig} disabled={disabled} />;
}

describe('DataSensitivitySection', () => {
  beforeEach(() => {
    latestConfig = null;
  });

  test('shows the disabled default for configs without the setting', () => {
    render(<Harness />);
    expect(screen.getByRole('heading', { name: 'Data Sensitivity' })).toBeInTheDocument();
    expect(screen.getByLabelText('Enable data sensitivity marking')).not.toBeChecked();
    expect(screen.getByLabelText('Sensitivity marking text')).toHaveValue('');
    expect(screen.getByLabelText('Banner color')).toHaveValue('#007A33');
    expect(screen.queryByLabelText('Data sensitivity preview')).not.toBeInTheDocument();
  });

  test('enables the marking and edits the text with a live preview', () => {
    render(<Harness />);
    fireEvent.click(screen.getByLabelText('Enable data sensitivity marking'));
    expect(screen.getByText('Enter the marking text to show.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Sensitivity marking text'), { target: { value: 'CUI // SENSITIVE' } });
    expect(latestConfig.data_sensitivity).toEqual({ enabled: true, text: 'CUI // SENSITIVE', color: '#007A33' });
    expect(screen.queryByText('Enter the marking text to show.')).not.toBeInTheDocument();
    expect(screen.getByTestId('data-sensitivity-banner-preview')).toHaveTextContent('CUI // SENSITIVE');
  });

  test('the color picker writes the hex value into the text box', () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText('Banner color picker'), { target: { value: '#ff8800' } });
    expect(screen.getByLabelText('Banner color')).toHaveValue('#FF8800');
    expect(latestConfig.data_sensitivity.color).toBe('#FF8800');
  });

  test('a valid hex value updates the picker; an invalid one shows an error and is not saved', () => {
    render(<Harness initial={{ data_sensitivity: { enabled: true, text: 'CUI', color: '#FF0000' } }} />);
    const hexInput = screen.getByLabelText('Banner color');
    fireEvent.change(hexInput, { target: { value: '#00f' } });
    expect(screen.getByText('Enter a hex color like #RRGGBB.')).toBeInTheDocument();
    expect(latestConfig.data_sensitivity.color).toBe('#FF0000');

    fireEvent.change(hexInput, { target: { value: '#0000ff' } });
    expect(screen.queryByText('Enter a hex color like #RRGGBB.')).not.toBeInTheDocument();
    expect(latestConfig.data_sensitivity.color).toBe('#0000FF');
    expect(screen.getByLabelText('Banner color picker')).toHaveValue('#0000ff');
  });

  test('restores the saved color when an invalid hex value loses focus', () => {
    render(<Harness initial={{ data_sensitivity: { enabled: false, text: '', color: '#123456' } }} />);
    const hexInput = screen.getByLabelText('Banner color');
    fireEvent.change(hexInput, { target: { value: 'nope' } });
    fireEvent.blur(hexInput);
    expect(hexInput).toHaveValue('#123456');
  });

  test('disables every control when read only', () => {
    render(<Harness disabled />);
    expect(screen.getByLabelText('Enable data sensitivity marking')).toBeDisabled();
    expect(screen.getByLabelText('Sensitivity marking text')).toBeDisabled();
    expect(screen.getByLabelText('Banner color picker')).toBeDisabled();
    expect(screen.getByLabelText('Banner color')).toBeDisabled();
  });
});
