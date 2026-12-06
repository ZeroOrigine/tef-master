// TEF Master adaptive tutor: build the lesson index from the site's own pages.
// Usage: node build-index.js <snapshot-dir> <out-file>
// The dir is the repo root, or a snapshot holding pages/*.html and js/questions-*.js as served by tef-master.com.
// Nothing here writes to the site. Output: one JSON index of every lesson unit.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const snap = process.argv[2];
const out = process.argv[3];
if (!snap || !out) { console.error('usage: node build-index.js <snapshot-dir> <out-file>'); process.exit(2); }

function read(rel) { return fs.readFileSync(path.join(snap, rel), 'utf8'); }

// Find `marker` then return the text of the array literal that follows it,
// scanning with awareness of strings, template literals and comments.
function extractArrayText(src, marker) {
  const at = src.indexOf(marker);
  if (at < 0) throw new Error('marker not found: ' + marker);
  let i = src.indexOf('[', at + marker.length - 1);
  if (i < 0) throw new Error('no [ after marker: ' + marker);
  const start = i;
  let depth = 0;
  const stack = []; // 'sq' | 'dq' | 'tpl' | {expr:n}
  for (; i < src.length; i++) {
    const c = src[i], n = src[i + 1];
    const top = stack[stack.length - 1];
    if (top === 'sq' || top === 'dq') {
      if (c === '\\') { i++; continue; }
      if ((top === 'sq' && c === "'") || (top === 'dq' && c === '"')) stack.pop();
      continue;
    }
    if (top === 'tpl') {
      if (c === '\\') { i++; continue; }
      if (c === '`') { stack.pop(); continue; }
      if (c === '$' && n === '{') { stack.push({ expr: 0 }); i++; }
      continue;
    }
    // code context (top level, or inside a template ${ } expression)
    if (c === '/' && n === '/') { const e = src.indexOf('\n', i); i = e < 0 ? src.length : e; continue; }
    if (c === '/' && n === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? src.length : e + 1; continue; }
    if (c === "'") { stack.push('sq'); continue; }
    if (c === '"') { stack.push('dq'); continue; }
    if (c === '`') { stack.push('tpl'); continue; }
    if (top && typeof top === 'object') {
      if (c === '{') top.expr++;
      else if (c === '}') { if (top.expr === 0) stack.pop(); else top.expr--; }
      continue;
    }
    if (c === '[') depth++;
    else if (c === ']') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error('unterminated array after marker: ' + marker);
}

function evalArray(text, label) {
  // Data only: evaluated in an empty context with a time limit.
  const v = vm.runInNewContext('(' + text + ')', Object.create(null), { timeout: 2000 });
  if (!Array.isArray(v)) throw new Error(label + ': not an array');
  return v;
}

const strip = (h) => String(h || '').replace(/<[^>]*>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();
const words = (s) => { const t = strip(s); return t ? t.split(' ').length : 0; };
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, Math.round(x)));
const slug = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
const LEVELS = ['a1', 'a2', 'b1', 'b2', 'c1', 'c2'];
const lvl = (x) => { const l = String(x || '').toLowerCase().slice(0, 2); if (!LEVELS.includes(l)) throw new Error('bad level: ' + x); return l; };

const units = [];
const skills = new Map();
const counts = {};
function skill(id, section, title, level) { if (!skills.has(id)) skills.set(id, { id, section, title, level: level || null }); return id; }
function add(u) { units.push(u); }

// ---- Grammar: one unit per topic, one skill per topic ----
{
  const arr = evalArray(extractArrayText(read('pages/grammar.html'), 'const grammar = ['), 'grammar');
  counts.grammarTopics = arr.length;
  arr.forEach((g, i) => {
    const level = lvl(g.level);
    const sid = skill('grammar:' + slug(g.title), 'grammar', g.title, level);
    add({ id: 'grammar-' + String(i + 1).padStart(2, '0'), section: 'grammar', skill: sid, level, title: g.title,
      minutes: clamp(words(g.content) / 120 + 3, 6, 20), page: '/pages/grammar.html', locator: { index: i }, order: i });
  });
}

// ---- Vocabulary: one unit per theme and level, skills per level ----
{
  const arr = evalArray(extractArrayText(read('pages/vocabulary.html'), 'const themes = ['), 'themes');
  counts.vocabThemes = arr.length;
  counts.vocabWords = arr.reduce((n, t) => n + t.words.length, 0);
  let order = 0;
  arr.forEach((t) => {
    const by = {};
    t.words.forEach((w) => { const l = lvl(w.l); (by[l] = by[l] || []).push(w); });
    // A bucket under 4 words joins the nearest larger bucket of the same theme.
    const lv = Object.keys(by).sort((a, b) => LEVELS.indexOf(a) - LEVELS.indexOf(b));
    for (const l of lv.slice()) {
      if (by[l] && by[l].length < 4 && Object.keys(by).length > 1) {
        const others = Object.keys(by).filter((x) => x !== l)
          .sort((a, b) => Math.abs(LEVELS.indexOf(a) - LEVELS.indexOf(l)) - Math.abs(LEVELS.indexOf(b) - LEVELS.indexOf(l)));
        by[others[0]] = by[others[0]].concat(by[l]); delete by[l];
      }
    }
    Object.keys(by).sort((a, b) => LEVELS.indexOf(a) - LEVELS.indexOf(b)).forEach((l) => {
      const sid = skill('vocabulary:' + l, 'vocabulary', 'Vocabulary ' + l.toUpperCase(), l);
      add({ id: 'vocab-' + slug(t.id) + '-' + l, section: 'vocabulary', skill: sid, level: l,
        title: strip(t.title) + ' (' + l.toUpperCase() + ', ' + by[l].length + ' words)', minutes: clamp(by[l].length * 0.4, 3, 15),
        page: '/pages/vocabulary.html', locator: { theme: t.id, level: l }, words: by[l].length, order: order++ });
    });
  });
}

// ---- Reading ----
{
  const arr = evalArray(extractArrayText(read('pages/reading.html'), 'const exercises = ['), 'reading');
  counts.readingPassages = arr.length;
  arr.forEach((r, i) => {
    const level = lvl(r.level);
    const sid = skill('reading:' + level, 'reading', 'Reading ' + level.toUpperCase(), level);
    add({ id: String(r.id), section: 'reading', skill: sid, level, title: r.title,
      minutes: clamp(words(r.passage) / 100 + (r.questions || []).length * 0.75, 5, 15),
      page: '/pages/reading.html', locator: { id: r.id }, order: i });
  });
}

// ---- Listening ----
{
  const arr = evalArray(extractArrayText(read('pages/listening.html'), 'const listeningExercises = ['), 'listening');
  counts.listeningClips = arr.length;
  arr.forEach((r, i) => {
    const level = lvl(r.level);
    const sid = skill('listening:' + level, 'listening', 'Listening ' + level.toUpperCase(), level);
    add({ id: String(r.id), section: 'listening', skill: sid, level, title: r.title,
      minutes: clamp(words(r.transcript) / 130 * 2 + (r.questions || []).length * 0.75, 4, 12),
      page: '/pages/listening.html', locator: { id: r.id }, order: i });
  });
}

// ---- Conversations (speaking preparation) ----
{
  const arr = evalArray(extractArrayText(read('pages/conversations.html'), 'const conversations = ['), 'conversations');
  counts.conversations = arr.length;
  arr.forEach((r, i) => {
    const level = lvl(r.level);
    const sid = skill('speaking:' + level, 'speaking', 'Conversations ' + level.toUpperCase(), level);
    add({ id: 'conv-' + String(r.id).padStart(2, '0'), section: 'speaking', skill: sid, level, title: r.title,
      minutes: clamp((r.dialogue || []).length * 0.35 + 3, 5, 12),
      page: '/pages/conversations.html', locator: { id: r.id }, order: i });
  });
}

// ---- Exam tricks: one micro-unit each, skill per badge category ----
{
  const html = read('pages/tricks.html');
  const re = /badge-([a-z]+)"[^>]*>[^<]*<\/span>\s*<strong>\s*Trick #(\d+):\s*([^<]+?)\s*<\/strong>/g;
  let m, n = 0;
  while ((m = re.exec(html))) {
    n++;
    const cat = m[1];
    const sid = skill('technique:' + cat, 'technique', 'Exam tricks: ' + cat, null);
    add({ id: 'trick-' + String(m[2]).padStart(2, '0'), section: 'technique', skill: sid, level: 'a2', title: strip(m[3]),
      minutes: 2, page: '/pages/tricks.html', locator: { number: Number(m[2]) }, order: Number(m[2]) });
  }
  counts.tricks = n;
}

// ---- Diagnostic questions: not lessons, but the evidence that maps answers to sections ----
{
  const diag = {};
  for (const l of ['a1', 'a2', 'b1', 'b2']) {
    // In the repo the files live in js/diagnostic/. In a downloaded snapshot they sit in js/.
    const src = fs.existsSync(path.join(snap, 'js/diagnostic/questions-' + l + '.js')) ? read('js/diagnostic/questions-' + l + '.js') : read('js/questions-' + l + '.js');
    const arr = evalArray(extractArrayText(src, 'QUESTIONS_' + l.toUpperCase() + ' = ['), 'questions-' + l);
    diag[l] = arr.length;
  }
  counts.diagnosticQuestions = diag;
}

const index = {
  schema: 1,
  source: 'https://tef-master.com',
  counts,
  totals: { units: units.length, minutes: units.reduce((s, u) => s + u.minutes, 0), skills: skills.size },
  skills: Array.from(skills.values()),
  units,
};
fs.writeFileSync(out, JSON.stringify(index, null, 1));
console.log(JSON.stringify({ counts, totals: index.totals }, null, 1));
