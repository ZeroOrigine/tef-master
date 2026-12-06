/* TEF Master - My Plan page.
   The plan is built in the browser by planner.js. It costs nothing and cannot invent a lesson.
   The coach chat sends one message to the server and gets back a reply plus checked commands.
   Every piece of text is written with textContent. Nothing from the coach or the learner is ever run as HTML. */
(function () {
  'use strict';
  var P = window.TefPlanner;
  var BUY = 'https://buy.stripe.com/cNi6oI3KEgmEc73fTw6sw02';
  var CHAT_URL = '/.netlify/functions/tutor-chat';
  var CHAT_KEY = 'tef_plan_chat';
  var SEC = { grammar: ['📘', 'Grammar'], vocabulary: ['📗', 'Vocabulary'], reading: ['📖', 'Reading'], listening: ['🎧', 'Listening'], speaking: ['💬', 'Speaking'], technique: ['🎪', 'Exam tricks'] };
  var WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var FREE_DAYS = 3;

  var INDEX = null, byId = {}, app = null;
  var S = { profile: null, state: null, undo: null };
  var ui = { editing: false, showDays: 7, sending: false, usage: null, endsOn: null, chatLocked: null, note: null, flash: {}, chat: [], imported: 0 };

  /* ---------- small helpers ---------- */
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function todayLocal() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function addDays(isoDate, n) { var p = isoDate.split('-'); var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]) + n * 86400000); return d.toISOString().slice(0, 10); }
  function daysBetween(a, b) { var x = a.split('-'), y = b.split('-'); return Math.round((Date.UTC(+y[0], +y[1] - 1, +y[2]) - Date.UTC(+x[0], +x[1] - 1, +x[2])) / 86400000); }
  function niceDate(isoDate, withYear) { var p = isoDate.split('-'); var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])); return WD[d.getUTCDay()].slice(0, 3) + ' ' + (+p[2]) + ' ' + MON[+p[1] - 1] + (withYear ? ' ' + p[0] : ''); }
  function dayName(isoDate, today) { if (isoDate === today) return 'Today'; if (isoDate === addDays(today, 1)) return 'Tomorrow'; return niceDate(isoDate); }
  function mins(n) { if (n < 60) return n + ' min'; var h = Math.floor(n / 60), m = n % 60; return h + ' h' + (m ? ' ' + m + ' min' : ''); }
  function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }
  function email() { try { return localStorage.getItem('tef_verified_email') || null; } catch (e) { return null; } }
  function isPaid() { return !!email(); }

  // h('div', {class:'x', onclick:fn}, child, 'text', [more]) - builds DOM, text only.
  function h(tag, attrs) {
    var el = document.createElement(tag), k;
    attrs = attrs || {};
    for (k in attrs) {
      if (!Object.prototype.hasOwnProperty.call(attrs, k) || attrs[k] == null || attrs[k] === false) continue;
      if (k === 'class') el.className = attrs[k];
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), attrs[k]);
      else if (k === 'checked' || k === 'disabled' || k === 'value' || k === 'selected') el[k] = attrs[k];
      else el.setAttribute(k, attrs[k] === true ? '' : attrs[k]);
    }
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { add(el, x); }); return; }
    el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }

  /* ---------- saving ---------- */
  function load() {
    var t = null;
    try { t = TEFProgress.getAll().tutor; } catch (e) { t = null; }
    if (t && typeof t === 'object' && P.checkProfile(t.profile).length === 0) {
      S.profile = t.profile; S.state = P.cleanState(INDEX, t.state).state;
    }
    try { var c = JSON.parse(localStorage.getItem(CHAT_KEY) || '[]'); ui.chat = Array.isArray(c) ? c.filter(function (m) { return m && typeof m.text === 'string' && (m.role === 'user' || m.role === 'assistant'); }).slice(-30) : []; } catch (e2) { ui.chat = []; }
  }
  function persist(action, details) {
    try {
      var d = TEFProgress.getAll();
      d.tutor = { v: 1, profile: S.profile, state: S.state, updatedAt: new Date().toISOString() };
      TEFProgress.save(d, action || null, details || null);
    } catch (e) { /* storage full or blocked: the plan still works for this visit */ }
  }
  function saveChat() { try { localStorage.setItem(CHAT_KEY, JSON.stringify(ui.chat.slice(-30))); } catch (e) { /* not essential */ } }

  /* ---------- what the learner already told the site ---------- */
  function fromDiagnostic() {
    var d; try { d = TEFProgress.getAll().diagnostic; } catch (e) { return null; }
    if (!d || !d.level) return null;
    var raw = String(d.level).toLowerCase().replace(/[^a-c0-9]/g, '').slice(0, 2);
    var level = ['a1', 'a2', 'b1', 'b2'].indexOf(raw) >= 0 ? raw : (raw === 'c1' || raw === 'c2' ? 'b2' : null);
    if (!level) return null;
    var scores = {}, last = null;
    (d.scores || []).forEach(function (s) { if (s && s.date && (!last || s.date > last.date)) last = s; });
    if (last) Object.keys(last).forEach(function (k) {
      var sec = k.toLowerCase(), v = last[k];
      if (P.SECTIONS.indexOf(sec) >= 0 && v && v.t > 0) scores[sec] = Math.max(0, Math.min(100, Math.round(v.c / v.t * 100)));
    });
    return { level: level, shown: String(d.level).toUpperCase(), scores: scores, date: d.lastDate ? String(d.lastDate).slice(0, 10) : null };
  }
  // Lessons already finished on the lesson pages, before the plan existed.
  function alreadyDone() {
    var d, ids = []; try { d = TEFProgress.getAll(); } catch (e) { return ids; }
    function has(list, v) { return (list || []).map(String).indexOf(String(v)) >= 0; }
    INDEX.units.forEach(function (u) {
      var L = u.locator || {};
      if (u.section === 'grammar' && has(d.grammar && d.grammar.completed, L.index)) ids.push(u.id);
      else if (u.section === 'reading' && has(d.reading && d.reading.completed, L.id)) ids.push(u.id);
      else if (u.section === 'listening' && has(d.listening && d.listening.completed, L.id)) ids.push(u.id);
      else if (u.section === 'speaking' && has(d.conversations && d.conversations.practiced, L.id)) ids.push(u.id);
    });
    return ids;
  }

  /* ---------- changing the plan ---------- */
  function plan() { return P.buildPlan(INDEX, S.profile, S.state, todayLocal()); }
  function nextStudyDay(pl, today) { for (var i = 0; i < pl.days.length; i++) if (pl.days[i].date > today && pl.days[i].items.length) return pl.days[i]; return null; }
  function daySummary(d) { return d ? plural(d.items.length, 'activity').replace('activitys', 'activities') + ', ' + mins(d.minutes) : 'nothing planned'; }
  function paceWord(p) { return p === 'regular' ? 'normal' : p; }
  function signIn() { if (typeof showAccessGate === 'function') showAccessGate(); else window.location.href = '/index.html#access'; }
  function words(cmd) {
    var t = cmd.type, v = cmd.value, u = byId[cmd.unitId];
    if (t === 'set_pace') return 'Pace: ' + paceWord(v);
    if (t === 'set_minutes') return v + ' minutes a day';
    if (t === 'today_minutes') return v === 0 ? 'No study today' : 'Today only: ' + v + ' minutes';
    if (t === 'focus') return (v === 'normal' ? 'Normal amount of ' : v === 'more' ? 'More ' : 'Less ') + SEC[cmd.section][1].toLowerCase();
    if (t === 'set_exam_date') return v ? 'Exam date: ' + niceDate(v, true) : 'No exam date';
    if (t === 'set_target') return 'Target: CLB ' + v;
    if (t === 'set_level') return 'Level: ' + String(v).toUpperCase();
    if (t === 'set_rest_days') return v.length ? 'Rest days: ' + v.map(function (x) { return WD[x]; }).join(', ') : 'No rest days';
    if (t === 'skip_unit') return 'Skipped: ' + (u ? u.title : cmd.unitId);
    if (t === 'restore_unit') return 'Back in the plan: ' + (u ? u.title : cmd.unitId);
    if (t === 'redo_unit') return 'To do again: ' + (u ? u.title : cmd.unitId);
    return '';
  }
  // Apply commands through the engine. Returns a short note that says what changed, or null.
  function applyAll(cmds, action) {
    var today = todayLocal(), before = plan(), p = S.profile, s = S.state, done = [];
    (cmds || []).forEach(function (c) { var r = P.applyCommand(INDEX, p, s, c, today); if (r.ok && c.type !== 'none') { p = r.profile; s = r.state; done.push(c); } });
    if (!done.length) return null;
    S.undo = { profile: S.profile, state: S.state };
    S.profile = p; S.state = s; persist(action || 'plan_changed', { changes: done.map(function (c) { return c.type; }) });
    var after = plan(), a = nextStudyDay(before, today), b = nextStudyDay(after, today);
    var bt = before.days.filter(function (d) { return d.date === today; })[0], at = after.days.filter(function (d) { return d.date === today; })[0];
    var lines = done.map(words).filter(Boolean);
    if (JSON.stringify(bt && bt.items) !== JSON.stringify(at && at.items)) { lines.push('Today: ' + daySummary(bt) + ' → ' + daySummary(at)); ui.flash[today] = true; }
    if (b && JSON.stringify(a && a.items) !== JSON.stringify(b.items)) { lines.push(dayName(b.date, today) + ': ' + (a && a.date === b.date ? daySummary(a) + ' → ' : '') + daySummary(b)); ui.flash[b.date] = true; }
    if (before.lastNewLessonDate !== after.lastNewLessonDate && after.lastNewLessonDate) lines.push('New lessons now end on ' + niceDate(after.lastNewLessonDate, true));
    return lines.join(' · ');
  }
  function quick(cmds) { ui.flash = {}; var note = applyAll(cmds, 'plan_changed'); ui.note = note || 'Nothing to change.'; render(); }
  function undo() { if (!S.undo) return; S.profile = S.undo.profile; S.state = S.undo.state; S.undo = null; persist('plan_undo'); ui.flash = {}; ui.note = 'Last change undone.'; render(); }
  function tick(unitId, on) {
    var today = todayLocal();
    if (on) S.state = P.markComplete(INDEX, S.state, unitId, today).state;
    else { var st = P.cleanState(INDEX, S.state).state; delete st.completed[unitId]; S.state = st; }
    persist(on ? 'plan_lesson_done' : 'plan_lesson_undone', { unit: unitId }); ui.note = null; ui.flash = {}; render();
  }

  /* ---------- the coach ---------- */
  function say(role, text, extra) { var m = { role: role, text: String(text).slice(0, 1500) }; if (extra) { if (extra.note) m.note = extra.note; if (extra.err) m.err = true; } ui.chat.push(m); saveChat(); }
  var ERR = {
    daily_limit: function (d) { return 'You have used all ' + ((d.usage && d.usage.cap) || 20) + ' coach messages for today. They come back tomorrow. The quick buttons below still work.'; },
    tutor_resting: function () { return 'The coach is resting for the rest of today. Your message was not counted. The quick buttons below still work.'; },
    tutor_ended: function (d) { return 'Your 90 days of coach chat ended' + (d.tutorEndedOn ? ' on ' + niceDate(d.tutorEndedOn, true) : '') + '. Your lessons and your plan stay with you.'; },
    no_purchase: function () { return 'Coach chat is part of Self-Study. No purchase was found for this email.'; },
    tutor_unavailable: function () { return 'The coach could not answer just now. Your message was not counted. Please try again.'; },
    tutor_off: function () { return 'The coach is switched off for the moment. The quick buttons below still work.'; },
    message_too_long: function () { return 'That message is too long. Please keep it under 500 characters.'; }
  };
  function send(text) {
    text = String(text || '').replace(/\s+/g, ' ').trim();
    if (!text || ui.sending || !isPaid()) return;
    var history = ui.chat.filter(function (m) { return !m.err; }).slice(-6).map(function (m) { return { role: m.role, text: m.text }; });
    say('user', text); ui.sending = true; ui.note = null; ui.flash = {}; render();
    var body = { email: email(), message: text.slice(0, 500), profile: S.profile, state: S.state, today: todayLocal(), history: history };
    fetch(CHAT_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (res) { return res.json().catch(function () { return null; }).then(function (d) { return { ok: res.ok, d: d || {} }; }); })
      .then(function (r) {
        var d = r.d;
        if (d.usage && typeof d.usage.used === 'number') ui.usage = d.usage;
        if (d.tutorEndsOn) ui.endsOn = d.tutorEndsOn;
        if (r.ok && typeof d.reply === 'string' && d.reply) {
          var note = applyAll(Array.isArray(d.commands) ? d.commands : [], 'plan_changed_by_coach');
          say('assistant', d.reply, { note: note });
        } else {
          if (d.error === 'tutor_ended' || d.error === 'no_purchase') ui.chatLocked = d.error;
          say('assistant', (ERR[d.error] || function () { return 'Something went wrong. Your message was not counted. Please try again.'; })(d), { err: true });
        }
      })
      .catch(function () { say('assistant', 'I could not reach the coach. Check your connection and try again.', { err: true }); })
      .then(function () { ui.sending = false; render(); var box = document.getElementById('pl-chat-input'); if (box) box.focus(); });
  }
  function loadStatus() {
    if (!isPaid()) return;
    fetch(CHAT_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email(), action: 'status' }) })
      .then(function (res) { return res.json().catch(function () { return {}; }).then(function (d) { return { ok: res.ok, d: d || {} }; }); })
      .then(function (r) {
        if (r.ok && r.d.usage) { ui.usage = r.d.usage; ui.endsOn = r.d.tutorEndsOn || null; }
        else if (r.d.error === 'tutor_ended' || r.d.error === 'no_purchase' || r.d.error === 'tutor_off') { ui.chatLocked = r.d.error; if (r.d.tutorEndedOn) ui.endsOn = r.d.tutorEndedOn; }
        render();
      }).catch(function () { /* the page works without it */ });
  }

  /* ---------- screens ---------- */
  function intake() {
    var today = todayLocal(), diag = fromDiagnostic(), cur = S.profile || P.defaultProfile();
    var savedDate = null; try { savedDate = localStorage.getItem('tef_exam_date'); } catch (e) { savedDate = null; }
    var date0 = S.profile ? S.profile.examDate : (P.isIso(savedDate) && savedDate > today ? savedDate : null);
    var level0 = S.profile ? S.profile.level : (diag ? diag.level : 'a2');
    var err = h('div', { class: 'pl-error', id: 'pl-intake-error', role: 'alert' });
    var fDate = h('input', { type: 'date', id: 'pl-exam', class: 'pl-input', min: addDays(today, 1), max: addDays(today, P.LIMITS.maxExamDays), value: date0 || '' });
    var fNoDate = h('input', { type: 'checkbox', id: 'pl-nodate', checked: !!S.profile && !S.profile.examDate, onchange: function () { fDate.disabled = fNoDate.checked; } });
    fDate.disabled = fNoDate.checked;
    var fTarget = h('select', { id: 'pl-target', class: 'pl-input' }, [4, 5, 6, 7, 8, 9, 10].map(function (n) { return h('option', { value: String(n), selected: n === cur.targetClb }, 'CLB ' + n); }));
    var fLevel = h('select', { id: 'pl-level', class: 'pl-input' }, [['a1', 'A1 - I am starting'], ['a2', 'A2 - I know the basics'], ['b1', 'B1 - I can hold a simple conversation'], ['b2', 'B2 - I am comfortable in most situations']].map(function (o) { return h('option', { value: o[0], selected: o[0] === level0 }, o[1]); }));
    var fMin = h('input', { type: 'number', id: 'pl-minutes', class: 'pl-input pl-input-small', min: String(P.LIMITS.minMinutes), max: String(P.LIMITS.maxMinutes), step: '5', value: String(cur.minutesPerDay) });
    var presets = h('div', { class: 'pl-chips' }, [15, 30, 45, 60].map(function (n) { return h('button', { type: 'button', class: 'pl-chip', onclick: function () { fMin.value = String(n); } }, n + ' min'); }));

    function submit(ev) {
      ev.preventDefault();
      var p = S.profile ? JSON.parse(JSON.stringify(S.profile)) : P.defaultProfile();
      p.examDate = fNoDate.checked ? null : (fDate.value || null);
      p.targetClb = parseInt(fTarget.value, 10); p.level = fLevel.value; p.minutesPerDay = parseInt(fMin.value, 10);
      if (!S.profile && diag && diag.level === p.level) p.sectionScores = diag.scores;
      var msg = '';
      if (!fNoDate.checked && !p.examDate) msg = 'Choose your exam date, or tick "I do not have a date yet".';
      else if (p.examDate && (p.examDate <= today || p.examDate > addDays(today, P.LIMITS.maxExamDays))) msg = 'The exam date must be after today and within two years.';
      else if (!(p.minutesPerDay >= P.LIMITS.minMinutes && p.minutesPerDay <= P.LIMITS.maxMinutes)) msg = 'Minutes a day must be between ' + P.LIMITS.minMinutes + ' and ' + P.LIMITS.maxMinutes + '.';
      else if (P.checkProfile(p).length) msg = 'Please check your answers.';
      if (msg) { err.textContent = msg; return; }
      var first = !S.profile;
      S.profile = p; if (first) S.state = P.defaultState();
      if (first) {
        var yesterday = addDays(today, -1), got = alreadyDone();
        got.forEach(function (id) { S.state = P.markComplete(INDEX, S.state, id, yesterday).state; });
        ui.imported = got.length;
      }
      if (p.examDate) { try { localStorage.setItem('tef_exam_date', p.examDate); } catch (e) { /* not essential */ } }
      S.undo = null; ui.editing = false; ui.note = first ? null : 'Your goal is updated.'; ui.flash = {};
      persist(first ? 'plan_created' : 'plan_goal_changed', { target: p.targetClb, level: p.level, minutes: p.minutesPerDay, hasDate: !!p.examDate });
      render(); window.scrollTo(0, 0);
    }

    return h('form', { class: 'card pl-card', id: 'pl-intake', onsubmit: submit, novalidate: true },
      h('h2', { class: 'pl-h2' }, S.profile ? 'Change my goal' : 'Three questions, then your plan'),
      h('p', { class: 'pl-muted' }, S.profile ? 'Your finished lessons stay as they are.' : 'It takes one minute. Your plan appears on this page right away. No email needed.'),
      h('label', { class: 'pl-label', for: 'pl-exam' }, '1. When is your TEF Canada exam?'),
      fDate, h('label', { class: 'pl-check' }, fNoDate, ' I do not have a date yet'),
      h('label', { class: 'pl-label', for: 'pl-target' }, '2. Which CLB level do you need?'),
      fTarget,
      h('label', { class: 'pl-label', for: 'pl-level' }, 'Your French level now'),
      fLevel,
      diag ? h('p', { class: 'pl-hint' }, 'Your last diagnostic' + (diag.date ? ' (' + niceDate(diag.date, true) + ')' : '') + ' says ' + diag.shown + '.')
           : h('p', { class: 'pl-hint' }, 'Not sure? ', h('a', { href: '/pages/diagnostic.html' }, 'Take the free diagnostic'), ' first. Your plan will use the result.'),
      h('label', { class: 'pl-label', for: 'pl-minutes' }, '3. How many minutes can you study on a normal day?'),
      h('div', { class: 'pl-row' }, fMin, presets),
      err,
      h('div', { class: 'pl-actions' },
        h('button', { type: 'submit', class: 'btn btn-primary', id: 'pl-build' }, S.profile ? 'Save and rebuild my plan' : 'Build my plan'),
        S.profile ? h('button', { type: 'button', class: 'btn btn-outline', onclick: function () { ui.editing = false; render(); } }, 'Cancel') : null));
  }

  function statusCard(pl, today) {
    var p = S.profile, w = pl.warnings, lines = [], tone = 'ok', action = null;
    var total = pl.days.reduce(function (n, d) { return n + d.items.filter(function (i) { return i.kind === 'new'; }).length; }, 0);
    if (w.indexOf('exam_passed') >= 0) { tone = 'warn'; lines.push('Your exam date has passed. Set a new date to get a plan.'); }
    else if (w.indexOf('no_lessons_left') >= 0) { lines.push(w.indexOf('already_above_target') >= 0 ? 'Your level is already above your target, so no lessons are left for this goal. Raise your target to get more.' : 'You have finished every lesson for this goal. Keep reviewing, or raise your target.'); }
    else if (!pl.fits) {
      tone = 'warn';
      lines.push('This plan does not fit before your exam. ' + plural(pl.unscheduled.length, 'lesson') + ' (' + mins(pl.unscheduledMinutes) + ') are left out.');
      if (pl.minutesPerDayNeeded) {
        lines.push(pl.minutesPerDayNeeded + ' minutes a day would fit everything.');
        action = h('button', { type: 'button', class: 'btn btn-primary pl-btn-small', id: 'pl-fit', onclick: function () { quick([{ type: 'set_minutes', value: pl.minutesPerDayNeeded }]); } }, 'Use ' + pl.minutesPerDayNeeded + ' minutes a day');
      } else lines.push('Even ' + P.LIMITS.maxMinutes + ' minutes a day would not fit everything. The plan covers what fits, lowest level first.');
    } else {
      lines.push('Your plan fits: ' + plural(total, 'new lesson') + ', ' + mins(pl.newMinutes) + ' in total.');
      if (pl.lastNewLessonDate) {
        if (p.examDate) { var gap = daysBetween(pl.lastNewLessonDate, p.examDate) - 1; lines.push('New lessons end on ' + niceDate(pl.lastNewLessonDate, true) + '. ' + (gap > 0 ? 'After that, ' + plural(gap, 'day') + ' of review until your exam.' : 'That is the day before your exam.')); }
        else lines.push('At this pace, new lessons end on ' + niceDate(pl.lastNewLessonDate, true) + '.');
      }
    }
    if (w.indexOf('saved_progress_had_bad_entries') >= 0) lines.push('Some saved progress could not be read and was left out.');
    var goal = [p.examDate ? 'Exam ' + niceDate(p.examDate, true) : 'No exam date', 'Target CLB ' + p.targetClb, 'Level ' + p.level.toUpperCase(), p.minutesPerDay + ' min a day', 'Pace ' + paceWord(p.pace)];
    if (p.restDays.length) goal.push('Rest: ' + p.restDays.map(function (d) { return WD[d].slice(0, 3); }).join(' '));
    Object.keys(p.focus || {}).forEach(function (s) { goal.push((p.focus[s] === 'more' ? 'More ' : 'Less ') + SEC[s][1].toLowerCase()); });
    return h('div', { class: 'card pl-card pl-status pl-' + tone, id: 'pl-status' },
      h('div', { class: 'pl-goal', id: 'pl-goal' }, goal.join(' · '), ' ', h('button', { type: 'button', class: 'pl-link', id: 'pl-edit', onclick: function () { ui.editing = true; render(); window.scrollTo(0, 0); } }, 'Change')),
      lines.map(function (l) { return h('p', { class: 'pl-status-line' }, l); }), action,
      ui.imported ? h('p', { class: 'pl-hint' }, plural(ui.imported, 'lesson') + ' you already finished on this site ' + (ui.imported === 1 ? 'is' : 'are') + ' marked as done.') : null);
  }

  function itemRow(i, canTick, done) {
    var open = h('a', { class: 'pl-open', href: i.page + '?plan=' + encodeURIComponent(i.unitId), onclick: function () { try { sessionStorage.setItem('tef_plan_open', JSON.stringify({ id: i.unitId, title: i.title })); } catch (e) { /* not essential */ } } }, isPaid() ? 'Open' : '🔒 Locked');
    if (!isPaid()) open.setAttribute('title', 'Lessons open with Self-Study');
    var box = (canTick && i.kind !== 'review') ? h('input', { type: 'checkbox', class: 'pl-tick', checked: !!done, 'aria-label': (done ? 'Mark as not done: ' : 'Mark as done: ') + i.title, 'data-unit': i.unitId, onchange: function (e) { tick(i.unitId, e.target.checked); } }) : h('span', { class: 'pl-tick-space' }, i.kind === 'review' ? '↻' : '');
    return h('li', { class: 'pl-item' + (done ? ' pl-done' : ''), 'data-unit': i.unitId, 'data-kind': i.kind }, box,
      h('span', { class: 'pl-item-title' }, i.title), h('span', { class: 'pl-item-min' }, i.minutes + ' min'), open,
      (canTick && !done && i.kind === 'new') ? h('button', { type: 'button', class: 'pl-skip', title: 'Leave this lesson out of my plan', 'aria-label': 'Skip: ' + i.title, onclick: function () { quick([{ type: 'skip_unit', unitId: i.unitId }]); } }, 'skip') : null);
  }
  function blocks(d, canTick) {
    var out = P.groupDay(d).map(function (b) {
      var label = b.kind === 'review' ? ['↻', 'Review (a quick second look at lessons you finished)'] : SEC[b.section];
      return h('div', { class: 'pl-block' }, h('div', { class: 'pl-block-head' }, h('span', null, label[0] + ' ' + label[1]), h('span', { class: 'pl-item-min' }, mins(b.minutes))),
        h('ul', { class: 'pl-items' }, b.items.map(function (i) { return itemRow(i, canTick, false); })));
    });
    if (d.done && d.done.length) out.push(h('div', { class: 'pl-block pl-block-done' }, h('div', { class: 'pl-block-head' }, h('span', null, '✓ Done today'), h('span', { class: 'pl-item-min' }, mins(d.doneMinutes))),
      h('ul', { class: 'pl-items' }, d.done.map(function (i) { return itemRow(i, canTick, true); }))));
    return out;
  }
  function todayCard(pl, today) {
    var d = pl.days.filter(function (x) { return x.date === today; })[0], next = nextStudyDay(pl, today), body;
    var head = h('div', { class: 'pl-day-head' }, h('h2', { class: 'pl-h2' }, 'Today · ' + niceDate(today)),
      d ? h('span', { class: 'pl-pill', id: 'pl-today-total' }, (d.doneMinutes ? mins(d.doneMinutes) + ' done · ' : '') + (d.items.length ? mins(d.minutes) + ' to do' : 'all done')) : null);
    if (!d) body = h('p', { class: 'pl-muted', id: 'pl-today-empty' }, 'No study planned today.' + (next ? ' Next study day: ' + dayName(next.date, today) + ' (' + daySummary(next) + ').' : ''));
    else body = [d.items.length ? null : h('p', { class: 'pl-allgood', id: 'pl-today-finished' }, 'Today is done. ' + (next ? 'Next: ' + dayName(next.date, today) + ', ' + daySummary(next) + '.' : '')), blocks(d, isPaid())];
    var help = !d || !d.items.length ? null : h('p', { class: 'pl-hint', id: 'pl-today-help' }, isPaid() ? 'Tap Open to study a lesson. Tick the box when you finish it.' : 'This is your plan for today. The lessons open when you get Self-Study ($39 once).');
    return h('div', { class: 'card pl-card pl-today' + (ui.flash[today] ? ' pl-flash' : ''), id: 'pl-today' }, head, help, body);
  }

  function chips() {
    var p = S.profile, today = todayLocal(), order = ['slower', 'regular', 'faster'], pi = order.indexOf(p.pace);
    var weekendsOff = p.restDays.indexOf(0) >= 0 && p.restDays.indexOf(6) >= 0;
    function chip(id, label, cmds, off, on) { return h('button', { type: 'button', class: 'pl-chip' + (on ? ' pl-chip-on' : ''), id: id, disabled: !!off, 'aria-pressed': on == null ? null : String(!!on), onclick: function () { quick(cmds); } }, label); }
    function focusChip(sec) { var on = (p.focus || {})[sec] === 'more'; return chip('pl-chip-more-' + sec, 'More ' + SEC[sec][1].toLowerCase(), [{ type: 'focus', section: sec, value: on ? 'normal' : 'more' }], false, on); }
    var ov = S.state.dayOverrides[today];
    return h('div', { class: 'card pl-card', id: 'pl-chips' },
      h('h2', { class: 'pl-h2' }, 'Change the plan in one tap'),
      h('p', { class: 'pl-hint pl-hint-top' }, 'Slower = fewer new lessons a day and more review. Faster = more new lessons a day. You can undo any change.'),
      h('div', { class: 'pl-chips' },
        chip('pl-chip-slower', 'Slower', [{ type: 'set_pace', value: order[Math.max(0, pi - 1)] }], pi === 0),
        chip('pl-chip-faster', 'Faster', [{ type: 'set_pace', value: order[Math.min(2, pi + 1)] }], pi === 2),
        chip('pl-chip-10', 'Only 10 minutes today', [{ type: 'today_minutes', value: 10 }], ov === 10, ov === 10),
        chip('pl-chip-0', 'No study today', [{ type: 'today_minutes', value: 0 }], ov === 0, ov === 0),
        chip('pl-chip-weekends', 'Weekends off', [{ type: 'set_rest_days', value: weekendsOff ? p.restDays.filter(function (d) { return d !== 0 && d !== 6; }) : p.restDays.filter(function (d) { return d !== 0 && d !== 6; }).concat([0, 6]).slice(0, P.LIMITS.maxRestDays) }], false, weekendsOff),
        focusChip('listening'), focusChip('speaking'), focusChip('grammar'), focusChip('reading'), focusChip('vocabulary'),
        S.undo ? h('button', { type: 'button', class: 'pl-chip pl-chip-undo', id: 'pl-undo', onclick: undo }, '↩ Undo last change') : null),
      ui.note ? h('p', { class: 'pl-note', id: 'pl-note', role: 'status' }, ui.note) : null);
  }

  function chatCard() {
    if (!isPaid()) {
      return h('div', { class: 'card pl-card pl-locked', id: 'pl-chat-locked' },
        h('h2', { class: 'pl-h2' }, '💬 Ask your coach'),
        h('p', null, 'Type "slower", "I only have 15 minutes on weekdays" or "why is it du pain and not de pain?" and the coach answers and changes your plan.'),
        h('p', { class: 'pl-muted' }, 'Coach chat comes with Self-Study: every lesson for life, and the coach for 90 days, up to 20 messages a day.'),
        h('div', { class: 'pl-actions' }, h('a', { class: 'btn btn-success', href: BUY, id: 'pl-buy-chat' }, 'Get Self-Study · $39 once'), h('button', { type: 'button', class: 'pl-link pl-signin', onclick: signIn }, 'I already bought it. Sign in')));
    }
    var left = ui.usage ? Math.max(0, ui.usage.cap - ui.usage.used) : null, locked = ui.chatLocked, out = left === 0;
    var list = h('div', { class: 'pl-chat-list', id: 'pl-chat-list', 'aria-live': 'polite' },
      ui.chat.length ? null : h('p', { class: 'pl-muted' }, 'Ask about French or the exam, or tell the coach what to change. For example: "slower", "no study on Fridays", "more listening", "my exam moved to 20 March".'),
      ui.chat.map(function (m) { return h('div', { class: 'pl-msg pl-msg-' + m.role + (m.err ? ' pl-msg-err' : '') }, h('div', { class: 'pl-msg-text' }, m.text), m.note ? h('div', { class: 'pl-msg-note' }, 'Plan updated: ' + m.note) : null); }),
      ui.sending ? h('div', { class: 'pl-msg pl-msg-assistant pl-msg-wait', id: 'pl-chat-wait' }, 'The coach is thinking…') : null);
    var input = h('input', { type: 'text', id: 'pl-chat-input', class: 'pl-input', maxlength: '500', autocomplete: 'off', placeholder: 'Example: slower', disabled: ui.sending || !!locked || out, 'aria-label': 'Message to your coach' });
    var form = h('form', { class: 'pl-chat-form', id: 'pl-chat-form', onsubmit: function (e) { e.preventDefault(); var v = input.value; input.value = ''; send(v); } }, input,
      h('button', { type: 'submit', class: 'btn btn-primary pl-btn-small', id: 'pl-chat-send', disabled: ui.sending || !!locked || out }, 'Send'));
    var foot = locked === 'tutor_ended' ? ERR.tutor_ended({ tutorEndedOn: ui.endsOn }) : locked === 'no_purchase' ? ERR.no_purchase() : locked === 'tutor_off' ? ERR.tutor_off()
      : (ui.usage ? ui.usage.used + ' of ' + ui.usage.cap + ' coach messages used today' : 'Up to 20 coach messages a day') + (ui.endsOn ? ' · coach chat included until ' + niceDate(ui.endsOn, true) : '');
    return h('div', { class: 'card pl-card', id: 'pl-chat' }, h('h2', { class: 'pl-h2' }, '💬 Ask your coach'), list, form, h('p', { class: 'pl-hint', id: 'pl-chat-foot' }, foot));
  }

  function upcoming(pl, today) {
    var later = pl.days.filter(function (d) { return d.date > today && d.items.length; }), paid = isPaid();
    if (!later.length) return null;
    var hasToday = pl.days.some(function (d) { return d.date === today; });
    var shown = paid ? later.slice(0, ui.showDays) : later.slice(0, FREE_DAYS - (hasToday ? 1 : 0));
    var rest = later.slice(shown.length);
    var list = shown.map(function (d, n) {
      return h('details', { class: 'pl-day' + (ui.flash[d.date] ? ' pl-flash' : ''), 'data-date': d.date, open: n === 0 || !paid },
        h('summary', { class: 'pl-day-sum' }, h('span', { class: 'pl-day-name' }, dayName(d.date, today) + (dayName(d.date, today) === 'Tomorrow' ? ' · ' + niceDate(d.date) : '')), h('span', { class: 'pl-item-min' }, daySummary(d))),
        blocks(d, false));
    });
    var tail = null;
    if (rest.length) {
      var lessons = rest.reduce(function (n, d) { return n + d.items.filter(function (i) { return i.kind === 'new'; }).length; }, 0);
      if (paid) tail = h('button', { type: 'button', class: 'btn btn-outline pl-btn-small', id: 'pl-more', onclick: function () { ui.showDays += 14; render(); } }, 'Show more days (' + rest.length + ' left)');
      else tail = h('div', { class: 'pl-locked pl-locked-inline', id: 'pl-locked-days' },
        h('p', null, h('strong', null, '🔒 ' + plural(rest.length, 'more study day') + ' in your plan'), ' with ' + plural(lessons, 'lesson') + ', up to ' + niceDate(rest[rest.length - 1].date, true) + '.'),
        h('p', { class: 'pl-muted' }, 'Self-Study opens the full plan, every lesson for life, and the coach for 90 days (up to 20 messages a day).'),
        h('div', { class: 'pl-actions' }, h('a', { class: 'btn btn-success', href: BUY, id: 'pl-buy-days' }, 'Get Self-Study · $39 once'), h('button', { type: 'button', class: 'pl-link pl-signin', onclick: signIn }, 'I already bought it. Sign in')));
    }
    return h('div', { class: 'card pl-card', id: 'pl-upcoming' }, h('h2', { class: 'pl-h2' }, paid ? 'Next days' : 'Your first ' + FREE_DAYS + ' days'), list, tail);
  }

  function render() {
    if (!app) return;
    var kids;
    if (!S.profile || ui.editing) kids = [intake()];
    else {
      var today = todayLocal(), pl = plan();
      if (!pl.ok) kids = [h('div', { class: 'card pl-card pl-warn' }, 'Your saved goal could not be read. Please set it again.'), intake()];
      else kids = [statusCard(pl, today), todayCard(pl, today), chips(), chatCard(), upcoming(pl, today),
        h('p', { class: 'pl-foot' }, 'The plan is built from the lessons on this site. The coach can change your plan and explain French. It cannot hear you speak and it cannot promise an exam result.')];
    }
    var keep = document.activeElement && document.activeElement.id;
    app.replaceChildren.apply(app, kids.filter(Boolean));
    var list = document.getElementById('pl-chat-list'); if (list) list.scrollTop = list.scrollHeight;
    if (keep && keep !== 'pl-chat-input') { var el = document.getElementById(keep); if (el && !el.disabled) el.focus(); }
  }

  function start() {
    app = document.getElementById('planApp');
    if (!app) return;
    if (!P || typeof TEFProgress === 'undefined') { app.textContent = 'The plan could not load. Please refresh the page.'; return; }
    app.replaceChildren(h('p', { class: 'pl-muted', id: 'pl-loading' }, 'Loading your plan…'));
    fetch('../js/tutor/units.json?v=1').then(function (r) { if (!r.ok) throw new Error('units ' + r.status); return r.json(); }).then(function (idx) {
      if (!idx || !Array.isArray(idx.units) || !idx.units.length) throw new Error('units empty');
      INDEX = idx; idx.units.forEach(function (u) { byId[u.id] = u; });
      load(); render(); loadStatus();
    }).catch(function () { app.replaceChildren(h('p', { class: 'pl-error', id: 'pl-load-error' }, 'The lesson list could not load. Check your connection and refresh the page.')); });
  }
  window.TefPlanUI = { start: start, _send: send };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
