import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import confetti from 'canvas-confetti';
import { Flag, Footprints, ShieldAlert, Trophy } from 'lucide-react';
import {
  CHICKEN_CONFIG,
  formatCredits,
  getChickenMultipliers,
  type ChickenDifficulty,
  type ChickenGameDTO,
} from '@castino/shared';
import { WagerInput } from '../components/common/WagerInput';
import { apiFetch } from '../lib/api';
import { sound } from '../lib/sound';
import { useAuthStore } from '../stores/useAuthStore';
import { useUIStore } from '../stores/useUIStore';

const LANE_WIDTH = 104;

const ChickenSvg: React.FC<{ dead?: boolean }> = ({ dead }) => (
  <svg viewBox="0 0 64 64" className="w-14 h-14 drop-shadow-[0_8px_12px_rgba(0,0,0,0.65)]">
    {/* Patte gauche & droite */}
    <path d="M25 50 L25 58 M21 58 L28 58 M38 50 L38 58 M35 58 L42 58" stroke="#f97316" strokeWidth="3" strokeLinecap="round" />
    {/* Corps rond blanc */}
    <ellipse cx="32" cy="36" rx="17" ry="15" fill={dead ? '#fca5a5' : '#ffffff'} stroke="#cbd5e1" strokeWidth="1.5" />
    {/* Aile */}
    <ellipse cx="26" cy="37" rx="8" ry="6" fill={dead ? '#f87171' : '#f1f5f9'} stroke="#cbd5e1" strokeWidth="1.2" />
    {/* Crête rouge */}
    <path d="M28 16 C27 10, 33 9, 34 14 C36 9, 42 11, 40 17 Z" fill="#ef4444" />
    {/* Barbillon rouge */}
    <ellipse cx="42" cy="29" rx="3" ry="4" fill="#ef4444" />
    {/* Bec orange */}
    <polygon points="44,23 55,26 44,29" fill="#f59e0b" />
    {/* Œil */}
    {dead ? (
      <g stroke="#0f172a" strokeWidth="2.5" strokeLinecap="round">
        <line x1="36" y1="20" x2="41" y2="25" />
        <line x1="41" y1="20" x2="36" y2="25" />
      </g>
    ) : (
      <>
        <circle cx="39" cy="22" r="3" fill="#0f172a" />
        <circle cx="40" cy="21" r="1" fill="#ffffff" />
      </>
    )}
  </svg>
);

const CarSvg: React.FC<{ color: string; isPolice?: boolean }> = ({ color, isPolice }) => (
  <svg viewBox="0 0 64 110" className="w-12 h-20 drop-shadow-[0_10px_14px_rgba(0,0,0,0.7)]">
    {/* Roues */}
    <rect x="4" y="18" width="7" height="18" rx="3" fill="#0f172a" />
    <rect x="53" y="18" width="7" height="18" rx="3" fill="#0f172a" />
    <rect x="4" y="72" width="7" height="18" rx="3" fill="#0f172a" />
    <rect x="53" y="72" width="7" height="18" rx="3" fill="#0f172a" />
    {/* Carrosserie */}
    <rect x="8" y="8" width="48" height="94" rx="14" fill={color} stroke="rgba(255,255,255,0.25)" strokeWidth="2" />
    {/* Pare-brise & toit */}
    <rect x="14" y="28" width="36" height="46" rx="8" fill="#1e293b" />
    <rect x="16" y="42" width="32" height="22" rx="5" fill={color} />
    {isPolice && (
      <g>
        <rect x="18" y="48" width="14" height="6" rx="2" fill="#3b82f6" />
        <rect x="32" y="48" width="14" height="6" rx="2" fill="#ef4444" />
      </g>
    )}
    {/* Phares */}
    <rect x="13" y="8" width="10" height="4" rx="2" fill="#fef08a" />
    <rect x="41" y="8" width="10" height="4" rx="2" fill="#fef08a" />
    {/* Feux arrière */}
    <rect x="13" y="98" width="10" height="4" rx="2" fill="#ef4444" />
    <rect x="41" y="98" width="10" height="4" rx="2" fill="#ef4444" />
  </svg>
);

const CAR_COLORS = ['#ef4444', '#3b82f6', '#eab308', '#a855f7', '#06b6d4', '#f97316'];

export const ChickenPage: React.FC = () => {
  const { setBalance } = useAuthStore();
  const { pushToast } = useUIStore();

  const [wager, setWager] = useState(500);
  const [difficulty, setDifficulty] = useState<ChickenDifficulty>('MEDIUM');
  const [game, setGame] = useState<ChickenGameDTO | null>(null);
  const [busy, setBusy] = useState(false);

  const roadViewportRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    apiFetch<{ game: ChickenGameDTO | null }>('/api/games/chicken/active')
      .then((res) => {
        if (res.game) {
          setGame(res.game);
          setWager(res.game.wager);
          setDifficulty(res.game.difficulty);
        }
      })
      .catch(() => {});
  }, []);

  const isActive = game?.status === 'ACTIVE';
  const activeDifficulty = game?.difficulty ?? difficulty;
  const previewMultipliers = useMemo(
    () => game?.multipliers ?? getChickenMultipliers(activeDifficulty),
    [game?.multipliers, activeDifficulty]
  );
  const totalLanes = previewMultipliers.length;
  const currentLane = game?.currentLane ?? 0;

  // Auto-scroll fluide de la route pour garder le poulet centré
  useEffect(() => {
    const el = roadViewportRef.current;
    if (!el) return;
    const chickenX = 110 + currentLane * LANE_WIDTH;
    const targetScroll = Math.max(0, chickenX - el.clientWidth * 0.38);
    el.scrollTo({ left: targetScroll, behavior: 'smooth' });
  }, [currentLane, game?.betId]);

  const handleStart = async () => {
    if (busy || isActive) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ game: ChickenGameDTO }>('/api/games/chicken/start', {
        method: 'POST',
        body: JSON.stringify({ wager, difficulty }),
      });
      setGame(res.game);
      if (res.game.newBalance !== undefined) setBalance(res.game.newBalance);
      sound.click();
    } catch (err: unknown) {
      pushToast(err instanceof Error ? err.message : 'Erreur Chicken', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleStep = useCallback(async () => {
    if (!isActive || busy) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ game: ChickenGameDTO }>('/api/games/chicken/step', {
        method: 'POST',
      });
      setGame(res.game);
      if (res.game.newBalance !== undefined) setBalance(res.game.newBalance);

      if (res.game.status === 'LOST') {
        sound.bust();
      } else if (res.game.status === 'WON') {
        sound.legendaryDrop();
        confetti({ particleCount: 95, spread: 80, origin: { y: 0.55 } });
        pushToast(
          `TRAVERSÉE COMPLÈTE ! +${formatCredits(res.game.currentPayout)} $ (${res.game.currentMultiplier.toFixed(
            2
          )}×) !`,
          'success'
        );
      } else {
        sound.diamond(res.game.currentLane);
      }
    } catch (err: unknown) {
      pushToast(err instanceof Error ? err.message : 'Erreur saut', 'error');
    } finally {
      setBusy(false);
    }
  }, [isActive, busy, setBalance, pushToast]);

  const handleCashout = async () => {
    if (!isActive || busy || currentLane <= 0) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ game: ChickenGameDTO }>('/api/games/chicken/cashout', {
        method: 'POST',
      });
      setGame(res.game);
      if (res.game.newBalance !== undefined) setBalance(res.game.newBalance);
      sound.win();
      pushToast(
        `Cashout Voie ${res.game.currentLane} : +${formatCredits(res.game.currentPayout)} $ !`,
        'success'
      );
    } catch (err: unknown) {
      pushToast(err instanceof Error ? err.message : 'Cashout impossible', 'error');
    } finally {
      setBusy(false);
    }
  };

  // Raccourci clavier Espace pour traverser rapidement
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && isActive && !busy) {
        if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
        e.preventDefault();
        void handleStep();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isActive, busy, handleStep]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Panneau de Contrôle Gauche */}
      <div className="lg:col-span-4 gaming-panel border border-[#253b4d] rounded-2xl p-5 space-y-5 h-fit">
        <WagerInput wagerCents={wager} onChange={setWager} disabled={isActive} />

        <div>
          <label className="block text-xs font-semibold text-[#b1bad3] mb-1.5">
            Difficulté de la Route
          </label>
          <div className="grid grid-cols-2 gap-2">
            {(Object.keys(CHICKEN_CONFIG) as ChickenDifficulty[]).map((diff) => {
              const cfg = CHICKEN_CONFIG[diff];
              const selected = activeDifficulty === diff;
              return (
                <button
                  key={diff}
                  type="button"
                  disabled={isActive}
                  onClick={() => setDifficulty(diff)}
                  className={`p-2.5 rounded-xl border text-left transition ${
                    selected
                      ? 'bg-[#00e701]/15 border-[#00e701] text-white'
                      : 'bg-[#0c1722] border-[#253b4d] text-[#b1bad3] hover:text-white'
                  } disabled:opacity-50`}
                >
                  <div className="text-xs font-black">{cfg.label}</div>
                  <div className="text-[10px] opacity-80">
                    {cfg.lanes} voies · {Math.round(cfg.crashProb * 100)}% risque
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {isActive && (
          <div className="bg-[#0c1722] border border-[#253b4d] rounded-xl p-3.5 space-y-2 text-xs">
            <div className="flex justify-between">
              <span className="text-[#b1bad3]">Voie actuelle</span>
              <span className="font-mono font-bold text-white">
                {currentLane} / {totalLanes}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#b1bad3]">Multiplicateur actuel</span>
              <span className="font-mono font-bold text-white">
                {game.currentMultiplier.toFixed(2)}×
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#b1bad3]">Prochaine voie</span>
              <span className="font-mono font-bold text-[#00e701]">
                {game.nextMultiplier.toFixed(2)}×
              </span>
            </div>
          </div>
        )}

        {isActive ? (
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => void handleStep()}
              disabled={busy}
              className="w-full py-4 rounded-xl btn-3d-green text-[#071824] font-black text-base flex items-center justify-center gap-2 transition disabled:opacity-45"
            >
              <Footprints className="w-5 h-5" />
              <span>Traverser (+1 voie)</span>
            </button>

            <button
              type="button"
              onClick={() => void handleCashout()}
              disabled={busy || currentLane <= 0}
              className="w-full py-3.5 rounded-xl bg-amber-400 hover:bg-amber-300 border-b-[3px] border-amber-600 text-[#071824] font-black text-sm transition disabled:opacity-35"
            >
              Encaisser {formatCredits(game.currentPayout)} $ ({game.currentMultiplier.toFixed(2)}×)
            </button>

            <div className="text-[11px] text-center text-[#7f93a4]">
              Astuce : appuyez sur <kbd className="px-1.5 py-0.5 rounded bg-[#0c1722] text-white">Espace</kbd> pour avancer vite !
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void handleStart()}
            disabled={busy}
            className="w-full py-4 rounded-xl btn-3d-green text-[#071824] font-black text-base transition disabled:opacity-50"
          >
            Démarrer la Traversée
          </button>
        )}
      </div>

      {/* Autoroute Interactive Chicken Crossroad Droite */}
      <div className="lg:col-span-8 gaming-panel border border-[#253b4d] rounded-2xl p-4 sm:p-5 flex flex-col justify-between space-y-4 overflow-hidden">
        <div className="flex items-center justify-between text-xs">
          <div className="flex items-center gap-2 font-black text-white">
            <ShieldAlert className="w-4 h-4 text-amber-400" />
            <span>Chicken Crossroad · {CHICKEN_CONFIG[activeDifficulty].label}</span>
          </div>
          <span className="font-mono text-[#00e701] font-bold">
            Max : {previewMultipliers[previewMultipliers.length - 1]?.toLocaleString('fr-FR')}×
          </span>
        </div>

        {/* Viewport Route à Défilement Horizontal */}
        <div
          ref={roadViewportRef}
          className="relative overflow-x-auto rounded-xl border-2 border-[#253b4d] bg-[#161c24] select-none"
        >
          <div
            className="relative flex items-stretch h-[360px]"
            style={{ width: `${130 + totalLanes * LANE_WIDTH + 130}px` }}
          >
            {/* Trottoir de Départ (Voie 0) */}
            <div className="w-[130px] shrink-0 bg-[#2b3642] border-r-4 border-amber-400/70 flex flex-col items-center justify-between py-6 relative">
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-300 bg-[#0c1722]/70 px-2.5 py-1 rounded">
                DÉPART
              </span>

              {currentLane === 0 && (
                <motion.div
                  layoutId="chicken-avatar"
                  animate={game?.status === 'LOST' ? { scale: 0.9 } : { y: [0, -6, 0] }}
                  transition={{ repeat: game?.status === 'LOST' ? 0 : Infinity, duration: 1.4 }}
                  className="z-20"
                >
                  <ChickenSvg />
                </motion.div>
              )}

              <Flag className="w-5 h-5 text-[#00e701]" />
            </div>

            {/* Voies d'Asphalte 1..totalLanes */}
            {previewMultipliers.map((mult, idx) => {
              const laneNum = idx + 1;
              const isCleared = currentLane >= laneNum && game?.status !== 'LOST';
              const isCurrentChicken =
                (game?.status !== 'LOST' && currentLane === laneNum) ||
                (game?.status === 'LOST' && game.hitLane === laneNum);
              const isNextTarget = isActive && currentLane + 1 === laneNum;
              const isHitLane = game?.status === 'LOST' && game.hitLane === laneNum;
              const isRevealedTrap =
                game && game.status !== 'ACTIVE' && game.crashLanes?.includes(laneNum);

              const carColor = CAR_COLORS[idx % CAR_COLORS.length];
              const goingDown = idx % 2 === 0;

              return (
                <div
                  key={laneNum}
                  onClick={() => {
                    if (isNextTarget && !busy) void handleStep();
                  }}
                  style={{ width: `${LANE_WIDTH}px` }}
                  className={`shrink-0 relative border-r-2 border-dashed border-white/20 flex flex-col items-center justify-center transition ${
                    isNextTarget ? 'bg-[#1e2936] cursor-pointer hover:bg-[#243242]' : 'bg-[#161c24]'
                  } ${isHitLane ? 'bg-red-950/60' : ''}`}
                >
                  {/* Plaque d'égout / Multiplicateur au milieu de la voie */}
                  <div
                    className={`z-10 px-2.5 py-2 rounded-full border-2 font-mono text-xs font-black tabular-nums transition ${
                      isHitLane
                        ? 'bg-red-600 border-red-300 text-white'
                        : isCleared
                        ? 'bg-[#00e701] border-emerald-200 text-[#071824] shadow-[0_0_16px_rgba(0,231,1,0.45)]'
                        : isNextTarget
                        ? 'bg-amber-400/20 border-amber-400 text-amber-300 animate-pulse'
                        : isRevealedTrap
                        ? 'bg-red-950 border-red-500/70 text-red-300'
                        : 'bg-[#0f1722] border-slate-600 text-slate-300'
                    }`}
                  >
                    {mult >= 1000 ? `${Math.round(mult)}×` : `${mult.toFixed(2)}×`}
                  </div>

                  {/* Barrière de sécurité sur les voies déjà franchies */}
                  {isCleared && currentLane > laneNum && (
                    <div className="absolute top-5 px-2 py-1 rounded bg-red-600 border border-white/70 text-[9px] font-black text-white shadow">
                      STOP
                    </div>
                  )}

                  {/* Trafic ambiant animé sur les voies non franchies (ou voiture choc sur HitLane) */}
                  {isHitLane ? (
                    <motion.div
                      initial={{ y: -180 }}
                      animate={{ y: 0 }}
                      transition={{ duration: 0.22, ease: 'easeOut' }}
                      className="absolute z-30"
                    >
                      <CarSvg color="#ef4444" isPolice />
                    </motion.div>
                  ) : (
                    !isCleared &&
                    isRevealedTrap && (
                      <div className="absolute top-6 opacity-75">
                        <CarSvg color={carColor} />
                      </div>
                    )
                  )}

                  {isActive && laneNum > currentLane && (
                    <motion.div
                      animate={{
                        y: goingDown ? [-195, 220] : [220, -195],
                      }}
                      transition={{
                        repeat: Infinity,
                        duration: 2.2 + (idx % 4) * 0.45,
                        delay: (idx % 5) * 0.35,
                        ease: 'linear',
                      }}
                      className="pointer-events-none absolute opacity-35"
                    >
                      <CarSvg color={carColor} isPolice={idx % 7 === 0} />
                    </motion.div>
                  )}

                  {/* Poulet sur cette voie */}
                  {isCurrentChicken && (
                    <motion.div
                      layoutId="chicken-avatar"
                      initial={{ scale: 0.85, y: -12 }}
                      animate={{ scale: 1, y: 0 }}
                      transition={{ type: 'spring', stiffness: 320, damping: 20 }}
                      className="z-20 mt-2"
                    >
                      <ChickenSvg dead={isHitLane} />
                    </motion.div>
                  )}
                </div>
              );
            })}

            {/* Trottoir d'Arrivée (Jackpot) */}
            <div className="w-[130px] shrink-0 bg-gradient-to-b from-amber-500/20 to-emerald-500/20 border-l-4 border-[#00e701] flex flex-col items-center justify-center gap-2">
              <Trophy className="w-10 h-10 text-amber-400" />
              <span className="text-xs font-black text-[#00e701] uppercase">Arrivée</span>
            </div>
          </div>
        </div>

        {/* Bannière de fin de manche */}
        {game && game.status !== 'ACTIVE' && (
          <div
            className={`rounded-xl px-4 py-3 border text-xs font-extrabold flex items-center justify-between ${
              game.status === 'WON'
                ? 'bg-[#00e701]/15 border-[#00e701] text-[#00e701]'
                : 'bg-red-500/15 border-red-500/50 text-red-300'
            }`}
          >
            <span>
              {game.status === 'WON'
                ? `Bravo ! Traversée validée à ${game.currentMultiplier.toFixed(2)}×`
                : `Collision sur la voie #${game.hitLane} ! Les voitures rouges montrent les voies piégées.`}
            </span>
            {game.status === 'WON' && (
              <span className="font-mono text-sm">+{formatCredits(game.currentPayout)} $</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
