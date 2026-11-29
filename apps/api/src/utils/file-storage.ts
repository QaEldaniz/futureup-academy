import crypto from 'crypto';
import { v2 as cloudinary } from 'cloudinary';

/**
 * Private storage of student uploads: Cloudinary (same account as routes/upload.routes.ts), delivery
 * type "authenticated" — the stored URL alone does not open the file; the API hands out short-lived
 * signed download URLs to the users allowed to see the submission (see attachSignedFileUrls).
 * Folder: futureup/student-uploads/<folderKey> where folderKey = HMAC(studentId), not the raw id.
 */

export interface StoredFile { url: string; publicId: string }

export interface PrivateFileRef {
  resourceType: 'image' | 'raw';
  /** Cloudinary public id (raw: with the extension). */
  publicId: string;
  /** Image format (extension), empty for raw. */
  format: string;
  folderKey: string;
}

export interface FileStorage {
  configured(): boolean;
  upload(buffer: Buffer, opts: { folder: string; publicId: string; resourceType: 'image' | 'raw' }): Promise<StoredFile>;
  /** Time-limited download URL of a private file. */
  signedUrl(ref: PrivateFileRef, expiresAt: Date): string;
}

export const STUDENT_UPLOADS_ROOT = 'futureup/student-uploads';
/** Lifetime of a signed download URL. */
export const SIGNED_URL_TTL_SEC = 15 * 60;

function folderSecret() {
  return process.env.UPLOAD_FOLDER_SECRET || process.env.JWT_SECRET || 'upload-folder-secret';
}

/** Opaque, stable folder key of a student (does not reveal the student id). */
export function studentFolderKey(studentId: string): string {
  return crypto.createHmac('sha256', folderSecret()).update(`student-uploads:${studentId}`).digest('hex').slice(0, 24);
}

export const studentUploadFolder = (studentId: string) => `${STUDENT_UPLOADS_ROOT}/${studentFolderKey(studentId)}`;

const PRIVATE_URL_RE = new RegExp(
  `^https://res\\.cloudinary\\.com/[\\w-]+/(image|raw)/authenticated/(?:s--[\\w-]+--/)?(?:v\\d+/)?(${STUDENT_UPLOADS_ROOT}/([0-9a-f]{24})/[\\w.-]+)$`,
);

/** Does the URL point into the student-uploads area (whatever folder)? */
export const isStudentUploadUrl = (url: string) => url.startsWith('https://res.cloudinary.com/') && url.includes(`/${STUDENT_UPLOADS_ROOT}/`);

/** Parses a stored private upload URL; null when it is not one. */
export function parsePrivateFileUrl(url: unknown): PrivateFileRef | null {
  if (typeof url !== 'string' || url.length > 500) return null;
  const m = PRIVATE_URL_RE.exec(url);
  if (!m) return null;
  const resourceType = m[1] as 'image' | 'raw';
  const path = m[2];
  if (resourceType === 'image') {
    const dot = path.lastIndexOf('.');
    return { resourceType, publicId: dot > 0 ? path.slice(0, dot) : path, format: dot > 0 ? path.slice(dot + 1) : '', folderKey: m[3] };
  }
  return { resourceType, publicId: path, format: '', folderKey: m[3] };
}

function configureCloudinary() {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
  });
}

const cloudinaryStorage: FileStorage = {
  configured: () => !!(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET),
  upload(buffer, opts) {
    configureCloudinary();
    return new Promise<StoredFile>((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: opts.folder,
          public_id: opts.publicId,
          resource_type: opts.resourceType,
          type: 'authenticated',
          overwrite: false,
          unique_filename: false,
          use_filename: false,
        },
        (error, result) => {
          if (error || !result) reject(error || new Error('Empty Cloudinary response'));
          else resolve({ url: result.secure_url, publicId: result.public_id });
        },
      );
      stream.end(buffer);
    });
  },
  signedUrl(ref, expiresAt) {
    configureCloudinary();
    return cloudinary.utils.private_download_url(ref.publicId, ref.format, {
      resource_type: ref.resourceType,
      type: 'authenticated',
      expires_at: Math.floor(expiresAt.getTime() / 1000),
    });
  },
};

let storage: FileStorage = cloudinaryStorage;
export const fileStorage = () => storage;
/** Tests: replace the storage (null restores Cloudinary). */
export function setFileStorage(s: FileStorage | null) { storage = s ?? cloudinaryStorage; }

/** Signed, short-lived download URL for a stored private upload URL (null when not a private upload). */
export function signedDownloadUrl(fileUrl: unknown, now = new Date()): string | null {
  const ref = parsePrivateFileUrl(fileUrl);
  if (!ref || !storage.configured()) return null;
  try {
    return storage.signedUrl(ref, new Date(now.getTime() + SIGNED_URL_TTL_SEC * 1000));
  } catch {
    return null;
  }
}

/**
 * Adds `fileDownloadUrl` (signed, 15 min) next to every `fileUrl` of a private student upload found in
 * a response payload. Used as a preSerialization hook on the routes that already authorize showing the
 * submission (the student themself, the course teacher, admins, the student's parents).
 */
export function attachSignedFileUrls(payload: unknown, depth = 0): unknown {
  if (!payload || typeof payload !== 'object' || depth > 10) return payload;
  if (Array.isArray(payload)) {
    for (const item of payload) attachSignedFileUrls(item, depth + 1);
    return payload;
  }
  const obj = payload as Record<string, unknown>;
  if (typeof obj.fileUrl === 'string' && !('fileDownloadUrl' in obj)) {
    const signed = signedDownloadUrl(obj.fileUrl);
    if (signed) obj.fileDownloadUrl = signed;
  }
  for (const v of Object.values(obj)) {
    if (v && typeof v === 'object' && (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype)) attachSignedFileUrls(v, depth + 1);
  }
  return payload;
}
