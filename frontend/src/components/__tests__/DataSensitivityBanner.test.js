import React from 'react';
import { render, screen } from '@testing-library/react';

import DataSensitivityBanner from '../DataSensitivityBanner';

describe('DataSensitivityBanner', () => {
  test('renders the marking with the background and a readable text color', () => {
    render(<DataSensitivityBanner setting={{ enabled: true, text: ' CUI // SENSITIVE ', color: '#502b85' }} position="top" />);
    const banner = screen.getByRole('note', { name: 'Data sensitivity marking (top)' });
    expect(banner).toHaveTextContent('CUI // SENSITIVE');
    expect(banner).toHaveStyle({ backgroundColor: '#502B85', color: '#FFFFFF' });
  });

  test('uses dark text on light colors', () => {
    render(<DataSensitivityBanner setting={{ enabled: true, text: 'CUI', color: '#FFFF00' }} position="bottom" />);
    expect(screen.getByTestId('data-sensitivity-banner-bottom')).toHaveStyle({ color: '#000000' });
  });

  test.each([
    [undefined],
    [null],
    [{ enabled: false, text: 'CUI', color: '#FF0000' }],
    [{ enabled: true, text: '  ', color: '#FF0000' }],
  ])('renders nothing for %p', (setting) => {
    const { container } = render(<DataSensitivityBanner setting={setting} />);
    expect(container).toBeEmptyDOMElement();
  });
});
