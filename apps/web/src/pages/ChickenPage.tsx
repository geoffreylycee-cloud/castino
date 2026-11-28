import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import confetti from 'canvas-confetti';
import { Check, Flag, Footprints, ShieldAlert, Sparkles, Trophy } from 'lucide-react';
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

const LANE_WIDTH = 122;

const CAR_SPRITES = [
  { src: '/images/chicken/car-sport.png', name: 'Supercar', isPolice: false },
  { src: '/images/chicken/car-taxi.png', name: 'Taxi', isPolice: false },
  { src: '/images/chicken/car-police.png', name: 'Police', isPolice: true },
] as const;

const PRELOAD_IMAGES = [
  '/images/chicken/chicken-alive.png',
  '/images/chicken/chicken-hit.png',
  '/images/chicken/car-sport.png',
  '/images/chicken/car-taxi.png',
  '/images/chicken/car-police.png',
  '/images/chicken/asphalt.jpg',
];

const VehicleSprite: React.FC<{
  src: string;
  goingUp?: boolean;
  isPolice?: boolean;
  showBeams?: boolean;
}> = ({ src, goingUp = false, isPolice = false, showBeams = true }) => (
  <div
    className={`relative flex flex-col items-center justify-center ${goingUp ? 'rotate-180' : ''}`}
  >
    {/* Feux arrière rouges (en haut car la voiture pointe vers le bas) */}
    {showBeams && (
      <div className="pointer-events-none absolute -top-3 flex gap-7 opacity-80">
        <div className="w-3 h-4 rounded-full bg-red-500 blur-[5px]" />
        <div className="w-3 h-4 rounded-full bg-red-500 blur-[5px]" />
      </div>
    )}

    {/* Gyrophare Police */}
    {isPolice && (
      <div className="pointer-events-none absolute top-[40%] -translate-y-1/2 flex gap-2 z-20">
        <div className="w-5 h-5 rounded-full bg-red-500/75 blur-[7px] animate-pulse" />
        <div className="w-5 h-5 rounded-full bg-blue-500/75 blur-[7px] animate-pulse" />
      </div>
    )}

    {/* Sprite voiture HD détouré */}
    <img
      src={src}
      alt="Voiture"
      draggable={false}
      className="relative z-10 w-[68px] h-auto max-h-[132px] object-contain drop-shadow-[0_14px_18px_rgba(0,0,0,0.85)]"
    />

    {/* Faisceaux de phares avant (pointent vers le bas) */}
    {showBeams && (
      <div className="pointer-events-none absolute -bottom-14 flex gap-3 opacity-85">
        <div
          className="w-7 h-16 bg-gradient-to-b from-amber-100/65 via-amber-200/20 to-transparent blur-[2px]"
          style={{ clipPath: 'polygon(30% 0%, 70% 0%, 100% 100%, 0% 100%)' }}
        />
        <div
          className="w-7 h-16 bg-gradient-to-b from-amber-100/65 via-amber-200/20 to-transparent blur-[2px]"
          style={{ clipPath: 'polygon(30% 0%, 70% 0%, 100% 100%, 0% 100%)' }}
        />
      </div>
    )}
  </div>
);

const ChickenSprite: React.FC<{ dead?: boolean }> = ({ dead }) => (
  <div className="relative flex flex-col items-center justify-center">
    {/* Ombre réaliste au sol */}
    <div
      className={`absolute -bottom-1.5 w-14 h-4 rounded-full blur-[4px] ${
        dead ? 'bg-red-950/80 scale-110' : 'bg-black/70'
      }`}
    />
    <img
      src={dead ? '/images/chicken/chicken-hit.png' : '/images/chicken/chicken-alive.png'}
      alt={dead ? 'Poulet sonné' : 'Poulet'}
      draggable={false}
      className={`relative z-10 object-contain select-none ${
        dead
          ? 'w-[84px] h-[84px] drop-shadow-[0_10px_18px_rgba(239,68,68,0.65)]'
          : 'w-[76px] h-[76px] drop-shadow-[0_10px_16px_rgba(0,0,0,0.8)]'
      }`}
    />
  </div>
);

const RoadBarrier: React.FC = () => (
  <div className="flex flex-col items-center">
    <div
      className="w-[82px] h-5 rounded-md border-2 border-slate-900 shadow-[0_6px_12px_rgba(0,0,0,0.7)] flex items-center justify-center overflow-hidden"
      style={{
        backgroundImage:
          'repeating-linear-gradient(-45deg, #dc2626 0px, #dc2626 10px, #f8fafc 10px, #f8fafc 20px)',
      }}
    >
      <span className="px-1.5 py-0.5 rounded bg-slate-950/90 text-[8px] font-black tracking-widest text-white">
        SAFE
      </span>
    </div>
    <div className="flex justify-between w-14">
      <div className="w-1.5 h-2.5 bg-slate-300 border border-slate-800 rounded-b" />
      <div className="w-1.5 h-2.5 bg-slate-300 border border-slate-800 rounded-b" />
    </div>
  </div>
);

export const ChickenPage: React.FC = () => {
  const { setBalance } = useAuthStore();
  const { pushToast } = useUIStore();

  const [wager, setWager] = useState(500);
  const [difficulty, setDifficulty] = useState<ChickenDifficulty>('MEDIUM');
  const [game, setGame] = useState<ChickenGameDTO | null>(null);
  const [busy, setBusy] = useState(false);

  const roadViewportRef = useRef<HTMLDivElement | null>(null);

  // Préchargement des sprites HD pour zéro latence visuelle lors d'un impact
  useEffect(() => {
    PRELOAD_IMAGES.forEach((src) => {
      const img = new Image();
      img.src = src;
    });
  }, []);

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

  // Auto-scroll fluide de l'autoroute pour garder le poulet centré
  useEffect(() => {
    const el = roadViewportRef.current;
    if (!el) return;
    const chickenX = 140 + currentLane * LANE_WIDTH;
    const targetScroll = Math.max(0, chickenX - el.clientWidth * 0.36);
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
                      ? 'bg-[#00e701]/15 border-[#00e701] text-white shadow-[0_0_15px_rgba(0,231,1,0.18)]'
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
              Astuce : cliquez la voie suivante ou appuyez sur{' '}
              <kbd className="px-1.5 py-0.5 rounded bg-[#0c1722] text-white border border-[#253b4d]">
                Espace
              </kbd>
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

      {/* Autoroute HD Chicken Crossroad Droite */}
      <div className="lg:col-span-8 gaming-panel border border-[#253b4d] rounded-2xl p-4 sm:p-5 flex flex-col justify-between space-y-4 overflow-hidden">
        <div className="flex items-center justify-between text-xs">
          <div className="flex items-center gap-2 font-black text-white">
            <ShieldAlert className="w-4 h-4 text-amber-400" />
            <span>Chicken Crossroad · {CHICKEN_CONFIG[activeDifficulty].label}</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded-md bg-[#0c1722] border border-[#253b4d] font-mono text-[#00e701] font-bold">
              Max : {previewMultipliers[previewMultipliers.length - 1]?.toLocaleString('fr-FR')}×
            </span>
          </div>
        </div>

        {/* Viewport Autoroute Nocturne Photoréaliste */}
        <div
          ref={roadViewportRef}
          className="relative overflow-x-auto rounded-2xl border-2 border-[#2a3f52] bg-[#0d1117] shadow-[inset_0_0_40px_rgba(0,0,0,0.85)] select-none"
        >
          <div
            className="relative flex items-stretch h-[420px]"
            style={{ width: `${148 + totalLanes * LANE_WIDTH + 148}px` }}
          >
            {/* Vignette nocturne haut et bas (les voitures sortent et disparaissent dans la nuit) */}
            <div className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-black/75 to-transparent z-30" />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/75 to-transparent z-30" />

            {/* Trottoir de Départ (Voie 0) */}
            <div
              className="w-[148px] shrink-0 relative flex flex-col items-center justify-between py-6 border-r-[6px] border-amber-400"
              style={{
                background:
                  'radial-gradient(circle at 30% 30%, #334155 0%, #1e293b 55%, #0f172a 100%)',
              }}
            >
              {/* Bordure de trottoir zébrée */}
              <div
                className="absolute right-0 inset-y-0 w-2 opacity-90"
                style={{
                  backgroundImage:
                    'repeating-linear-gradient(180deg, #facc15 0px, #facc15 16px, #0f172a 16px, #0f172a 32px)',
                }}
              />

              <span className="z-30 text-[10px] font-black uppercase tracking-widest text-amber-300 bg-slate-950/85 border border-amber-400/40 px-3 py-1 rounded-full shadow">
                DÉPART
              </span>

              {currentLane === 0 && (
                <motion.div
                  layoutId="chicken-avatar"
                  animate={game?.status === 'LOST' ? { scale: 0.9 } : { y: [0, -7, 0] }}
                  transition={{ repeat: game?.status === 'LOST' ? 0 : Infinity, duration: 1.35 }}
                  className="z-20"
                >
                  <ChickenSprite />
                </motion.div>
              )}

              <div className="z-30 flex items-center gap-1.5 text-[10px] font-bold text-emerald-400 bg-slate-950/75 px-2.5 py-1 rounded-full border border-emerald-500/30">
                <Flag className="w-3.5 h-3.5" />
                <span>ZONE SÛRE</span>
              </div>
            </div>

            {/* Voies d'Asphalte Photoréalistes 1..totalLanes */}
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

              const carModel = CAR_SPRITES[idx % CAR_SPRITES.length];
              const goingUp = idx % 2 === 1;

              return (
                <div
                  key={laneNum}
                  onClick={() => {
                    if (isNextTarget && !busy) void handleStep();
                  }}
                  style={{
                    width: `${LANE_WIDTH}px`,
                    backgroundImage: `url('/images/chicken/asphalt.jpg')`,
                    backgroundSize: 'cover',
                    backgroundPosition: 'center',
                  }}
                  className={`shrink-0 relative border-r-2 border-dashed border-white/25 flex flex-col items-center justify-center overflow-hidden transition ${
                    isNextTarget ? 'cursor-pointer group' : ''
                  }`}
                >
                  {/* Overlay dynamique selon l'état de la voie */}
                  <div
                    className={`pointer-events-none absolute inset-0 transition ${
                      isHitLane
                        ? 'bg-red-600/35'
                        : isCleared
                        ? 'bg-emerald-500/10'
                        : isNextTarget
                        ? 'bg-amber-400/10 group-hover:bg-amber-400/20'
                        : isRevealedTrap
                        ? 'bg-red-950/45'
                        : 'bg-black/20'
                    }`}
                  />

                  {/* Numéro de voie discret peint sur le bitume */}
                  <span className="pointer-events-none absolute bottom-4 text-[10px] font-mono font-black text-white/30 tracking-widest z-10">
                    VOIE {laneNum}
                  </span>

                  {/* Barrière de sécurité routière sur les voies déjà franchies */}
                  {isCleared && (
                    <motion.div
                      initial={{ y: -30, opacity: 0 }}
                      animate={{ y: 0, opacity: 1 }}
                      transition={{ type: 'spring', stiffness: 320, damping: 22 }}
                      className="absolute top-6 z-20"
                    >
                      <RoadBarrier />
                    </motion.div>
                  )}

                  {/* Plaque d'égout métallique / Médaillon Multiplicateur */}
                  <div
                    className={`relative z-10 w-[76px] h-[76px] rounded-full flex flex-col items-center justify-center border-[3px] font-mono transition shadow-[0_8px_20px_rgba(0,0,0,0.75)] ${
                      isHitLane
                        ? 'bg-gradient-to-b from-red-500 to-red-800 border-red-200 text-white scale-95'
                        : isCleared
                        ? 'bg-gradient-to-b from-[#00ff2a] to-[#00b801] border-emerald-100 text-[#051a0a] shadow-[0_0_24px_rgba(0,231,1,0.55)]'
                        : isNextTarget
                        ? 'bg-gradient-to-b from-amber-300/30 to-amber-500/20 border-amber-400 text-amber-200 shadow-[0_0_22px_rgba(251,191,36,0.45)] ring-4 ring-amber-400/20 group-hover:scale-105'
                        : isRevealedTrap
                        ? 'bg-gradient-to-b from-red-950 to-black border-red-500/80 text-red-300'
                        : 'bg-gradient-to-b from-slate-700/90 to-slate-900/95 border-slate-500/70 text-slate-200'
                    }`}
                  >
                    {/* Rainures de plaque d'égout en fond */}
                    <div className="pointer-events-none absolute inset-1.5 rounded-full border border-dashed border-current opacity-30" />
                    <span className="text-xs font-black tabular-nums leading-none">
                      {mult >= 1000 ? `${Math.round(mult)}×` : `${mult.toFixed(2)}×`}
                    </span>
                    {isCleared && <Check className="w-3.5 h-3.5 mt-0.5 stroke-[3]" />}
                    {isNextTarget && (
                      <span className="text-[8px] font-sans font-black uppercase tracking-wider text-amber-300 mt-0.5 animate-pulse">
                        SAUTER
                      </span>
                    )}
                  </div>

                  {/* Voiture Choc sur la voie fatale */}
                  {isHitLane ? (
                    <motion.div
                      initial={{ y: -260 }}
                      animate={{ y: -22 }}
                      transition={{ duration: 0.18, ease: 'easeOut' }}
                      className="absolute z-30 pointer-events-none"
                    >
                      <VehicleSprite src="/images/chicken/car-police.png" isPolice showBeams />
                    </motion.div>
                  ) : (
                    !isCleared &&
                    isRevealedTrap && (
                      <div className="absolute top-8 z-20 opacity-90 pointer-events-none">
                        <VehicleSprite
                          src={carModel.src}
                          isPolice={carModel.isPolice}
                          showBeams={false}
                        />
                      </div>
                    )
                  )}

                  {/* Trafic HD ambiant animé sur les voies non franchies */}
                  {isActive && laneNum > currentLane && (
                    <motion.div
                      animate={{
                        y: goingUp ? [260, -280] : [-280, 260],
                      }}
                      transition={{
                        repeat: Infinity,
                        duration: 1.9 + (idx % 4) * 0.42,
                        delay: (idx % 5) * 0.32,
                        ease: 'linear',
                      }}
                      className="pointer-events-none absolute z-20 opacity-85"
                    >
                      <VehicleSprite
                        src={carModel.src}
                        goingUp={goingUp}
                        isPolice={carModel.isPolice}
                        showBeams
                      />
                    </motion.div>
                  )}

                  {/* Poulet 3D sur cette voie */}
                  {isCurrentChicken && (
                    <motion.div
                      layoutId="chicken-avatar"
                      initial={{ scale: 0.8, y: -18 }}
                      animate={
                        isHitLane
                          ? { scale: [1.15, 0.95, 1], rotate: [-12, 10, -4, 0] }
                          : { scale: 1, y: 0 }
                      }
                      transition={{ type: 'spring', stiffness: 340, damping: 20 }}
                      className="absolute z-30"
                    >
                      <ChickenSprite dead={isHitLane} />
                    </motion.div>
                  )}
                </div>
              );
            })}

            {/* Trottoir d'Arrivée (Jackpot Damier) */}
            <div
              className="w-[148px] shrink-0 relative flex flex-col items-center justify-center gap-2.5 border-l-[6px] border-[#00e701]"
              style={{
                background:
                  'radial-gradient(circle at 50% 50%, rgba(16,185,129,0.28) 0%, #0f172a 75%)',
              }}
            >
              {/* Damier d'arrivée */}
              <div
                className="absolute left-0 inset-y-0 w-3 opacity-85"
                style={{
                  backgroundImage:
                    'repeating-conic-gradient(#ffffff 0% 25%, #0f172a 0% 50%)',
                  backgroundSize: '12px 12px',
                }}
              />
              <div className="w-14 h-14 rounded-2xl bg-amber-400/15 border border-amber-400/50 flex items-center justify-center shadow-[0_0_25px_rgba(251,191,36,0.3)]">
                <Trophy className="w-8 h-8 text-amber-400" />
              </div>
              <span className="text-xs font-black text-[#00e701] uppercase tracking-widest flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5" />
                JACKPOT
              </span>
              <span className="font-mono text-xs font-bold text-amber-300">
                {previewMultipliers[previewMultipliers.length - 1]?.toLocaleString('fr-FR')}×
              </span>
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
                : `Collision sur la voie #${game.hitLane} ! Les voitures stationnées révèlent les voies piégées.`}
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
