import { v2 as cloudinary } from 'cloudinary';

/** Where student uploads go: Cloudinary (same account as routes/upload.routes.ts). Replaceable in tests. */

export interface StoredFile { url: string; publicId: string }

export interface FileStorage {
  configured(): boolean;
  upload(buffer: Buffer, opts: { folder: string; publicId: string; resourceType: 'image' | 'raw' }): Promise<StoredFile>;
}

const cloudinaryStorage: FileStorage = {
  configured: () => !!(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET),
  upload(buffer, opts) {
    cloudinary.config({
      cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
      api_key: process.env.CLOUDINARY_API_KEY,
      api_secret: process.env.CLOUDINARY_API_SECRET,
    });
    return new Promise<StoredFile>((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: opts.folder,
          public_id: opts.publicId,
          resource_type: opts.resourceType,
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
};

let storage: FileStorage = cloudinaryStorage;
export const fileStorage = () => storage;
/** Tests: replace the storage (null restores Cloudinary). */
export function setFileStorage(s: FileStorage | null) { storage = s ?? cloudinaryStorage; }
