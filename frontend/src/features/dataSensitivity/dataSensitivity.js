// Project data sensitivity marking: shared defaults, normalization,
// validation and banner colors. Mirrors backend/schemas/data_sensitivity.py.

export const DATA_SENSITIVITY_TEXT_MAX_LENGTH = 200;
export const DEFAULT_DATA_SENSITIVITY_COLOR = '#007A33';

export const DEFAULT_DATA_SENSITIVITY = Object.freeze({
  enabled: false,
  text: '',
  color: DEFAULT_DATA_SENSITIVITY_COLOR,
});

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

export function isValidHexColor(value) {
  return typeof value === 'string' && HEX_COLOR.test(value.trim());
}

function hasControlCharacters(value) {
  return Array.from(value).some((character) => {
    const code = character.codePointAt(0);
    return code < 32 || code === 127;
  });
}

export function normalizeDataSensitivity(value) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return {
    enabled: source.enabled === true,
    text: typeof source.text === 'string' ? source.text : '',
    color: isValidHexColor(source.color)
      ? source.color.trim().toUpperCase()
      : DEFAULT_DATA_SENSITIVITY_COLOR,
  };
}

export function validateDataSensitivity(value) {
  if (value === undefined || value === null) return [];
  const source = typeof value === 'object' ? value : {};
  const text = typeof source.text === 'string' ? source.text.trim() : '';
  const errors = [];
  if (source.enabled === true && !text) {
    errors.push('Data sensitivity marking text is required when the marking is enabled.');
  }
  if (Array.from(text).length > DATA_SENSITIVITY_TEXT_MAX_LENGTH) {
    errors.push(`Data sensitivity marking text must be ${DATA_SENSITIVITY_TEXT_MAX_LENGTH} characters or fewer.`);
  }
  if (hasControlCharacters(text)) {
    errors.push('Data sensitivity marking text must not contain control characters.');
  }
  if (source.color !== undefined && !isValidHexColor(source.color)) {
    errors.push('Data sensitivity color must be a hex color like #RRGGBB.');
  }
  return errors;
}

export function isDataSensitivityActive(setting) {
  return Boolean(
    setting
    && setting.enabled === true
    && typeof setting.text === 'string'
    && setting.text.trim(),
  );
}

function channelLuminance(channel) {
  const value = channel / 255;
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex) {
  const digits = hex.trim().slice(1);
  const [red, green, blue] = [0, 2, 4].map((start) => parseInt(digits.slice(start, start + 2), 16));
  return 0.2126 * channelLuminance(red) + 0.7152 * channelLuminance(green) + 0.0722 * channelLuminance(blue);
}

function contrastRatio(first, second) {
  const [lighter, darker] = first > second ? [first, second] : [second, first];
  return (lighter + 0.05) / (darker + 0.05);
}

// Picks black or white text, whichever contrasts more with the background.
export function bannerTextColor(backgroundHex) {
  const color = isValidHexColor(backgroundHex) ? backgroundHex : DEFAULT_DATA_SENSITIVITY_COLOR;
  const luminance = relativeLuminance(color);
  return contrastRatio(luminance, 0) >= contrastRatio(luminance, 1) ? '#000000' : '#FFFFFF';
}
