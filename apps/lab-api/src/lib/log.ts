import type { FastifyRequest } from 'fastify';

export type LogLevel = 'INFO' | 'WARN' | 'ERROR';
export const LEVELS: LogLevel[] = ['INFO', 'WARN', 'ERROR'];

/** Records an application log message for this request (shown on the «Логи» page, LOG-3). The higher level wins. */
export function logEvent(request: FastifyRequest, level: LogLevel, message: string) {
  const prev = request.labLog;
  if (!prev || LEVELS.indexOf(level) >= LEVELS.indexOf(prev.level)) request.labLog = { level, message };
}

/** LOG-4: 4111111111111111 → "4111 **** **** 1111". */
export function maskCard(number: string): string {
  const d = number.replace(/\D/g, '');
  if (d.length < 8) return '****';
  return `${d.slice(0, 4)} **** **** ${d.slice(-4)}`;
}
