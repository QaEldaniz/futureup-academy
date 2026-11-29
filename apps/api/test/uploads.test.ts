import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App, buildTestApp, resetDb, createStudent, createTeacher, createCourse, enroll, bearer, MOBILE } from './helpers';
import { setFileStorage, studentFolderKey, type FileStorage } from '../src/utils/file-storage.js';
import { sniffAllowedType, safeFileName } from '../src/utils/file-sniff.js';

// M1-07: POST /api/student/uploads

let app: App;
const calls: Array<{ folder: string; publicId: string; resourceType: string; size: number }> = [];
let configured = true;
let failUpload = false;
const fakeStorage: FileStorage = {
  configured: () => configured,
  async upload(buffer, opts) {
    if (failUpload) throw new Error('cloudinary down');
    calls.push({ ...opts, size: buffer.length });
    const file = opts.resourceType === 'image' ? `${opts.publicId}.heic` : opts.publicId;
    return { url: `https://res.cloudinary.com/demo/${opts.resourceType}/authenticated/v1/${opts.folder}/${file}`, publicId: `${opts.folder}/${opts.publicId}` };
  },
  signedUrl: (ref, expiresAt) => `https://api.cloudinary.test/download?public_id=${encodeURIComponent(ref.publicId)}&expires_at=${Math.floor(expiresAt.getTime() / 1000)}`,
};

beforeAll(async () => { app = await buildTestApp(); setFileStorage(fakeStorage); });
afterAll(async () => { setFileStorage(null); await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); calls.length = 0; configured = true; failUpload = false; });

function multipart(filename: string, content: Buffer, field = 'file', contentType = 'application/octet-stream') {
  const boundary = '----futureupTestBoundary';
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return { payload: Buffer.concat([head, content, tail]), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(100, 0x20)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(50)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(50)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 '), Buffer.alloc(20)]);
const HEIC = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic'), Buffer.alloc(20)]);
const ooxml = (folder: string) => Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from(`....[Content_Types].xml....${folder}document.xml`)]);
const OLE = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(50)]);
const EXE = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(100)]);

async function upload(h: Record<string, string>, filename: string, content: Buffer, field?: string) {
  const mp = multipart(filename, content, field);
  return app.inject({ method: 'POST', url: '/api/student/uploads', headers: { ...MOBILE, ...h, ...mp.headers }, payload: mp.payload });
}

describe('content sniffing', () => {
  it.each([
    ['a.pdf', PDF, 'application/pdf'], ['a.png', PNG, 'image/png'], ['a.JPG', JPG, 'image/jpeg'], ['a.jpeg', JPG, 'image/jpeg'],
    ['a.webp', WEBP, 'image/webp'], ['a.heic', HEIC, 'image/heic'], ['a.zip', Buffer.from([0x50, 0x4b, 0x05, 0x06, 0, 0]), 'application/zip'],
    ['a.docx', ooxml('word/'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['a.xlsx', ooxml('xl/'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    ['a.pptx', ooxml('ppt/'), 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
    ['a.doc', OLE, 'application/msword'], ['a.xls', OLE, 'application/vnd.ms-excel'], ['a.ppt', OLE, 'application/vnd.ms-powerpoint'],
    ['a.txt', Buffer.from('Salam, dünya!'), 'text/plain'], ['a.md', Buffer.from('# Başlıq'), 'text/markdown'], ['a.csv', Buffer.from('a,b\n1,2'), 'text/csv'],
  ])('%s is accepted as %s', (name, buf, mime) => {
    expect(sniffAllowedType(name, buf)?.mimeType).toBe(mime);
  });

  it.each([
    ['virus.pdf', EXE], ['virus.exe', EXE], ['photo.png', PDF], ['IMG.HEIC', EXE], ['a.jpg', Buffer.from('<svg/>')], ['doc.docx', ooxml('xl/')], ['x.txt', Buffer.from([0x61, 0x00, 0x62])],
    ['x.txt', Buffer.from([0xff, 0xfe, 0xfd])], ['noext', PDF], ['a.svg', Buffer.from('<svg/>')], ['a.html', Buffer.from('<html>')],
  ])('%s with mismatching / disallowed content is rejected', (name, buf) => {
    expect(sniffAllowedType(name, buf)).toBeNull();
  });

  it('safe display name', () => {
    expect(safeFileName('../../etc/passwd')).toBe('passwd');
    expect(safeFileName('C:\\Users\\me\\Ödev 1.pdf')).toBe('Ödev 1.pdf');
    expect(safeFileName('a\u0000b\n.pdf')).toBe('ab.pdf');
  });
});

describe('POST /api/student/uploads', () => {
  it('200: stores the PDF in the student folder; the url submits the assignment (state check)', async () => {
    const teacher = await createTeacher(app.prisma);
    const st = await createStudent(app.prisma);
    const { course } = await createCourse(app.prisma, { teacherId: teacher.id });
    await enroll(app.prisma, st.id, course.id);
    const a = await app.prisma.assignment.create({ data: { courseId: course.id, teacherId: teacher.id, title: 'Essay' } });
    const h = bearer(app, st.id, 'student');

    const res = await upload(h, 'Ödev 1.pdf', PDF);
    expect(res.statusCode).toBe(200);
    const d = res.json().data;
    expect(d).toMatchObject({ name: 'Ödev 1.pdf', size: PDF.length, mimeType: 'application/pdf' });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ folder: `futureup/student-uploads/${studentFolderKey(st.id)}`, resourceType: 'raw', size: PDF.length });
    expect(calls[0].folder).not.toContain(st.id); // no raw student id in the path
    expect(calls[0].publicId).toMatch(/^[0-9a-f]{32}\.pdf$/);
    expect(d.url).toContain(calls[0].publicId);
    expect(d.url).toContain('/raw/authenticated/');
    expect(d.downloadUrl).toMatch(/^https:\/\/api\.cloudinary\.test\/download\?/);

    const submit = await app.inject({
      method: 'POST', url: `/api/assignments/student/courses/${course.id}/${a.id}/submit`, headers: h, payload: { fileUrl: d.url },
    });
    expect(submit.statusCode).toBe(201);
    const view = await app.inject({ method: 'GET', url: `/api/assignments/student/courses/${course.id}/${a.id}`, headers: h });
    const viewText = JSON.stringify(view.json());
    expect(viewText).toContain(d.url);
    expect(viewText).toContain('"fileDownloadUrl":"https://api.cloudinary.test/download?');

    // the course teacher sees a signed link too
    const tv = await app.inject({ method: 'GET', url: `/api/assignments/courses/${course.id}/${a.id}`, headers: bearer(app, teacher.id, 'teacher') });
    expect(tv.statusCode).toBe(200);
    expect(JSON.stringify(tv.json())).toContain('"fileDownloadUrl":"https://api.cloudinary.test/download?');
  });

  it("submit: another student's upload → 400 FILE_NOT_OWNED; external links still accepted", async () => {
    const teacher = await createTeacher(app.prisma);
    const owner = await createStudent(app.prisma);
    const thief = await createStudent(app.prisma);
    const { course } = await createCourse(app.prisma, { teacherId: teacher.id });
    await enroll(app.prisma, thief.id, course.id);
    const a = await app.prisma.assignment.create({ data: { courseId: course.id, teacherId: teacher.id, title: 'Essay' } });
    const foreign = (await upload(bearer(app, owner.id, 'student'), 'a.pdf', PDF)).json().data.url;
    const submit = (fileUrl: string) => app.inject({
      method: 'POST', url: `/api/assignments/student/courses/${course.id}/${a.id}/submit`, headers: bearer(app, thief.id, 'student'), payload: { fileUrl },
    });
    const bad = await submit(foreign);
    expect(bad.statusCode).toBe(400);
    expect(bad.json().code).toBe('FILE_NOT_OWNED');
    expect(await app.prisma.assignmentSubmission.count()).toBe(0);
    const forged = await submit('https://res.cloudinary.com/demo/raw/upload/futureup/student-uploads/whatever/x.pdf');
    expect(forged.json().code).toBe('FILE_NOT_OWNED');
    expect((await submit('https://drive.google.com/file/d/abc/view')).statusCode).toBe(201);
  });

  it('images are stored as images without the extension in the public id', async () => {
    const st = await createStudent(app.prisma);
    const res = await upload(bearer(app, st.id, 'student'), 'IMG_0001.HEIC', HEIC);
    expect(res.statusCode).toBe(200);
    expect(res.json().data.mimeType).toBe('image/heic');
    expect(calls[0].resourceType).toBe('image');
    expect(calls[0].publicId).toMatch(/^[0-9a-f]{32}$/);
  });

  it('exactly 10 MB is accepted, 10 MB + 1 byte → 413 FILE_TOO_LARGE', async () => {
    const st = await createStudent(app.prisma);
    const h = bearer(app, st.id, 'student');
    const max = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(10 * 1024 * 1024 - 9, 0x20)]);
    expect((await upload(h, 'max.pdf', max)).statusCode).toBe(200);
    const big = await upload(h, 'big.pdf', Buffer.concat([max, Buffer.from(' ')]));
    expect(big.statusCode).toBe(413);
    expect(big.json().code).toBe('FILE_TOO_LARGE');
    expect(calls).toHaveLength(1);
  });

  it.each([['virus.pdf', EXE], ['run.exe', EXE], ['page.html', Buffer.from('<html><script>')]])('415 FILE_TYPE_NOT_ALLOWED for %s', async (name, buf) => {
    const st = await createStudent(app.prisma);
    const res = await upload(bearer(app, st.id, 'student'), name, buf);
    expect(res.statusCode).toBe(415);
    expect(res.json().code).toBe('FILE_TYPE_NOT_ALLOWED');
    expect(calls).toHaveLength(0);
  });

  it('400 NO_FILE: not multipart, or no "file" field; 400 FILE_EMPTY', async () => {
    const st = await createStudent(app.prisma);
    const h = bearer(app, st.id, 'student');
    const json = await app.inject({ method: 'POST', url: '/api/student/uploads', headers: h, payload: { file: 'x' } });
    expect(json.statusCode).toBe(400);
    expect(json.json().code).toBe('NO_FILE');
    const wrongField = await upload(h, 'a.pdf', PDF, 'document');
    expect(wrongField.statusCode).toBe(400);
    expect(wrongField.json().code).toBe('NO_FILE');
    const empty = await upload(h, 'a.pdf', Buffer.alloc(0));
    expect(empty.statusCode).toBe(400);
    expect(empty.json().code).toBe('FILE_EMPTY');
  });

  it('503 UPLOAD_NOT_CONFIGURED without storage, 502 UPLOAD_FAILED when the storage fails', async () => {
    const st = await createStudent(app.prisma);
    const h = bearer(app, st.id, 'student');
    configured = false;
    expect((await upload(h, 'a.pdf', PDF)).json().code).toBe('UPLOAD_NOT_CONFIGURED');
    configured = true;
    failUpload = true;
    const res = await upload(h, 'a.pdf', PDF);
    expect(res.statusCode).toBe(502);
    expect(res.json().code).toBe('UPLOAD_FAILED');
  });

  it('401 without a token, 403 for teachers', async () => {
    expect((await upload({}, 'a.pdf', PDF)).statusCode).toBe(401);
    const t = await createTeacher(app.prisma);
    expect((await upload(bearer(app, t.id, 'teacher'), 'a.pdf', PDF)).statusCode).toBe(403);
  });
});

describe('QA: allowed types, HEIC/HEIF, photos re-encoded by iOS', () => {
  // ftyp box: size 0x1c, major brand mif1, minor version, compatible brands mif1 + heic
  const HEIF_MIF1 = Buffer.concat([Buffer.from([0, 0, 0, 0x1c]), Buffer.from('ftypmif1'), Buffer.alloc(4), Buffer.from('mif1heic'), Buffer.alloc(30)]);
  const HEIF_HEIX = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheix'), Buffer.alloc(30)]);
  const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(4), Buffer.from('isomavc1'), Buffer.alloc(20)]);

  it('ALLOWED_UPLOAD_TYPES is the single list (pdf, office, images incl. heic/heif, zip, text)', async () => {
    const { ALLOWED_UPLOAD_TYPES, ALLOWED_EXTENSIONS } = await import('../src/utils/file-sniff.js');
    expect([...ALLOWED_EXTENSIONS].sort()).toEqual(
      ['csv', 'doc', 'docx', 'heic', 'heif', 'jpeg', 'jpg', 'md', 'pdf', 'png', 'ppt', 'pptx', 'txt', 'webp', 'xls', 'xlsx', 'zip'],
    );
    expect(ALLOWED_UPLOAD_TYPES.heif.mimeType).toBe('image/heif');
  });

  it('HEIC/HEIF magic: major brand or compatible brand; plain MP4 is not HEIF', () => {
    expect(sniffAllowedType('a.heic', HEIF_MIF1)?.mimeType).toBe('image/heic');
    expect(sniffAllowedType('a.HEIF', HEIF_MIF1)?.mimeType).toBe('image/heif');
    expect(sniffAllowedType('a.heic', HEIF_HEIX)?.mimeType).toBe('image/heic');
    expect(sniffAllowedType('a.heic', MP4)).toBeNull();
  });

  it('content wins for photos: JPEG named .HEIC → jpg; HEIC named .jpg → heic; PDF named .jpg rejected', () => {
    expect(sniffAllowedType('IMG_0001.HEIC', JPG)).toMatchObject({ ext: 'jpg', mimeType: 'image/jpeg', kind: 'image' });
    expect(sniffAllowedType('IMG_0001.jpg', HEIC)).toMatchObject({ ext: 'heic', mimeType: 'image/heic' });
    expect(sniffAllowedType('a.jpg', PDF)).toBeNull();
    // documents are not "rescued": a PDF named .docx stays rejected
    expect(sniffAllowedType('a.docx', PDF)).toBeNull();
  });

  it('upload of a JPEG named IMG_0001.HEIC → 200 image/jpeg, name normalized to IMG_0001.jpg', async () => {
    const st = await createStudent(app.prisma);
    const res = await upload(bearer(app, st.id, 'student'), 'IMG_0001.HEIC', JPG);
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ name: 'IMG_0001.jpg', mimeType: 'image/jpeg' });
    expect(calls[0].resourceType).toBe('image');
  });

  it('a.jpeg keeps its name (same type); 415 lists the allowed extensions, nothing stored', async () => {
    const st = await createStudent(app.prisma);
    expect((await upload(bearer(app, st.id, 'student'), 'a.jpeg', JPG)).json().data.name).toBe('a.jpeg');
    const bad = await upload(bearer(app, st.id, 'student'), 'virus.exe', EXE);
    expect(bad.statusCode).toBe(415);
    expect(bad.json().code).toBe('FILE_TYPE_NOT_ALLOWED');
    expect(bad.json().allowed).toContain('heif');
    expect(calls).toHaveLength(1);
  });
});
