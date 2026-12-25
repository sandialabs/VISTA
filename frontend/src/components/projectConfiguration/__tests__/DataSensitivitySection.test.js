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
    const textInput = screen.getByLabelText('Sensitivity marking text');
    fireEvent.focus(textInput);
    fireEvent.change(textInput, { target: { value: 'CUI // SENSITIVE' } });
    fireEvent.blur(textInput);
    expect(latestConfig.data_sensitivity).toEqual({ enabled: true, text: 'CUI // SENSITIVE', color: '#007A33' });
    expect(screen.queryByText('Enter the marking text to show.')).not.toBeInTheDocument();
    expect(screen.getByTestId('data-sensitivity-banner-preview')).toHaveTextContent('CUI // SENSITIVE');
  });

  test('keeps typed text local until the field loses focus', () => {
    render(<Harness initial={{ data_sensitivity: { enabled: true, text: 'CUI', color: '#FF0000' } }} />);
    const textInput = screen.getByLabelText('Sensitivity marking text');
    textInput.focus();
    fireEvent.focus(textInput);
    fireEvent.change(textInput, { target: { value: 'CUI // SEN' } });
    expect(latestConfig.data_sensitivity.text).toBe('CUI');
    expect(textInput).toHaveValue('CUI // SEN');
    expect(textInput).toHaveFocus();
    expect(screen.getByTestId('data-sensitivity-banner-preview')).toHaveTextContent('CUI // SEN');

    fireEvent.change(textInput, { target: { value: 'CUI // SENSITIVE' } });
    expect(latestConfig.data_sensitivity.text).toBe('CUI');
    fireEvent.blur(textInput);
    expect(latestConfig.data_sensitivity.text).toBe('CUI // SENSITIVE');
  });

  test('pressing Enter saves the text without leaving the field', () => {
    render(<Harness initial={{ data_sensitivity: { enabled: true, text: 'CUI', color: '#FF0000' } }} />);
    const textInput = screen.getByLabelText('Sensitivity marking text');
    fireEvent.focus(textInput);
    fireEvent.change(textInput, { target: { value: 'SECRET' } });
    fireEvent.keyDown(textInput, { key: 'Enter' });
    expect(latestConfig.data_sensitivity.text).toBe('SECRET');
  });

  test('shows the missing-text error only after the text is committed', () => {
    render(<Harness initial={{ data_sensitivity: { enabled: true, text: 'CUI', color: '#FF0000' } }} />);
    const textInput = screen.getByLabelText('Sensitivity marking text');
    fireEvent.focus(textInput);
    fireEvent.change(textInput, { target: { value: '' } });
    expect(screen.queryByText('Enter the marking text to show.')).not.toBeInTheDocument();
    fireEvent.blur(textInput);
    expect(screen.getByText('Enter the marking text to show.')).toBeInTheDocument();
  });

  test('picks up text changed elsewhere while the field is not focused', () => {
    const { rerender } = render(
      <DataSensitivitySection config={{ data_sensitivity: { enabled: true, text: 'OLD', color: '#FF0000' } }} setConfig={() => {}} />,
    );
    rerender(
      <DataSensitivitySection config={{ data_sensitivity: { enabled: true, text: 'NEW', color: '#FF0000' } }} setConfig={() => {}} />,
    );
    expect(screen.getByLabelText('Sensitivity marking text')).toHaveValue('NEW');
  });

  test('the color picker writes the hex value into the text box', () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText('Banner color picker'), { target: { value: '#ff8800' } });
    expect(screen.getByLabelText('Banner color')).toHaveValue('#FF8800');
    expect(latestConfig.data_sensitivity.color).toBe('#FF8800');
  });

  test('a valid hex value is saved when the box loses focus; an invalid one shows an error and is not saved', () => {
    render(<Harness initial={{ data_sensitivity: { enabled: true, text: 'CUI', color: '#FF0000' } }} />);
    const hexInput = screen.getByLabelText('Banner color');
    fireEvent.focus(hexInput);
    fireEvent.change(hexInput, { target: { value: '#00f' } });
    expect(screen.getByText('Enter a hex color like #RRGGBB.')).toBeInTheDocument();
    expect(latestConfig.data_sensitivity.color).toBe('#FF0000');

    fireEvent.change(hexInput, { target: { value: '#0000ff' } });
    expect(screen.queryByText('Enter a hex color like #RRGGBB.')).not.toBeInTheDocument();
    // Typing alone does not save.
    expect(latestConfig.data_sensitivity.color).toBe('#FF0000');
    fireEvent.blur(hexInput);
    expect(latestConfig.data_sensitivity.color).toBe('#0000FF');
    expect(hexInput).toHaveValue('#0000FF');
    expect(screen.getByLabelText('Banner color picker')).toHaveValue('#0000ff');
  });

  test('Enter saves the hex color', () => {
    render(<Harness initial={{ data_sensitivity: { enabled: true, text: 'CUI', color: '#FF0000' } }} />);
    const hexInput = screen.getByLabelText('Banner color');
    fireEvent.focus(hexInput);
    fireEvent.change(hexInput, { target: { value: '#00aa00' } });
    fireEvent.keyDown(hexInput, { key: 'Enter' });
    expect(latestConfig.data_sensitivity.color).toBe('#00AA00');
  });

  test('an unsaved marking text is saved when the section unmounts', () => {
    let config = { data_sensitivity: { enabled: true, text: 'CUI', color: '#FF0000' } };
    const setConfig = jest.fn((update) => { config = update(config); });
    const { unmount } = render(<DataSensitivitySection config={config} setConfig={setConfig} />);
    const text = screen.getByLabelText('Sensitivity marking text');
    fireEvent.focus(text);
    fireEvent.change(text, { target: { value: 'SECRET' } });
    expect(setConfig).not.toHaveBeenCalled();
    unmount();
    expect(setConfig).toHaveBeenCalledTimes(1);
    expect(config.data_sensitivity.text).toBe('SECRET');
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
