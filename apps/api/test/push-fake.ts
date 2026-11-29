import type { ExpoPushMessage, ExpoPushTicket, ExpoPushReceipt } from 'expo-server-sdk';
import { setPushTransport, flushPushes, type PushTransport } from '../src/utils/notify.js';

/** In-memory Expo transport: records messages, answers with tickets chosen per token. */
export class FakePush implements PushTransport {
  sent: ExpoPushMessage[] = [];
  calls = 0;
  /** token → ticket error (e.g. 'DeviceNotRegistered'); default ok. */
  errors = new Map<string, string>();
  receiptErrors = new Map<string, string>();
  fail = false;

  async send(messages: ExpoPushMessage[]): Promise<ExpoPushTicket[]> {
    this.calls++;
    if (this.fail) throw new Error('expo down');
    this.sent.push(...messages);
    return messages.map((m, i) => {
      const err = this.errors.get(m.to as string);
      return err
        ? { status: 'error', message: err, details: { error: err as 'DeviceNotRegistered', expoPushToken: m.to as string } }
        : { status: 'ok', id: `r-${this.sent.length}-${i}-${m.to}` };
    });
  }

  async receipts(ids: string[]): Promise<Record<string, ExpoPushReceipt>> {
    const out: Record<string, ExpoPushReceipt> = {};
    for (const id of ids) {
      const token = id.replace(/^r-\d+-\d+-/, '');
      const err = this.receiptErrors.get(token);
      out[id] = err ? { status: 'error', message: err, details: { error: err as 'DeviceNotRegistered' } } : { status: 'ok' };
    }
    return out;
  }

  to(token: string) { return this.sent.filter((m) => m.to === token); }
  reset() { this.sent = []; this.calls = 0; this.errors.clear(); this.receiptErrors.clear(); this.fail = false; }
}

export function installFakePush() {
  const fake = new FakePush();
  setPushTransport(fake);
  return fake;
}

export { flushPushes };
