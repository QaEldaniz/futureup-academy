// The lab has its own generated Prisma client (prisma/schema.prisma → generated/client),
// so it can never be confused with the LMS client in node_modules/@prisma/client.
import { PrismaClient, Prisma } from '../generated/client/index.js';

export { PrismaClient, Prisma };
export type { OrderStatus, LabEnvironment, Tenant, PaymentMethod } from '../generated/client/index.js';

export function createPrisma(url?: string): PrismaClient {
  return new PrismaClient(url ? { datasources: { db: { url } } } : undefined);
}
