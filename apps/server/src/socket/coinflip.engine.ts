import crypto from 'node:crypto';
import {
  ECONOMY,
  generateFloats,
  sha256Hex,
  type CoinflipRoomDTO,
  type CoinflipSide,
  type CoinflipStatus,
} from '@castino/shared';
import { prisma } from '../lib/prisma.js';
import { atomicDebit } from '../lib/wallet.js';
import { broadcastFeedEvent, emitBalanceUpdate, getSocketServer } from './hub.js';

interface InternalCoinflipRoom {
  id: string;
  wager: number;
  creatorUserId: string;
  creatorUsername: string;
  creatorSide: CoinflipSide;
  opponentUserId: string | null;
  opponentUsername: string | null;
  opponentIsBot: boolean;
  opponentSide: CoinflipSide;
  status: CoinflipStatus;
  winningSide: CoinflipSide | null;
  winnerUserId: string | null;
  winnerUsername: string | null;
  payout: number;
  serverSeed: string;
  serverSeedHash: string;
  publicSeed: string;
  createdAt: string;
}

const BOT_NAMES = ['Bot_FlipKing', 'Bot_Ace50', 'Bot_Emerald', 'Bot_LuckyCoin', 'Bot_Apex'];

class CoinflipEngine {
  private rooms = new Map<string, InternalCoinflipRoom>();

  private toDTO(r: InternalCoinflipRoom): CoinflipRoomDTO {
    return {
      id: r.id,
      wager: r.wager,
      creatorUserId: r.creatorUserId,
      creatorUsername: r.creatorUsername,
      creatorSide: r.creatorSide,
      opponentUserId: r.opponentUserId,
      opponentUsername: r.opponentUsername,
      opponentIsBot: r.opponentIsBot,
      opponentSide: r.opponentSide,
      status: r.status,
      winningSide: r.winningSide,
      winnerUserId: r.winnerUserId,
      winnerUsername: r.winnerUsername,
      payout: r.payout,
      serverSeedHash: r.serverSeedHash,
      serverSeed: r.status === 'FINISHED' ? r.serverSeed : undefined,
      createdAt: r.createdAt,
    };
  }

  getList(): CoinflipRoomDTO[] {
    return Array.from(this.rooms.values())
      .sort((a, b) => {
        const order = { WAITING: 0, FLIPPING: 1, FINISHED: 2 };
        if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status];
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      })
      .slice(0, 25)
      .map((r) => this.toDTO(r));
  }

  private broadcast(room: InternalCoinflipRoom): void {
    const io = getSocketServer();
    if (!io) return;
    io.emit('coinflip:update', this.toDTO(room));
    io.emit('coinflip:list', this.getList());
  }

  async createRoom(
    userId: string,
    wager: number,
    side: CoinflipSide
  ): Promise<{ ok: boolean; error?: string; roomId?: string; newBalance?: number }> {
    if (!Number.isInteger(wager) || wager < ECONOMY.MIN_WAGER || wager > ECONOMY.MAX_WAGER) {
      return { ok: false, error: 'Montant de mise invalide.' };
    }

    try {
      const txRes = await prisma.$transaction(async (tx) => {
        await atomicDebit(tx, userId, wager, true);
        const user = await tx.user.findUniqueOrThrow({
          where: { id: userId },
          select: { username: true, balance: true },
        });
        return user;
      });

      const id = `cf_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
      const serverSeed = crypto.randomBytes(32).toString('hex');

      const room: InternalCoinflipRoom = {
        id,
        wager,
        creatorUserId: userId,
        creatorUsername: txRes.username,
        creatorSide: side,
        opponentUserId: null,
        opponentUsername: null,
        opponentIsBot: false,
        opponentSide: side === 'HEADS' ? 'TAILS' : 'HEADS',
        status: 'WAITING',
        winningSide: null,
        winnerUserId: null,
        winnerUsername: null,
        payout: wager * 2,
        serverSeed,
        serverSeedHash: sha256Hex(serverSeed),
        publicSeed: `castino-cf-${id}`,
        createdAt: new Date().toISOString(),
      };

      this.rooms.set(id, room);
      emitBalanceUpdate(userId, txRes.balance, 'COINFLIP_CREATE');
      this.broadcast(room);

      if (this.rooms.size > 35) {
        const finished = Array.from(this.rooms.values())
          .filter((r) => r.status === 'FINISHED')
          .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
        if (finished.length > 0) this.rooms.delete(finished[0].id);
      }

      return { ok: true, roomId: id, newBalance: txRes.balance };
    } catch (err: unknown) {
      if (err instanceof Error && err.message === 'INSUFFICIENT_BALANCE') {
        return { ok: false, error: 'Solde insuffisant.' };
      }
      console.error('Coinflip create error:', err);
      return { ok: false, error: 'Impossible de créer le duel Coinflip.' };
    }
  }

  async joinRoom(
    userId: string,
    roomId: string
  ): Promise<{ ok: boolean; error?: string; newBalance?: number }> {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'Duel introuvable.' };
    if (room.status !== 'WAITING') return { ok: false, error: 'Ce duel a déjà commencé.' };
    if (room.creatorUserId === userId) {
      return { ok: false, error: 'Vous ne pouvez pas rejoindre votre propre duel (appelez un Bot !).' };
    }

    try {
      const txRes = await prisma.$transaction(async (tx) => {
        await atomicDebit(tx, userId, room.wager, true);
        const user = await tx.user.findUniqueOrThrow({
          where: { id: userId },
          select: { username: true, balance: true },
        });
        return user;
      });

      room.opponentUserId = userId;
      room.opponentUsername = txRes.username;
      room.opponentIsBot = false;

      emitBalanceUpdate(userId, txRes.balance, 'COINFLIP_JOIN');
      this.startFlip(room);
      return { ok: true, newBalance: txRes.balance };
    } catch (err: unknown) {
      if (err instanceof Error && err.message === 'INSUFFICIENT_BALANCE') {
        return { ok: false, error: 'Solde insuffisant.' };
      }
      console.error('Coinflip join error:', err);
      return { ok: false, error: 'Impossible de rejoindre le duel.' };
    }
  }

  callBot(userId: string, roomId: string): { ok: boolean; error?: string } {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'Duel introuvable.' };
    if (room.status !== 'WAITING') return { ok: false, error: 'Le duel est déjà lancé.' };
    if (room.creatorUserId !== userId) {
      return { ok: false, error: 'Seul le créateur peut appeler un Bot.' };
    }

    const botName = BOT_NAMES[crypto.randomInt(0, BOT_NAMES.length)];
    room.opponentUserId = `bot:${room.id}`;
    room.opponentUsername = botName;
    room.opponentIsBot = true;

    this.startFlip(room);
    return { ok: true };
  }

  private startFlip(room: InternalCoinflipRoom): void {
    room.status = 'FLIPPING';
    const [flt] = generateFloats(room.serverSeed, room.publicSeed, 0, 1);
    const winningSide: CoinflipSide = flt < 0.5 ? 'HEADS' : 'TAILS';
    room.winningSide = winningSide;

    const creatorWon = room.creatorSide === winningSide;
    room.winnerUserId = creatorWon ? room.creatorUserId : room.opponentUserId;
    room.winnerUsername = creatorWon ? room.creatorUsername : room.opponentUsername;

    this.broadcast(room);

    setTimeout(() => {
      void this.finishFlip(room);
    }, 2600);
  }

  private async finishFlip(room: InternalCoinflipRoom): Promise<void> {
    room.status = 'FINISHED';

    const participants = [
      { userId: room.creatorUserId, username: room.creatorUsername, isBot: false },
      ...(room.opponentUserId && !room.opponentIsBot
        ? [{ userId: room.opponentUserId, username: room.opponentUsername || 'Joueur', isBot: false }]
        : []),
    ];

    for (const p of participants) {
      const isWinner = p.userId === room.winnerUserId;
      const payout = isWinner ? room.payout : 0;
      const profit = payout - room.wager;

      try {
        const res = await prisma.$transaction(async (tx) => {
          const bet = await tx.betHistory.create({
            data: {
              userId: p.userId,
              gameType: 'COINFLIP',
              status: isWinner ? 'WON' : 'LOST',
              wager: room.wager,
              multiplier: isWinner ? 2.0 : 0,
              payout,
              profit,
              gameData: JSON.stringify({
                roomId: room.id,
                winningSide: room.winningSide,
                won: isWinner,
              }),
            },
          });

          if (isWinner) {
            const updatedUser = await tx.user.update({
              where: { id: p.userId },
              data: {
                balance: { increment: payout },
                totalWon: { increment: payout },
              },
              select: { balance: true },
            });
            return { betId: bet.id, newBalance: updatedUser.balance };
          }
          return { betId: bet.id, newBalance: null };
        });

        if (isWinner && res.newBalance !== null) {
          emitBalanceUpdate(p.userId, res.newBalance, 'COINFLIP_WIN');
          if (payout >= 1000) {
            broadcastFeedEvent({
              id: res.betId,
              type: 'CASINO_WIN',
              username: p.username,
              isBot: false,
              gameType: 'COINFLIP',
              title: 'Coinflip PvP',
              subtitle: `${room.winningSide === 'HEADS' ? 'Pile' : 'Face'} · 2.00×`,
              amount: payout,
              multiplier: 2.0,
              createdAt: new Date().toISOString(),
            });
          }
        }
      } catch (err) {
        console.error('Coinflip settle error:', err);
      }
    }

    this.broadcast(room);
  }
}

export const coinflipEngine = new CoinflipEngine();
