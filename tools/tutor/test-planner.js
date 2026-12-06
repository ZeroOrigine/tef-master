// Tests for the plan engine. Usage: node test-planner.js <units.json> [learners]
// 1. Named cases a person can read. 2. Thousands of random learners checked against fixed rules.
'use strict';
const fs = require('fs');
const P = require('../../js/tutor/planner.js');
const idx = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const N = Number(process.argv[3] || 2000);
let pass = 0, fail = 0; const fails = {};
function t(name, ok, detail) { if (ok) pass++; else { fail++; fails[name] = (fails[name] || 0) + 1; if (fails[name] <= 3) console.log('FAIL  ' + name + (detail ? '  -> ' + detail : '')); } }
const byId = {}; idx.units.forEach((u) => (byId[u.id] = u));
const DAY = 86400000, ms = (s) => Date.parse(s + 'T00:00:00Z'), iso = (m) => new Date(m).toISOString().slice(0, 10);
const TODAY = '2026-12-07';
const newIds = (plan, from, to) => plan.days.filter((d) => (!from || d.date >= from) && (!to || d.date <= to)).flatMap((d) => d.items.filter((i) => i.kind === 'new').map((i) => i.unitId));
const newMin = (plan, n) => plan.days.slice(0, n).reduce((s, d) => s + d.items.filter((i) => i.kind === 'new').reduce((a, i) => a + i.minutes, 0), 0);
const share = (plan, sec, n) => { let a = 0, b = 0; plan.days.slice(0, n).forEach((d) => d.items.forEach((i) => { if (i.kind === 'new') { b += i.minutes; if (i.section === sec) a += i.minutes; } })); return b ? a / b : 0; };
function mk(over) { return Object.assign(P.defaultProfile(), over || {}); }

// ---------- The rules every plan must obey ----------
function checkPlan(label, profile, state, today, plan) {
  t(label + ': plan builds', plan.ok === true, JSON.stringify(plan.errors));
  if (!plan.ok) return;
  const target = P.LEVELS.indexOf(P.clbToLevel(profile.targetClb));
  const seenNew = new Set(), learned = new Set(Object.keys(state.completed || {}));
  let okDoneDay = true, okDoneRoom = true;
  let prev = '', okIds = true, okDup = true, okDone = true, okLevel = true, okBudget = true, okDates = true, okRest = true, okExam = true, okReview = true, okSum = true, okEmpty = true;
  plan.days.forEach((d) => {
    if (!(d.date > prev) || d.date < today) okDates = false; prev = d.date;
    const wd = new Date(ms(d.date)).getUTCDay();
    const ov = (state.dayOverrides || {})[d.date];
    if (ov === undefined && (profile.restDays || []).includes(wd)) okRest = false;
    if (ov === 0) okRest = false;
    if (profile.examDate && d.date >= profile.examDate) okExam = false;
    if (!d.items.length && !(d.done && d.done.length)) okEmpty = false;
    if (d.done) {
      if (d.date !== today || !d.done.length) okDoneDay = false;
      if (d.done.some((i) => (state.completed || {})[i.unitId] !== today || i.minutes !== byId[i.unitId].minutes || i.kind !== 'done')) okDoneDay = false;
      if (d.doneMinutes !== d.done.reduce((a, i) => a + i.minutes, 0)) okDoneDay = false;
      const todayDone = Object.keys(state.completed || {}).filter((id) => byId[id] && state.completed[id] === today).length;
      if (d.done.length !== todayDone) okDoneDay = false;
      // Finishing a lesson never pulls more new work into today than the day had room for.
      const nm = d.items.filter((i) => i.kind === 'new').reduce((a, i) => a + i.minutes, 0);
      if (nm > Math.max(0, Math.floor(d.budget * P.PACES[profile.pace].newCapShare) - d.doneMinutes)) okDoneRoom = false;
      if (d.minutes + d.doneMinutes > Math.max(d.budget, d.doneMinutes)) okDoneRoom = false;
    }
    let sum = 0, nNew = 0;
    d.items.forEach((i) => {
      sum += i.minutes;
      if (!byId[i.unitId]) { okIds = false; return; }
      if (i.kind === 'new') {
        nNew++;
        if (seenNew.has(i.unitId)) okDup = false; seenNew.add(i.unitId);
        if (Object.prototype.hasOwnProperty.call(state.completed || {}, i.unitId) || (state.skipped || []).includes(i.unitId)) okDone = false;
        if (byId[i.unitId].section !== 'technique' && P.LEVELS.indexOf(byId[i.unitId].level) > target) okLevel = false;
        if (i.minutes !== byId[i.unitId].minutes) okSum = false;
      } else if (i.kind === 'review') {
        if (!learned.has(i.unitId)) okReview = false;
      } else okIds = false;
    });
    d.items.forEach((i) => { if (i.kind === 'new') learned.add(i.unitId); });
    if (sum !== d.minutes) okSum = false;
    const expectB = ov !== undefined ? ov : profile.minutesPerDay;
    if (d.budget !== expectB) okBudget = false;
    if (d.minutes > d.budget && !(nNew === 1 && d.items.length === 1 && d.oversize)) okBudget = false;
  });
  t(label + ': every lesson id exists', okIds);
  t(label + ': no lesson is given as new twice', okDup);
  t(label + ': completed and skipped lessons are never new', okDone);
  t(label + ': no lesson above the target level', okLevel);
  t(label + ': day never exceeds its minutes (one long lesson alone is the only exception)', okBudget);
  t(label + ': dates rise and start today or later', okDates);
  t(label + ': rest days and zero-minute days stay empty', okRest);
  t(label + ': nothing on or after the exam date', okExam);
  t(label + ': a review always follows the lesson it reviews', okReview);
  t(label + ': minutes add up', okSum);
  t(label + ': no empty day in the plan', okEmpty);
  t(label + ': lessons done today are listed on today, each once, with their minutes', okDoneDay);
  t(label + ': done + still-to-do today never exceeds the day', okDoneRoom);
  let okTech = true, okBlocks = true;
  // The cap binds a trick only while another section still has a lesson waiting after it.
  let lastOther = -1; plan.days.forEach((d, di) => { if (d.items.some((i) => i.kind === 'new' && i.section !== 'technique')) lastOther = di; });
  plan.days.forEach((d, di) => {
    const nw = d.items.filter((i) => i.kind === 'new');
    let lastNonTech = -1; nw.forEach((i, k) => { if (i.section !== 'technique') lastNonTech = k; });
    const bound = nw.filter((i, k) => i.section === 'technique' && (di < lastOther || k < lastNonTech)).length;
    if (bound > Math.max(1, Math.round(d.budget / 15))) okTech = false;
    const bl = P.groupDay(d);
    if (bl.reduce((s, b) => s + b.minutes, 0) !== d.minutes || bl.reduce((s, b) => s + b.items.length, 0) !== d.items.length || bl.length > 7) okBlocks = false;
  });
  let okRevCost = true, okRevCap = true; const pc = P.PACES[profile.pace];
  let lastNewDay = -1; plan.days.forEach((d, di) => { if (d.items.some((i) => i.kind === 'new')) lastNewDay = di; });
  plan.days.forEach((d, di) => {
    const rv = d.items.filter((i) => i.kind === 'review');
    rv.forEach((i) => { if (i.minutes !== Math.max(1, Math.round(byId[i.unitId].minutes * pc.reviewCost))) okRevCost = false; });
    if (di < lastNewDay && rv.reduce((s, i) => s + i.minutes, 0) > Math.floor(d.budget * pc.reviewShare)) okRevCap = false;
  });
  t(label + ': each review costs the pace\'s share of the lesson, at least 1 minute', okRevCost);
  t(label + ': reviews stay inside their share of the day while new lessons remain', okRevCap);
  t(label + ': exam tricks per day stay under the cap (unless only tricks are left)', okTech);
  t(label + ': screen blocks hold every item and every minute, 7 blocks at most', okBlocks);
  // Nothing vanishes: every eligible lesson is either scheduled or reported as not fitting.
  const el = P.eligibleUnits(idx, profile, state).units.map((u) => u.id).sort();
  const got = [...seenNew, ...plan.unscheduled].sort();
  t(label + ': scheduled + reported-unscheduled = all eligible lessons', JSON.stringify(el) === JSON.stringify(got), el.length + ' vs ' + got.length);
  t(label + ': fits flag is true only when nothing is left out', plan.fits === (plan.unscheduled.length === 0));
  if (!plan.fits && plan.minutesPerDayNeeded !== null) {
    const p2 = Object.assign({}, profile, { minutesPerDay: plan.minutesPerDayNeeded });
    t(label + ': the minutes-needed number really fits', P.buildPlan(idx, p2, state, today).fits === true, 'need=' + plan.minutesPerDayNeeded);
    if (plan.minutesPerDayNeeded - 1 > profile.minutesPerDay) {
      const p3 = Object.assign({}, profile, { minutesPerDay: plan.minutesPerDayNeeded - 1 });
      t(label + ': one minute less than needed does not fit', P.buildPlan(idx, p3, state, today).fits === false);
    }
  }
  // Same input, same plan.
  t(label + ': same input gives the same plan', JSON.stringify(P.buildPlan(idx, profile, state, today)) === JSON.stringify(plan));
}

// ---------- Named cases ----------
{
  const st = P.defaultState();
  const a = mk({ level: 'a2', targetClb: 7, examDate: '2027-03-06', minutesPerDay: 30 });
  const b = mk({ level: 'b1', targetClb: 5, examDate: '2027-01-20', minutesPerDay: 15 });
  const pa = P.buildPlan(idx, a, st, TODAY), pb = P.buildPlan(idx, b, st, TODAY);
  checkPlan('learner A', a, st, TODAY, pa); checkPlan('learner B', b, st, TODAY, pb);
  t('ACCEPTANCE two learners with different goals get different plans', JSON.stringify(pa.days) !== JSON.stringify(pb.days));
  t('learner B (target CLB 5) gets no B2 lessons', newIds(pb).every((id) => byId[id].section === 'technique' || byId[id].level !== 'b2'));
  t('learner B (already B1) is not given A2 lessons', newIds(pb).every((id) => byId[id].section === 'technique' || byId[id].level !== 'a2'));
  t('learner A fits before the exam', pa.fits === true);

  // "slower" typed today, after today's lessons are done, must change tomorrow.
  let s1 = st; pa.days[0].items.forEach((i) => { s1 = P.markComplete(idx, s1, i.unitId, TODAY).state; });
  const tomorrow = iso(ms(TODAY) + DAY);
  const reg = P.buildPlan(idx, a, s1, tomorrow);
  const cmd = P.applyCommand(idx, a, s1, { type: 'set_pace', value: 'slower' }, tomorrow);
  const slow = P.buildPlan(idx, cmd.profile, cmd.state, tomorrow);
  checkPlan('after slower', cmd.profile, cmd.state, tomorrow, slow);
  t('ACCEPTANCE typing slower changes tomorrow\'s lessons', JSON.stringify(reg.days[0].items) !== JSON.stringify(slow.days[0].items));
  t('slower gives fewer new minutes tomorrow', newMin(slow, 1) < newMin(reg, 1), newMin(slow, 1) + ' vs ' + newMin(reg, 1));
  t('slower gives fewer new minutes over the next 7 study days', newMin(slow, 7) < newMin(reg, 7));
  t('slower finishes new lessons later, not earlier', slow.lastNewLessonDate >= reg.lastNewLessonDate);
  const fastP = P.applyCommand(idx, a, s1, { type: 'set_pace', value: 'faster' }, tomorrow).profile;
  const fast = P.buildPlan(idx, fastP, s1, tomorrow);
  t('faster finishes new lessons no later than regular', fast.lastNewLessonDate <= reg.lastNewLessonDate, fast.lastNewLessonDate + ' vs ' + reg.lastNewLessonDate);

  // "more listening"
  const fl = P.applyCommand(idx, a, st, { type: 'focus', section: 'listening', value: 'more' }, TODAY);
  const pl = P.buildPlan(idx, fl.profile, fl.state, TODAY);
  t('more listening raises the listening share in the first 7 days', share(pl, 'listening', 7) > share(pa, 'listening', 7), share(pl, 'listening', 7).toFixed(3) + ' vs ' + share(pa, 'listening', 7).toFixed(3));
  const ll = P.applyCommand(idx, a, st, { type: 'focus', section: 'listening', value: 'less' }, TODAY);
  t('less listening lowers it', share(P.buildPlan(idx, ll.profile, ll.state, TODAY), 'listening', 7) < share(pa, 'listening', 7));
  const back = P.applyCommand(idx, fl.profile, fl.state, { type: 'focus', section: 'listening', value: 'normal' }, TODAY);
  t('focus normal restores the original plan', JSON.stringify(P.buildPlan(idx, back.profile, back.state, TODAY).days) === JSON.stringify(pa.days));

  // "I only have 10 minutes today" and "no time today"
  const ten = P.applyCommand(idx, a, st, { type: 'today_minutes', value: 10 }, TODAY);
  const pt = P.buildPlan(idx, ten.profile, ten.state, TODAY);
  t('10 minutes today: today is 10 or less, tomorrow is back to 30', pt.days[0].date === TODAY && pt.days[0].minutes <= 10 && pt.days[1].budget === 30);
  const zero = P.applyCommand(idx, a, st, { type: 'today_minutes', value: 0 }, TODAY);
  const pz = P.buildPlan(idx, zero.profile, zero.state, TODAY);
  t('no time today: plan starts tomorrow and loses nothing', pz.days[0].date === tomorrow && newIds(pz).length + pz.unscheduled.length === newIds(pa).length + pa.unscheduled.length);

  // Weak section from the diagnostic
  const weak = mk({ level: 'b1', targetClb: 7, examDate: '2027-03-06', sectionScores: { grammar: 40, vocabulary: 90, reading: 75, listening: 75 } });
  const pw = P.buildPlan(idx, weak, st, TODAY), pn = P.buildPlan(idx, mk({ level: 'b1', targetClb: 7, examDate: '2027-03-06' }), st, TODAY);
  checkPlan('weak grammar', weak, st, TODAY, pw);
  t('weak grammar: A2 grammar is brought back', newIds(pw).some((id) => byId[id].section === 'grammar' && byId[id].level === 'a2'));
  t('weak grammar: A2 vocabulary is not brought back', !newIds(pw).some((id) => byId[id].section === 'vocabulary' && byId[id].level === 'a2'));
  t('weak grammar: grammar share in week 1 is higher than without the diagnostic', share(pw, 'grammar', 7) > share(pn, 'grammar', 7));

  // Exam too close: says so, gives the minutes needed, hides nothing.
  const rush = mk({ level: 'a2', targetClb: 7, examDate: '2026-12-21', minutesPerDay: 20 });
  const pr = P.buildPlan(idx, rush, st, TODAY);
  checkPlan('exam in 14 days', rush, st, TODAY, pr);
  t('exam in 14 days: reports it does not fit', pr.fits === false && pr.warnings.includes('not_enough_time') && pr.unscheduledMinutes > 0);
  t('exam in 14 days: gives minutes a day needed', Number.isInteger(pr.minutesPerDayNeeded) && pr.minutesPerDayNeeded > 20, String(pr.minutesPerDayNeeded));
  const imp = mk({ level: 'a2', targetClb: 7, examDate: '2026-12-09', minutesPerDay: 20 });
  const pi = P.buildPlan(idx, imp, st, TODAY);
  t('exam in 2 days: says it is not possible, no false number', pi.fits === false && pi.warnings.includes('not_possible_before_exam') && pi.minutesPerDayNeeded === null);
  const past = P.buildPlan(idx, mk({ examDate: '2026-12-01' }), st, TODAY);
  t('exam date in the past: no days, clear warning', past.ok && past.days.length === 0 && past.warnings.includes('exam_passed'));

  // Rest days, skip, redo
  const rest = P.applyCommand(idx, a, st, { type: 'set_rest_days', value: [0, 6] }, TODAY);
  const prs = P.buildPlan(idx, rest.profile, rest.state, TODAY);
  checkPlan('weekends off', rest.profile, rest.state, TODAY, prs);
  t('weekends off: no Saturday or Sunday in the plan', prs.days.every((d) => ![0, 6].includes(new Date(ms(d.date)).getUTCDay())));
  const first = pa.days[0].items[0].unitId;
  const sk = P.applyCommand(idx, a, st, { type: 'skip_unit', unitId: first }, TODAY);
  t('skip a lesson: it leaves the plan', sk.ok && !newIds(P.buildPlan(idx, sk.profile, sk.state, TODAY)).includes(first));
  const rs = P.applyCommand(idx, sk.profile, sk.state, { type: 'restore_unit', unitId: first }, TODAY);
  t('restore a lesson: it comes back', rs.ok && newIds(P.buildPlan(idx, rs.profile, rs.state, TODAY)).includes(first));
  const done = P.markComplete(idx, st, first, TODAY).state;
  t('a completed lesson is not given again', !newIds(P.buildPlan(idx, a, done, tomorrow)).includes(first));
  const redo = P.applyCommand(idx, a, done, { type: 'redo_unit', unitId: first }, tomorrow);
  t('redo a lesson: it is given again', redo.ok && newIds(P.buildPlan(idx, redo.profile, redo.state, tomorrow)).includes(first));
  // Everything finished
  let all = st; idx.units.forEach((u) => { all = P.markComplete(idx, all, u.id, '2026-11-01').state; });
  const pe = P.buildPlan(idx, a, all, TODAY);
  t('all lessons done: no new lessons, says so', pe.ok && newIds(pe).length === 0 && pe.warnings.includes('no_lessons_left'));
  // 5 minutes a day still works
  const tiny = mk({ minutesPerDay: 5, examDate: null }); const ptn = P.buildPlan(idx, tiny, st, TODAY);
  checkPlan('5 minutes a day', tiny, st, TODAY, ptn);
  t('5 minutes a day: grammar still gets scheduled (not starved by reviews)', newIds(ptn).some((id) => byId[id].section === 'grammar'));
}

// ---------- Fairness: with no focus and no weak section, no section is left for the end ----------
{
  const st = P.defaultState();
  [5, 10, 15, 30, 60, 120].forEach((m) => ['slower', 'regular', 'faster'].forEach((pace) => {
    const p = mk({ minutesPerDay: m, pace: pace, examDate: null });
    const plan = P.buildPlan(idx, p, st, TODAY);
    const nd = plan.days.filter((d) => d.items.some((i) => i.kind === 'new'));
    const first = {}, lastDay = {};
    nd.forEach((d, i) => d.items.forEach((it) => { if (it.kind === 'new') { if (first[it.section] === undefined) first[it.section] = i; lastDay[it.section] = i; } }));
    const main = ['grammar', 'vocabulary', 'reading', 'listening', 'speaking'];
    t('fair ' + m + 'min ' + pace + ': plan completes inside a year', plan.fits === true, 'unscheduled ' + plan.unscheduled.length);
    t('fair ' + m + 'min ' + pace + ': every main section starts in the first 15% of days', main.every((s) => first[s] <= Math.max(5, nd.length * 0.15)), JSON.stringify(first) + ' of ' + nd.length);
    t('fair ' + m + 'min ' + pace + ': every main section runs to the last 15% of days', main.every((s) => lastDay[s] >= nd.length * 0.85 - 1), JSON.stringify(lastDay) + ' of ' + nd.length);
  }));
}

// ---------- Commands: bad input must change nothing ----------
{
  const p = mk({ examDate: '2027-03-06' }), s = P.defaultState();
  const bad = [null, 42, 'slower', {}, { type: 'set_pace', value: 'warp' }, { type: 'set_minutes', value: 100000 }, { type: 'set_minutes', value: 4 }, { type: 'set_minutes', value: '30' },
    { type: 'set_minutes', value: 30.5 }, { type: 'today_minutes', value: -1 }, { type: 'focus', section: 'maths', value: 'more' }, { type: 'focus', section: 'grammar', value: 'max' },
    { type: 'set_exam_date', value: '2026-12-07' }, { type: 'set_exam_date', value: '2020-01-01' }, { type: 'set_exam_date', value: '2031-01-01' }, { type: 'set_exam_date', value: '2027-02-30' },
    { type: 'set_exam_date', value: 'tomorrow' }, { type: 'set_target', value: 12 }, { type: 'set_target', value: 7.5 }, { type: 'set_level', value: 'c2' }, { type: 'set_rest_days', value: [0, 1, 2, 3, 4, 5] },
    { type: 'set_rest_days', value: [7] }, { type: 'set_rest_days', value: [1, 1] }, { type: 'skip_unit', unitId: 'does-not-exist' }, { type: 'skip_unit', unitId: '__proto__' }, { type: 'redo_unit', unitId: 'grammar-01' },
    { type: 'restore_unit', unitId: 'grammar-01' }, { type: 'delete_everything' }, { type: 'set_pace', value: ['slower'] }, { type: 'grant_premium', value: true }, { type: 'constructor' }, { type: 'toString' }];
  const before = JSON.stringify([p, s]);
  bad.forEach((c, i) => { const r = P.applyCommand(idx, p, s, c, TODAY); t('bad command ' + i + ' is refused', r.ok === false && typeof r.reason === 'string', JSON.stringify(c)); t('bad command ' + i + ' changes nothing', JSON.stringify([r.profile, r.state]) === before); });
  t('inputs are never mutated', JSON.stringify([p, s]) === before);
  const good = P.applyCommand(idx, p, s, { type: 'set_minutes', value: 45 }, TODAY);
  t('a good command returns new objects and leaves the old ones alone', good.ok && good.profile.minutesPerDay === 45 && p.minutesPerDay === 30);

  // AI output reader
  const R = (x) => P.readTutorOutput(x, idx, p, s, TODAY);
  t('AI output: plain text is refused', R('Sure, I will slow down!').ok === false);
  t('AI output: empty is refused', R('').ok === false);
  t('AI output: array is refused', R('[1,2]').ok === false);
  const mixed = R(JSON.stringify({ reply: 'ok', commands: [{ type: 'set_pace', value: 'slower' }, { type: 'set_minutes', value: 9999 }, { type: 'skip_unit', unitId: 'nope' }] }));
  t('AI output: good commands kept, bad ones refused with a reason', mixed.ok && mixed.commands.length === 1 && mixed.refused.length === 2 && mixed.profile.pace === 'slower' && mixed.profile.minutesPerDay === 30);
  const many = R(JSON.stringify({ reply: 'x'.repeat(5000), commands: Array.from({ length: 50 }, () => ({ type: 'set_pace', value: 'faster' })) }));
  t('AI output: at most 3 commands and a capped reply', many.commands.length + many.refused.length <= 3 && many.reply.length <= 1200);
  t('AI output: no commands field is fine', R('{"reply":"Le subjonctif..."}').ok && R('{"reply":"x"}').commands.length === 0);
  t('profile check catches bad profiles', P.buildPlan(idx, mk({ minutesPerDay: 0 }), s, TODAY).ok === false && P.buildPlan(idx, mk({ pace: 'x' }), s, TODAY).ok === false && P.buildPlan(idx, p, s, 'today').ok === false);
}

// ---------- Saved progress that was tampered with or corrupted ----------
{
  const p = mk({ examDate: '2027-03-06' });
  const dirty = { completed: { 'grammar-01': '2026-12-01', 'fake-lesson': '2026-12-01', 'grammar-02': 'yesterday', '__proto__': '2026-12-01' },
    skipped: ['reading-001', 'nope', 42, 'reading-001', 'grammar-01'], dayOverrides: { '2026-12-07': 99999, '2026-12-08': 10, 'soon': 5, '2026-12-09': -3, '2026-12-10': 2.5 } };
  const c = P.cleanState(idx, dirty);
  t('dirty progress: only real lessons with real dates survive', JSON.stringify(c.state.completed) === JSON.stringify({ 'grammar-01': '2026-12-01' }));
  t('dirty progress: skipped list keeps only real, not-completed lessons, once', JSON.stringify(c.state.skipped) === JSON.stringify(['reading-001']));
  t('dirty progress: only sane day overrides survive', JSON.stringify(c.state.dayOverrides) === JSON.stringify({ '2026-12-08': 10 }));
  const plan = P.buildPlan(idx, p, dirty, TODAY), cleanPlan = P.buildPlan(idx, p, c.state, TODAY);
  checkPlan('dirty progress', p, c.state, TODAY, cleanPlan);
  t('dirty progress: the plan equals the plan from the cleaned progress', JSON.stringify(plan.days) === JSON.stringify(cleanPlan.days));
  t('dirty progress: plan still builds and says progress had bad entries', plan.ok && plan.warnings.includes('saved_progress_had_bad_entries') && plan.days[0].budget === 30);
  [null, undefined, 7, 'x', [], { completed: [], skipped: {}, dayOverrides: 5 }, { completed: null }].forEach((junk, i) => {
    let ok = true; try { const r = P.buildPlan(idx, p, junk, TODAY); ok = r.ok === true && r.days.length > 0; } catch (e) { ok = false; }
    t('junk progress ' + i + ' does not crash the planner', ok);
  });
  t('command with a bad date for today is refused', P.applyCommand(idx, p, P.defaultState(), { type: 'today_minutes', value: 10 }, 'now').ok === false);
  t('command on a broken profile is refused', P.applyCommand(idx, { pace: 'x' }, P.defaultState(), { type: 'set_pace', value: 'slower' }, TODAY).ok === false);
  const sk = P.applyCommand(idx, p, P.defaultState(), { type: 'skip_unit', unitId: 'grammar-03' }, TODAY).state;
  const done = P.markComplete(idx, sk, 'grammar-03', TODAY).state;
  t('completing a skipped lesson removes it from skipped', done.completed['grammar-03'] === TODAY && !done.skipped.includes('grammar-03'));
}

// ---------- Finishing lessons today ----------
{
  const p = mk({ examDate: '2027-03-06' }); let s = P.defaultState();
  const a = P.buildPlan(idx, p, s, TODAY), first = a.days[0].items.filter((i) => i.kind === 'new').map((i) => i.unitId);
  s = P.markComplete(idx, s, first[0], TODAY).state;
  const b = P.buildPlan(idx, p, s, TODAY);
  t('done today: ticking one lesson removes it and adds nothing', JSON.stringify(b.days[0].items.map((i) => i.unitId)) === JSON.stringify(first.slice(1)));
  t('done today: the ticked lesson is listed as done', b.days[0].done.length === 1 && b.days[0].done[0].unitId === first[0] && b.days[0].doneMinutes === byId[first[0]].minutes);
  t('done today: tomorrow is the same as before the tick', JSON.stringify(b.days[1]) === JSON.stringify(a.days[1]));
  first.slice(1).forEach((id) => { s = P.markComplete(idx, s, id, TODAY).state; });
  const c = P.buildPlan(idx, p, s, TODAY);
  t('done today: all ticked, today has nothing left and is still shown', c.days[0].date === TODAY && c.days[0].items.length === 0 && c.days[0].done.length === first.length);
  t('done today: all ticked, tomorrow is still the same', JSON.stringify(c.days[1]) === JSON.stringify(a.days[1]));
  const next = iso(ms(TODAY) + DAY), d2 = P.buildPlan(idx, p, s, next);
  t('next morning: yesterday\'s ticks no longer count against the new day', d2.days[0].date === next && !d2.days[0].done && d2.days[0].items.some((i) => i.kind === 'new'));
  t('next morning: the plan is what tomorrow showed', JSON.stringify(d2.days[0].items.filter((i) => i.kind === 'new').map((i) => i.unitId)) === JSON.stringify(a.days[1].items.filter((i) => i.kind === 'new').map((i) => i.unitId)));
  // Extra work beyond the plan, and a zero-minute day.
  let s4 = P.defaultState(); idx.units.filter((u) => u.section === 'grammar').slice(0, 8).forEach((u) => { s4 = P.markComplete(idx, s4, u.id, TODAY).state; });
  const e = P.buildPlan(idx, p, s4, TODAY);
  t('done today: more done than the day holds, nothing more is asked today', e.days[0].date === TODAY && e.days[0].items.length === 0 && e.days[0].doneMinutes > 30);
  const r0 = P.applyCommand(idx, p, P.markComplete(idx, P.defaultState(), 'grammar-01', TODAY).state, { type: 'today_minutes', value: 0 }, TODAY);
  const z = P.buildPlan(idx, r0.profile, r0.state, TODAY);
  t('done today: on a no-study day a finished lesson is still shown as done', z.days[0].date === TODAY && z.days[0].items.length === 0 && z.days[0].done.length === 1 && z.days[0].budget === 0);
}

// ---------- Random learners ----------
function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let x = Math.imul(a ^ (a >>> 15), 1 | a); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; }
const rnd = rng(20261206);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const CMDS = [() => ({ type: 'set_pace', value: pick(['slower', 'regular', 'faster']) }), () => ({ type: 'set_minutes', value: 5 + Math.floor(rnd() * 120) }),
  () => ({ type: 'today_minutes', value: Math.floor(rnd() * 60) }), () => ({ type: 'focus', section: pick(P.SECTIONS), value: pick(['more', 'less', 'normal']) }),
  () => ({ type: 'skip_unit', unitId: pick(idx.units).id }), () => ({ type: 'set_rest_days', value: [...new Set([pick([0, 1, 2, 3, 4, 5, 6]), pick([0, 1, 2, 3, 4, 5, 6])])] }),
  () => ({ type: 'set_target', value: 4 + Math.floor(rnd() * 7) }), () => ({ type: 'set_level', value: pick(['a1', 'a2', 'b1', 'b2']) }),
  () => ({ type: 'set_exam_date', value: rnd() < 0.2 ? null : iso(ms(TODAY) + (2 + Math.floor(rnd() * 200)) * DAY) })];
for (let n = 0; n < N; n++) {
  let p = mk({ targetClb: 4 + Math.floor(rnd() * 7), level: pick(['a1', 'a2', 'b1', 'b2']), minutesPerDay: 5 + Math.floor(rnd() * 116),
    pace: pick(['slower', 'regular', 'faster']), examDate: rnd() < 0.25 ? null : iso(ms(TODAY) + (1 + Math.floor(rnd() * 240)) * DAY), restDays: rnd() < 0.3 ? [pick([0, 6])] : [] });
  if (rnd() < 0.6) { p.sectionScores = {}; ['grammar', 'vocabulary', 'reading', 'listening'].forEach((s) => { if (rnd() < 0.8) p.sectionScores[s] = Math.floor(rnd() * 101); }); }
  let s = P.defaultState(), today = TODAY;
  // Live through up to 4 days: complete some of what was planned, send some commands, replan.
  const steps = 1 + Math.floor(rnd() * 4);
  for (let k = 0; k < steps; k++) {
    const plan = P.buildPlan(idx, p, s, today);
    checkPlan('random', p, s, today, plan);
    if (!plan.ok) break;
    const td = plan.days.find((d) => d.date === today);
    if (td) {
      // Tick today's lessons one by one, in plan order. After each tick the rest of the plan must not move.
      const news = td.items.filter((i) => i.kind === 'new'), later = JSON.stringify(plan.days.filter((d) => d.date > today));
      let s2 = s, stable = true, laterSame = true, noRefill = true;
      news.forEach((i, k) => {
        s2 = P.markComplete(idx, s2, i.unitId, today).state;
        const q = P.buildPlan(idx, p, s2, today), qd = q.days.find((d) => d.date === today);
        const left = qd ? qd.items.filter((x) => x.kind === 'new').map((x) => x.unitId) : [];
        if (JSON.stringify(left) !== JSON.stringify(news.slice(k + 1).map((x) => x.unitId))) stable = false;
        if (JSON.stringify(q.days.filter((d) => d.date > today)) !== later) laterSame = false;
        if (k === news.length - 1) { checkPlan('random after ticking all of today', p, s2, today, q); if (left.length) noRefill = false; }
      });
      t('random: ticking today\'s lessons in order leaves the rest of today unchanged', stable);
      t('random: ticking today\'s lessons in order leaves every later day unchanged', laterSame);
      t('random: when today is finished, no new lesson appears today', noRefill);
      // Tick a random part of today, in random order. The plan must still obey every rule.
      let s3 = s; news.slice().sort(() => rnd() - 0.5).forEach((i) => { if (rnd() < 0.5) s3 = P.markComplete(idx, s3, i.unitId, today).state; });
      checkPlan('random after ticking part of today', p, s3, today, P.buildPlan(idx, p, s3, today));
      td.items.forEach((i) => { if (i.kind === 'new' && rnd() < 0.7) s = P.markComplete(idx, s, i.unitId, today).state; });
    }
    const nc = Math.floor(rnd() * 3);
    for (let c = 0; c < nc; c++) { const r = P.applyCommand(idx, p, s, pick(CMDS)(), today); if (r.ok) { p = r.profile; s = r.state; } }
    today = iso(ms(today) + DAY * (1 + Math.floor(rnd() * 3)));
    if (p.examDate && p.examDate <= today) break;
  }
}
console.log('planner tests: ' + pass + ' passed, ' + fail + ' failed' + (fail ? '  ' + JSON.stringify(fails) : ''));
process.exit(fail ? 1 : 0);
