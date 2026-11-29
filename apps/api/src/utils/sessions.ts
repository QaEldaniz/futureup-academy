import crypto from 'crypto';
import type { PrismaClient } from '@prisma/client';

/**
 * Session (refresh token) revocation. A "session" is a refresh-token family (one login on one device);
 * access tokens are short-lived (15 min) and expire on their own.
 */

export const hashRefreshToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

/**
 * Revokes every active refresh token of the user, except the family `keepFamily` (the session that made
 * the request, e.g. the device on which the password was just changed). Returns the number revoked.
 */
export async function revokeUserSessions(
  prisma: PrismaClient,
  userId: string,
  userType: string,
  keepFamily?: string | null,
): Promise<number> {
  const { count } = await prisma.refreshToken.updateMany({
    where: { userId, userType, revokedAt: null, ...(keepFamily ? { family: { not: keepFamily } } : {}) },
    data: { revokedAt: new Date() },
  });
  return count;
}

/** Family of a raw refresh token when it belongs to this user (else null). */
export async function familyOfRefreshToken(
  prisma: PrismaClient,
  rawToken: string | undefined | null,
  userId: string,
  userType: string,
): Promise<string | null> {
  if (!rawToken) return null;
  const row = await prisma.refreshToken.findUnique({
    where: { token: hashRefreshToken(rawToken) },
    select: { family: true, userId: true, userType: true },
  });
  return row && row.userId === userId && row.userType === userType ? row.family : null;
}
