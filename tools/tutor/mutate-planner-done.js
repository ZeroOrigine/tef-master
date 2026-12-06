// Plant bugs in the "lessons done today" part of the planner and confirm the tests notice.
'use strict';
const fs = require('fs'), cp = require('child_process'), path = require('path');
const file = path.join(__dirname, '../../js/tutor/planner.js'), orig = fs.readFileSync(file, 'utf8');
const M = [
  ['done lessons do not use up today (a new lesson is pulled in)', 'N = hasDone ? doneMin : 0', 'N = 0'],
  ['progress forgets finished lessons (tomorrow changes overnight)', "if (u) { total[u.section] += u.minutes; done[u.section] += u.minutes; }", 'if (u) { }'],
  ['tricks done today not counted against the trick cap', "techCount = hasDone ? doneItems.filter(function (i) { return i.section === 'technique'; }).length : 0", 'techCount = 0'],
  ['a finished day disappears from the plan', 'if (items.length || hasDone) {', 'if (items.length) {'],
  ['yesterday counted as done today', 'state.completed[id] === today; }).sort();', 'state.completed[id] <= today; }).sort();'],
  ['done minutes wrong', 'if (hasDone) { day.done = doneItems; day.doneMinutes = doneMin; }', 'if (hasDone) { day.done = doneItems; day.doneMinutes = 0; }'],
  ['minutes left today include the done ones', 'var newMin = N - (hasDone ? doneMin : 0);', 'var newMin = N;'],
  ['no-study day hides the finished lesson', "if (hasDone) days.push({ date: date, budget: 0, minutes: 0, oversize: false, items: [], done: doneItems, doneMinutes: doneMin });", ''],
  ['done list applied to every day', 'var isToday = d === t0, hasDone = isToday && doneItems.length > 0;', 'var isToday = d === t0, hasDone = doneItems.length > 0;'],
];
let caught = 0; const missed = [], notApplied = [];
try {
  for (const [name, a, b] of M) {
    if (!orig.includes(a)) { notApplied.push(name); continue; }
    fs.writeFileSync(file, orig.replace(a, b));
    const r = cp.spawnSync('node', [path.join(__dirname, 'test-planner.js'), path.join(__dirname, '../../js/tutor/units.json'), '300'], { encoding: 'utf8' });
    if (r.status !== 0) caught++; else missed.push(name);
  }
} finally { fs.writeFileSync(file, orig); }
console.log('planted ' + (M.length - notApplied.length) + ' bugs, caught ' + caught);
if (missed.length) console.log('MISSED:\n  ' + missed.join('\n  '));
if (notApplied.length) console.log('COULD NOT PLANT:\n  ' + notApplied.join('\n  '));
process.exit(missed.length || notApplied.length ? 1 : 0);
