'use client';

import { useEffect, useRef, useState } from 'react';
import { animate, motion, useReducedMotion } from 'framer-motion';
import MarkdownRenderer from '@/components/shared/MarkdownRenderer';

/* ───────────────────────── Timer ring ───────────────────────── */

/** Small countdown badge: a ring that empties as time runs out, colour by urgency. */
export function TimerRing({ timeLeft, total, label }: { timeLeft: number; total: number; label: string }) {
  const r = 15;
  const c = 2 * Math.PI * r;
  const frac = total > 0 ? Math.max(0, Math.min(1, timeLeft / total)) : 0;
  const tone = timeLeft < 60
    ? { ring: 'stroke-red-500', text: 'text-red-700 dark:text-red-400', bg: 'bg-red-50 dark:bg-red-900/20 animate-pulse motion-reduce:animate-none' }
    : timeLeft < 300
      ? { ring: 'stroke-amber-500', text: 'text-amber-700 dark:text-amber-400', bg: 'bg-amber-50 dark:bg-amber-900/20' }
      : { ring: 'stroke-blue-500', text: 'text-blue-700 dark:text-blue-400', bg: 'bg-blue-50 dark:bg-blue-900/20' };
  const m = Math.floor(timeLeft / 60);
  const s = timeLeft % 60;
  return (
    <div className={`flex items-center gap-2 pl-1 pr-3 py-1 rounded-full ${tone.bg}`} title={label} aria-label={`${label}: ${m}:${String(s).padStart(2, '0')}`} role="timer">
      <svg width="36" height="36" viewBox="0 0 36 36" className="-rotate-90 shrink-0" aria-hidden="true">
        <circle cx="18" cy="18" r={r} fill="none" strokeWidth="3.5" className="stroke-gray-200 dark:stroke-gray-700" />
        <circle
          cx="18" cy="18" r={r} fill="none" strokeWidth="3.5" strokeLinecap="round"
          className={`${tone.ring} transition-[stroke-dashoffset] duration-1000 ease-linear motion-reduce:transition-none`}
          strokeDasharray={c}
          strokeDashoffset={c * (1 - frac)}
        />
      </svg>
      <span className={`font-mono font-bold text-sm tabular-nums ${tone.text}`}>
        {m}:{String(s).padStart(2, '0')}
      </span>
    </div>
  );
}

/* ───────────────────────── Score ring ───────────────────────── */

export type ScoreTier = 'top' | 'pass' | 'mid' | 'low';

/** ≥90 top · ≥ passing score (70 when the quiz has none) pass · ≥50 mid · else low. */
export function scoreTier(score: number, passMark: number | null): ScoreTier {
  if (score >= 90) return 'top';
  if (score >= (passMark ?? 70)) return 'pass';
  if (score >= 50) return 'mid';
  return 'low';
}

export const TIER_EMOJI: Record<ScoreTier, string> = { top: '🏆', pass: '🎉', mid: '💪', low: '📚' };

const TIER_RING: Record<ScoreTier, string> = {
  top: 'stroke-emerald-500',
  pass: 'stroke-green-500',
  mid: 'stroke-amber-500',
  low: 'stroke-red-500',
};
const TIER_TEXT: Record<ScoreTier, string> = {
  top: 'text-emerald-600 dark:text-emerald-400',
  pass: 'text-green-600 dark:text-green-400',
  mid: 'text-amber-600 dark:text-amber-400',
  low: 'text-red-600 dark:text-red-400',
};

/** Donut that fills 0 → score% with a counting number in the middle. */
export function ScoreRing({ score, tier, size = 176 }: { score: number; tier: ScoreTier; size?: number }) {
  const reduce = useReducedMotion();
  const stroke = 14;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const target = Math.max(0, Math.min(100, score));
  const [shown, setShown] = useState(reduce ? target : 0);

  useEffect(() => {
    if (reduce) { setShown(target); return; }
    const controls = animate(0, target, { duration: 1.2, ease: 'easeOut', onUpdate: (v) => setShown(v) });
    return () => controls.stop();
  }, [target, reduce]);

  const display = Number.isInteger(score) ? Math.round(shown) : Math.round(shown * 10) / 10;

  return (
    <div className="relative mx-auto" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-gray-100 dark:stroke-gray-700" />
        <circle
          cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} strokeLinecap="round"
          className={TIER_RING[tier]}
          strokeDasharray={c}
          strokeDashoffset={c * (1 - shown / 100)}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className={`text-4xl font-extrabold tabular-nums ${TIER_TEXT[tier]}`}>{display}%</span>
      </div>
    </div>
  );
}

/* ───────────────────────── Confetti ───────────────────────── */

const CONFETTI_COLORS = ['#22c55e', '#3b82f6', '#f59e0b', '#ef4444', '#a855f7', '#ec4899', '#14b8a6'];

/** One lightweight canvas confetti burst (~2.5 s). Renders nothing when the user prefers reduced motion. */
export function ConfettiBurst({ fire }: { fire: boolean }) {
  const reduce = useReducedMotion();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!fire || reduce) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.scale(dpr, dpr);

    const count = w < 640 ? 90 : 160;
    const parts = Array.from({ length: count }, () => {
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.6;
      const speed = 9 + Math.random() * 9;
      return {
        x: w / 2 + (Math.random() - 0.5) * 80,
        y: h * 0.45,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: 5 + Math.random() * 6,
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.3,
        color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
      };
    });

    const start = performance.now();
    const DURATION = 2600;
    let raf = 0;
    const tick = (now: number) => {
      const t = now - start;
      ctx.clearRect(0, 0, w, h);
      const fade = t > DURATION - 600 ? Math.max(0, (DURATION - t) / 600) : 1;
      for (const p of parts) {
        p.vy += 0.32; // gravity
        p.vx *= 0.985;
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vr;
        ctx.save();
        ctx.globalAlpha = fade;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
        ctx.restore();
      }
      if (t < DURATION) raf = requestAnimationFrame(tick);
      else ctx.clearRect(0, 0, w, h);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [fire, reduce]);

  if (!fire || reduce) return null;
  return <canvas ref={canvasRef} aria-hidden="true" className="pointer-events-none fixed inset-0 z-[90] w-screen h-screen" />;
}

/* ───────────────────────── Option content ───────────────────────── */

/** Markdown only when the option text looks like it uses it (images, code, emphasis, line breaks). */
const LOOKS_LIKE_MARKDOWN = /!\[|`|\*\*|\n|\[[^\]]+\]\(/;

/** Text of an answer option: plain text, or rendered markdown (images zoomable) when it contains markdown. */
export function OptionContent({
  text, onImageClick, zoomLabel,
}: { text: string; onImageClick?: (src: string, alt: string) => void; zoomLabel?: string }) {
  if (!LOOKS_LIKE_MARKDOWN.test(text || '')) {
    return <span className="text-sm text-gray-900 dark:text-white break-words">{text}</span>;
  }
  return (
    <MarkdownRenderer
      content={text}
      onImageClick={onImageClick}
      zoomLabel={zoomLabel}
      className="min-w-0 [&_p]:my-0 [&_figure]:my-2 [&_img]:max-h-56 [&_p]:text-gray-900 dark:[&_p]:text-white"
    />
  );
}

/* ───────────────────────── Stat tile ───────────────────────── */

export function StatTile({ emoji, label, value, tone }: { emoji: string; label: string; value: string; tone: string }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
      className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-3 sm:p-4 text-center"
    >
      <div className="text-xl leading-none mb-1" aria-hidden="true">{emoji}</div>
      <div className={`text-lg sm:text-xl font-bold tabular-nums ${tone}`}>{value}</div>
      <div className="text-[11px] sm:text-xs text-gray-500 dark:text-gray-400">{label}</div>
    </motion.div>
  );
}
