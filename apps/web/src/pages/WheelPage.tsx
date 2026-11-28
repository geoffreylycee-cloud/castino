import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  formatCredits,
  getWheelMultipliers,
  getWheelSegmentColor,
  type WheelRisk,
  type WheelSegmentsCount,
  type WheelSpinResponse,
} from '@castino/shared';
import { WagerInput } from '../components/common/WagerInput';
import { apiFetch } from '../lib/api';
import { sound } from '../lib/sound';
import { useAuthStore } from '../stores/useAuthStore';
import { useUIStore } from '../stores/useUIStore';

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeAnnularSector(
  cx: number,
  cy: number,
  rInner: number,
  rOuter: number,
  startAngle: number,
  endAngle: number
) {
  const p1 = polarToCartesian(cx, cy, rOuter, endAngle);
  const p2 = polarToCartesian(cx, cy, rOuter, startAngle);
  const p3 = polarToCartesian(cx, cy, rInner, startAngle);
  const p4 = polarToCartesian(cx, cy, rInner, endAngle);
  const largeArc = endAngle - startAngle <= 180 ? '0' : '1';
  return [
    'M', p1.x, p1.y,
    'A', rOuter, rOuter, 0, largeArc, 0, p2.x, p2.y,
    'L', p3.x, p3.y,
    'A', rInner, rInner, 0, largeArc, 1, p4.x, p4.y,
    'Z',
  ].join(' ');
}

export const WheelPage: React.FC = () => {
  const { setBalance } = useAuthStore();
  const { pushToast } = useUIStore();

  const [wager, setWager] = useState(200);
  const [risk, setRisk] = useState<WheelRisk>('MEDIUM');
  const [segments, setSegments] = useState<WheelSegmentsCount>(20);
  const [spinning, setSpinning] = useState(false);
  const [wheelAngle, setWheelAngle] = useState(0);
  const [lastResult, setLastResult] = useState<WheelSpinResponse | null>(null);
  const [history, setHistory] = useState<{ id: string; mult: number }[]>([]);

  const multipliers = useMemo(() => getWheelMultipliers(segments, risk), [segments, risk]);
  const uniqueMults = useMemo(
    () => Array.from(new Set(multipliers)).sort((a, b) => a - b),
    [multipliers]
  );

  const segDeg = 360 / segments;

  const handleSpin = async () => {
    if (spinning) return;
    setSpinning(true);
    try {
      const res = await apiFetch<WheelSpinResponse>('/api/games/wheel/spin', {
        method: 'POST',
        body: JSON.stringify({ wager, risk, segments }),
      });

      const segmentCenterDeg = res.segmentIndex * segDeg + segDeg / 2;
      const targetMod = (360 - segmentCenterDeg) % 360;
      const currentBase = Math.ceil(wheelAngle / 360) * 360;
      const nextAngle = currentBase + 1440 + targetMod;

      setWheelAngle(nextAngle);
      [120, 260, 440, 680, 960, 1320, 1740, 2240, 2820].forEach((ms) =>
        setTimeout(() => sound.tick(), ms)
      );

      setTimeout(() => {
        setSpinning(false);
        setLastResult(res);
        setBalance(res.newBalance);
        setHistory((prev) => [{ id: res.betId, mult: res.multiplier }, ...prev].slice(0, 10));
        if (res.multiplier >= 1) {
          sound.win();
          if (res.multiplier >= 3) {
            pushToast(
              `Wheel ${res.multiplier}× ! +${formatCredits(res.payout)} $`,
              'success'
            );
          }
        } else {
          sound.bust();
        }
      }, 3300);
    } catch (err: unknown) {
      setSpinning(false);
      pushToast(err instanceof Error ? err.message : 'Erreur Wheel', 'error');
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Contrôles Gauche */}
      <div className="lg:col-span-4 gaming-panel border border-[#253b4d] rounded-2xl p-5 space-y-5 h-fit">
        <WagerInput wagerCents={wager} onChange={setWager} disabled={spinning} />

        <div>
          <label className="block text-xs font-semibold text-[#b1bad3] mb-1.5">Risque</label>
          <div className="grid grid-cols-3 gap-2">
            {(['LOW', 'MEDIUM', 'HIGH'] as const).map((r) => (
              <button
                key={r}
                disabled={spinning}
                onClick={() => setRisk(r)}
                className={`py-2 rounded-lg text-xs font-extrabold border transition ${
                  risk === r
                    ? 'bg-[#00e701]/20 border-[#00e701] text-[#00e701]'
                    : 'bg-[#0c1722] border-[#253b4d] text-[#b1bad3] hover:text-white'
                }`}
              >
                {r === 'LOW' ? 'Faible' : r === 'MEDIUM' ? 'Moyen' : 'Élevé'}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-[#b1bad3] mb-1.5">Segments</label>
          <div className="grid grid-cols-4 gap-2">
            {([10, 20, 30, 50] as const).map((s) => (
              <button
                key={s}
                disabled={spinning}
                onClick={() => setSegments(s)}
                className={`py-2 rounded-lg font-mono text-xs font-extrabold border transition ${
                  segments === s
                    ? 'bg-[#00e701]/20 border-[#00e701] text-[#00e701]'
                    : 'bg-[#0c1722] border-[#253b4d] text-[#b1bad3] hover:text-white'
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        </div>

        <button
          onClick={() => void handleSpin()}
          disabled={spinning}
          className="w-full py-4 rounded-xl btn-3d-green text-[#071824] font-black text-base transition disabled:opacity-45"
        >
          {spinning ? 'La roue tourne...' : 'Lancer la Roue'}
        </button>
      </div>

      {/* Roue de la Fortune Droite */}
      <div className="lg:col-span-8 gaming-panel border border-[#253b4d] rounded-2xl p-6 flex flex-col justify-between min-h-[470px]">
        <div className="flex items-center justify-end gap-1.5 overflow-x-auto min-h-[28px]">
          {history.map((h) => (
            <span
              key={h.id}
              style={{ borderColor: getWheelSegmentColor(h.mult) }}
              className="px-2.5 py-1 rounded-full bg-[#0c1722] border font-mono text-xs font-black text-white shrink-0"
            >
              {h.mult}×
            </span>
          ))}
        </div>

        <div className="relative flex items-center justify-center my-4">
          {/* Pointeur supérieur fixe */}
          <div className="absolute -top-2 z-20 flex flex-col items-center">
            <div className="w-0 h-0 border-l-[10px] border-r-[10px] border-t-[18px] border-l-transparent border-r-transparent border-t-amber-400 drop-shadow-[0_4px_10px_rgba(234,179,8,0.65)]" />
          </div>

          <div className="relative w-72 h-72 sm:w-80 sm:h-80">
            <motion.svg
              viewBox="0 0 300 300"
              className="w-full h-full drop-shadow-[0_14px_35px_rgba(0,0,0,0.65)]"
              animate={{ rotate: wheelAngle }}
              transition={{ duration: 3.25, ease: [0.1, 0.88, 0.14, 1] }}
            >
              <circle cx="150" cy="150" r="144" fill="#0c1722" stroke="#294050" strokeWidth="4" />
              {multipliers.map((mult, idx) => {
                const start = idx * segDeg;
                const end = start + segDeg - 0.8;
                return (
                  <path
                    key={idx}
                    d={describeAnnularSector(150, 150, 102, 138, start, end)}
                    fill={getWheelSegmentColor(mult)}
                  />
                );
              })}
              <circle cx="150" cy="150" r="98" fill="#101e29" stroke="#253b4d" strokeWidth="3" />
            </motion.svg>

            {/* Résultat au centre de la roue */}
            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
              <div
                className="font-mono text-4xl font-black tabular-nums"
                style={{
                  color: lastResult ? getWheelSegmentColor(lastResult.multiplier) : '#ffffff',
                }}
              >
                {lastResult ? `${lastResult.multiplier}×` : 'WHEEL'}
              </div>
              {lastResult && !spinning && (
                <div className="text-xs font-mono font-bold text-[#b1bad3] mt-1">
                  {lastResult.payout > 0 ? `+${formatCredits(lastResult.payout)} $` : '0,00 $'}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Légende des multiplicateurs disponibles */}
        <div className="grid grid-flow-col auto-cols-fr gap-2 pt-2">
          {uniqueMults.map((m) => (
            <div
              key={m}
              style={{ borderBottomColor: getWheelSegmentColor(m) }}
              className="bg-[#0c1722] border border-[#253b4d] border-b-4 rounded-xl py-2 text-center font-mono text-xs font-black text-white"
            >
              {m}×
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
