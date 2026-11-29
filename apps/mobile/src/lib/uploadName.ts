/**
 * File name + type for a picked photo. The image picker re-encodes with `quality: 0.8`, so an
 * iPhone photo named IMG_0001.HEIC arrives as JPEG data. The server detects the type from the file
 * name's extension and checks it against the content, so the name must match the bytes: the
 * extension of the picker's output file (its `uri`) is the truth. Documents keep their own names
 * (they are uploaded as picked, not re-encoded). Pure function, unit-tested.
 */
const BY_EXT: Record<string, { ext: string; type: string }> = {
  jpg: { ext: 'jpg', type: 'image/jpeg' },
  jpeg: { ext: 'jpg', type: 'image/jpeg' },
  png: { ext: 'png', type: 'image/png' },
  webp: { ext: 'webp', type: 'image/webp' },
  heic: { ext: 'heic', type: 'image/heic' },
  heif: { ext: 'heic', type: 'image/heic' },
};

const extOf = (s: string | null | undefined) => {
  const clean = (s ?? '').split(/[?#]/)[0];
  const m = clean.match(/\.([A-Za-z0-9]{1,5})$/);
  return m ? m[1].toLowerCase() : '';
};

export function pickedImageFile(asset: { uri: string; fileName?: string | null; mimeType?: string | null }, now = Date.now()): { name: string; type: string } {
  // the re-encoded output is JPEG unless the picker kept PNG / WebP / HEIC (its file says which)
  const out = BY_EXT[extOf(asset.uri)] ?? BY_EXT.jpg;
  const original = asset.fileName?.trim() || '';
  const base = (original ? original.replace(/\.[A-Za-z0-9]{1,5}$/, '') : '') || `photo-${now}`;
  return { name: `${base}.${out.ext}`, type: out.type };
}
