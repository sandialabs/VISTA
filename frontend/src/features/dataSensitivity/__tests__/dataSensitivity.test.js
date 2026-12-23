import {
  DEFAULT_DATA_SENSITIVITY,
  bannerTextColor,
  isDataSensitivityActive,
  isValidHexColor,
  normalizeDataSensitivity,
  validateDataSensitivity,
} from '../dataSensitivity';

describe('dataSensitivity helpers', () => {
  test('normalizes missing or malformed settings to the disabled default', () => {
    expect(normalizeDataSensitivity(undefined)).toEqual(DEFAULT_DATA_SENSITIVITY);
    expect(normalizeDataSensitivity([])).toEqual(DEFAULT_DATA_SENSITIVITY);
    expect(normalizeDataSensitivity({ enabled: 'yes', text: 5, color: 'red' })).toEqual(DEFAULT_DATA_SENSITIVITY);
  });

  test('normalizes colors to upper case', () => {
    expect(normalizeDataSensitivity({ enabled: true, text: 'CUI', color: '#a1b2c3' }))
      .toEqual({ enabled: true, text: 'CUI', color: '#A1B2C3' });
  });

  test('accepts only six digit hex colors', () => {
    expect(isValidHexColor('#00ff00')).toBe(true);
    ['red', '#12345', '#GGGGGG', '00FF00', '', null].forEach((value) => {
      expect(isValidHexColor(value)).toBe(false);
    });
  });

  test('is active only when enabled with text', () => {
    expect(isDataSensitivityActive({ enabled: true, text: 'CUI' })).toBe(true);
    expect(isDataSensitivityActive({ enabled: true, text: '   ' })).toBe(false);
    expect(isDataSensitivityActive({ enabled: false, text: 'CUI' })).toBe(false);
    expect(isDataSensitivityActive(null)).toBe(false);
  });

  test('validates the rules the backend enforces', () => {
    expect(validateDataSensitivity(undefined)).toEqual([]);
    expect(validateDataSensitivity({ enabled: false, text: '', color: '#000000' })).toEqual([]);
    expect(validateDataSensitivity({ enabled: true, text: ' ', color: '#000000' })).toHaveLength(1);
    expect(validateDataSensitivity({ enabled: true, text: 'X'.repeat(201), color: '#000000' })).toHaveLength(1);
    expect(validateDataSensitivity({ enabled: true, text: 'a\tb', color: '#000000' })).toHaveLength(1);
    expect(validateDataSensitivity({ enabled: true, text: 'CUI', color: 'blue' })).toHaveLength(1);
  });

  test('picks readable text colors', () => {
    expect(bannerTextColor('#FFFF00')).toBe('#000000');
    expect(bannerTextColor('#FFFFFF')).toBe('#000000');
    expect(bannerTextColor('#502B85')).toBe('#FFFFFF');
    expect(bannerTextColor('#000000')).toBe('#FFFFFF');
    expect(bannerTextColor('#C8102E')).toBe('#FFFFFF');
  });
});
