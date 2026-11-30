import { createNdjsonParser, type TutorChunk } from './ndjson';

describe('tutor stream parser', () => {
  it('joins tokens split across chunks and reads done / error', () => {
    const out: TutorChunk[] = [];
    const p = createNdjsonParser((c) => out.push(c));
    p.push('{"token":"Sa');
    p.push('lam"}\n{"token":" dünya"}\n{"do');
    p.push('ne":true,"sessionId":"s1"}');
    p.end();
    expect(out).toEqual([{ token: 'Salam' }, { token: ' dünya' }, { done: true, sessionId: 's1' }]);
  });

  it('skips broken lines', () => {
    const out: TutorChunk[] = [];
    const p = createNdjsonParser((c) => out.push(c));
    p.push('garbage\n\n{"error":"AI service error"}\n');
    p.end();
    expect(out).toEqual([{ error: 'AI service error' }]);
  });
});
