// Your Supabase connection (Supabase -> Project Settings -> API Keys).
// The publishable key is designed to be public; the database rules keep each pharmacy's data private.
window.APP_CONFIG = {
  SUPABASE_URL: "https://owtadoswvgzvnfbidhfm.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_OWK-I_fZ9ZHCOBR4T1gmxA_DGMcTPq0",
  APP_NAME: "ChemMax KPI Tracker",
  // Public half of the notification key pair (the private half lives only in Supabase secrets).
  VAPID_PUBLIC_KEY: "BH8QYxcpArUILlkanTJpkTHP-Iap1gur0G30gZiqeuo9yLLysp09Zf25LNdhdQ686H3QOa4Ew-GJXwJwiwgVRDQ"
};

// Shared helpers for the staff app and the manager portal.
(function () {
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'text') el.textContent = v;
      else if (k === 'class') el.className = v;
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat(Infinity)) {
      if (k == null || k === false) continue;
      el.append(k.nodeType ? k : document.createTextNode(String(k)));
    }
    return el;
  }

  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseIso = s => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (s, n) => { const d = parseIso(s); d.setDate(d.getDate() + n); return iso(d); };
  const mondayOf = s => { const d = parseIso(s); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return iso(d); };
  const daysBetween = (a, b) => Math.round((parseIso(b) - parseIso(a)) / 86400000) + 1;
  // Today's date (YYYY-MM-DD) in a pharmacy's time zone.
  function todayIn(tz) {
    try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz || undefined, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
    catch { return iso(new Date()); }
  }
  const fmtDay = s => parseIso(s).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' });
  const fmtTime = t => new Date(t).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });

  const store = {
    get(k) { try { return localStorage.getItem('kpiapp.' + k); } catch { return null; } },
    set(k, v) { try { v == null ? localStorage.removeItem('kpiapp.' + k) : localStorage.setItem('kpiapp.' + k, v); } catch {} },
  };

  function makeClient(opts) {
    const c = window.APP_CONFIG || {};
    if (!c.SUPABASE_URL || c.SUPABASE_URL.includes('YOUR-PROJECT') || !c.SUPABASE_ANON_KEY || c.SUPABASE_ANON_KEY.includes('YOUR-ANON')) return null;
    return window.supabase.createClient(c.SUPABASE_URL, c.SUPABASE_ANON_KEY, opts || {});
  }

  function friendlyError(err) {
    const m = (err && (err.message || err.error_description || err.error)) || String(err || '');
    if (/Failed to fetch|NetworkError|network/i.test(m)) return 'No connection. Check your internet and try again.';
    if (/SESSION_EXPIRED/.test(m)) return 'Your sign-in has expired. Please sign in again.';
    if (/Invalid login credentials/i.test(m)) return 'Email or password is incorrect.';
    if (/Email not confirmed/i.test(m)) return 'Confirm your email first: open the link we sent you, then sign in.';
    return m || 'Something went wrong. Try again.';
  }

  function registerSW() {
    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  }

  window.KPI = { h, iso, parseIso, addDays, mondayOf, daysBetween, todayIn, fmtDay, fmtTime, store, makeClient, friendlyError, registerSW };
})();
