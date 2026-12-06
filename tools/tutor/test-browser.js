// Real-browser tests for My Plan. Starts the local test copy, drives Chromium, checks what a learner sees.
// Run: NODE_PATH=/opt/npm-tools/node_modules node tools/tutor/test-browser.js
'use strict';
const { chromium } = require('playwright');
const { create } = require('./dev-server.js');
const P = require('../../js/tutor/planner.js');
const fs = require('fs'), path = require('path');
const SHOTS = process.env.SHOTS || '/tmp/tef-shots'; fs.mkdirSync(SHOTS, { recursive: true });

let pass = 0, fail = 0; const fails = [];
function ok(c, name, detail) { if (c) pass++; else { fail++; fails.push(name + (detail ? '  -> ' + detail : '')); console.log('  FAIL: ' + name + (detail ? '  -> ' + detail : '')); } }
const pad = (n) => (n < 10 ? '0' : '') + n;
const localIso = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const TODAY = localIso(new Date()), inDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return localIso(d); };
const BUY = 'https://buy.stripe.com/cNi6oI3KEgmEc73fTw6sw02';

(async () => {
  const w = create(); const port = await w.listen(0), base = 'http://127.0.0.1:' + port;
  const browser = await chromium.launch();

  async function open(viewport, storage) {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
    // Nothing may leave the machine during tests. Outside requests get an empty answer.
    await ctx.route((u) => !u.href.startsWith(base), (r) => r.fulfill({ status: 204, body: '' }));
    if (storage) await ctx.addInitScript((s) => { if (!sessionStorage.getItem('__seeded')) { Object.keys(s).forEach((k) => localStorage.setItem(k, s[k])); sessionStorage.setItem('__seeded', '1'); } }, storage);
    const page = await ctx.newPage(); page.errors = [];
    page.on('pageerror', (e) => page.errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') page.errors.push('console: ' + m.text()); });
    return { ctx, page };
  }
  const tomorrowText = (page) => page.evaluate(() => { const d = document.querySelector('#pl-upcoming details'); return d ? Array.from(d.querySelectorAll('.pl-item-title')).map((x) => x.textContent).join('|') : ''; });
  const todayIds = (page) => page.evaluate(() => Array.from(document.querySelectorAll('#pl-today .pl-item:not(.pl-done)')).map((x) => x.getAttribute('data-unit')));
  const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
  async function fillIntake(page, o) {
    if (o.date === null) await page.check('#pl-nodate'); else await page.fill('#pl-exam', o.date);
    await page.selectOption('#pl-target', String(o.target || 7)); await page.selectOption('#pl-level', o.level || 'a2'); await page.fill('#pl-minutes', String(o.minutes || 30));
    await page.click('#pl-build');
  }

  for (const vp of [{ name: 'desktop', width: 1280, height: 900 }, { name: 'phone', width: 390, height: 844 }]) {
    const T = (s) => vp.name + ': ' + s;
    // ================= a visitor who has not paid =================
    w.usage = {}; w.modelCalls = 0; w.modelDown = false; w.progress = {};
    let { ctx, page } = await open({ width: vp.width, height: vp.height });
    await page.goto(base + '/pages/plan.html'); await page.waitForSelector('#pl-intake');
    ok(await page.locator('.nav-links a.active').innerText().then((t) => /My Plan/.test(t)), T('nav shows My Plan as the current page'));
    ok(await page.locator('.nav-links a').count() === 12, T('nav has 12 links (11 old + My Plan)'));
    await page.fill('#pl-exam', ''); await page.click('#pl-build');
    ok(/exam date/i.test(await page.innerText('#pl-intake-error')), T('empty date gives a clear message, no plan'));
    await page.fill('#pl-exam', inDays(90)); await page.fill('#pl-minutes', '2'); await page.click('#pl-build');
    ok(/between 5 and 240/.test(await page.innerText('#pl-intake-error')), T('2 minutes a day is refused with the allowed range'));
    await fillIntake(page, { date: inDays(90) });
    await page.waitForSelector('#pl-today');
    ok(/Your plan fits/.test(await page.innerText('#pl-status')), T('status says the plan fits'));
    const expected = P.buildPlan(require('../../js/tutor/units.json'), Object.assign(P.defaultProfile(), { examDate: inDays(90) }), P.defaultState(), TODAY);
    const onScreen = (await todayIds(page)).slice().sort(), planned = expected.days[0].items.map((i) => i.unitId).sort();
    ok(expected.days[0].date === TODAY && JSON.stringify(onScreen) === JSON.stringify(planned), T('today on screen holds exactly the lessons the engine planned'), onScreen.join(',') + ' vs ' + planned.join(','));
    ok(await page.locator('#pl-upcoming details').count() === 2, T('free plan shows today + 2 more days = 3 days'));
    ok(await page.locator('#pl-locked-days').count() === 1 && await page.getAttribute('#pl-buy-days', 'href') === BUY, T('the rest is locked behind the $39 link'));
    ok(await page.locator('#pl-chat-locked').count() === 1 && await page.locator('#pl-chat-input').count() === 0, T('coach chat is locked for free visitors'));
    ok(await page.locator('.pl-tick').count() === 0, T('free visitors get no done-ticks'));
    ok(/Locked/.test(await page.locator('#pl-today .pl-open').first().innerText()) && /open when you get Self-Study/.test(await page.innerText('#pl-today-help')), T('free visitor is told plainly that lessons are locked and how to open them'));
    ok(/Slower = fewer new lessons/.test(await page.innerText('#pl-chips')), T('the page explains what Slower and Faster do'));
    ok(/second look/.test(await page.innerText('#pl-upcoming')), T('the page explains what a review is'));
    const before = await tomorrowText(page);
    await page.click('#pl-chip-slower'); await page.waitForSelector('#pl-note');
    const slow = await tomorrowText(page);
    ok(before && slow && before !== slow, T('ACCEPTANCE (free, $0): tapping Slower changes tomorrow'));
    ok(/Pace: slower/.test(await page.innerText('#pl-note')) && /Tomorrow/.test(await page.innerText('#pl-note')), T('the note says what changed'));
    ok(await page.isDisabled('#pl-chip-slower'), T('Slower is off when already at the slowest pace'));
    await page.click('#pl-undo'); ok(await tomorrowText(page) === before, T('Undo puts tomorrow back'));
    await page.click('#pl-chip-0'); ok(await page.locator('#pl-today-empty').count() === 1, T('"No study today" empties today'));
    await page.click('#pl-undo'); await page.click('#pl-chip-weekends');
    const dates = await page.evaluate(() => Array.from(document.querySelectorAll('#pl-upcoming details')).map((d) => d.getAttribute('data-date')));
    ok(dates.every((d) => { const g = new Date(d + 'T00:00:00Z').getUTCDay(); return g !== 0 && g !== 6; }), T('"Weekends off": no Saturday or Sunday in the plan'));
    await page.click('#pl-undo');
    await page.reload(); await page.waitForSelector('#pl-today');
    ok(await tomorrowText(page) === before, T('the plan is still there after a reload'));
    ok(await noOverflow(page), T('no sideways scroll'));
    const small = await page.evaluate(() => Array.from(document.querySelectorAll('.pl-chip, .btn, .pl-open')).filter((e) => e.getBoundingClientRect().height < 40).map((e) => e.textContent.trim()).slice(0, 5));
    ok(small.length === 0, T('buttons are tall enough for a thumb'), small.join(', '));
    ok(!/unlimited/i.test(await page.innerText('body')), T('the word "unlimited" is nowhere on the page'));
    ok(w.modelCalls === 0, T('a free visitor never causes a coach call'));
    await page.screenshot({ path: path.join(SHOTS, vp.name + '-free.png'), fullPage: true });
    // a plan that cannot fit
    await page.click('#pl-edit'); await page.waitForSelector('#pl-intake'); await fillIntake(page, { date: inDays(10), minutes: 10 });
    await page.waitForSelector('#pl-fit'); ok(/does not fit/.test(await page.innerText('#pl-status')), T('10 days at 10 minutes: the page says it does not fit'));
    await page.click('#pl-fit'); await page.waitForSelector('#pl-note');
    ok(/Your plan fits|not fit everything/.test(await page.innerText('#pl-status')), T('one tap on the suggested minutes makes it fit'));
    await page.locator('.pl-signin').first().click(); await page.waitForSelector('.gate-overlay');
    ok(await page.locator('.gate-overlay input').count() === 1, T('"I already bought it. Sign in" opens the sign-in box on the same page'));
    await page.fill('.gate-overlay input', 'buyer@x.test'); await page.locator('.gate-overlay button', { hasText: 'Verify' }).click();
    await page.waitForSelector('#pl-chat-input', { timeout: 8000 });
    ok(await page.locator('#pl-locked-days').count() === 0 && await page.locator('.pl-tick').count() > 0, T('after sign-in the same plan opens fully, with ticks and the coach'));
    ok(page.errors.length === 0, T('free visit: no errors in the browser console'), page.errors.join(' ; '));
    await ctx.close();

    // ================= a learner who has taken the diagnostic =================
    const diag = { diagnostic: { level: 'B1', lastDate: '2026-12-01T10:00:00.000Z', scores: [{ date: '2026-12-01T10:00:00.000Z', Grammar: { c: 3, t: 10 }, Vocabulary: { c: 9, t: 10 }, Reading: { c: 6, t: 8 }, Listening: { c: 5, t: 9 } }] }, grammar: { completed: ['0', '1'], quizScores: {} }, reading: { completed: ['reading-001'], scores: {} }, listening: { completed: [], scores: {} }, conversations: { practiced: [] }, vocabulary: { learned: [], quizHistory: [] }, streak: { current: 0, lastDate: null, best: 0 }, studyTime: { total: 0, sessions: [] }, xp: 0, badges: [] };
    ({ ctx, page } = await open({ width: vp.width, height: vp.height }, { tef_master_progress: JSON.stringify(diag) }));
    await page.goto(base + '/pages/plan.html'); await page.waitForSelector('#pl-intake');
    ok(await page.inputValue('#pl-level') === 'b1' && /says B1/.test(await page.innerText('#pl-intake')), T('level is pre-filled from the diagnostic'));
    await page.fill('#pl-exam', inDays(120)); await page.click('#pl-build'); await page.waitForSelector('#pl-today');
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('tef_master_progress')).tutor);
    ok(saved.profile.sectionScores.grammar === 30 && saved.profile.sectionScores.vocabulary === 90, T('diagnostic section scores feed the plan (grammar 30%, vocabulary 90%)'));
    ok(['grammar-01', 'grammar-02', 'reading-001'].every((id) => saved.state.completed[id]), T('lessons already finished on the site are marked done'));
    ok(/3 lessons you already finished/.test(await page.innerText('#pl-status')), T('the page says 3 lessons were carried over'));
    ok(page.errors.length === 0, T('diagnostic visit: no console errors'), page.errors.join(' ; '));
    await ctx.close();

    // ================= a paying learner =================
    w.usage = {}; w.modelCalls = 0; w.modelDown = false; w.progress = {};
    ({ ctx, page } = await open({ width: vp.width, height: vp.height }, { tef_verified_email: 'buyer@x.test' }));
    await page.goto(base + '/pages/plan.html'); await page.waitForSelector('#pl-intake');
    await fillIntake(page, { date: inDays(90) }); await page.waitForSelector('#pl-chat-input');
    await page.waitForFunction(() => /0 of 20/.test(document.getElementById('pl-chat-foot').textContent));
    ok(/0 of 20 coach messages used today/.test(await page.innerText('#pl-chat-foot')) && /included until/.test(await page.innerText('#pl-chat-foot')), T('paid: counter shows 0 of 20 and the end date'));
    ok(await page.locator('#pl-upcoming details').count() === 7 && await page.locator('#pl-locked-days').count() === 0, T('paid: 7 days shown, nothing locked'));
    await page.click('#pl-more'); ok(await page.locator('#pl-upcoming details').count() === 21, T('paid: "Show more days" adds 14'));
    const t0 = await todayIds(page), tm0 = await tomorrowText(page);
    await page.check('#pl-today .pl-tick[data-unit="' + t0[0] + '"]');
    await page.waitForSelector('#pl-today .pl-done');
    ok(JSON.stringify(await todayIds(page)) === JSON.stringify(t0.slice(1)), T('ticking a lesson removes it and adds no new one'));
    ok(await page.locator('#pl-today .pl-done').count() === 1 && /done/.test(await page.innerText('#pl-today-total')), T('the ticked lesson shows under "Done today"'));
    ok(await tomorrowText(page) === tm0, T('ticking does not change tomorrow'));
    ok(await page.isChecked('#pl-today .pl-done .pl-tick'), T('the done lesson shows a ticked box')); await page.click('#pl-today .pl-done .pl-tick'); await page.waitForFunction(() => !document.querySelector('#pl-today .pl-done')); ok(JSON.stringify(await todayIds(page)) === JSON.stringify(t0), T('un-ticking puts it back'));
    // --- the coach ---
    await page.fill('#pl-chat-input', 'this is too fast, slower please'); await page.click('#pl-chat-send');
    await page.waitForSelector('.pl-msg-note');
    ok(await tomorrowText(page) !== tm0, T('ACCEPTANCE (paid): typing "slower" to the coach changes tomorrow'));
    ok(/Plan updated: Pace: slower/.test(await page.innerText('.pl-msg-note')), T('the chat shows what the coach changed'));
    ok(/Pace slower/.test(await page.innerText('#pl-goal')), T('the goal line shows the new pace'));
    ok(/1 of 20/.test(await page.innerText('#pl-chat-foot')) && w.modelCalls === 1, T('counter moves to 1 of 20 after one coach call'));
    await page.fill('#pl-chat-input', 'why du pain?'); await page.press('#pl-chat-input', 'Enter');
    await page.waitForFunction(() => document.querySelectorAll('.pl-msg-assistant').length === 2 && !document.getElementById('pl-chat-wait'));
    ok(await page.locator('.pl-msg-note').count() === 1 && /du pain/.test(await page.locator('.pl-msg-assistant').last().innerText()), T('a French question gets an answer and changes nothing'));
    await page.fill('#pl-chat-input', 'xss test'); await page.click('#pl-chat-send');
    await page.waitForFunction(() => document.querySelectorAll('.pl-msg-assistant').length === 3 && !document.getElementById('pl-chat-wait'));
    ok(await page.evaluate(() => !window.__xss && document.querySelectorAll('#pl-chat img, #pl-chat script').length === 0) && /<img/.test(await page.locator('.pl-msg-assistant').last().innerText()), T('HTML in a coach reply is shown as plain text and never runs'));
    const goalBefore = await page.innerText('#pl-goal');
    await page.fill('#pl-chat-input', 'invent things'); await page.click('#pl-chat-send');
    await page.waitForFunction(() => document.querySelectorAll('.pl-msg-assistant').length === 4 && !document.getElementById('pl-chat-wait'));
    ok(await page.innerText('#pl-goal') === goalBefore && await page.locator('.pl-msg-note').count() === 1, T('invented lesson ids and impossible numbers from the coach change nothing'));
    w.modelDown = true; await page.fill('#pl-chat-input', 'hello'); await page.click('#pl-chat-send');
    await page.waitForSelector('.pl-msg-err'); w.modelDown = false;
    ok(/not counted/.test(await page.locator('.pl-msg-err').last().innerText()) && /4 of 20/.test(await page.innerText('#pl-chat-foot')), T('coach down: clear message and the counter stays at 4'));
    const day = new Date().toISOString().slice(0, 10); w.usage['buyer@x.test|' + day] = { messages: 20, cost: 0.06 }; const callsBefore = w.modelCalls;
    await page.fill('#pl-chat-input', 'one more'); await page.click('#pl-chat-send');
    await page.waitForFunction(() => /used all 20/.test(document.getElementById('pl-chat-list').textContent));
    ok(w.modelCalls === callsBefore, T('message 21: refused and the coach is NOT called'));
    ok(await page.isDisabled('#pl-chat-input') && /20 of 20/.test(await page.innerText('#pl-chat-foot')), T('message 21: the box is closed and shows 20 of 20'));
    ok(await page.isEnabled('#pl-chip-faster'), T('quick buttons still work at the daily limit'));
    await page.waitForTimeout(1800);
    ok(w.progress['buyer@x.test'] && w.progress['buyer@x.test'].tutor && w.progress['buyer@x.test'].tutor.profile.pace === 'slower', T('the plan is saved to the learner\'s account'));
    ok(!JSON.stringify(w.progress).includes('too fast') && !JSON.stringify(w.log).includes('too fast'), T('chat text is not stored on the server'));
    ok(await noOverflow(page), T('paid page: no sideways scroll'));
    ok(page.errors.filter((e) => !/429|502|Failed to load resource/.test(e)).length === 0, T('paid visit: no console errors'), page.errors.join(' ; '));
    await page.screenshot({ path: path.join(SHOTS, vp.name + '-paid.png'), fullPage: true });

    // --- open each kind of lesson from the plan ---
    for (const [id, pg, sel] of [['grammar-01', 'grammar', '.grammar-section[data-index="0"]'], ['vocab-daily-a2', 'vocabulary', '.theme[data-theme="daily"]'], ['reading-001', 'reading', '#exercise-content'],
      ['listen-001', 'listening', '.listening-item[data-id="listen-001"]'], ['conv-01', 'conversations', '#conv-1'], ['trick-01', 'tricks', '.accordion-group']]) {
      page.errors = [];
      await page.goto(base + '/pages/' + pg + '.html?plan=' + id);
      await page.waitForFunction(() => document.documentElement.getAttribute('data-plan-opened'), null, { timeout: 9000 }).catch(() => {});
      const got = await page.getAttribute('html', 'data-plan-opened');
      ok(got === id, T('opens ' + id + ' on the ' + pg + ' page'), 'got ' + got);
      ok(await page.locator('#pl-bar-done').isVisible(), T(id + ': the "Done. Back to my plan" bar shows'));
      await page.waitForTimeout(700);
      const vis = await page.evaluate((s) => { const e = document.querySelector('.pl-target') || document.querySelector(s); if (!e) return 'missing'; const r = e.getBoundingClientRect(); return (r.height > 0 && r.top < innerHeight && r.bottom > 0) ? 'ok' : 'off-screen top=' + Math.round(r.top); }, sel);
      ok(vis === 'ok', T(id + ': the lesson is on screen'), vis);
      if (id === 'grammar-01') ok(await page.evaluate(() => document.getElementById('content0').classList.contains('show')), T('grammar-01: the lesson is opened, not just scrolled to'));
      if (id === 'reading-001') ok(/Annonce de location/.test(await page.innerText('#exercise-content')), T('reading-001: the right passage is shown'));
      if (id === 'trick-01') ok(/Trick #1:/.test(await page.locator('.pl-target').innerText().catch(() => '')), T('trick-01: the right trick is marked'));
      if (id === 'vocab-daily-a2') ok(await page.evaluate(() => !document.querySelector('.theme[data-theme="daily"] .theme-content').classList.contains('hidden')), T('vocab-daily-a2: the theme is opened'));
      ok(page.errors.length === 0, T(id + ': no console errors on the lesson page'), page.errors.join(' ; '));
      await page.click('#pl-bar-done'); await page.waitForSelector('#pl-today');
      ok(await page.evaluate((u) => !!JSON.parse(localStorage.getItem('tef_master_progress')).tutor.state.completed[u], id), T(id + ': "Done" marks it finished and returns to the plan'));
    }
    await page.goto(base + '/pages/grammar.html?plan=grammar-77'); await page.waitForFunction(() => document.documentElement.getAttribute('data-plan-opened'), null, { timeout: 9000 });
    ok(await page.getAttribute('html', 'data-plan-opened') === 'not-found' && /could not be opened/.test(await page.innerText('#pl-bar')), T('a lesson id that does not exist: honest message, no crash'));
    await ctx.close();

    // ================= pages that existed before =================
    ({ ctx, page } = await open({ width: vp.width, height: vp.height }));
    for (const pg of ['/', '/pages/tips.html', '/pages/diagnostic.html', '/pages/about.html']) {
      page.errors = []; await page.goto(base + pg); await page.waitForSelector('.nav-links', { state: 'attached' });
      ok(await page.locator('.nav-links a[href$="pages/plan.html"]').count() === 1, T('old page ' + pg + ' shows the My Plan link'));
      ok(page.errors.length === 0, T('old page ' + pg + ': no console errors'), page.errors.join(' ; '));
      ok(await page.locator('#pl-bar').count() === 0, T('old page ' + pg + ': no plan bar without ?plan='));
    }
    await page.goto(base + '/pages/grammar.html'); await page.waitForSelector('.gate-overlay');
    ok(await page.locator('.gate-overlay').count() === 1, T('lesson pages still ask free visitors for their purchase email'));
    await ctx.close();
  }

  await browser.close(); await w.close();
  console.log('\nbrowser tests: ' + pass + ' passed, ' + fail + ' failed   (screenshots in ' + SHOTS + ')');
  if (fail) { console.log(fails.join('\n')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
