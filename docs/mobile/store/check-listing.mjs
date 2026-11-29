#!/usr/bin/env node
/**
 * Checks the store listing texts against the App Store / Google Play limits.
 *   node docs/mobile/store/check-listing.mjs
 * Every fenced block opened with ```text field=<field> lang=<az|ru|en> in listing-*.md is measured.
 * Length = Unicode code points (what both consoles count for these alphabets). Exit code 1 on a violation.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));

const LIMITS = {
  // App Store Connect
  name: 30, subtitle: 30, promo: 170, description: 4000, keywords: 100, whatsnew: 4000,
  // Google Play Console
  gp_title: 30, gp_short: 80, gp_full: 4000,
};
const REQUIRED = {
  'listing-appstore.md': ['name', 'subtitle', 'promo', 'description', 'keywords', 'whatsnew'],
  'listing-googleplay.md': ['gp_title', 'gp_short', 'gp_full'],
};
const LANGS = ['az', 'ru', 'en'];
// Words the stores reject or frown upon in metadata
const BANNED = [/\bandroid\b/i, /google play/i, /\bfree\b/i, /\bbest\b/i, /#1/, /\bpulsuz\b/i, /бесплатн/i, /лучш/i, /\bən yaxşı\b/i, /\$|₼|\bAZN\b|\bmanat/i];
const BANNED_IOS_ONLY = [/play store/i];

const len = (s) => [...s].length;
let errors = 0;
const rows = [];

for (const [file, fields] of Object.entries(REQUIRED)) {
  const md = readFileSync(join(dir, file), 'utf8');
  const re = /```text field=(\w+) lang=(\w+)\n([\s\S]*?)\n```/g;
  const seen = new Set();
  for (const m of md.matchAll(re)) {
    const [, field, lang, text] = m;
    seen.add(`${field}:${lang}`);
    const limit = LIMITS[field];
    if (!limit) { console.error(`✗ ${file}: unknown field "${field}"`); errors++; continue; }
    const n = len(text);
    const problems = [];
    if (n > limit) problems.push(`too long (${n} > ${limit})`);
    if (!text.trim()) problems.push('empty');
    if (text !== text.trim()) problems.push('leading/trailing whitespace');
    if (field === 'keywords') {
      if (/\s/.test(text)) problems.push('keywords must not contain spaces');
      const words = text.split(',');
      if (words.some((w) => !w)) problems.push('empty keyword (",,")');
      const lower = words.map((w) => w.toLowerCase());
      if (new Set(lower).size !== lower.length) problems.push('duplicate keyword');
      if (lower.some((w) => w.includes('futureup'))) problems.push('app name in keywords (wasted)');
    }
    if (['name', 'subtitle', 'gp_title'].includes(field) && /[\u{1F300}-\u{1FAFF}]/u.test(text)) problems.push('emoji in title');
    if (field === 'gp_title' && /\b[A-Z]{4,}\b/.test(text.replace('LMS', ''))) problems.push('ALL CAPS word in title');
    for (const b of [...BANNED, ...(file.includes('appstore') ? BANNED_IOS_ONLY : [])]) {
      if (b.test(text)) problems.push(`contains ${b}`);
    }
    if (problems.length) errors++;
    rows.push({ file, lang, field, length: n, limit, status: problems.length ? `✗ ${problems.join('; ')}` : 'ok' });
  }
  for (const f of fields) for (const l of LANGS) {
    if (!seen.has(`${f}:${l}`)) { console.error(`✗ ${file}: missing ${f} for ${l}`); errors++; }
  }
}

console.table(rows);
if (errors) { console.error(`\n${errors} problem(s)`); process.exit(1); }
console.log('\nAll listing texts are within the store limits.');
