/**
 * File-type check by content ("magic bytes") for student uploads. The type is taken from the file
 * extension and must be confirmed by the content; the client's Content-Type is never trusted.
 * Exception — photos: an image whose content is another allowed image format (iOS re-encodes HEIC
 * to JPEG but keeps the name IMG_0001.HEIC) is accepted as what the content is, and the extension of
 * the file name is normalized to it.
 *
 * ALLOWED_UPLOAD_TYPES is the single source of truth (also listed in docs/mobile/API-CONTRACT.md).
 */

export interface AllowedType {
  ext: string;
  mimeType: string;
  kind: 'image' | 'raw';
}

/** Every allowed upload type: extension → MIME type and Cloudinary resource kind. */
export const ALLOWED_UPLOAD_TYPES = {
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
  heif: { mimeType: 'image/heif', kind: 'image' },
  webp: { mimeType: 'image/webp', kind: 'image' },
  zip: { mimeType: 'application/zip', kind: 'raw' },
  txt: { mimeType: 'text/plain', kind: 'raw' },
  md: { mimeType: 'text/markdown', kind: 'raw' },
  csv: { mimeType: 'text/csv', kind: 'raw' },
} as const satisfies Record<string, Omit<AllowedType, 'ext'>>;

const TYPES: Record<string, Omit<AllowedType, 'ext'>> = ALLOWED_UPLOAD_TYPES;
export const ALLOWED_EXTENSIONS = Object.keys(ALLOWED_UPLOAD_TYPES);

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
const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1', 'mif2', 'heif']);
/**
 * HEIC/HEIF (ISO BMFF): an `ftyp` box whose major brand, or one of the compatible brands, is a HEIF
 * brand (some encoders put e.g. `mif1` first and `heic` among the compatible brands).
 */
function isHeif(b: Buffer) {
  if (!startsWith(b, ascii('ftyp'), 4)) return false;
  const boxSize = Math.min(b.readUInt32BE(0), b.length, 256);
  if (HEIF_BRANDS.has(b.subarray(8, 12).toString('latin1'))) return true;
  for (let i = 16; i + 4 <= boxSize; i += 4) {
    if (HEIF_BRANDS.has(b.subarray(i, i + 4).toString('latin1'))) return true;
  }
  return false;
}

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
  heic: isHeif,
  heif: isHeif,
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

/** Image formats in the order they are tried when the content of a photo does not match its extension. */
const IMAGE_EXTS = ['jpg', 'png', 'heic', 'webp'] as const;

/**
 * The allowed type of the file, or null when the extension is not allowed or the content does not
 * match it. For images the content wins: a JPEG named .HEIC is { ext: 'jpg', mimeType: 'image/jpeg' }.
 */
export function sniffAllowedType(filename: string | undefined | null, content: Buffer): AllowedType | null {
  const ext = extensionOf(filename);
  const type = TYPES[ext];
  if (!type) return null;
  if (CHECKS[ext](content)) return { ext, ...type };
  if (type.kind !== 'image') return null;
  const real = IMAGE_EXTS.find((e) => CHECKS[e](content));
  return real ? { ext: real, ...TYPES[real] } : null;
}

/** File name with its extension replaced by the detected one (IMG_0001.HEIC + jpg → IMG_0001.jpg). */
export function withExtension(name: string, type: AllowedType): string {
  const current = extensionOf(name);
  const sameType = current && TYPES[current]?.mimeType === type.mimeType;
  if (sameType) return name;
  return current ? `${name.slice(0, -(current.length + 1))}.${type.ext}` : `${name}.${type.ext}`;
}

/** Display name: base name without path or control characters, at most 200 chars. */
export function safeFileName(filename: string | undefined | null): string {
  const base = (filename || 'file').split(/[\\/]/).pop() || 'file';
  const clean = base.replace(/[\u0000-\u001f\u007f]+/g, '').trim() || 'file';
  return clean.length > 200 ? clean.slice(clean.length - 200) : clean;
}
