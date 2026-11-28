import { Router } from 'express';
import { z } from 'zod';
import {
  CHICKEN_CONFIG,
  ECONOMY,
  generateChickenCrashLanes,
  getChickenMultipliers,
  type ChickenDifficulty,
  type ChickenGameDTO,
} from '@castino/shared';
import { prisma } from '../../lib/prisma.js';
import { atomicDebit } from '../../lib/wallet.js';
import { requireAuth } from '../../middlewares/auth.js';
import { ensureActiveSeed } from '../fairness/fairness.service.js';
import { broadcastFeedEvent, emitBalanceUpdate } from '../../socket/hub.js';

interface ChickenStoredData {
  difficulty: ChickenDifficulty;
  currentLane: number;
  crashLanes: number[];
}

const startChickenSchema = z.object({
  wager: z.number().int().min(ECONOMY.MIN_WAGER).max(ECONOMY.MAX_WAGER),
  difficulty: z.enum(['EASY', 'MEDIUM', 'HARD', 'DAREDEVIL']),
});

function toChickenDTO(
  betId: string,
  wager: number,
  status: 'ACTIVE' | 'WON' | 'LOST',
  data: ChickenStoredData,
  hitLane?: number,
  newBalance?: number
): ChickenGameDTO {
  const cfg = CHICKEN_CONFIG[data.difficulty];
  const multipliers = getChickenMultipliers(data.difficulty);
  const currentMultiplier =
    status === 'LOST'
      ? 0
      : data.currentLane === 0
      ? 1
      : multipliers[data.currentLane - 1] ?? 1;
  const nextMultiplier =
    data.currentLane < cfg.lanes ? multipliers[data.currentLane] : currentMultiplier;
  const currentPayout = status === 'LOST' ? 0 : Math.round(wager * currentMultiplier);

  return {
    betId,
    wager,
    difficulty: data.difficulty,
    totalLanes: cfg.lanes,
    currentLane: data.currentLane,
    multipliers,
    currentMultiplier,
    nextMultiplier,
    currentPayout,
    status,
    crashLanes: status !== 'ACTIVE' ? data.crashLanes : undefined,
    hitLane,
    newBalance,
  };
}

export const chickenRouter = Router();

chickenRouter.get('/active', requireAuth, async (req, res) => {
  try {
    const userId = req.user!.userId;
    const active = await prisma.betHistory.findFirst({
      where: { userId, gameType: 'CHICKEN', status: 'ACTIVE' },
      orderBy: { createdAt: 'desc' },
    });

    if (!active) {
      res.json({ game: null });
      return;
    }

    const data = JSON.parse(active.gameData) as ChickenStoredData;
    res.json({ game: toChickenDTO(active.id, active.wager, 'ACTIVE', data) });
  } catch (err) {
    console.error('Chicken active error:', err);
    res.status(500).json({ error: 'Erreur serveur.' });
  }
});

chickenRouter.post('/start', requireAuth, async (req, res) => {
  try {
    const parsed = startChickenSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Paramètres Chicken invalides.' });
      return;
    }

    const userId = req.user!.userId;
    const { wager } = parsed.data;
    const difficulty = parsed.data.difficulty as ChickenDifficulty;

    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.betHistory.findFirst({
        where: { userId, gameType: 'CHICKEN', status: 'ACTIVE' },
      });
      if (existing) throw new Error('GAME_ALREADY_ACTIVE');

      await atomicDebit(tx, userId, wager, true);

      const [seed, updatedUser] = await Promise.all([
        ensureActiveSeed(tx, userId),
        tx.user.findUniqueOrThrow({ where: { id: userId }, select: { balance: true } }),
      ]);

      const nonceUsed = seed.nonce;
      const crashLanes = generateChickenCrashLanes(
        seed.serverSeed,
        seed.clientSeed,
        nonceUsed,
        difficulty
      );

      const stored: ChickenStoredData = {
        difficulty,
        currentLane: 0,
        crashLanes,
      };

      const [, bet] = await Promise.all([
        tx.fairnessSeed.update({
          where: { id: seed.id },
          data: { nonce: { increment: 1 } },
        }),
        tx.betHistory.create({
          data: {
            userId,
            gameType: 'CHICKEN',
            status: 'ACTIVE',
            wager,
            multiplier: 1,
            payout: 0,
            profit: -wager,
            fairnessSeedId: seed.id,
            nonceUsed,
            gameData: JSON.stringify(stored),
          },
        }),
      ]);

      return { betId: bet.id, stored, newBalance: updatedUser.balance };
    });

    emitBalanceUpdate(userId, result.newBalance, 'CHICKEN_START');
    res.json({
      game: toChickenDTO(result.betId, wager, 'ACTIVE', result.stored, undefined, result.newBalance),
    });
  } catch (err: unknown) {
    if (err instanceof Error) {
      if (err.message === 'INSUFFICIENT_BALANCE') {
        res.status(400).json({ error: 'Solde insuffisant.' });
        return;
      }
      if (err.message === 'GAME_ALREADY_ACTIVE') {
        res.status(400).json({ error: 'Une traversée Chicken est déjà en cours.' });
        return;
      }
    }
    console.error('Chicken start error:', err);
    res.status(500).json({ error: 'Erreur au lancement de Chicken Crossroad.' });
  }
});

chickenRouter.post('/step', requireAuth, async (req, res) => {
  try {
    const userId = req.user!.userId;

    const result = await prisma.$transaction(async (tx) => {
      const bet = await tx.betHistory.findFirst({
        where: { userId, gameType: 'CHICKEN', status: 'ACTIVE' },
      });
      if (!bet) throw new Error('NO_ACTIVE_GAME');

      const data = JSON.parse(bet.gameData) as ChickenStoredData;
      const cfg = CHICKEN_CONFIG[data.difficulty];
      const nextLane = data.currentLane + 1;

      // Voie piégée : voiture percute le poulet !
      if (data.crashLanes.includes(nextLane)) {
        await tx.betHistory.update({
          where: { id: bet.id },
          data: {
            status: 'LOST',
            multiplier: 0,
            payout: 0,
            profit: -bet.wager,
            gameData: JSON.stringify(data),
          },
        });
        const user = await tx.user.findUniqueOrThrow({
          where: { id: userId },
          select: { balance: true, username: true },
        });
        return {
          betId: bet.id,
          wager: bet.wager,
          status: 'LOST' as const,
          data,
          hitLane: nextLane,
          newBalance: user.balance,
          username: user.username,
          payout: 0,
          multiplier: 0,
        };
      }

      // Voie franchie avec succès !
      data.currentLane = nextLane;
      const multipliers = getChickenMultipliers(data.difficulty);
      const multiplier = multipliers[nextLane - 1] ?? 1;

      // Arrivé au bout de la route -> Victoire finale automatique !
      if (nextLane >= cfg.lanes) {
        const payout = Math.round(bet.wager * multiplier);
        const profit = payout - bet.wager;

        const [, updatedUser] = await Promise.all([
          tx.betHistory.update({
            where: { id: bet.id },
            data: {
              status: 'WON',
              multiplier,
              payout,
              profit,
              gameData: JSON.stringify(data),
            },
          }),
          tx.user.update({
            where: { id: userId },
            data: {
              balance: { increment: payout },
              totalWon: { increment: payout },
            },
            select: { balance: true, username: true },
          }),
        ]);

        return {
          betId: bet.id,
          wager: bet.wager,
          status: 'WON' as const,
          data,
          hitLane: undefined,
          newBalance: updatedUser.balance,
          username: updatedUser.username,
          payout,
          multiplier,
        };
      }

      await tx.betHistory.update({
        where: { id: bet.id },
        data: {
          multiplier,
          gameData: JSON.stringify(data),
        },
      });
      const user = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: { balance: true, username: true },
      });

      return {
        betId: bet.id,
        wager: bet.wager,
        status: 'ACTIVE' as const,
        data,
        hitLane: undefined,
        newBalance: user.balance,
        username: user.username,
        payout: 0,
        multiplier,
      };
    });

    if (result.status === 'WON') {
      emitBalanceUpdate(userId, result.newBalance, 'CHICKEN_WIN');
      broadcastFeedEvent({
        id: result.betId,
        type: 'CASINO_WIN',
        username: result.username,
        isBot: false,
        gameType: 'CHICKEN',
        title: 'Chicken Crossroad',
        subtitle: `Route terminée ! ${result.multiplier.toFixed(2)}×`,
        amount: result.payout,
        multiplier: result.multiplier,
        createdAt: new Date().toISOString(),
      });
    }

    res.json({
      game: toChickenDTO(
        result.betId,
        result.wager,
        result.status,
        result.data,
        result.hitLane,
        result.newBalance
      ),
    });
  } catch (err: unknown) {
    if (err instanceof Error && err.message === 'NO_ACTIVE_GAME') {
      res.status(400).json({ error: 'Aucune traversée Chicken en cours.' });
      return;
    }
    console.error('Chicken step error:', err);
    res.status(500).json({ error: 'Erreur lors du saut.' });
  }
});

chickenRouter.post('/cashout', requireAuth, async (req, res) => {
  try {
    const userId = req.user!.userId;

    const result = await prisma.$transaction(async (tx) => {
      const bet = await tx.betHistory.findFirst({
        where: { userId, gameType: 'CHICKEN', status: 'ACTIVE' },
      });
      if (!bet) throw new Error('NO_ACTIVE_GAME');

      const data = JSON.parse(bet.gameData) as ChickenStoredData;
      if (data.currentLane <= 0) {
        throw new Error('NO_LANES_CROSSED');
      }

      const multipliers = getChickenMultipliers(data.difficulty);
      const multiplier = multipliers[data.currentLane - 1] ?? 1;
      const payout = Math.round(bet.wager * multiplier);
      const profit = payout - bet.wager;

      const [, updatedUser] = await Promise.all([
        tx.betHistory.update({
          where: { id: bet.id },
          data: {
            status: 'WON',
            multiplier,
            payout,
            profit,
            gameData: JSON.stringify(data),
          },
        }),
        tx.user.update({
          where: { id: userId },
          data: {
            balance: { increment: payout },
            totalWon: { increment: payout },
          },
          select: { balance: true, username: true },
        }),
      ]);

      return {
        betId: bet.id,
        wager: bet.wager,
        data,
        multiplier,
        payout,
        newBalance: updatedUser.balance,
        username: updatedUser.username,
      };
    });

    emitBalanceUpdate(userId, result.newBalance, 'CHICKEN_CASHOUT');

    if (result.multiplier >= 1.8 && result.payout >= 1000) {
      broadcastFeedEvent({
        id: result.betId,
        type: 'CASINO_WIN',
        username: result.username,
        isBot: false,
        gameType: 'CHICKEN',
        title: 'Chicken Crossroad',
        subtitle: `Voie ${result.data.currentLane} (${result.multiplier.toFixed(2)}×)`,
        amount: result.payout,
        multiplier: result.multiplier,
        createdAt: new Date().toISOString(),
      });
    }

    res.json({
      game: toChickenDTO(
        result.betId,
        result.wager,
        'WON',
        result.data,
        undefined,
        result.newBalance
      ),
    });
  } catch (err: unknown) {
    if (err instanceof Error) {
      if (err.message === 'NO_ACTIVE_GAME') {
        res.status(400).json({ error: 'Aucune partie active.' });
        return;
      }
      if (err.message === 'NO_LANES_CROSSED') {
        res.status(400).json({ error: 'Traversez au moins une voie avant de faire Cashout.' });
        return;
      }
    }
    console.error('Chicken cashout error:', err);
    res.status(500).json({ error: 'Erreur Cashout Chicken.' });
  }
});
