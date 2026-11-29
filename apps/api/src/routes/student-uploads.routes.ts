import crypto from 'crypto';
import { FastifyInstance } from 'fastify';
import { studentAuth } from '../middleware/auth.middleware.js';
import { logServerEvent } from '../utils/events.js';
import { sniffAllowedType, safeFileName, withExtension, ALLOWED_EXTENSIONS } from '../utils/file-sniff.js';
import { fileStorage, studentUploadFolder, signedDownloadUrl } from '../utils/file-storage.js';
import { perUserRateLimit } from '../utils/rate-limit.js';

/**
 * POST /api/student/uploads — a student uploads a file for an assignment (multipart, field "file").
 * → 200 { url, name, size, mimeType }; the url goes into `fileUrl` of the assignment submit.
 * 10 MB max (413 FILE_TOO_LARGE); type by extension confirmed by the content (415 FILE_TYPE_NOT_ALLOWED).
 * Stored privately (Cloudinary type authenticated) under futureup/student-uploads/<HMAC(studentId)>/<random>.
 */

export const MAX_STUDENT_UPLOAD_BYTES = 10 * 1024 * 1024;

/** Uploads per student per minute. */
export const UPLOADS_PER_MINUTE = 10;

export async function studentUploadRoutes(server: FastifyInstance) {
  const config = { rateLimit: perUserRateLimit(server, 'student-uploads', UPLOADS_PER_MINUTE) };
  server.post('/uploads', { preHandler: [studentAuth], config }, async (request, reply) => {
    const studentId = request.user.id;
    if (!request.isMultipart()) {
      return reply.status(400).send({ success: false, code: 'NO_FILE', message: 'multipart/form-data with a "file" field is required' });
    }

    let file;
    let buffer: Buffer;
    try {
      file = await request.file({ limits: { fileSize: MAX_STUDENT_UPLOAD_BYTES, files: 1 } });
      if (!file || file.fieldname !== 'file') {
        if (file) file.file.resume();
        return reply.status(400).send({ success: false, code: 'NO_FILE', message: 'No file in the "file" field' });
      }
      buffer = await file.toBuffer();
    } catch (err: any) {
      if (err?.code === 'FST_REQ_FILE_TOO_LARGE' || err?.statusCode === 413) {
        return reply.status(413).send({ success: false, code: 'FILE_TOO_LARGE', message: 'File is larger than 10 MB' });
      }
      throw err;
    }

    if (!buffer.length) {
      return reply.status(400).send({ success: false, code: 'FILE_EMPTY', message: 'The file is empty' });
    }
    const type = sniffAllowedType(file.filename, buffer);
    if (!type) {
      return reply.status(415).send({
        success: false, code: 'FILE_TYPE_NOT_ALLOWED', allowed: ALLOWED_EXTENSIONS,
        message: `Allowed: ${ALLOWED_EXTENSIONS.join(', ')} (the content must match the extension)`,
      });
    }

    const storage = fileStorage();
    if (!storage.configured()) {
      return reply.status(503).send({ success: false, code: 'UPLOAD_NOT_CONFIGURED', message: 'File storage is not configured' });
    }
    // the content decides the type of a photo: IMG_0001.HEIC that is really a JPEG → IMG_0001.jpg
    const name = withExtension(safeFileName(file.filename), type);
    const random = crypto.randomBytes(16).toString('hex');
    let stored;
    try {
      stored = await storage.upload(buffer, {
        folder: studentUploadFolder(studentId),
        // raw files keep the extension in the public id (Cloudinary serves them as-is)
        publicId: type.kind === 'raw' ? `${random}.${type.ext}` : random,
        resourceType: type.kind,
      });
    } catch (err) {
      request.log.error({ err }, 'student upload failed');
      return reply.status(502).send({ success: false, code: 'UPLOAD_FAILED', message: 'Upload failed, try again' });
    }

    logServerEvent(server.prisma, request, { type: 'file_upload', meta: { ext: type.ext, size: buffer.length } });
    // url: the stored (private) reference to send as fileUrl; downloadUrl: signed, valid 15 min, for a preview
    return reply.send({
      success: true,
      data: { url: stored.url, downloadUrl: signedDownloadUrl(stored.url), name, size: buffer.length, mimeType: type.mimeType },
    });
  });
}
