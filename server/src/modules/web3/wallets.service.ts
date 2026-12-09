import { prisma, isUniqueViolation } from '../../database/prisma.js';
import { Errors } from '../../lib/errors.js';
import { audit } from '../audit/audit.service.js';
import type { Actor } from '../../common/http/types.js';

/**
 * Wallets linked to client profiles. Only public addresses are stored — never keys or
 * seed phrases. A wallet is linked only after a verified SIWE signature (siwe.service.ts).
 */

export function toPublicWallet(w: { address: string; chainId: number; isVerified: boolean; verifiedAt: Date | null; createdAt: Date }) {
  return { address: w.address, chainId: w.chainId, isVerified: w.isVerified, verifiedAt: w.verifiedAt, linkedAt: w.createdAt };
}

export async function getWalletForClient(clientId: string) {
  const wallet = await prisma.wallet.findUnique({ where: { clientId } });
  return wallet ? toPublicWallet(wallet) : null;
}

/** Links (or replaces) the client's wallet. An address can belong to one client only. */
export async function linkVerifiedWallet(clientId: string, address: string, chainId: number, actor: Actor) {
  try {
    return await prisma.$transaction(async (tx) => {
      const taken = await tx.wallet.findFirst({
        where: { address: { equals: address, mode: 'insensitive' }, NOT: { clientId } },
        select: { id: true },
      });
      if (taken) throw Errors.conflict('WALLET_ALREADY_LINKED', 'This wallet is already linked to another account');
      const previous = await tx.wallet.findUnique({ where: { clientId } });
      const now = new Date();
      const wallet = await tx.wallet.upsert({
        where: { clientId },
        create: { clientId, address, chainId, isVerified: true, verifiedAt: now },
        update: { address, chainId, isVerified: true, verifiedAt: now },
      });
      await audit(actor, {
        action: previous ? 'wallet.change' : 'wallet.link',
        entityType: 'wallet',
        entityId: wallet.id,
        metadata: { clientId, address, chainId, ...(previous && previous.address !== address ? { previousAddress: previous.address } : {}) },
      }, tx);
      return toPublicWallet(wallet);
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw Errors.conflict('WALLET_ALREADY_LINKED', 'This wallet is already linked to another account');
    throw err;
  }
}

export async function unlinkWallet(clientId: string, actor: Actor): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const wallet = await tx.wallet.findUnique({ where: { clientId } });
    if (!wallet) return false;
    await tx.wallet.delete({ where: { clientId } });
    await audit(actor, { action: 'wallet.unlink', entityType: 'wallet', entityId: wallet.id, metadata: { clientId, address: wallet.address } }, tx);
    return true;
  });
}
