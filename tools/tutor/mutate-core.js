// Plant one bug at a time in server/tutor-core.js and confirm the tests notice. Restores the file after each.
'use strict';
const fs = require('fs'), cp = require('child_process'), path = require('path');
const file = path.join(__dirname, '../../server/tutor-core.js'), orig = fs.readFileSync(file, 'utf8');
const M = [
  ['kill switch ignored', "=== 'false') return out(503", "=== 'never') return out(503"],
  ['non-buyers let in', "if (!Array.isArray(rows) || !rows.length) return { ok: false, error: 'no_purchase' };", "if (!Array.isArray(rows)) return { ok: false, error: 'no_purchase' }; if (!rows.length) rows.push({ amount_paid: 0, created_at: '2026-12-08' });"],
  ['purchase lookup failure lets the learner in', "try { ent = await entitlement(email, env, d, nowMs); } catch (e) { return out(503, { error: 'unavailable' }); }", "try { ent = await entitlement(email, env, d, nowMs); } catch (e) { ent = { ok: true, tier: 'self', cap: 20, tutorEndsOn: '2099-01-01' }; }"],
  ['90-day window never ends', 'if (nowMs >= ends) return', 'if (nowMs >= ends + 1e15) return'],
  ['window counted from purchase even before launch', 'start = Math.max(launch, isNaN(bought) ? launch : bought);', 'start = bought;'],
  ['$39 buyer gets the $99 cap', "const CAPS = { self: 20, coach: 100 };", "const CAPS = { self: 100, coach: 100 };"],
  ['coach threshold too low', 'const COACH_MIN_CENTS = 9900;', 'const COACH_MIN_CENTS = 3900;'],
  ['long message accepted', 'if (body.message.length > LIMITS.message) return', 'if (body.message.length > 1e9) return'],
  ['bad profile accepted', "if (P.checkProfile(profile).length) return out(400, { error: 'profile_not_valid' });", ''],
  ['claim refusal ignored', 'if (!claim || claim.ok !== true) {', 'if (false) {'],
  ['claim failure lets the call through', "try { claim = await d.rpc('tutor_claim', { p_email: email, p_day: day, p_cap: ent.cap, p_global_usd: budget }); } catch (e) { return out(503, { error: 'unavailable' }); }", "try { claim = await d.rpc('tutor_claim', { p_email: email, p_day: day, p_cap: ent.cap, p_global_usd: budget }); } catch (e) { claim = { ok: true, used: 1 }; }"],
  ['broken budget setting means no limit', ': DEFAULT_DAILY_BUDGET_USD;', ': 1e9;'],
  ['budget setting ignored', 'Number(env.TUTOR_DAILY_BUDGET_USD) > 0 ? Number(env.TUTOR_DAILY_BUDGET_USD)', 'Number(env.TUTOR_DAILY_BUDGET_USD) > 1e9 ? Number(env.TUTOR_DAILY_BUDGET_USD)'],
  ['no refund when the model fails', "p_cost: 0, p_refund: true", "p_cost: 0, p_refund: false"],
  ['model failure returned as an empty answer (learner is charged a message)', "throw new Error('model error ' + res.status + ' ' + clip(data && data.error && data.error.message, 120));", "return { text: '', inputTokens: 0, outputTokens: 0 };"],
  ['commands applied without checking', ': P.readTutorOutput(extractJson(raw), INDEX, profile, state, today);', ': (() => { try { const o = JSON.parse(extractJson(raw)); const p2 = Object.assign({}, profile); (o.commands || []).forEach((c) => { if (c.type === "set_minutes") p2.minutesPerDay = c.value; if (c.type === "set_pace") p2.pace = c.value; }); return { ok: true, reply: o.reply, commands: o.commands || [], refused: [], profile: p2, state }; } catch (e) { return { ok: false }; } })();'],
  ['empty reply still applies commands', 'const okOut = read.ok && read.reply;', 'const okOut = read.ok;'],
  ['message text written to the log', "commands: result.commands, refused: result.refused, outcome:", "commands: result.commands, refused: [message], outcome:"],
  ['history not capped', '.slice(-LIMITS.historyTurns)', '.slice(-999)'],
  ['history text not cut', 'text: clip(h.text, LIMITS.historyChars)', 'text: h.text'],
  ['unknown history roles kept', "h && (h.role === 'user' || h.role === 'assistant') && typeof h.text === 'string'", "h && typeof h.text === 'string'"],
  ['saved progress trusted as sent', 'const state = P.cleanState(INDEX, body.state).state;', 'const state = body.state;'],
  ['any client date accepted', '<= DAY) ? body.today : day;', '<= DAY * 1e6) ? body.today : day;'],
  ['client date never used', '<= DAY) ? body.today : day;', '<= DAY) ? day : day;'],
  ['cap counted by the client date', "p_day: day, p_cap: ent.cap", "p_day: today, p_cap: ent.cap"],
  ['output price wrong', 'outPerM: 5.0', 'outPerM: 0.5'],
  ['real cost not recorded', "p_cost: cost, p_refund: false", "p_cost: 0, p_refund: false"],
  ['fenced JSON not read', 'P.readTutorOutput(extractJson(raw)', 'P.readTutorOutput((raw)'],
  ['plain talk rule also swallows broken JSON', "raw.indexOf('{') < 0 && raw.trim() && raw.trim()[0] !== '['", 'raw.trim()'],
  ['a bare list shown as a reply', "raw.indexOf('{') < 0 && raw.trim() && raw.trim()[0] !== '['", "raw.indexOf('{') < 0 && raw.trim()"],
  ['status spends a message', "if (body.action === 'status') {", "if (body.action === 'statusX') {"],
  ['model key missing still claims', "if (!env.ANTHROPIC_API_KEY && !deps.callModel) return out(500, { error: 'server_misconfigured' });", ''],
  ['email case not normalised', "String(body.email || '').toLowerCase().trim()", "String(body.email || '').trim()"],
  ['wrong model', "const MODEL = 'claude-haiku-4-5-20251001';", "const MODEL = 'claude-opus-4-6';"],
  ['learner text put in the system prompt', 'deps.callModel(SYSTEM_PROMPT, user) : defaultCallModel(env, deps, SYSTEM_PROMPT, user)', 'deps.callModel(SYSTEM_PROMPT + message, user) : defaultCallModel(env, deps, SYSTEM_PROMPT + message, user)'],
];
let caught = 0; const missed = [], notApplied = [];
try {
  for (const [name, a, b] of M) {
    if (!orig.includes(a)) { notApplied.push(name); continue; }
    fs.writeFileSync(file, orig.replace(a, b));
    const r = cp.spawnSync('node', [path.join(__dirname, 'test-core.js')], { encoding: 'utf8' });
    if (r.status !== 0) caught++; else missed.push(name);
  }
} finally { fs.writeFileSync(file, orig); }
console.log('planted ' + (M.length - notApplied.length) + ' bugs, caught ' + caught);
if (missed.length) console.log('MISSED:\n  ' + missed.join('\n  '));
if (notApplied.length) console.log('COULD NOT PLANT (text not found):\n  ' + notApplied.join('\n  '));
process.exit(missed.length || notApplied.length ? 1 : 0);
