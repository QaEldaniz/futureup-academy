'use client';

import { useEffect, useRef, useState } from 'react';
import { Loader2, AlertTriangle } from 'lucide-react';
import { authFetch } from '@/lib/auth-fetch';
import { liveUrl } from '@/lib/live';
import { useLmsT } from '@/hooks/useLmsT';

/**
 * Renders one page of the lesson's Google Slides deck (its PDF export, served by /api/live/.../deck)
 * with pdf.js. Page switches are local (no network), so following the teacher is instant.
 */

type PdfJs = typeof import('pdfjs-dist');
type PdfDoc = import('pdfjs-dist').PDFDocumentProxy;

let pdfjsPromise: Promise<PdfJs> | null = null;
function loadPdfjs(): Promise<PdfJs> {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist').then((m) => {
      m.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
      return m;
    });
  }
  return pdfjsPromise;
}

const docs = new Map<string, Promise<PdfDoc>>();
export function loadDeck(lessonId: string, materialId?: string | null, refresh = false): Promise<PdfDoc> {
  const key = `${lessonId}:${materialId || ''}`;
  if (refresh) docs.delete(key);
  let p = docs.get(key);
  if (!p) {
    p = (async () => {
      const qs = new URLSearchParams();
      if (materialId) qs.set('materialId', materialId);
      if (refresh) qs.set('refresh', '1');
      const res = await authFetch(liveUrl(`/lessons/${lessonId}/deck?${qs}`));
      if (!res.ok) {
        let code = `HTTP_${res.status}`;
        try { code = (await res.json()).code || code; } catch { /* not json */ }
        throw new Error(code);
      }
      const data = new Uint8Array(await res.arrayBuffer());
      const pdfjs = await loadPdfjs();
      return pdfjs.getDocument({ data }).promise;
    })();
    p.catch(() => docs.delete(key));
    docs.set(key, p);
  }
  return p;
}

interface Props {
  lessonId: string;
  materialId?: string | null;
  page: number;
  onLoaded?: (numPages: number) => void;
  /** "width": fill the container width; "contain": fit inside the container (fullscreen). */
  fit?: 'width' | 'contain';
  className?: string;
  /** Overlay (laser pointer etc.), positioned over the rendered page. */
  children?: React.ReactNode;
  overlayRef?: React.Ref<HTMLDivElement>;
}

export default function PdfDeck({ lessonId, materialId, page, onLoaded, fit = 'width', className = '', children, overlayRef }: Props) {
  const { t } = useLmsT();
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [doc, setDoc] = useState<PdfDoc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [rendered, setRendered] = useState<{ w: number; h: number } | null>(null);
  const onLoadedRef = useRef(onLoaded);
  onLoadedRef.current = onLoaded;

  useEffect(() => {
    let alive = true;
    setDoc(null);
    setError(null);
    loadDeck(lessonId, materialId)
      .then((d) => {
        if (!alive) return;
        setDoc(d);
        onLoadedRef.current?.(d.numPages);
      })
      .catch((e: Error) => alive && setError(e.message));
    return () => { alive = false; };
  }, [lessonId, materialId]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const hDep = fit === 'contain' ? size.h : 0;
  useEffect(() => {
    if (!doc || !size.w || !canvasRef.current) return;
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<void> } | null = null;
    const n = Math.min(Math.max(1, page), doc.numPages);
    (async () => {
      const pg = await doc.getPage(n);
      if (cancelled) return;
      const base = pg.getViewport({ scale: 1 });
      let scale = size.w / base.width;
      if (fit === 'contain' && hDep) scale = Math.min(scale, hDep / base.height);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const vp = pg.getViewport({ scale: scale * dpr });
      // Render off-screen, then swap: no blank flash between slides
      const off = document.createElement('canvas');
      off.width = Math.floor(vp.width);
      off.height = Math.floor(vp.height);
      const ctx = off.getContext('2d');
      if (!ctx) return;
      task = pg.render({ canvasContext: ctx, viewport: vp }) as any;
      await task!.promise;
      if (cancelled || !canvasRef.current) return;
      const c = canvasRef.current;
      c.width = off.width;
      c.height = off.height;
      c.getContext('2d')!.drawImage(off, 0, 0);
      const w = Math.floor(vp.width / dpr);
      const h = Math.floor(vp.height / dpr);
      c.style.width = `${w}px`;
      c.style.height = `${h}px`;
      setRendered({ w, h });
    })().catch(() => undefined);
    return () => {
      cancelled = true;
      try { task?.cancel(); } catch { /* ignore */ }
    };
  }, [doc, page, size.w, hDep, fit]);

  const errorText = error === 'DECK_NOT_PUBLIC' ? t('liveDeckNotPublic') : error === 'NO_DECK' ? t('liveNoDeck') : t('liveDeckError');

  return (
    <div ref={boxRef} className={`relative w-full flex items-center justify-center ${className}`} data-testid="pdf-deck" data-page={page}>
      {error ? (
        <div className="flex flex-col items-center gap-2 p-8 text-center text-sm text-gray-500">
          <AlertTriangle className="w-6 h-6 text-amber-500" />
          {errorText}
        </div>
      ) : (
        <div className="relative" style={rendered ? { width: rendered.w, height: rendered.h } : undefined}>
          <canvas ref={canvasRef} className="block rounded-lg shadow-sm bg-white" />
          {!doc && (
            <div className="absolute inset-0 min-h-[200px] flex items-center justify-center">
              <Loader2 className="w-6 h-6 animate-spin text-gray-400" />
            </div>
          )}
          {rendered && <div ref={overlayRef} className="absolute inset-0">{children}</div>}
        </div>
      )}
    </div>
  );
}
