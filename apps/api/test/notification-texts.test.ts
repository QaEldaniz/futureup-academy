import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App, buildTestApp, resetDb, createStudent, bearer } from './helpers';
import { installFakePush, flushPushes } from './push-fake';
import { notify, readerLocale } from '../src/utils/notify.js';

// QA: in-app notifications were stored in English only; GET /api/notifications serves the reader's language.

let app: App;
beforeAll(async () => { app = await buildTestApp(); installFakePush(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app.prisma); });

const list = (studentId: string, query = '', headers: Record<string, string> = {}) =>
  app.inject({ method: 'GET', url: `/api/notifications${query}`, headers: { ...bearer(app, studentId, 'student'), ...headers } });

async function gradedNote(studentId: string) {
  const [id] = await notify(app.prisma, {
    recipients: [{ userId: studentId, userType: 'student' }],
    type: 'ASSIGNMENT_GRADED', title: 'Assignment Graded', message: 'Your submission for "Essay" has been graded: 9/10',
    push: { key: 'ASSIGNMENT_GRADED', params: { title: 'Essay', grade: 9, maxScore: 10 } },
  });
  await flushPushes();
  return id;
}

describe('localized notification texts', () => {
  it('stores texts in az/ru/en (full text, not the no-preview push variant)', async () => {
    const st = await createStudent(app.prisma);
    const id = await gradedNote(st.id);
    const row = await app.prisma.notification.findUniqueOrThrow({ where: { id } });
    expect(row.title).toBe('Assignment Graded'); // stored title/message unchanged
    expect(row.texts).toEqual({
      az: { title: 'Tapşırıq qiymətləndirildi', message: '«Essay»: 9/10' },
      ru: { title: 'Задание проверено', message: '«Essay»: 9/10' },
      en: { title: 'Assignment graded', message: '“Essay”: 9/10' },
    });
  });

  it('?lang= wins over Accept-Language; response has no `texts` field', async () => {
    const st = await createStudent(app.prisma);
    await gradedNote(st.id);
    const ru = await list(st.id, '?lang=ru', { 'accept-language': 'en-US,en;q=0.9' });
    expect(ru.statusCode).toBe(200);
    expect(ru.json().data[0]).toMatchObject({ title: 'Задание проверено', message: '«Essay»: 9/10' });
    expect(ru.json().data[0]).not.toHaveProperty('texts');
    const az = await list(st.id, '', { 'accept-language': 'az-AZ,ru;q=0.8' });
    expect(az.json().data[0].title).toBe('Tapşırıq qiymətləndirildi');
  });

  it('no language (or unsupported) → stored title/message as before', async () => {
    const st = await createStudent(app.prisma);
    await gradedNote(st.id);
    const res = await list(st.id, '?lang=de', { 'accept-language': 'de-DE' });
    expect(res.json().data[0]).toMatchObject({ title: 'Assignment Graded', message: 'Your submission for "Essay" has been graded: 9/10' });
  });

  it('notification without a template (texts null) falls back to the stored text in any language', async () => {
    const st = await createStudent(app.prisma);
    await notify(app.prisma, { recipients: [{ userId: st.id, userType: 'student' }], type: 'SYSTEM', title: 'Hello', message: 'World', push: false });
    const row = await app.prisma.notification.findFirstOrThrow({ where: { userId: st.id } });
    expect(row.texts).toBeNull();
    expect((await list(st.id, '?lang=ru')).json().data[0]).toMatchObject({ title: 'Hello', message: 'World' });
  });

  it('mark as read returns the localized row and persists isRead', async () => {
    const st = await createStudent(app.prisma);
    const id = await gradedNote(st.id);
    const res = await app.inject({ method: 'PUT', url: `/api/notifications/${id}/read?lang=en`, headers: bearer(app, st.id, 'student') });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ title: 'Assignment graded', isRead: true });
    expect((await app.prisma.notification.findUniqueOrThrow({ where: { id } })).isRead).toBe(true);
  });

  it('readerLocale parsing', () => {
    expect(readerLocale('RU', undefined)).toBe('ru');
    expect(readerLocale(undefined, 'fr-FR,en-GB;q=0.7')).toBe('en');
    expect(readerLocale('xx', 'xx')).toBeNull();
  });
});
