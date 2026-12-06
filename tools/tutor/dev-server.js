// Local copy of the site for testing. Serves the static files and runs the real tutor function
// against a fake database and a scripted fake coach. Nothing here talks to the internet.
// Run by hand:  node tools/tutor/dev-server.js   then open http://localhost:8788/pages/plan.html
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const core = require('../../server/tutor-core.js');
const ROOT = path.join(__dirname, '../..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webp': 'image/webp', '.txt': 'text/plain', '.xml': 'text/xml' };

// The scripted coach. It reads the learner's message and answers like the real one should.
function scriptedCoach(userPrompt) {
  const msg = (userPrompt.split('LEARNER MESSAGE\n')[1] || '').toLowerCase();
  let m;
  if (/xss/.test(msg)) return { reply: '<img src=x onerror="window.__xss=1"><script>window.__xss=1</script> hello', commands: [] };
  if (/invent/.test(msg)) return { reply: 'I changed three things.', commands: [{ type: 'skip_unit', unitId: 'grammar-999' }, { type: 'set_minutes', value: 100000 }, { type: 'wipe_plan' }] };
  if (/slower|too fast|too much/.test(msg)) return { reply: 'Done. I slowed your plan down. You now get fewer new lessons each day and more review.', commands: [{ type: 'set_pace', value: 'slower' }] };
  if (/faster/.test(msg)) return { reply: 'Done. Your plan now moves faster.', commands: [{ type: 'set_pace', value: 'faster' }] };
  if ((m = /(\d+) minutes/.exec(msg))) return { reply: 'Done. Your plan now uses ' + m[1] + ' minutes a day.', commands: [{ type: 'set_minutes', value: parseInt(m[1], 10) }] };
  return { reply: 'On dit "du pain" parce que le pain est une quantité que l\'on ne compte pas.', commands: [] };
}

function create(opts) {
  opts = opts || {};
  const w = { usage: {}, log: [], purchases: opts.purchases || { 'buyer@x.test': { amount_paid: 3900, created_at: '2026-12-06T12:00:00Z' } },
    progress: {}, modelCalls: 0, modelDown: false, env: Object.assign({ SUPABASE_SERVICE_KEY: 'local', ANTHROPIC_API_KEY: 'local', TUTOR_LAUNCH_DATE: '2026-12-01' }, opts.env || {}), now: opts.now || (() => Date.now()) };
  const res = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
  const fakeFetch = async (url, init) => {
    init = init || {};
    if (url.includes('api.anthropic.com')) {
      if (w.modelDown) return res(529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } });
      w.modelCalls++; const b = JSON.parse(init.body);
      return res(200, { type: 'message', content: [{ type: 'text', text: JSON.stringify(scriptedCoach(b.messages[0].content)) }], usage: { input_tokens: 1400, output_tokens: 90 } });
    }
    if (url.includes('/rest/v1/purchases')) { const e = decodeURIComponent(/email=eq\.([^&]+)/.exec(url)[1]); return res(200, w.purchases[e] ? [w.purchases[e]] : []); }
    if (url.includes('/rest/v1/tutor_usage')) { const e = decodeURIComponent(/email=eq\.([^&]+)/.exec(url)[1]), day = /day=eq\.([^&]+)/.exec(url)[1], u = w.usage[e + '|' + day]; return res(200, u ? [{ messages: u.messages }] : []); }
    if (url.includes('/rpc/tutor_claim')) {
      const a = JSON.parse(init.body), k = a.p_email + '|' + a.p_day;
      const spent = Object.keys(w.usage).filter((x) => x.endsWith('|' + a.p_day)).reduce((s, x) => s + w.usage[x].cost, 0);
      if (spent >= a.p_global_usd) return res(200, { ok: false, reason: 'global_budget', used: w.usage[k] ? w.usage[k].messages : 0 });
      const u = w.usage[k] || (w.usage[k] = { messages: 0, cost: 0 });
      if (u.messages >= a.p_cap) return res(200, { ok: false, reason: 'daily_limit', used: u.messages });
      u.messages++; u.cost += 0.01; return res(200, { ok: true, used: u.messages });
    }
    if (url.includes('/rpc/tutor_settle')) {
      const a = JSON.parse(init.body), u = w.usage[a.p_email + '|' + a.p_day]; if (!u) return res(200, { ok: false, used: 0 });
      if (a.p_refund) u.messages = Math.max(0, u.messages - 1); u.cost = Math.max(0, u.cost - 0.01) + a.p_cost; return res(200, { ok: true, used: u.messages });
    }
    if (url.includes('/rest/v1/tutor_log')) { w.log.push(JSON.parse(init.body)); return res(201, {}); }
    throw new Error('unexpected ' + url);
  };
  const readBody = (req) => new Promise((ok) => { let b = ''; req.on('data', (c) => { b += c; if (b.length > 2e6) req.destroy(); }); req.on('end', () => ok(b)); });

  w.server = http.createServer(async (req, resp) => {
    const u = new URL(req.url, 'http://x');
    try {
      if (u.pathname === '/.netlify/functions/tutor-chat') {
        const r = await core.handler({ httpMethod: req.method, body: await readBody(req) }, w.env, { fetch: fakeFetch, now: w.now });
        resp.writeHead(r.statusCode, r.headers); return resp.end(r.body);
      }
      if (u.pathname === '/.netlify/functions/verify-access') {
        const b = JSON.parse((await readBody(req)) || '{}'), e = String(b.email || '').toLowerCase();
        resp.writeHead(200, { 'Content-Type': 'application/json' }); return resp.end(JSON.stringify(w.purchases[e] ? { verified: true } : { verified: false, error: 'No purchase found for this email.' }));
      }
      if (u.pathname === '/.netlify/functions/sync-progress') {
        if (req.method === 'POST') { const b = JSON.parse((await readBody(req)) || '{}'); w.progress[b.email] = b.progress_data; w.lastSync = b; resp.writeHead(200, { 'Content-Type': 'application/json' }); return resp.end('{"success":true}'); }
        resp.writeHead(200, { 'Content-Type': 'application/json' }); return resp.end(JSON.stringify({ progress_data: w.progress[u.searchParams.get('email')] || null }));
      }
      if (u.pathname.startsWith('/.netlify/')) { resp.writeHead(200, { 'Content-Type': 'application/json' }); return resp.end('{}'); }
      let rel = decodeURIComponent(u.pathname); if (rel.endsWith('/')) rel += 'index.html';
      let file = path.normalize(path.join(ROOT, rel));
      if (!file.startsWith(ROOT)) { resp.writeHead(403); return resp.end(); }
      if (!fs.existsSync(file) && fs.existsSync(file + '.html')) file += '.html';
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { resp.writeHead(404, { 'Content-Type': 'text/plain' }); return resp.end('not found'); }
      resp.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' }); fs.createReadStream(file).pipe(resp);
    } catch (e) { resp.writeHead(500, { 'Content-Type': 'text/plain' }); resp.end('server error: ' + e.message); }
  });
  w.listen = (port) => new Promise((ok) => w.server.listen(port || 0, '127.0.0.1', () => ok(w.server.address().port)));
  w.close = () => new Promise((ok) => w.server.close(ok));
  return w;
}
module.exports = { create, scriptedCoach };
if (require.main === module) { const w = create(); w.listen(8788).then((p) => console.log('TEF Master test copy on http://localhost:' + p + '/pages/plan.html  (paid test email: buyer@x.test)')); }
