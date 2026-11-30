#!/usr/bin/env node
// Проверка каталога багов FutureMart (packages/lab-bugs/catalog.yaml).
//
//   node packages/lab-bugs/validate.mjs            # проверка + сводка
//   node packages/lab-bugs/validate.mjs --json out.json   # плюс выгрузка каталога в JSON (для LMS/стенда)
//
// Без внешних зависимостей: если в node_modules есть `yaml` или `js-yaml`, используется он,
// иначе — встроенный парсер подмножества YAML, которым написан catalog.yaml
// (последовательность объектов; строки в одинарных/двойных кавычках; числа; null;
// flow-списки [..] и flow-объекты {..}; блочные списки строк).
//
// Проверяет: обязательные поля и типы, перечисления (module, category, severity, priority,
// techniques, found_by), формат и уникальность id, соответствие префикса id модулю,
// существование всех requirement в SRS v1.0, формат и порядок релизов, номера уроков курса.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const CATALOG = resolve(here, 'catalog.yaml');
const SRS = resolve(here, '../../docs/qa-lab/srs/FutureMart_SRS_v1.0.md');

// ---------- YAML ----------

async function loadYaml(text) {
  for (const mod of ['yaml', 'js-yaml']) {
    try {
      const m = await import(mod);
      const parse = m.parse ?? m.load ?? m.default?.parse ?? m.default?.load;
      if (parse) return { data: parse(text), parser: mod };
    } catch { /* not installed */ }
  }
  return { data: miniYaml(text), parser: 'built-in' };
}

function parseScalar(src, ctx) {
  const s = src.trim();
  if (s === '' ) return null;
  const p = new FlowParser(s, ctx);
  const v = p.value();
  p.ws();
  if (p.i !== s.length) throw new Error(`${ctx}: лишние символы после значения: ${s.slice(p.i)}`);
  return v;
}

class FlowParser {
  constructor(s, ctx) { this.s = s; this.i = 0; this.ctx = ctx; }
  ws() { while (this.i < this.s.length && /\s/.test(this.s[this.i])) this.i++; }
  err(msg) { throw new Error(`${this.ctx}: ${msg} (позиция ${this.i})`); }
  value() {
    this.ws();
    const c = this.s[this.i];
    if (c === "'") return this.single();
    if (c === '"') return this.double();
    if (c === '[') return this.seq();
    if (c === '{') return this.map();
    return this.plain();
  }
  single() {
    let out = ''; this.i++;
    for (;;) {
      if (this.i >= this.s.length) this.err('незакрытая строка в одинарных кавычках');
      const c = this.s[this.i];
      if (c === "'") {
        if (this.s[this.i + 1] === "'") { out += "'"; this.i += 2; continue; }
        this.i++; return out;
      }
      out += c; this.i++;
    }
  }
  double() {
    const start = this.i; this.i++;
    while (this.i < this.s.length) {
      const c = this.s[this.i];
      if (c === '\\') { this.i += 2; continue; }
      if (c === '"') { this.i++; return JSON.parse(this.s.slice(start, this.i)); }
      this.i++;
    }
    this.err('незакрытая строка в двойных кавычках');
  }
  plain() {
    const m = /^[^,\]\}]*/.exec(this.s.slice(this.i));
    const raw = m[0].trim();
    this.i += m[0].length;
    if (raw === 'null' || raw === '~') return null;
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    if (/^-?\d+$/.test(raw)) return Number(raw);
    if (/^-?\d+\.\d+$/.test(raw)) return Number(raw);
    return raw;
  }
  seq() {
    const out = []; this.i++; this.ws();
    if (this.s[this.i] === ']') { this.i++; return out; }
    for (;;) {
      out.push(this.value()); this.ws();
      const c = this.s[this.i++];
      if (c === ']') return out;
      if (c !== ',') this.err('ожидалась «,» или «]»');
    }
  }
  map() {
    const out = {}; this.i++; this.ws();
    if (this.s[this.i] === '}') { this.i++; return out; }
    for (;;) {
      this.ws();
      const m = /^([A-Za-z_][\w-]*)\s*:/.exec(this.s.slice(this.i));
      if (!m) this.err('ожидался ключ flow-объекта');
      this.i += m[0].length;
      out[m[1]] = this.value(); this.ws();
      const c = this.s[this.i++];
      if (c === '}') return out;
      if (c !== ',') this.err('ожидалась «,» или «}»');
    }
  }
}

function miniYaml(text) {
  const items = [];
  let cur = null;
  let listKey = null;
  const lines = text.split(/\r?\n/);
  lines.forEach((line, n) => {
    const ctx = `catalog.yaml:${n + 1}`;
    if (/^\s*(#.*)?$/.test(line)) return;
    let m;
    if ((m = /^- ([A-Za-z_]\w*):\s?(.*)$/.exec(line))) {
      cur = {}; items.push(cur); listKey = null;
      cur[m[1]] = parseScalar(m[2], ctx);
    } else if ((m = /^ {2}([A-Za-z_]\w*):\s*$/.exec(line))) {
      if (!cur) throw new Error(`${ctx}: поле вне элемента`);
      listKey = m[1]; cur[listKey] = [];
    } else if ((m = /^ {2}([A-Za-z_]\w*):\s(.*)$/.exec(line))) {
      if (!cur) throw new Error(`${ctx}: поле вне элемента`);
      listKey = null; cur[m[1]] = parseScalar(m[2], ctx);
    } else if ((m = /^ {4}- (.*)$/.exec(line))) {
      if (!cur || !listKey) throw new Error(`${ctx}: элемент списка без ключа`);
      cur[listKey].push(parseScalar(m[1], ctx));
    } else {
      throw new Error(`${ctx}: строка не поддерживается встроенным парсером: ${line}`);
    }
  });
  return items;
}

// ---------- Справочники ----------

const MODULES = ['M1', 'M2', 'M3', 'M4', 'M5', 'M14', 'M15'];
const PREFIX_MODULE = {
  ACC: ['M1'], CAT: ['M2'], CART: ['M3'], PROMO: ['M3'], DLV: ['M4'], ORD: ['M5'], API: ['M14'], LOG: ['M15'],
  DB: ['M1', 'M2', 'M3', 'M4', 'M5'],
};
const ID_RE = /^BUG-(ACC|CAT|CART|PROMO|DLV|ORD|API|LOG|DB)-\d{2,3}$/;
const CATEGORIES = ['validation', 'business', 'state', 'ui', 'api', 'db', 'incident', 'logs'];
const SEVERITIES = ['Blocker', 'Critical', 'Major', 'Minor', 'Trivial'];
const PRIORITIES = ['High', 'Medium', 'Low'];
const TECHNIQUES = ['boundary', 'equivalence', 'decision-table', 'state-transition', 'pairwise', 'exploratory', 'api', 'sql', 'devtools', 'race'];
const FOUND_BY = ['UI', 'API', 'DB', 'DevTools', 'Logs'];
const RELEASES = ['1.0', '1.1', '1.2'];
const range = (m, a, b) => Array.from({ length: b - a + 1 }, (_, k) => `${m}.${a + k}`);
const LESSONS = new Set([
  ...range(1, 1, 36), ...range(2, 1, 17), '2.19', ...range(3, 1, 8), ...range(4, 1, 16), ...range(5, 1, 4),
]);
const REQUIRED = ['id', 'module', 'category', 'title', 'requirement', 'release', 'severity', 'priority', 'difficulty',
  'techniques', 'found_by', 'lessons', 'steps', 'expected', 'actual', 'keywords', 'not_a_bug_lookalikes',
  'implementation_hint', 'teacher_note'];

function srsIds(md) {
  const ids = new Set();
  for (const line of md.split(/\r?\n/)) {
    const m = /^\|\s*([A-Z]+-\d+)\s*\|/.exec(line);
    // FM-1001… — артикулы товаров в приложении A, а не требования.
    if (m && !m[1].startsWith('FM-')) ids.add(m[1]);
  }
  return ids;
}

// ---------- Проверка ----------

const { data, parser } = await loadYaml(readFileSync(CATALOG, 'utf8'));
const reqIds = srsIds(readFileSync(SRS, 'utf8'));
const errors = [];
const err = (id, msg) => errors.push(`${id ?? '?'}: ${msg}`);
const isStr = (v) => typeof v === 'string' && v.trim().length > 0;
const strArray = (b, k, min, allowed) => {
  const v = b[k];
  if (!Array.isArray(v) || v.length < min) return err(b.id, `${k} — массив минимум из ${min} элементов`);
  v.forEach((x) => { if (!isStr(x)) err(b.id, `${k}: пустой или нестроковый элемент`); });
  if (new Set(v).size !== v.length && k !== 'steps') err(b.id, `${k}: повторяющиеся элементы`);
  if (allowed) v.filter((x) => !allowed.includes(x)).forEach((x) => err(b.id, `${k}: недопустимое значение «${x}»`));
};

if (!Array.isArray(data)) {
  console.error('catalog.yaml: корень должен быть списком');
  process.exit(1);
}
if (reqIds.size === 0) err('SRS', 'в SRS v1.0 не найдено ни одного ID требования');

const seen = new Set();
for (const b of data) {
  const id = b?.id;
  for (const k of REQUIRED) if (!(k in b)) err(id, `нет поля ${k}`);
  for (const k of Object.keys(b)) if (!REQUIRED.includes(k)) err(id, `лишнее поле ${k}`);

  if (!ID_RE.test(id ?? '')) err(id, 'id не соответствует формату BUG-PREFIX-NN');
  else {
    if (seen.has(id)) err(id, 'повторяющийся id');
    seen.add(id);
    const prefix = id.split('-')[1];
    if (!PREFIX_MODULE[prefix].includes(b.module)) err(id, `префикс ${prefix} должен быть в модуле ${PREFIX_MODULE[prefix].join(' / ')}, указан ${b.module}`);
  }
  if (!MODULES.includes(b.module)) err(id, `module «${b.module}» не из списка`);
  if (!CATEGORIES.includes(b.category)) err(id, `category «${b.category}» не из списка`);
  if (!SEVERITIES.includes(b.severity)) err(id, `severity «${b.severity}» не из списка`);
  if (!PRIORITIES.includes(b.priority)) err(id, `priority «${b.priority}» не из списка`);
  if (!Number.isInteger(b.difficulty) || b.difficulty < 1 || b.difficulty > 5) err(id, 'difficulty — целое 1–5');
  for (const k of ['title', 'expected', 'actual', 'implementation_hint', 'teacher_note']) if (!isStr(b[k])) err(id, `${k} — непустая строка`);

  strArray(b, 'requirement', 1);
  (b.requirement ?? []).forEach((r) => {
    if (r.startsWith('BUG-')) err(id, `в requirement указан id бага ${r}, а не требования`);
    else if (!reqIds.has(r)) err(id, `требование ${r} не найдено в SRS v1.0`);
  });
  strArray(b, 'techniques', 1, TECHNIQUES);
  strArray(b, 'found_by', 1, FOUND_BY);
  strArray(b, 'lessons', 1);
  (b.lessons ?? []).forEach((l) => { if (!LESSONS.has(l)) err(id, `урок «${l}» не существует в курсе`); });
  strArray(b, 'steps', 1);
  strArray(b, 'keywords', 5);
  strArray(b, 'not_a_bug_lookalikes', 1);

  const r = b.release;
  if (!r || typeof r !== 'object') err(id, 'release — объект {introduced, fixed}');
  else {
    if (!RELEASES.includes(r.introduced)) err(id, `release.introduced «${r.introduced}» не из ${RELEASES.join(', ')}`);
    if (r.fixed !== null && !RELEASES.includes(r.fixed)) err(id, `release.fixed «${r.fixed}» — null или один из ${RELEASES.join(', ')}`);
    if (r.fixed !== null && RELEASES.indexOf(r.fixed) <= RELEASES.indexOf(r.introduced)) err(id, 'release.fixed должен быть позже introduced');
  }
}

// ---------- Сводка ----------

const count = (f) => data.reduce((acc, b) => { const k = f(b); acc[k] = (acc[k] ?? 0) + 1; return acc; }, {});
const fmt = (o) => Object.entries(o).map(([k, v]) => `${k}: ${v}`).join(', ');
const active = (rel) => data.filter((b) => {
  const i = RELEASES.indexOf(rel);
  return RELEASES.indexOf(b.release?.introduced) <= i && (b.release?.fixed == null || i < RELEASES.indexOf(b.release.fixed));
}).length;

console.log(`Каталог: ${data.length} багов (парсер YAML: ${parser}); требований в SRS v1.0: ${reqIds.size}`);
console.log(`По модулям:     ${fmt(count((b) => b.module))}`);
console.log(`По типам:       ${fmt(count((b) => b.category))}`);
console.log(`По сложности:   ${fmt(count((b) => `${b.difficulty}★`))}`);
console.log(`По severity:    ${fmt(count((b) => b.severity))}`);
console.log(`Появились в:    ${fmt(count((b) => b.release?.introduced))}; исправлены в: ${fmt(count((b) => b.release?.fixed ?? 'не исправлен'))}`);
console.log(`Активны в релизе: ${RELEASES.map((r) => `${r} — ${active(r)}`).join(', ')}`);

const jsonIdx = process.argv.indexOf('--json');
if (jsonIdx > -1 && process.argv[jsonIdx + 1]) {
  writeFileSync(process.argv[jsonIdx + 1], JSON.stringify(data, null, 2) + '\n');
  console.log(`JSON записан: ${process.argv[jsonIdx + 1]}`);
}

if (errors.length) {
  console.error(`\nОШИБКИ (${errors.length}):`);
  errors.forEach((e) => console.error(`  - ${e}`));
  process.exit(1);
}
console.log('\nOK: каталог валиден.');
