import type { Prisma } from '@prisma/client';

/**
 * Débit atomique sécurisé contre les spams / race conditions :
 * Exécute un UPDATE conditionnel `WHERE id = userId AND balance >= wager`
 * qui verrouille la ligne en base (PostgreSQL / SQLite) et rend mathématiquement
 * impossible tout passage en solde négatif.
 */
export async function atomicDebit(
  tx: Prisma.TransactionClient,
  userId: string,
  wager: number,
  trackWagered = true
): Promise<void> {
  if (wager <= 0) return;

  const updated = await tx.user.updateMany({
    where: {
      id: userId,
      balance: { gte: wager },
    },
    data: {
      balance: { decrement: wager },
      ...(trackWagered ? { totalWagered: { increment: wager } } : {}),
    },
  });

  if (updated.count === 0) {
    throw new Error('INSUFFICIENT_BALANCE');
  }
}

/**
 * Débit atomique + crédit immédiat du gain (pour jeux instantanés : Plinko, Dice, Limbo, Keno, Roulette...)
 * Retourne le nouveau solde exact après opération.
 */
export async function atomicDebitAndCredit(
  tx: Prisma.TransactionClient,
  userId: string,
  wager: number,
  payout: number
): Promise<number> {
  await atomicDebit(tx, userId, wager, true);

  if (payout > 0) {
    const updatedUser = await tx.user.update({
      where: { id: userId },
      data: {
        balance: { increment: payout },
        totalWon: { increment: payout },
      },
      select: { balance: true },
    });
    return updatedUser.balance;
  }

  const current = await tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: { balance: true },
  });
  return current.balance;
}
