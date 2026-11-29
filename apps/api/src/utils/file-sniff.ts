/**
 * File-type check by content ("magic bytes") for student uploads. The type is taken from the file
 * extension and must be confirmed by the content; the client's Content-Type is never trusted.
 */

export interface AllowedType {
  ext: string;
  mimeType: string;
  kind: 'image' | 'raw';
}

const TYPES: Record<string, Omit<AllowedType, 'ext'>> = {
  pdf: { mimeType: 'application/pdf', kind: 'raw' },
  doc: { mimeType: 'application/msword', kind: 'raw' },
  docx: { mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', kind: 'raw' },
  xls: { mimeType: 'application/vnd.ms-excel', kind: 'raw' },
  xlsx: { mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', kind: 'raw' },
  ppt: { mimeType: 'application/vnd.ms-powerpoint', kind: 'raw' },
  pptx: { mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', kind: 'raw' },
  png: { mimeType: 'image/png', kind: 'image' },
  jpg: { mimeType: 'image/jpeg', kind: 'image' },
  jpeg: { mimeType: 'image/jpeg', kind: 'image' },
  heic: { mimeType: 'image/heic', kind: 'image' },
  webp: { mimeType: 'image/webp', kind: 'image' },
  zip: { mimeType: 'application/zip', kind: 'raw' },
  txt: { mimeType: 'text/plain', kind: 'raw' },
  md: { mimeType: 'text/markdown', kind: 'raw' },
  csv: { mimeType: 'text/csv', kind: 'raw' },
};

export const ALLOWED_EXTENSIONS = Object.keys(TYPES);

const startsWith = (b: Buffer, bytes: number[], offset = 0) =>
  b.length >= offset + bytes.length && bytes.every((x, i) => b[offset + i] === x);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

const isZip = (b: Buffer) => startsWith(b, [0x50, 0x4b, 0x03, 0x04]) || startsWith(b, [0x50, 0x4b, 0x05, 0x06]);
const isOle = (b: Buffer) => startsWith(b, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
/** OOXML package: a zip whose entry names include [Content_Types].xml and the part folder. */
const isOoxml = (b: Buffer, folder: string) => {
  if (!startsWith(b, [0x50, 0x4b, 0x03, 0x04])) return false;
  const s = b.toString('latin1');
  return s.includes('[Content_Types].xml') && s.includes(folder);
};
const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']);
const isHeic = (b: Buffer) => startsWith(b, ascii('ftyp'), 4) && HEIF_BRANDS.has(b.subarray(8, 12).toString('latin1'));

/** Plain text: valid UTF-8 (BOM allowed), no NUL bytes. */
function isText(b: Buffer) {
  if (b.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(b);
    return true;
  } catch {
    return false;
  }
}

const CHECKS: Record<string, (b: Buffer) => boolean> = {
  pdf: (b) => startsWith(b, ascii('%PDF-')),
  png: (b) => startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  jpg: (b) => startsWith(b, [0xff, 0xd8, 0xff]),
  jpeg: (b) => startsWith(b, [0xff, 0xd8, 0xff]),
  webp: (b) => startsWith(b, ascii('RIFF')) && startsWith(b, ascii('WEBP'), 8),
  heic: isHeic,
  zip: isZip,
  docx: (b) => isOoxml(b, 'word/'),
  xlsx: (b) => isOoxml(b, 'xl/'),
  pptx: (b) => isOoxml(b, 'ppt/'),
  doc: isOle,
  xls: isOle,
  ppt: isOle,
  txt: isText,
  md: isText,
  csv: isText,
};

export function extensionOf(filename: string | undefined | null): string {
  const m = /\.([a-z0-9]{1,8})$/i.exec(filename || '');
  return m ? m[1].toLowerCase() : '';
}

/** The allowed type of the file, or null when the extension is not allowed or the content does not match it. */
export function sniffAllowedType(filename: string | undefined | null, content: Buffer): AllowedType | null {
  const ext = extensionOf(filename);
  const type = TYPES[ext];
  if (!type || !CHECKS[ext](content)) return null;
  return { ext, ...type };
}

/** Display name: base name without path or control characters, at most 200 chars. */
export function safeFileName(filename: string | undefined | null): string {
  const base = (filename || 'file').split(/[\\/]/).pop() || 'file';
  const clean = base.replace(/[\u0000-\u001f\u007f]+/g, '').trim() || 'file';
  return clean.length > 200 ? clean.slice(clean.length - 200) : clean;
}
