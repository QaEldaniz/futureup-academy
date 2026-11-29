import { scrubText, scrubUrl } from './sentry';

describe('Sentry scrubbing', () => {
  it('keeps only the path and replaces ids', () => {
    expect(scrubUrl('http://localhost:4000/api/student/courses/cmx0cjby20009iy8c30nslve4/lessons/cmx0cjbyi000tiy8c60m0s5a3?token=abc'))
      .toBe('http://localhost:4000/api/student/courses/:id/lessons/:id');
  });

  it('removes tokens and e-mails from text', () => {
    expect(scrubText('Bearer eyJa.eyJb.sig failed for qa.student@local.test')).toBe('Bearer [redacted] failed for [email]');
    expect(scrubText('jwt eyJhbGci.eyJzdWIi.c2ln')).toBe('jwt [jwt]');
  });
});
