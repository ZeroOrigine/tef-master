// Tests for the lesson index. Usage: node test-index.js <snapshot-dir> <units.json>
'use strict';
const fs = require('fs'), path = require('path');
const snap = process.argv[2], idx = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
let pass = 0, fail = 0;
function t(name, ok, detail) { if (ok) pass++; else { fail++; console.log('FAIL  ' + name + (detail ? '  -> ' + detail : '')); } }
const raw = (f) => fs.readFileSync(path.join(snap, f), 'utf8');
const count = (s, re) => (s.match(re) || []).length;

// Independent counts taken straight from the page text, not from the extractor.
const g = raw('pages/grammar.html'), v = raw('pages/vocabulary.html'), r = raw('pages/reading.html'),
      l = raw('pages/listening.html'), c = raw('pages/conversations.html'), k = raw('pages/tricks.html');
const by = (sec) => idx.units.filter((u) => u.section === sec);
t('grammar topics match page', by('grammar').length === count(g, /\{level:"(a2|b1|b2)",title:"/g), by('grammar').length + ' vs ' + count(g, /\{level:"(a2|b1|b2)",title:"/g));
t('vocabulary words match page', by('vocabulary').reduce((s, u) => s + u.words, 0) === count(v, /\{fr: "/g), by('vocabulary').reduce((s, u) => s + u.words, 0) + ' vs ' + count(v, /\{fr: "/g));
t('vocabulary themes all present', new Set(by('vocabulary').map((u) => u.locator.theme)).size === idx.counts.vocabThemes);
t('reading passages match page', by('reading').length === count(r, /id: 'reading-\d+'/g), by('reading').length + ' vs ' + count(r, /id: 'reading-\d+'/g));
t('listening clips match page', by('listening').length === count(l, /id: 'listen-\d+'/g), by('listening').length + ' vs ' + count(l, /id: 'listen-\d+'/g));
t('conversations match page', by('speaking').length === count(c, /\n\s*title: "/g), by('speaking').length + ' vs ' + count(c, /\n\s*title: "/g));
t('tricks match page', by('technique').length === count(k, /<strong>\s*Trick #\d+:/g), by('technique').length + ' vs ' + count(k, /<strong>\s*Trick #\d+:/g));
const nums = by('technique').map((u) => u.locator.number).sort((a, b) => a - b);
t('tricks numbered 1..N with no gap', nums.every((n, i) => n === i + 1), JSON.stringify(nums.slice(0, 5)));

const ids = idx.units.map((u) => u.id);
t('unit ids unique', new Set(ids).size === ids.length);
t('unit ids are safe strings', ids.every((i) => /^[a-z0-9-]+$/.test(i)), ids.filter((i) => !/^[a-z0-9-]+$/.test(i)).slice(0, 5).join(','));
const skillIds = new Set(idx.skills.map((s) => s.id));
t('every unit points to a known skill', idx.units.every((u) => skillIds.has(u.skill)));
t('every skill has at least one unit', idx.skills.every((s) => idx.units.some((u) => u.skill === s.id)));
t('levels valid', idx.units.every((u) => ['a1', 'a2', 'b1', 'b2'].includes(u.level)), [...new Set(idx.units.map((u) => u.level))].join(','));
t('minutes are whole numbers 1..20', idx.units.every((u) => Number.isInteger(u.minutes) && u.minutes >= 1 && u.minutes <= 20));
t('titles not empty', idx.units.every((u) => typeof u.title === 'string' && u.title.trim().length > 2));
t('pages exist in snapshot', idx.units.every((u) => fs.existsSync(path.join(snap, u.page.replace(/^\//, '')))));
t('totals add up', idx.totals.units === idx.units.length && idx.totals.minutes === idx.units.reduce((s, u) => s + u.minutes, 0) && idx.totals.skills === idx.skills.length);
t('no title is duplicated inside a section', (() => { const s = new Set(); return idx.units.every((u) => { const key = u.section + '|' + u.title; if (s.has(key)) return false; s.add(key); return true; }); })());

console.log('index tests: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
