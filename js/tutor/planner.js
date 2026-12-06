// TEF Master adaptive tutor: the plan engine.
// Pure functions, no network, no AI. The same file runs in the browser and in a server function.
// The AI never writes a plan. It only turns a learner's chat message into one of the
// commands below. This engine validates the command and rebuilds the plan from the lesson index.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TefPlanner = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var LEVELS = ['a1', 'a2', 'b1', 'b2', 'c1', 'c2'];
  var SECTIONS = ['grammar', 'vocabulary', 'reading', 'listening', 'speaking', 'technique'];
  // Review load is set so that the reviews a pace creates fit inside its review share.
  var PACES = {
    slower:  { reviewShare: 0.50, newCapShare: 0.5, reviewCost: 0.35, intervals: [1, 3, 7] },
    regular: { reviewShare: 0.33, newCapShare: 1.0, reviewCost: 0.25, intervals: [2, 7] },
    faster:  { reviewShare: 0.17, newCapShare: 1.0, reviewCost: 0.20, intervals: [5] }
  };
  var LIMITS = { minMinutes: 5, maxMinutes: 240, horizonDays: 365, maxExamDays: 730, maxRestDays: 5, maxCommands: 3, maxReply: 1200 };
  var DAY = 86400000;

  function isIso(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(toMs(s)) && iso(toMs(s)) === s; }
  function toMs(s) { var p = s.split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]); }
  function iso(ms) { return new Date(ms).toISOString().slice(0, 10); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function levelIdx(l) { return LEVELS.indexOf(l); }
  function clbToLevel(clb) { if (clb >= 9) return 'c1'; if (clb >= 7) return 'b2'; if (clb >= 5) return 'b1'; return 'a2'; }

  function defaultProfile() {
    return { targetClb: 7, level: 'a2', sectionScores: {}, examDate: null, minutesPerDay: 30, pace: 'regular', focus: {}, restDays: [] };
  }
  function defaultState() { return { completed: {}, skipped: [], dayOverrides: {} }; }

  // Returns a list of problems. Empty list means the profile is usable.
  function checkProfile(p) {
    var e = [];
    if (!p || typeof p !== 'object') return ['profile missing'];
    if (!(Number.isInteger(p.targetClb) && p.targetClb >= 4 && p.targetClb <= 10)) e.push('targetClb must be a whole number 4 to 10');
    if (levelIdx(p.level) < 0 || levelIdx(p.level) > 3) e.push('level must be a1, a2, b1 or b2');
    if (!(Number.isInteger(p.minutesPerDay) && p.minutesPerDay >= LIMITS.minMinutes && p.minutesPerDay <= LIMITS.maxMinutes)) e.push('minutesPerDay must be 5 to 240');
    if (!PACES[p.pace]) e.push('pace must be slower, regular or faster');
    if (p.examDate !== null && !isIso(p.examDate)) e.push('examDate must be YYYY-MM-DD or null');
    if (!Array.isArray(p.restDays) || p.restDays.length > LIMITS.maxRestDays || p.restDays.some(function (d) { return !Number.isInteger(d) || d < 0 || d > 6; }) || new Set(p.restDays).size !== p.restDays.length) e.push('restDays must be up to 5 different weekdays 0 to 6');
    var f = p.focus || {};
    Object.keys(f).forEach(function (s) { if (SECTIONS.indexOf(s) < 0 || ['more', 'less'].indexOf(f[s]) < 0) e.push('focus entry not valid: ' + s); });
    var sc = p.sectionScores || {};
    Object.keys(sc).forEach(function (s) { if (SECTIONS.indexOf(s) < 0 || typeof sc[s] !== 'number' || sc[s] < 0 || sc[s] > 100) e.push('sectionScores entry not valid: ' + s); });
    return e;
  }

  // Saved progress can come back from a browser, so it is cleaned before use.
  // Unknown lessons, bad dates and out-of-range minutes are dropped and counted.
  function cleanState(index, state) {
    var ids = new Set(index.units.map(function (u) { return u.id; }));
    var out = { completed: {}, skipped: [], dayOverrides: {} }, dropped = 0;
    var st = (state && typeof state === 'object' && !Array.isArray(state)) ? state : {};
    var c = (st.completed && typeof st.completed === 'object' && !Array.isArray(st.completed)) ? st.completed : {};
    Object.keys(c).forEach(function (id) { if (ids.has(id) && isIso(c[id])) out.completed[id] = c[id]; else dropped++; });
    (Array.isArray(st.skipped) ? st.skipped : []).forEach(function (id) {
      if (typeof id === 'string' && ids.has(id) && out.skipped.indexOf(id) < 0 && !Object.prototype.hasOwnProperty.call(out.completed, id)) out.skipped.push(id); else dropped++;
    });
    var o = (st.dayOverrides && typeof st.dayOverrides === 'object' && !Array.isArray(st.dayOverrides)) ? st.dayOverrides : {};
    Object.keys(o).forEach(function (d) { if (isIso(d) && Number.isInteger(o[d]) && o[d] >= 0 && o[d] <= LIMITS.maxMinutes) out.dayOverrides[d] = o[d]; else dropped++; });
    return { state: out, dropped: dropped };
  }

  function sectionMult(profile, s) {
    var m = 1, sc = (profile.sectionScores || {})[s], f = (profile.focus || {})[s];
    if (typeof sc === 'number') { if (sc < 60) m *= 1.5; else if (sc >= 85) m *= 0.7; }
    if (f === 'more') m *= 1.6; else if (f === 'less') m *= 0.5;
    return m;
  }

  // Which lessons this learner should still do, and why the others are left out.
  function eligibleUnits(index, profile, state) {
    var target = levelIdx(clbToLevel(profile.targetClb)), cur = levelIdx(profile.level);
    var skipped = new Set(state.skipped || []), completed = state.completed || {};
    var out = [], left = { above_target: 0, completed: 0, skipped: 0, below_level: 0 };
    index.units.forEach(function (u) {
      if (Object.prototype.hasOwnProperty.call(completed, u.id)) { left.completed++; return; }
      if (skipped.has(u.id)) { left.skipped++; return; }
      if (u.section !== 'technique') {
        var li = levelIdx(u.level);
        if (li > target) { left.above_target++; return; }
        var sc = (profile.sectionScores || {})[u.section];
        var weak = typeof sc === 'number' && sc < 60;
        if (li < cur && !weak) { left.below_level++; return; }
      }
      out.push(u);
    });
    return { units: out, leftOut: left };
  }

  function corePlan(index, profile, state, today) {
    var pace = PACES[profile.pace];
    var el = eligibleUnits(index, profile, state);
    var byId = {}; index.units.forEach(function (u) { byId[u.id] = u; });
    var queues = {}, total = {}, done = {}, ptr = {};
    SECTIONS.forEach(function (s) { queues[s] = []; total[s] = 0; done[s] = 0; ptr[s] = 0; });
    el.units.forEach(function (u) { queues[u.section].push(u); total[u.section] += u.minutes; });
    SECTIONS.forEach(function (s) { queues[s].sort(function (a, b) { return (levelIdx(a.level) - levelIdx(b.level)) || (a.order - b.order) || (a.id < b.id ? -1 : 1); }); });

    var t0 = toMs(today);
    var last = profile.examDate ? toMs(profile.examDate) - DAY : t0 + (LIMITS.horizonDays - 1) * DAY;
    var warnings = [];
    if (profile.examDate && toMs(profile.examDate) <= t0) warnings.push('exam_passed');
    if (levelIdx(profile.level) > levelIdx(clbToLevel(profile.targetClb))) warnings.push('already_above_target');

    // Reviews owed for lessons finished before today.
    var reviewQ = [];
    Object.keys(state.completed || {}).forEach(function (id) {
      var u = byId[id], c = state.completed[id];
      if (!u || !isIso(c)) return;
      var learned = toMs(c), since = Math.round((t0 - learned) / DAY);
      for (var k = 0; k < pace.intervals.length; k++) {
        if (pace.intervals[k] >= since) { reviewQ.push({ unitId: id, learned: learned, stage: k, due: learned + pace.intervals[k] * DAY }); break; }
      }
    });

    // Lessons already finished today. They use up today's time, so finishing a lesson
    // never pulls a new one into the same day.
    var doneToday = Object.keys(state.completed || {}).filter(function (id) { return byId[id] && state.completed[id] === today; }).sort();
    var doneItems = doneToday.map(function (id) { var u = byId[id]; return { unitId: u.id, kind: 'done', minutes: u.minutes, section: u.section, title: u.title, page: u.page, locator: u.locator }; });
    var doneMin = doneItems.reduce(function (a, i) { return a + i.minutes; }, 0);
    // Progress per section counts every finished lesson, so the plan a learner saw for tomorrow
    // is still the plan when tomorrow comes.
    Object.keys(state.completed || {}).forEach(function (id) { var u = byId[id]; if (u) { total[u.section] += u.minutes; done[u.section] += u.minutes; } });

    var rest = new Set(profile.restDays || []), overrides = state.dayOverrides || {};
    var days = [], scheduled = [];
    function remaining() { return SECTIONS.some(function (s) { return ptr[s] < queues[s].length; }); }

    for (var d = t0; d <= last; d += DAY) {
      var isToday = d === t0, hasDone = isToday && doneItems.length > 0;
      if (!remaining() && reviewQ.length === 0 && !hasDone) break;
      var date = iso(d);
      var B = Object.prototype.hasOwnProperty.call(overrides, date) ? overrides[date] : (rest.has(new Date(d).getUTCDay()) ? 0 : profile.minutesPerDay);
      if (!(B > 0)) {
        if (hasDone) days.push({ date: date, budget: 0, minutes: 0, oversize: false, items: [], done: doneItems, doneMinutes: doneMin });
        continue;
      }

      // 1. Reviews that are due, up to the review share of the day.
      // Once every new lesson is done, the whole day is free for review
      // (from the next day on: finishing the last lesson does not add reviews to the same day).
      var reviewCap = (remaining() || hasDone) ? Math.floor(B * pace.reviewShare) : B, R = 0, served = [];
      var due = reviewQ.filter(function (r) { return r.due <= d; }).sort(function (a, b) { return (a.due - b.due) || (a.unitId < b.unitId ? -1 : 1); });
      due.forEach(function (r) {
        var cost = Math.max(1, Math.round(byId[r.unitId].minutes * pace.reviewCost));
        if (R + cost <= reviewCap) { R += cost; served.push({ r: r, cost: cost }); }
      });

      // 2. New lessons. The section that is furthest behind always opens the day, even if its
      //    lesson is long. Shorter lessons from other sections then fill the room that is left.
      //    Exam tricks are capped per day so a day is not a pile of two-minute items.
      var newCap = Math.min(B - R, Math.floor(B * pace.newCapShare)), N = hasDone ? doneMin : 0, fresh = [], oversize = false;
      var techCount = hasDone ? doneItems.filter(function (i) { return i.section === 'technique'; }).length : 0, techCap = Math.max(1, Math.round(B / 15));
      while (true) {
        var open = SECTIONS.filter(function (s) { return ptr[s] < queues[s].length; });
        var onlyTech = open.length === 1 && open[0] === 'technique';
        var cands = open.filter(function (s) { return !(s === 'technique' && !onlyTech && techCount >= techCap); }).map(function (s) {
          return { s: s, key: (total[s] ? done[s] / total[s] : 1) / sectionMult(profile, s), i: SECTIONS.indexOf(s) };
        }).sort(function (a, b) { return (a.key - b.key) || (a.i - b.i); });
        if (!cands.length) break;
        var pick = null;
        if (N === 0) { pick = cands[0].s; if (queues[pick][ptr[pick]].minutes > newCap) oversize = true; }
        else { for (var c = 0; c < cands.length; c++) { if (N + queues[cands[c].s][ptr[cands[c].s]].minutes <= newCap) { pick = cands[c].s; break; } } }
        if (!pick) break;
        var u = queues[pick][ptr[pick]++];
        N += u.minutes; done[pick] += u.minutes; fresh.push(u);
        if (pick === 'technique') techCount++;
        if (oversize) break;
      }
      // A lesson longer than the day's room takes the whole day. Reviews wait.
      // The same holds when the learner has already done more today than the day had room for.
      if ((oversize || hasDone) && R + N > B) { served = []; R = 0; }
      var newMin = N - (hasDone ? doneMin : 0);

      var items = [];
      served.forEach(function (x) {
        var u = byId[x.r.unitId];
        items.push({ unitId: u.id, kind: 'review', minutes: x.cost, section: u.section, title: u.title, page: u.page, locator: u.locator });
        var next = x.r.stage + 1;
        if (next < pace.intervals.length) { x.r.stage = next; x.r.due = Math.max(d + DAY, x.r.learned + pace.intervals[next] * DAY); }
        else reviewQ.splice(reviewQ.indexOf(x.r), 1);
      });
      fresh.forEach(function (u) {
        items.push({ unitId: u.id, kind: 'new', minutes: u.minutes, section: u.section, title: u.title, page: u.page, locator: u.locator });
        scheduled.push(u.id);
        reviewQ.push({ unitId: u.id, learned: d, stage: 0, due: d + pace.intervals[0] * DAY });
      });
      if (items.length || hasDone) {
        var day = { date: date, budget: B, minutes: R + newMin, oversize: oversize && R + N > B, items: items };
        if (hasDone) { day.done = doneItems; day.doneMinutes = doneMin; }
        days.push(day);
      }
    }

    var sched = new Set(scheduled);
    var unscheduled = el.units.filter(function (u) { return !sched.has(u.id); });
    return {
      days: days, scheduled: scheduled, unscheduled: unscheduled.map(function (u) { return u.id; }),
      unscheduledMinutes: unscheduled.reduce(function (s, u) { return s + u.minutes; }, 0),
      eligibleCount: el.units.length, leftOut: el.leftOut, warnings: warnings
    };
  }

  // Build the plan. `today` is YYYY-MM-DD so the result never depends on the clock.
  function buildPlan(index, profile, state, today) {
    var errs = checkProfile(profile);
    if (!isIso(today)) errs.push('today must be YYYY-MM-DD');
    if (errs.length) return { ok: false, errors: errs };
    var cs = cleanState(index, state); state = cs.state;
    var r = corePlan(index, profile, state, today);
    if (cs.dropped) r.warnings.push('saved_progress_had_bad_entries');
    var fits = r.unscheduled.length === 0;
    var need = null;
    if (!fits && r.warnings.indexOf('exam_passed') < 0) {
      r.warnings.push('not_enough_time');
      var lo = profile.minutesPerDay + 1, hi = LIMITS.maxMinutes, p2 = clone(profile);
      p2.minutesPerDay = hi;
      if (corePlan(index, p2, state, today).unscheduled.length === 0) {
        while (lo < hi) { var mid = (lo + hi) >> 1; p2.minutesPerDay = mid; if (corePlan(index, p2, state, today).unscheduled.length === 0) hi = mid; else lo = mid + 1; }
        need = lo;
      } else r.warnings.push('not_possible_before_exam');
    }
    if (r.eligibleCount === 0) r.warnings.push('no_lessons_left');
    var newDays = r.days.filter(function (d) { return d.items.some(function (i) { return i.kind === 'new'; }); });
    return {
      ok: true, today: today, fits: fits, minutesPerDayNeeded: need, warnings: r.warnings,
      lastNewLessonDate: newDays.length ? newDays[newDays.length - 1].date : null,
      newMinutes: r.days.reduce(function (s, d) { return s + d.items.filter(function (i) { return i.kind === 'new'; }).reduce(function (a, i) { return a + i.minutes; }, 0); }, 0),
      eligibleCount: r.eligibleCount, leftOut: r.leftOut,
      unscheduled: r.unscheduled, unscheduledMinutes: r.unscheduledMinutes, days: r.days
    };
  }

  // Check one command from the chat. Returns { ok, reason }.
  function checkCommand(cmd, index, profile, state, today) {
    state = cleanState(index, state).state;
    if (!cmd || typeof cmd !== 'object' || typeof cmd.type !== 'string') return { ok: false, reason: 'not a command' };
    if (!isIso(today)) return { ok: false, reason: 'today must be YYYY-MM-DD' };
    if (checkProfile(profile).length) return { ok: false, reason: 'profile not valid' };
    var v = cmd.value, ids = null;
    function has(id) { if (!ids) { ids = new Set(index.units.map(function (u) { return u.id; })); } return typeof id === 'string' && ids.has(id); }
    switch (cmd.type) {
      case 'none': return { ok: true };
      case 'set_pace': return PACES[v] && typeof v === 'string' ? { ok: true } : { ok: false, reason: 'pace must be slower, regular or faster' };
      case 'set_minutes': return Number.isInteger(v) && v >= LIMITS.minMinutes && v <= LIMITS.maxMinutes ? { ok: true } : { ok: false, reason: 'minutes must be 5 to 240' };
      case 'today_minutes': return Number.isInteger(v) && v >= 0 && v <= LIMITS.maxMinutes ? { ok: true } : { ok: false, reason: 'minutes today must be 0 to 240' };
      case 'focus': return SECTIONS.indexOf(cmd.section) >= 0 && ['more', 'less', 'normal'].indexOf(v) >= 0 ? { ok: true } : { ok: false, reason: 'focus needs a known section and more, less or normal' };
      case 'set_exam_date': return (v === null || (isIso(v) && toMs(v) > toMs(today) && toMs(v) <= toMs(today) + LIMITS.maxExamDays * DAY)) ? { ok: true } : { ok: false, reason: 'exam date must be a future date within two years' };
      case 'set_target': return Number.isInteger(v) && v >= 4 && v <= 10 ? { ok: true } : { ok: false, reason: 'target CLB must be 4 to 10' };
      case 'set_level': return typeof v === 'string' && levelIdx(v) >= 0 && levelIdx(v) <= 3 ? { ok: true } : { ok: false, reason: 'level must be a1, a2, b1 or b2' };
      case 'set_rest_days': return Array.isArray(v) && v.length <= LIMITS.maxRestDays && v.every(function (d) { return Number.isInteger(d) && d >= 0 && d <= 6; }) && new Set(v).size === v.length ? { ok: true } : { ok: false, reason: 'rest days must be up to 5 different weekdays' };
      case 'skip_unit': return has(cmd.unitId) ? (Object.prototype.hasOwnProperty.call(state.completed || {}, cmd.unitId) ? { ok: false, reason: 'lesson already completed' } : { ok: true }) : { ok: false, reason: 'unknown lesson' };
      case 'restore_unit': return has(cmd.unitId) && (state.skipped || []).indexOf(cmd.unitId) >= 0 ? { ok: true } : { ok: false, reason: 'lesson is not skipped' };
      case 'redo_unit': return has(cmd.unitId) && Object.prototype.hasOwnProperty.call(state.completed || {}, cmd.unitId) ? { ok: true } : { ok: false, reason: 'lesson is not completed' };
      default: return { ok: false, reason: 'unknown command type' };
    }
  }

  // Apply one command. Never changes its inputs. A refused command returns the inputs unchanged.
  function applyCommand(index, profile, state, cmd, today) {
    var chk = checkCommand(cmd, index, profile, state, today);
    if (!chk.ok) return { ok: false, reason: chk.reason, profile: profile, state: state };
    var p = clone(profile), s = cleanState(index, state).state;
    p.focus = p.focus || {};
    switch (cmd.type) {
      case 'set_pace': p.pace = cmd.value; break;
      case 'set_minutes': p.minutesPerDay = cmd.value; break;
      case 'today_minutes': s.dayOverrides[today] = cmd.value; break;
      case 'focus': if (cmd.value === 'normal') delete p.focus[cmd.section]; else p.focus[cmd.section] = cmd.value; break;
      case 'set_exam_date': p.examDate = cmd.value; break;
      case 'set_target': p.targetClb = cmd.value; break;
      case 'set_level': p.level = cmd.value; break;
      case 'set_rest_days': p.restDays = cmd.value.slice().sort(); break;
      case 'skip_unit': if (s.skipped.indexOf(cmd.unitId) < 0) s.skipped.push(cmd.unitId); break;
      case 'restore_unit': s.skipped = s.skipped.filter(function (x) { return x !== cmd.unitId; }); break;
      case 'redo_unit': delete s.completed[cmd.unitId]; break;
    }
    return { ok: true, profile: p, state: s };
  }

  function markComplete(index, state, unitId, date) {
    if (!index.units.some(function (u) { return u.id === unitId; }) || !isIso(date)) return { ok: false, state: state };
    var s = cleanState(index, state).state;
    s.skipped = s.skipped.filter(function (x) { return x !== unitId; });
    if (!s.completed[unitId]) s.completed[unitId] = date;
    return { ok: true, state: s };
  }

  // For the screen: a day's items grouped into a few blocks (reviews together, then one block per section).
  function groupDay(day) {
    var blocks = [], rev = day.items.filter(function (i) { return i.kind === 'review'; });
    if (rev.length) blocks.push({ kind: 'review', section: null, minutes: rev.reduce(function (s, i) { return s + i.minutes; }, 0), items: rev });
    SECTIONS.forEach(function (sec) {
      var it = day.items.filter(function (i) { return i.kind === 'new' && i.section === sec; });
      if (it.length) blocks.push({ kind: 'new', section: sec, minutes: it.reduce(function (s, i) { return s + i.minutes; }, 0), items: it });
    });
    return blocks;
  }

  // Read the AI's answer. It must be JSON: { "reply": "...", "commands": [ ... ] }.
  // Anything else is refused. Valid commands are returned; invalid ones are listed with the reason.
  function readTutorOutput(text, index, profile, state, today) {
    var obj;
    try { obj = JSON.parse(String(text)); } catch (e) { return { ok: false, reason: 'not JSON', reply: '', commands: [], refused: [] }; }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, reason: 'not an object', reply: '', commands: [], refused: [] };
    var reply = typeof obj.reply === 'string' ? obj.reply.slice(0, LIMITS.maxReply) : '';
    var list = Array.isArray(obj.commands) ? obj.commands.slice(0, LIMITS.maxCommands) : [];
    var good = [], bad = [], p = profile, s = state;
    list.forEach(function (c) {
      var r = applyCommand(index, p, s, c, today);
      if (r.ok) { good.push(c); p = r.profile; s = r.state; } else bad.push({ command: c, reason: r.reason });
    });
    return { ok: true, reply: reply, commands: good, refused: bad, profile: p, state: s };
  }

  return {
    LEVELS: LEVELS, SECTIONS: SECTIONS, PACES: PACES, LIMITS: LIMITS,
    clbToLevel: clbToLevel, defaultProfile: defaultProfile, defaultState: defaultState, checkProfile: checkProfile,
    eligibleUnits: eligibleUnits, buildPlan: buildPlan, checkCommand: checkCommand, applyCommand: applyCommand,
    markComplete: markComplete, readTutorOutput: readTutorOutput, groupDay: groupDay, cleanState: cleanState, isIso: isIso
  };
});
