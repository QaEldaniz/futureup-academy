/**
 * Line parser for the AI tutor's streamed answer (POST /api/ai-tutor/chat/:courseId,
 * application/x-ndjson): {"token":"…"} chunks, then {"done":true,"sessionId":"…"} or {"error":"…"}.
 * Chunks may split lines anywhere; broken lines are skipped.
 */
export interface TutorChunk { token?: string; done?: boolean; sessionId?: string; error?: string }

export function createNdjsonParser(onChunk: (c: TutorChunk) => void) {
  let buf = '';
  const line = (l: string) => {
    const s = l.trim();
    if (!s) return;
    try {
      const v = JSON.parse(s) as unknown;
      if (v && typeof v === 'object') onChunk(v as TutorChunk);
    } catch { /* partial or broken line */ }
  };
  return {
    push(text: string) {
      buf += text;
      let i = buf.indexOf('\n');
      while (i >= 0) {
        line(buf.slice(0, i));
        buf = buf.slice(i + 1);
        i = buf.indexOf('\n');
      }
    },
    end() {
      line(buf);
      buf = '';
    },
  };
}
