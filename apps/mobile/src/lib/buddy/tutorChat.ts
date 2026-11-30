/**
 * Sends one message to the AI tutor: POST /api/ai-tutor/chat/:courseId (the website's endpoint),
 * body { message, lessonId?, assignmentId?, uiLocale }, answer streamed as NDJSON.
 * Streams with expo/fetch (part of the expo package, already in the native build); if the body
 * cannot be read as a stream, the whole answer is read at the end instead.
 */
import { api } from '../api';
import { isApiError } from '../api/errors';
import { createNdjsonParser } from './ndjson';

export type TutorFailure = 'disabled' | 'locked' | 'notEnrolled' | 'rate' | 'offline' | 'tooLong' | 'error';

export interface TutorSendResult {
  text: string;
  sessionId?: string;
  failure?: TutorFailure;
}

function streamingFetch(): typeof fetch | undefined {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (require('expo/fetch') as { fetch: typeof fetch }).fetch;
  } catch {
    return undefined;
  }
}

/** Maps an error of the chat request to what the screen shows. */
export function tutorFailure(e: unknown): TutorFailure {
  if (!isApiError(e)) return 'error';
  if (e.isNetwork) return 'offline';
  if (e.status === 429) return 'rate';
  if (e.status === 400 && /too long/i.test(e.message)) return 'tooLong';
  if (e.status === 403) {
    if (e.code === 'LOCKED_CONTENT' || /locked|not open/i.test(e.message)) return 'locked';
    if (/not enabled/i.test(e.message)) return 'disabled';
    if (/not enrolled/i.test(e.message)) return 'notEnrolled';
  }
  return 'error';
}

export async function sendTutorMessage(
  courseId: string,
  body: { message: string; lessonId?: string; assignmentId?: string; uiLocale: string },
  onText: (full: string) => void,
  signal?: AbortSignal,
): Promise<TutorSendResult> {
  let text = '';
  let sessionId: string | undefined;
  let failure: TutorFailure | undefined;
  const parser = createNdjsonParser((c) => {
    if (typeof c.token === 'string') { text += c.token; onText(text); }
    if (c.sessionId) sessionId = c.sessionId;
    if (c.error) failure = 'error';
  });
  try {
    const res = await api.requestRaw(`/api/ai-tutor/chat/${encodeURIComponent(courseId)}`, {
      method: 'POST', body, signal, timeoutMs: 60_000, fetchImpl: streamingFetch(),
    });
    const reader = (res.body as ReadableStream<Uint8Array> | null | undefined)?.getReader?.();
    if (reader && typeof TextDecoder !== 'undefined') {
      const dec = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) parser.push(dec.decode(value, { stream: true }));
      }
    } else {
      parser.push(await res.text());
    }
    parser.end();
  } catch (e) {
    if (signal?.aborted) return { text, sessionId, failure: undefined };
    return { text, sessionId, failure: tutorFailure(e) };
  }
  if (!text && !failure) failure = 'error';
  return { text, sessionId, failure };
}
