'use client';

import { useEffect, useRef, useState } from 'react';
import { liveFetch } from '@/lib/live';
import type { LiveOn } from './StudentLiveTools';

/** Teacher: transparent layer over the deck that broadcasts the pointer position (relative, ≤ 10/s). */
export function LaserCapture({ sessionId, slide, enabled }: { sessionId: string; slide: number; enabled: boolean }) {
  const last = useRef(0);
  const pending = useRef<{ x: number; y: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  const send = (body: object) => liveFetch(`/sessions/${sessionId}/pointer`, { method: 'POST', body: JSON.stringify(body) }).catch(() => undefined);
  const flush = () => {
    timer.current = null;
    if (!pending.current) return;
    last.current = Date.now();
    send({ ...pending.current, slide });
    pending.current = null;
  };
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  useEffect(() => { if (!enabled) { setPos(null); send({ off: true }); } }, [enabled]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!enabled) return null;
  return (
    <div
      className="absolute inset-0 cursor-none"
      data-testid="laser-capture"
      onMouseMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const p = { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
        setPos(p);
        pending.current = p;
        const wait = 100 - (Date.now() - last.current);
        if (wait <= 0) flush();
        else if (!timer.current) timer.current = setTimeout(flush, wait);
      }}
      onMouseLeave={() => { setPos(null); pending.current = null; send({ off: true }); }}
    >
      {pos && <Dot x={pos.x} y={pos.y} />}
    </div>
  );
}

function Dot({ x, y }: { x: number; y: number }) {
  return (
    <span className="pointer-events-none absolute w-4 h-4 -ml-2 -mt-2 rounded-full bg-red-500 shadow-[0_0_12px_4px_rgba(239,68,68,0.7)] transition-[left,top] duration-100 ease-linear"
      style={{ left: `${x * 100}%`, top: `${y * 100}%` }} data-testid="laser-dot" />
  );
}

/** Student: the teacher's pointer on the same slide (hidden after 3 s without movement). */
export function LaserView({ on, page }: { on: LiveOn; page: number }) {
  const [p, setP] = useState<{ x: number; y: number; slide: number } | null>(null);
  const hide = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => on((ev, data) => {
    if (ev !== 'pointer') return;
    if (hide.current) clearTimeout(hide.current);
    if (data.off) { setP(null); return; }
    setP(data);
    hide.current = setTimeout(() => setP(null), 3000);
  }), [on]);
  useEffect(() => () => { if (hide.current) clearTimeout(hide.current); }, []);
  if (!p || p.slide !== page) return null;
  return <Dot x={p.x} y={p.y} />;
}
