/* TEF Master - open one lesson from "My Plan".
   Loaded by nav.js only when the address has ?plan=<lesson id>.
   It scrolls to the lesson, opens it, and shows a small bar: "Done. Back to my plan". */
(function () {
  'use strict';
  var m = /[?&]plan=([a-z0-9-]{3,40})(?:&|$)/.exec(window.location.search);
  if (!m) return;
  var id = m[1], title = '', tries = 0, bar = null;
  try { var o = JSON.parse(sessionStorage.getItem('tef_plan_open') || 'null'); if (o && o.id === id && typeof o.title === 'string') title = o.title.slice(0, 120); } catch (e) { title = ''; }

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function today() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function num(re) { var x = re.exec(id); return x ? parseInt(x[1], 10) : null; }
  function click(el) { if (el) el.click(); }

  // Each lesson page builds its list in its own way. Find the element for this lesson id.
  function find() {
    var n, el, i;
    if ((n = num(/^grammar-(\d+)$/)) !== null) {
      el = document.querySelector('.grammar-section[data-index="' + (n - 1) + '"]');
      if (!el) return null;
      el.style.display = '';
      var c = document.getElementById('content' + (n - 1));
      if (c && !c.classList.contains('show')) click(el.querySelector('.grammar-header'));
      return el;
    }
    if (/^vocab-/.test(id)) {
      var parts = /^vocab-(.+)-(a1|a2|b1|b2)$/.exec(id); if (!parts) return null;
      el = document.querySelector('.theme[data-theme="' + parts[1] + '"]');
      if (!el) return null;
      var btn = document.querySelector('.level-filters button[data-level="' + parts[2] + '"]');
      if (btn && !btn.classList.contains('active')) click(btn);
      var body = el.querySelector('.theme-content');
      if (body && body.classList.contains('hidden')) click(el.querySelector('.theme-title'));
      return el;
    }
    if (/^reading-\d+$/.test(id)) {
      // reading.html keeps its list in page variables and shows one passage at a time.
      try {
        /* global filteredExercises, jumpToExercise */
        if (typeof filteredExercises === 'undefined' || typeof jumpToExercise !== 'function') return null;
        for (i = 0; i < filteredExercises.length; i++) if (filteredExercises[i].id === id) { jumpToExercise(i); return document.getElementById('exercise-content'); }
      } catch (e) { return null; }
      return null;
    }
    if (/^listen-\d+$/.test(id)) {
      el = document.querySelector('.listening-item[data-id="' + id + '"]');
      if (el) el.classList.remove('hidden');
      return el;
    }
    if ((n = num(/^conv-(\d+)$/)) !== null) return document.getElementById('conv-' + n);
    if ((n = num(/^trick-(\d+)$/)) !== null) {
      var all = document.querySelectorAll('.accordion-header strong');
      for (i = 0; i < all.length; i++) {
        if (all[i].textContent.indexOf('Trick #' + n + ':') === 0) {
          var head = all[i].closest('.accordion-header'), icon = head && head.querySelector('.toggle-icon');
          if (head && icon && icon.textContent.indexOf('▶') >= 0) click(head);
          return head ? (head.closest('.accordion-group') || head) : all[i];
        }
      }
    }
    return null;
  }

  function showBar(found) {
    if (bar) return;
    var st = document.createElement('style');
    st.textContent = '.pl-bar{position:fixed;left:0;right:0;bottom:0;z-index:200;background:#1a365d;color:#fff;padding:.6rem .9rem;display:flex;flex-wrap:wrap;gap:.6rem;align-items:center;justify-content:center;box-shadow:0 -4px 16px rgba(0,0,0,.25);font-family:inherit}' +
      '.pl-bar-text{font-size:.9rem;flex:1 1 220px;min-width:0;overflow-wrap:anywhere}' +
      '.pl-bar-done{background:#10b981;color:#fff;border:none;border-radius:10px;padding:.6rem 1.1rem;font-weight:700;font-size:.92rem;cursor:pointer;min-height:44px;font-family:inherit}' +
      '.pl-bar-back{color:#cbd5e1;font-size:.85rem;text-decoration:underline;padding:.5rem}' +
      '.pl-target{outline:3px solid #10b981;outline-offset:4px;border-radius:10px}body{padding-bottom:96px}';
    document.head.appendChild(st);
    bar = document.createElement('div'); bar.className = 'pl-bar'; bar.id = 'pl-bar'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'Lesson from your plan');
    var text = document.createElement('span'); text.className = 'pl-bar-text';
    text.textContent = (found ? 'From your plan' : 'This lesson could not be opened automatically. Find it on this page') + (title ? ': ' + title : '');
    var done = document.createElement('button'); done.type = 'button'; done.className = 'pl-bar-done'; done.id = 'pl-bar-done'; done.textContent = 'Done. Back to my plan';
    done.addEventListener('click', function () {
      try {
        var d = TEFProgress.getAll(), t = d.tutor;
        if (t && t.state && typeof t.state === 'object') {
          t.state.completed = t.state.completed || {};
          if (!t.state.completed[id]) t.state.completed[id] = today();
          if (Array.isArray(t.state.skipped)) t.state.skipped = t.state.skipped.filter(function (x) { return x !== id; });
          t.updatedAt = new Date().toISOString();
          TEFProgress.save(d, 'plan_lesson_done', { unit: id });
          if (TEFProgress._syncTimer && TEFProgress.getEmail()) { clearTimeout(TEFProgress._syncTimer); TEFProgress._doSync({ email: TEFProgress.getEmail(), progress_data: d, page: window.location.pathname, action: 'plan_lesson_done', details: { unit: id } }); }
        }
      } catch (e) { /* the plan page lets the learner tick it by hand */ }
      window.location.href = '/pages/plan.html';
    });
    var back = document.createElement('a'); back.className = 'pl-bar-back'; back.id = 'pl-bar-back'; back.href = '/pages/plan.html'; back.textContent = 'Back without marking';
    bar.appendChild(text); bar.appendChild(done); bar.appendChild(back); document.body.appendChild(bar);
    // The cookie notice sits at the bottom too. Keep this bar above it, never under it.
    var place = function () { var c = document.getElementById('cookie-consent-banner'); bar.style.bottom = (c ? c.offsetHeight : 0) + 'px'; };
    place(); setInterval(place, 400);
  }

  function go() {
    var el = null;
    try { el = find(); } catch (e) { el = null; }
    if (el) {
      el.classList.add('pl-target'); showBar(true);
      setTimeout(function () { try { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { el.scrollIntoView(); } }, 60);
      setTimeout(function () { el.classList.remove('pl-target'); }, 6000);
      document.documentElement.setAttribute('data-plan-opened', id);
      return;
    }
    if (++tries < 40) setTimeout(go, 150); else { showBar(false); document.documentElement.setAttribute('data-plan-opened', 'not-found'); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go); else go();
})();
