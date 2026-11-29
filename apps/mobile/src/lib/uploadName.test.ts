import { pickedImageFile } from './uploadName';

describe('picked photo name/type', () => {
  it('HEIC original re-encoded to JPEG is sent as .jpg / image/jpeg', () => {
    expect(pickedImageFile({ uri: 'file:///cache/ImagePicker/ABC.jpg', fileName: 'IMG_0001.HEIC', mimeType: 'image/heic' }))
      .toEqual({ name: 'IMG_0001.jpg', type: 'image/jpeg' });
  });

  it('a .jpeg output also becomes .jpg', () => {
    expect(pickedImageFile({ uri: 'file:///x/y.JPEG', fileName: 'scan.heif' })).toEqual({ name: 'scan.jpg', type: 'image/jpeg' });
  });

  it('a PNG the picker kept as PNG stays PNG', () => {
    expect(pickedImageFile({ uri: 'file:///x/y.png', fileName: 'Screenshot.png', mimeType: 'image/png' }))
      .toEqual({ name: 'Screenshot.png', type: 'image/png' });
  });

  it('a HEIC output (not re-encoded) keeps HEIC', () => {
    expect(pickedImageFile({ uri: 'file:///x/y.heic', fileName: 'IMG_1.HEIC' })).toEqual({ name: 'IMG_1.heic', type: 'image/heic' });
  });

  it('no file name (camera) or no extension in the uri -> photo-<ts>.jpg', () => {
    expect(pickedImageFile({ uri: 'file:///x/y.jpg', fileName: null }, 42)).toEqual({ name: 'photo-42.jpg', type: 'image/jpeg' });
    expect(pickedImageFile({ uri: 'content://media/external/images/media/12', fileName: 'IMG_2.HEIC' })).toEqual({ name: 'IMG_2.jpg', type: 'image/jpeg' });
  });
});
