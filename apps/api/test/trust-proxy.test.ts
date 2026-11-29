import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';

// Review-1: behind nginx (same host) request.ip must be the client from X-Forwarded-For,
// and only the loopback proxy may set it.

let app: FastifyInstance;
beforeAll(async () => {
  app = await buildApp();
  app.get('/__test/ip', async (request) => ({ ip: request.ip }));
  await app.ready();
});
afterAll(async () => { await app.close(); });

const ipOf = async (remoteAddress: string, xff?: string) =>
  (await app.inject({ method: 'GET', url: '/__test/ip', remoteAddress, headers: xff ? { 'x-forwarded-for': xff } : {} })).json().ip;

describe('trustProxy (loopback only)', () => {
  it('request from the local nginx: ip = client from X-Forwarded-For', async () => {
    expect(await ipOf('127.0.0.1', '203.0.113.7')).toBe('203.0.113.7');
    expect(await ipOf('::1', '198.51.100.23')).toBe('198.51.100.23');
  });

  it('a spoofed left-most XFF entry does not win: the last untrusted hop is used', async () => {
    // client sent "X-Forwarded-For: 1.2.3.4", nginx appended the real address
    expect(await ipOf('127.0.0.1', '1.2.3.4, 203.0.113.7')).toBe('203.0.113.7');
  });

  it('a request from a non-trusted address cannot spoof its ip', async () => {
    expect(await ipOf('198.51.100.50', '203.0.113.7')).toBe('198.51.100.50');
  });

  it('without the header the socket address is used', async () => {
    expect(await ipOf('127.0.0.1')).toBe('127.0.0.1');
  });
});
