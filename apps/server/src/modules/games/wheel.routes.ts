import { Router } from 'express';
import { z } from 'zod';
import {
  ECONOMY,
  getWheelMultipliers,
  rollWheelSegment,
  type WheelRisk,
  type WheelSegmentsCount,
  type WheelSpinResponse,
} from '@castino/shared';
import { prisma } from '../../lib/prisma.js';
import { atomicDebitAndCredit } from '../../lib/wallet.js';
import { requireAuth } from '../../middlewares/auth.js';
import { ensureActiveSeed } from '../fairness/fairness.service.js';
import { broadcastFeedEvent, emitBalanceUpdate } from '../../socket/hub.js';

const wheelSchema = z.object({
  wager: z.number().int().min(ECONOMY.MIN_WAGER).max(ECONOMY.MAX_WAGER),
  risk: z.enum(['LOW', 'MEDIUM', 'HIGH']),
  segments: z.union([z.literal(10), z.literal(20), z.literal(30), z.literal(50)]),
});

export const wheelRouter = Router();

wheelRouter.post('/spin', requireAuth, async (req, res) => {
  try {
    const parsed = wheelSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Paramètres Wheel invalides.' });
      return;
    }

    const userId = req.user!.userId;
    const wager = parsed.data.wager;
    const risk = parsed.data.risk as WheelRisk;
    const segments = parsed.data.segments as WheelSegmentsCount;

    const result = await prisma.$transaction(async (tx) => {
      const [user, seed] = await Promise.all([
        tx.user.findUnique({ where: { id: userId }, select: { username: true } }),
        ensureActiveSeed(tx, userId),
      ]);
      if (!user) throw new Error('USER_NOT_FOUND');

      const nonceUsed = seed.nonce;
      const segmentIndex = rollWheelSegment(
        seed.serverSeed,
        seed.clientSeed,
        nonceUsed,
        segments
      );
      const mults = getWheelMultipliers(segments, risk);
      const multiplier = mults[segmentIndex] ?? 0;
      const payout = Math.round(wager * multiplier);
      const profit = payout - wager;

      const newBalance = await atomicDebitAndCredit(tx, userId, wager, payout);

      const [, bet] = await Promise.all([
        tx.fairnessSeed.update({
          where: { id: seed.id },
          data: { nonce: { increment: 1 } },
        }),
        tx.betHistory.create({
          data: {
            userId,
            gameType: 'WHEEL',
            status: multiplier >= 1 ? 'WON' : 'LOST',
            wager,
            multiplier,
            payout,
            profit,
            fairnessSeedId: seed.id,
            nonceUsed,
            gameData: JSON.stringify({ risk, segments, segmentIndex, multiplier }),
          },
        }),
      ]);

      return {
        betId: bet.id,
        username: user.username,
        segmentIndex,
        multiplier,
        payout,
        profit,
        nonceUsed,
        newBalance,
      };
    });

    emitBalanceUpdate(userId, result.newBalance, 'WHEEL');

    if (result.multiplier >= 3 && result.payout >= 1000) {
      broadcastFeedEvent({
        id: result.betId,
        type: 'CASINO_WIN',
        username: result.username,
        isBot: false,
        gameType: 'WHEEL',
        title: 'Wheel Originals',
        subtitle: `${result.multiplier}× (${risk} · ${segments} seg.)`,
        amount: result.payout,
        multiplier: result.multiplier,
        createdAt: new Date().toISOString(),
      });
    }

    const response: WheelSpinResponse = {
      betId: result.betId,
      wager,
      risk,
      segments,
      segmentIndex: result.segmentIndex,
      multiplier: result.multiplier,
      payout: result.payout,
      profit: result.profit,
      nonceUsed: result.nonceUsed,
      newBalance: result.newBalance,
    };
    res.json(response);
  } catch (err: unknown) {
    if (err instanceof Error && err.message === 'INSUFFICIENT_BALANCE') {
      res.status(400).json({ error: 'Solde insuffisant.' });
      return;
    }
    console.error('Wheel error:', err);
    res.status(500).json({ error: 'Erreur Wheel.' });
  }
});
