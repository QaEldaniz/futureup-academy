'use client';

import { authFetch } from '@/lib/auth-fetch';

export const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

/** GET JSON from our API (cookie auth); throws with the API message on failure. */
export async function apiGet<T = any>(path: string): Promise<T> {
  const res = await authFetch(`${API_URL}${path}`);
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.success === false) throw new Error(json.message || `HTTP ${res.status}`);
  return json as T;
}

export async function apiSend<T = any>(path: string, method: 'POST' | 'PUT' | 'DELETE', body?: unknown): Promise<T> {
  const res = await authFetch(`${API_URL}${path}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.success === false) throw new Error(json.message || `HTTP ${res.status}`);
  return json as T;
}

/** Download a CSV produced by an API endpoint (cookie auth). */
export async function downloadFromApi(path: string, filename: string) {
  const res = await authFetch(`${API_URL}${path}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  saveBlob(blob, filename);
}

export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function toCsv(rows: Array<Array<unknown>>): string {
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + rows.map((r) => r.map(cell).join(',')).join('\n');
}

/** "1 h 05 min" / "12 min" / "45 s". `h`/`m` are localized unit labels. */
export function fmtDuration(sec: number | null | undefined, h = 'h', m = 'min'): string {
  const s = Math.max(0, Math.round(sec || 0));
  if (s < 60) return s === 0 ? `0 ${m}` : `${s} s`;
  const hours = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  return hours > 0 ? `${hours} ${h} ${String(mins).padStart(2, '0')} ${m}` : `${mins} ${m}`;
}

export function fmtDateTime(d: string | Date | null | undefined): string {
  if (!d) return '—';
  const x = new Date(d);
  return `${x.toLocaleDateString()} ${x.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

export const scoreColor = (s: number | null | undefined) =>
  s === null || s === undefined ? 'text-gray-500 dark:text-gray-400'
    : s >= 70 ? 'text-green-700 dark:text-green-400'
    : s >= 50 ? 'text-yellow-700 dark:text-yellow-400'
    : 'text-red-600 dark:text-red-400';

export const card = 'bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800';
