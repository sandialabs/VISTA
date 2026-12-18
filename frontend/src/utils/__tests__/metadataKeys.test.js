import { isUserMetadataKey } from '../metadataKeys';

describe('metadataKeys', () => {
  test('filters internal keys', () => {
    expect(isUserMetadataKey('measurements')).toBe(false);
  });

  test('allows user-defined metadata keys', () => {
    expect(isUserMetadataKey('part_number')).toBe(true);
    expect(isUserMetadataKey('')).toBe(true);
  });
});
