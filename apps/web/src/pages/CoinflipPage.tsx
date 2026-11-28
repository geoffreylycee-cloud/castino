import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Bot, Coins, Crown, Swords, UserPlus } from 'lucide-react';
import { formatCredits, type CoinflipSide } from '@castino/shared';
import { WagerInput } from '../components/common/WagerInput';
import { getSocket } from '../lib/socket';
import { sound } from '../lib/sound';
import { useAuthStore } from '../stores/useAuthStore';
import { useRealtimeStore } from '../stores/useRealtimeStore';
import { useUIStore } from '../stores/useUIStore';

const CoinBadge: React.FC<{ side: CoinflipSide; size?: 'sm' | 'lg' }> = ({ side, size = 'sm' }) => {
  const isHeads = side === 'HEADS';
  const dim = size === 'lg' ? 'w-20 h-20 text-2xl' : 'w-8 h-8 text-xs';
  return (
    <div
      className={`${dim} rounded-full flex items-center justify-center font-black border-2 shadow-lg shrink-0 ${
        isHeads
          ? 'bg-gradient-to-br from-[#1aff1b] to-emerald-700 border-emerald-300 text-[#071824]'
          : 'bg-gradient-to-br from-amber-300 to-amber-600 border-amber-200 text-[#071824]'
      }`}
    >
      {isHeads ? 'P' : 'F'}
    </div>
  );
};

export const CoinflipPage: React.FC = () => {
  const { user, setBalance } = useAuthStore();
  const { coinflips } = useRealtimeStore();
  const { pushToast } = useUIStore();

  const [wager, setWager] = useState(500);
  const [side, setSide] = useState<CoinflipSide>('HEADS');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    getSocket().emit('coinflip:request_list');
  }, []);

  const handleCreate = () => {
    if (creating) return;
    setCreating(true);
    getSocket().emit('coinflip:create', { wager, side }, (res) => {
      setCreating(false);
      if (!res.ok) {
        pushToast(res.error || 'Création impossible', 'error');
      } else {
        if (res.newBalance !== undefined) setBalance(res.newBalance);
        sound.click();
        pushToast('Duel Coinflip créé !', 'success');
      }
    });
  };

  const handleJoin = (roomId: string) => {
    getSocket().emit('coinflip:join', { roomId }, (res) => {
      if (!res.ok) {
        pushToast(res.error || 'Impossible de rejoindre', 'error');
      } else {
        if (res.newBalance !== undefined) setBalance(res.newBalance);
        sound.card();
      }
    });
  };

  const handleCallBot = (roomId: string) => {
    getSocket().emit('coinflip:call_bot', { roomId }, (res) => {
      if (!res.ok) {
        pushToast(res.error || 'Action refusée', 'error');
      } else {
        sound.card();
      }
    });
  };

  return (
    <div className="space-y-6">
      {/* Créateur de Duel Coinflip */}
      <div className="gaming-panel border border-[#253b4d] rounded-2xl p-6 grid grid-cols-1 lg:grid-cols-12 gap-5 items-end">
        <div className="lg:col-span-5">
          <WagerInput wagerCents={wager} onChange={setWager} disabled={creating} />
        </div>

        <div className="lg:col-span-4">
          <div className="text-xs font-semibold text-[#b1bad3] mb-1.5">Choisissez votre côté</div>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setSide('HEADS')}
              className={`py-2.5 px-3 rounded-xl border-2 flex items-center justify-center gap-2 text-xs font-black transition ${
                side === 'HEADS'
                  ? 'bg-[#00e701]/15 border-[#00e701] text-white'
                  : 'bg-[#0c1722] border-[#253b4d] text-[#b1bad3]'
              }`}
            >
              <CoinBadge side="HEADS" />
              <span>Pile (Vert)</span>
            </button>
            <button
              type="button"
              onClick={() => setSide('TAILS')}
              className={`py-2.5 px-3 rounded-xl border-2 flex items-center justify-center gap-2 text-xs font-black transition ${
                side === 'TAILS'
                  ? 'bg-amber-400/15 border-amber-400 text-white'
                  : 'bg-[#0c1722] border-[#253b4d] text-[#b1bad3]'
              }`}
            >
              <CoinBadge side="TAILS" />
              <span>Face (Or)</span>
            </button>
          </div>
        </div>

        <div className="lg:col-span-3">
          <button
            onClick={handleCreate}
            disabled={creating}
            className="w-full py-3.5 rounded-xl btn-3d-green text-[#071824] font-black text-sm flex items-center justify-center gap-2 transition disabled:opacity-45"
          >
            <Coins className="w-4 h-4" />
            <span>Créer Duel ({formatCredits(wager)} $)</span>
          </button>
        </div>
      </div>

      {/* Liste des Duels en direct */}
      {coinflips.length === 0 ? (
        <div className="gaming-panel border border-[#253b4d] rounded-2xl p-12 text-center space-y-2">
          <Swords className="w-10 h-10 text-slate-500 mx-auto" />
          <div className="text-base font-extrabold">Aucun Coinflip en cours</div>
          <p className="text-xs text-[#b1bad3]">
            Créez un duel ci-dessus et affrontez un autre joueur ou un Bot pour doubler votre mise (2.00×) !
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {coinflips.map((r) => {
            const isCreator = r.creatorUserId === user?.id;
            const isFinished = r.status === 'FINISHED';
            const isFlipping = r.status === 'FLIPPING';

            return (
              <div
                key={r.id}
                className={`gaming-panel border rounded-2xl p-5 flex items-center justify-between gap-4 transition ${
                  isFinished ? 'border-[#253b4d]/70' : 'border-[#2f4b61]'
                }`}
              >
                {/* Joueur 1 */}
                <div className="flex flex-col items-center text-center w-28 space-y-1.5">
                  <CoinBadge side={r.creatorSide} />
                  <span className="text-xs font-extrabold text-white truncate w-full flex items-center justify-center gap-1">
                    {isFinished && r.winnerUserId === r.creatorUserId && (
                      <Crown className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    )}
                    {r.creatorUsername}
                  </span>
                  <span className="font-mono text-[11px] font-bold text-[#00e701] tabular-nums">
                    {formatCredits(r.wager)} $
                  </span>
                </div>

                {/* Pièce centrale */}
                <div className="flex flex-col items-center justify-center space-y-2 flex-1">
                  {r.status === 'WAITING' ? (
                    <div className="flex flex-col items-center gap-2">
                      <span className="text-[10px] font-black uppercase tracking-wider text-amber-300">
                        Pot : {formatCredits(r.payout)} $
                      </span>
                      {isCreator ? (
                        <button
                          onClick={() => handleCallBot(r.id)}
                          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-black text-xs transition"
                        >
                          <Bot className="w-3.5 h-3.5" />
                          <span>Appeler un Bot</span>
                        </button>
                      ) : (
                        <button
                          onClick={() => handleJoin(r.id)}
                          className="flex items-center gap-1.5 px-4 py-2 rounded-xl btn-3d-green text-[#071824] font-black text-xs transition"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          <span>Rejoindre</span>
                        </button>
                      )}
                    </div>
                  ) : isFlipping ? (
                    <motion.div
                      animate={{ rotateY: [0, 1440] }}
                      transition={{ duration: 2.4, ease: 'easeInOut' }}
                    >
                      <CoinBadge side={r.winningSide || 'HEADS'} size="lg" />
                    </motion.div>
                  ) : (
                    <div className="flex flex-col items-center space-y-1">
                      <CoinBadge side={r.winningSide || 'HEADS'} size="lg" />
                      <span className="text-[11px] font-black text-[#00e701]">
                        {r.winnerUsername} gagne {formatCredits(r.payout)} $
                      </span>
                    </div>
                  )}
                </div>

                {/* Joueur 2 */}
                <div className="flex flex-col items-center text-center w-28 space-y-1.5">
                  <CoinBadge side={r.opponentSide} />
                  <span className="text-xs font-extrabold text-white truncate w-full flex items-center justify-center gap-1">
                    {r.opponentIsBot && <Bot className="w-3 h-3 text-purple-400 shrink-0" />}
                    {isFinished && r.winnerUserId === r.opponentUserId && (
                      <Crown className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    )}
                    {r.opponentUsername || 'En attente...'}
                  </span>
                  <span className="font-mono text-[11px] font-bold text-[#b1bad3] tabular-nums">
                    {formatCredits(r.wager)} $
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
