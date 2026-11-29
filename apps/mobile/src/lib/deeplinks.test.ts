import { mapLinkToRoute } from './deeplinks';

describe('mapLinkToRoute (push link / universal link / app scheme -> app route)', () => {
  it.each([
    ['/lms/student', '/'],
    ['/lms/student/', '/'],
    ['/lms/student/courses', '/courses'],
    ['/lms/student/courses/c1', '/course/c1'],
    ['/lms/student/courses/c1/lessons/l9', '/course/c1/lesson/l9'],
    ['/lms/student/courses/c1/assignments?assignment=a5', '/assignment/a5?courseId=c1'],
    ['/lms/student/courses/c1/assignments', '/course/c1/assignments'],
    ['/lms/student/courses/c1/quizzes', '/course/c1/quizzes'],
    ['/lms/student/courses/c1/quizzes?start=q2&from=practice', '/course/c1/quiz/q2'],
    ['/lms/student/courses/c1/ai-tutor', '/course/c1'],
    ['/lms/student/assignments', '/assignments'],
    ['/lms/student/assignments?assignment=a5&course=c1', '/assignment/a5?courseId=c1'],
    ['/lms/student/grades', '/grades'],
    ['/lms/student/quizzes', '/courses'],
    ['/lms/student/profile', '/profile'],
    ['/lms/student/messages', '/notifications'],
    ['/lms/student/calendar', '/notifications'],
  ])('%s -> %s', (link, route) => {
    expect(mapLinkToRoute(link)).toBe(route);
  });

  it('accepts full site URLs, locale prefixes and the old domain (universal links)', () => {
    expect(mapLinkToRoute('https://futureup.az/lms/student/courses/c1/lessons/l2')).toBe('/course/c1/lesson/l2');
    expect(mapLinkToRoute('https://www.futureup.az/ru/lms/student/grades')).toBe('/grades');
    expect(mapLinkToRoute('https://futureupacademy.az/az/lms/student/courses/c1')).toBe('/course/c1');
    expect(mapLinkToRoute('/en/lms/student/courses')).toBe('/courses');
  });

  it('accepts the app scheme futureup://', () => {
    expect(mapLinkToRoute('futureup://assignment/a7')).toBe('/assignment/a7');
    expect(mapLinkToRoute('futureup:///course/c1/lesson/l1')).toBe('/course/c1/lesson/l1');
    expect(mapLinkToRoute('futureup://grades')).toBe('/grades');
    expect(mapLinkToRoute('exp://192.168.0.2:8081/--/assignment/a7')).toBe('/assignment/a7');
  });

  it('passes app routes through, keeping their query', () => {
    expect(mapLinkToRoute('/assignment/a1?courseId=c1')).toBe('/assignment/a1?courseId=c1');
    expect(mapLinkToRoute('/course/c1/quiz/q1')).toBe('/course/c1/quiz/q1');
  });

  it('returns null for links that have no screen in the app', () => {
    expect(mapLinkToRoute(null)).toBeNull();
    expect(mapLinkToRoute('')).toBeNull();
    expect(mapLinkToRoute('/lms/teacher/courses/c1/quizzes')).toBeNull();
    expect(mapLinkToRoute('/lms/parent/children')).toBeNull();
    expect(mapLinkToRoute('https://futureup.az/courses/python')).toBeNull();
    expect(mapLinkToRoute('/admin/students')).toBeNull();
  });

  it('encodes ids safely', () => {
    expect(mapLinkToRoute('/lms/student/courses/c1/assignments?assignment=a%2F..')).toBe('/course/c1/assignments');
  });
});
