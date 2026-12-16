import { isTextContentType, isTextExtension, isTextFile } from '../fileKinds';

test('text files are recognized by extension or content type', () => {
  expect(isTextExtension('segmentation_SN0001.TXT')).toBe(true);
  expect(isTextExtension('archive.txt.png')).toBe(false);
  expect(isTextExtension('noextension')).toBe(false);
  expect(isTextContentType('text/plain; charset=utf-8')).toBe(true);
  expect(isTextContentType('application/json')).toBe(true);
  expect(isTextContentType('image/png')).toBe(false);
  expect(isTextFile({ filename: 'a.bin', content_type: 'text/csv' })).toBe(true);
  expect(isTextFile({ filename: 'a.png', content_type: 'image/png' })).toBe(false);
  expect(isTextFile()).toBe(false);
});
