// Staff phone app: store code -> pick name -> PIN -> log shift KPIs.
(function () {
  const { h, addDays, fmtDay, fmtTime, store, makeClient, friendlyError, registerSW } = window.KPI;
  const app = document.getElementById('app');
  const sb = makeClient({ auth: { persistSession: false, autoRefreshToken: false } });

  const S = {
    code: (new URLSearchParams(location.search).get('store') || store.get('storeCode') || '').toUpperCase(),
    token: store.get('token'),
    storeInfo: null,       // { pharmacy_name, staff:[{id,name}] }
    pickedStaff: null,     // {id,name}
    pin: '',
    ctx: null,             // staff_context result
    date: null,
    draft: null,
    msg: null,
    busy: false,
  };

  document.getElementById('switchBtn').addEventListener('click', switchUser);

  function setHeader() {
    const ph = (S.ctx && S.ctx.pharmacy.name) || (S.storeInfo && S.storeInfo.pharmacy_name);
    document.getElementById('title').textContent = ph || 'Welcome';
    document.getElementById('subtitle').textContent = S.ctx ? `Signed in as ${S.ctx.staff.name}` : 'End-of-shift check-in';
    document.getElementById('switchBtn').hidden = !S.ctx;
  }

  function show(...nodes) { setHeader(); app.replaceChildren(...nodes.filter(Boolean)); }
  const toast = () => S.msg ? h('div', { class: 'toast ' + S.msg.kind, role: 'status', text: S.msg.text }) : null;

  // ---------- screens ----------
  function screenNotConfigured() {
    show(h('div', { class: 'empty' }, h('strong', { text: 'App not connected yet' }),
      'Head office needs to add the database details to the top of common.js. See the setup guide.'));
  }

  function screenCode() {
    const input = h('input', { id: 'storeCode', class: 'full code', style: 'font-size:1.6rem;text-transform:uppercase;text-align:center',
      autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', maxlength: '10', value: S.code, placeholder: 'ABC1234',
      'aria-label': 'Store code' });
    const go = async e => {
      e.preventDefault();
      const code = input.value.trim().toUpperCase();
      if (!code) return;
      S.busy = true; btn.disabled = true; btn.textContent = 'Checking…';
      const { data, error } = await sb.rpc('staff_store_info', { p_code: code });
      S.busy = false;
      if (error) { S.msg = { kind: 'err', text: friendlyError(error) }; return screenCode(); }
      if (!data) { S.msg = { kind: 'err', text: 'That store code isn\'t recognised. Check it with your manager.' }; S.code = code; return screenCode(); }
      S.code = code; store.set('storeCode', code); S.storeInfo = data; S.msg = null;
      screenWho();
    };
    const btn = h('button', { class: 'btn block', type: 'submit' }, 'Continue');
    show(
      h('form', { class: 'panel stack', onsubmit: go },
        h('h2', { text: 'Enter your store code' }),
        h('p', { class: 'muted small', text: 'Your manager has this code. You only need to enter it once on this phone.' }),
        input, toast(), btn));
    setTimeout(() => input.focus(), 50);
  }

  function screenWho() {
    const staff = (S.storeInfo && S.storeInfo.staff) || [];
    show(
      h('div', { class: 'stack tight' },
        h('h2', { text: 'Who are you?' }),
        h('p', { class: 'muted small', text: 'Tap your name.' })),
      staff.length
        ? h('div', { class: 'names' }, staff.map(s => h('button', { onclick: () => { S.pickedStaff = s; S.pin = ''; S.msg = null; screenPin(); } }, s.name)))
        : h('div', { class: 'empty' }, h('strong', { text: 'No staff added yet' }), 'Ask your manager to add you to this store.'),
      h('button', { class: 'btn link', onclick: () => { store.set('storeCode', null); S.code = ''; S.storeInfo = null; S.msg = null; screenCode(); } }, 'Use a different store code'));
  }

  function screenPin() {
    const dots = h('div', { class: 'pin-dots', 'aria-hidden': 'true' });
    const live = h('div', { class: 'muted small', 'aria-live': 'polite', style: 'text-align:center' });
    const drawDots = () => {
      dots.replaceChildren(...Array.from({ length: Math.max(4, S.pin.length) }, (_, i) => h('i', { class: i < S.pin.length ? 'on' : '' })));
      live.textContent = S.pin.length ? `${S.pin.length} digits entered` : 'Enter your 4–6 digit PIN';
      signBtn.disabled = S.pin.length < 4 || S.busy;
    };
    const press = d => { if (S.pin.length < 6) { S.pin += d; S.msg = null; msgBox.replaceChildren(); drawDots(); } };
    const back = () => { S.pin = S.pin.slice(0, -1); drawDots(); };
    const msgBox = h('div');
    const signBtn = h('button', { class: 'btn block', onclick: signIn }, 'Sign in');
    const keys = ['1','2','3','4','5','6','7','8','9'].map(k => h('button', { type: 'button', onclick: () => press(k), 'aria-label': k }, k));
    const pad = h('div', { class: 'pad' }, keys,
      h('button', { type: 'button', class: 'alt', onclick: () => { S.pin = ''; drawDots(); } }, 'Clear'),
      h('button', { type: 'button', onclick: () => press('0'), 'aria-label': '0' }, '0'),
      h('button', { type: 'button', class: 'alt', onclick: back, 'aria-label': 'Delete last digit' }, '⌫'));

    async function signIn() {
      if (S.pin.length < 4) return;
      S.busy = true; signBtn.disabled = true; signBtn.textContent = 'Signing in…';
      const { data, error } = await sb.rpc('staff_login', { p_code: S.code, p_staff_id: S.pickedStaff.id, p_pin: S.pin });
      S.busy = false; signBtn.textContent = 'Sign in';
      if (error || !data || !data.ok) {
        S.pin = '';
        msgBox.replaceChildren(h('div', { class: 'toast err', role: 'alert', text: error ? friendlyError(error) : data.error }));
        drawDots();
        return;
      }
      S.token = data.token; store.set('token', data.token); S.pin = '';
      await loadContext();
    }

    document.onkeydown = e => {
      if (!app.contains(pad)) { document.onkeydown = null; return; }
      if (/^[0-9]$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') back();
      else if (e.key === 'Enter') signIn();
    };

    show(
      h('div', { class: 'stack tight' },
        h('h2', { text: `Hi ${S.pickedStaff.name}` }),
        h('p', { class: 'muted small', text: 'Enter your PIN. This phone will keep you signed in.' })),
      h('div', { class: 'panel stack' }, dots, live, pad, msgBox, signBtn),
      h('button', { class: 'btn link', onclick: () => { S.pickedStaff = null; screenWho(); } }, 'Not you? Go back'));
    drawDots();
  }

  // ---------- shift entry ----------
  async function loadContext() {
    show(h('div', { class: 'empty', text: 'Loading your shift…' }));
    const { data, error } = await sb.rpc('staff_context', { p_token: S.token });
    if (error) {
      if (/SESSION_EXPIRED/.test(error.message)) { return signedOut('Please sign in again.'); }
      S.msg = { kind: 'err', text: friendlyError(error) };
      return show(toast(), h('button', { class: 'btn block', onclick: loadContext }, 'Try again'));
    }
    S.ctx = data;
    if (!S.date || S.date > data.today || S.date < addDays(data.today, -2)) S.date = data.today;
    S.draft = null;
    screenShift();
    relinkPush();
  }

  async function signedOut(text) {
    S.token = null; store.set('token', null); S.ctx = null;
    S.msg = text ? { kind: 'warn', text } : null;
    if (!S.code) return screenCode();
    const { data } = await sb.rpc('staff_store_info', { p_code: S.code });
    if (!data) { store.set('storeCode', null); S.code = ''; return screenCode(); }
    S.storeInfo = data;
    screenWho();
  }

  async function switchUser() {
    const tok = S.token;
    await unlinkPush(tok);
    await signedOut(null);
    if (tok) sb.rpc('staff_logout', { p_token: tok });
  }

  function entryFor(date) { return (S.ctx.entries || []).find(e => e.shift_date === date); }

  function ensureDraft() {
    if (S.draft && S.draft.date === S.date) return;
    const e = entryFor(S.date);
    const counts = {};
    for (const k of S.ctx.kpis) counts[k.id] = e && e.counts ? (Number(e.counts[k.id]) || 0) : 0;
    S.draft = { date: S.date, counts, notes: e ? (e.notes || '') : '' };
  }

  function screenShift() {
    const { ctx } = S;
    ensureDraft();
    const existing = entryFor(S.date);
    const t = ctx.today;
    const dates = [[t, 'Today'], [addDays(t, -1), 'Yesterday'], [addDays(t, -2), fmtDay(addDays(t, -2))]];

    if (!ctx.kpis.length) {
      return show(h('div', { class: 'empty' }, h('strong', { text: 'No KPIs set up yet' }), 'Your manager hasn\'t added this store\'s KPIs. Check back soon.'));
    }

    const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Shift date' },
      dates.map(([d, l]) => h('button', { 'aria-pressed': String(S.date === d), onclick: () => { S.date = d; S.draft = null; S.msg = null; screenShift(); } },
        l, entryFor(d) ? ' ✓' : '')));

    const card = h('div', { class: 'label-card' },
      h('div', { class: 'label-head' },
        h('span', { class: 'rx', text: ctx.staff.name }),
        h('span', { class: 'muted small', text: fmtDay(S.date) + (existing ? ` · saved ${fmtTime(existing.updated_at)}` : ' · not submitted yet') })),
      ctx.kpis.map(k => {
        const inp = h('input', { type: 'number', inputmode: 'numeric', min: '0', step: '1', id: 'k_' + k.id, 'aria-label': k.name,
          value: String(S.draft.counts[k.id] || 0),
          onfocus: e => e.target.select(),
          oninput: e => { S.draft.counts[k.id] = Math.max(0, parseInt(e.target.value, 10) || 0); } });
        const bump = d => { const n = Math.max(0, (S.draft.counts[k.id] || 0) + d); S.draft.counts[k.id] = n; inp.value = String(n); };
        return h('div', { class: 'kpi' },
          h('div', { class: 'name' }, h('b', { text: k.name }), k.daily_target ? h('small', { text: `Store target ${k.daily_target} a day` }) : null),
          h('div', { class: 'step' },
            h('button', { type: 'button', 'aria-label': 'Minus one ' + k.name, onclick: () => bump(-1) }, '−'),
            inp,
            h('button', { type: 'button', class: 'plus', 'aria-label': 'Plus one ' + k.name, onclick: () => bump(1) }, '+')));
      }));

    const notes = h('div', { class: 'panel stack tight' },
      h('label', { class: 'label', for: 'notes', text: 'Shift notes (optional)' }),
      h('textarea', { id: 'notes', maxlength: '1000', placeholder: 'Anything your manager should know. No patient names or details.',
        oninput: e => { S.draft.notes = e.target.value; } }, S.draft.notes));

    const btn = h('button', { class: 'btn block', id: 'submitBtn', onclick: submit }, existing ? 'Update shift' : 'Submit shift');

    // Last 7 days summary
    const recent = (ctx.entries || []).slice(0, 7);
    const history = recent.length ? h('div', { class: 'panel stack tight' },
      h('h2', { text: 'Your recent shifts' }),
      h('div', { class: 'tablewrap' }, h('table', null,
        h('thead', null, h('tr', null, h('th', { text: 'Date' }), ctx.kpis.map(k => h('th', { text: k.name })))),
        h('tbody', null, recent.map(e => h('tr', null, h('td', { text: fmtDay(e.shift_date) }),
          ctx.kpis.map(k => h('td', { text: String(Number(e.counts && e.counts[k.id]) || 0) })))))))) : null;

    show(seg, card, notes, toast(), btn, reminderPanel(), history);
  }

  async function submit() {
    const btn = document.getElementById('submitBtn');
    btn.disabled = true; btn.textContent = 'Saving…';
    const { error } = await sb.rpc('staff_submit', { p_token: S.token, p_date: S.date, p_counts: S.draft.counts, p_notes: S.draft.notes || '' });
    if (error) {
      if (/SESSION_EXPIRED/.test(error.message)) return signedOut('Your sign-in expired. Sign in again, then resubmit.');
      S.msg = { kind: 'err', text: friendlyError(error) };
      btn.disabled = false; btn.textContent = 'Try again';
      screenShift();
      return;
    }
    const keepDate = S.date;
    S.msg = { kind: 'ok', text: `Saved for ${fmtDay(keepDate)}. Thanks! You can update it any time today.` };
    const { data } = await sb.rpc('staff_context', { p_token: S.token });
    if (data) { S.ctx = data; S.date = keepDate; S.draft = null; }
    screenShift();
  }


  // ---------- end-of-shift reminders ----------
  const DAY = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const P = { status: 'checking', sub: null, editing: false, busy: false, msg: null };

  function fmtClock(t) {
    if (!t) return '';
    const [hh, mm] = t.split(':').map(Number);
    const ap = hh >= 12 ? 'pm' : 'am';
    return `${((hh + 11) % 12) + 1}:${String(mm).padStart(2, '0')}${ap}`;
  }
  function fmtDays(days) {
    const d = [...(days || [])].map(Number).sort();
    if (d.length === 7) return 'every day';
    if (d.join() === '1,2,3,4,5') return 'Mon–Fri';
    if (d.join() === '1,2,3,4,5,6') return 'Mon–Sat';
    if (!d.length) return 'no days';
    return d.map(x => DAY[x]).join(', ');
  }
  function isIOS() { return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
  function isStandalone() { return matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; }
  function pushSupported() { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && location.protocol === 'https:'; }
  const KEY = (window.APP_CONFIG.VAPID_PUBLIC_KEY || '');
  function vapidKey() {
    const b = KEY.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b + '='.repeat((4 - b.length % 4) % 4));
    return Uint8Array.from(bin, c => c.charCodeAt(0));
  }
  async function swReg() {
    return Promise.race([navigator.serviceWorker.ready, new Promise((_, rej) => setTimeout(() => rej(new Error('Service worker not ready')), 8000))]);
  }
  // A phone signed up under an older notification key can't receive messages any more: drop it so the person can turn reminders on again.
  async function dropStaleSub(reg) {
    const sub = await reg.pushManager.getSubscription();
    if (sub && store.get('pushKey') !== KEY) {
      try { await sub.unsubscribe(); } catch {}
      store.set('pushStaff', null); store.set('pushKey', null);
      return null;
    }
    return sub;
  }
  async function refreshPush() {
    if (!S.ctx || !S.ctx.reminder || !KEY) { P.status = 'unavailable'; return; }
    if (!pushSupported()) { P.status = isIOS() && !isStandalone() ? 'ios-browser' : 'unsupported'; return; }
    if (Notification.permission === 'denied') { P.status = 'denied'; return; }
    try {
      const reg = await swReg();
      P.sub = await dropStaleSub(reg);
      const mine = P.sub && store.get('pushStaff') === S.ctx.staff.id && !S.ctx.reminder.off;
      P.status = mine ? 'on' : 'off';
    } catch { P.status = 'unsupported'; }
  }
  async function relinkPush() {
    await refreshPush();
    if (P.status === 'on' && P.sub) {
      const j = P.sub.toJSON();
      sb.rpc('staff_push_subscribe', { p_token: S.token, p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_user_agent: navigator.userAgent });
    }
    if (S.ctx && document.getElementById('reminders')) screenShift();
  }
  async function unlinkPush(tok) {
    try {
      if (!pushSupported()) return;
      const reg = await swReg();
      const sub = await reg.pushManager.getSubscription();
      if (sub && tok) await sb.rpc('staff_push_unsubscribe', { p_token: tok, p_endpoint: sub.endpoint });
      store.set('pushStaff', null);
    } catch {}
  }
  async function turnOn() {
    P.busy = true; P.msg = null; screenShift();
    try {
      // Must be asked straight from the tap (iPhone requires it).
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { P.busy = false; await refreshPush(); P.msg = { kind: 'warn', text: 'Notifications weren\'t allowed, so reminders are off.' }; return screenShift(); }
      const reg = await swReg();
      let sub = await dropStaleSub(reg);
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: vapidKey() });
      const j = sub.toJSON();
      const { error } = await sb.rpc('staff_push_subscribe', { p_token: S.token, p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_user_agent: navigator.userAgent });
      if (error) throw error;
      store.set('pushStaff', S.ctx.staff.id); store.set('pushKey', KEY);
      S.ctx.reminder.off = false;
      const r = S.ctx.reminder;
      if (!r.my_time && !r.store_time) P.editing = true;
      reg.showNotification('Reminders are on', { body: 'You\'ll get a nudge at the end of your shift if you haven\'t logged your KPIs.', icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', tag: 'kpi-welcome' });
      P.msg = { kind: 'ok', text: 'Reminders are on. You should see a test notification now.' };
    } catch (e) {
      P.msg = { kind: 'err', text: 'Couldn\'t turn on reminders: ' + friendlyError(e) };
    }
    P.busy = false;
    await refreshPush();
    screenShift();
  }
  async function turnOff() {
    P.busy = true; screenShift();
    try {
      const reg = await swReg();
      const sub = await reg.pushManager.getSubscription();
      if (sub) { await sb.rpc('staff_push_unsubscribe', { p_token: S.token, p_endpoint: sub.endpoint }); await sub.unsubscribe(); }
      store.set('pushStaff', null); store.set('pushKey', null);
      P.msg = { kind: 'ok', text: 'Reminders are off on this phone.' };
    } catch (e) { P.msg = { kind: 'err', text: friendlyError(e) }; }
    P.busy = false; P.editing = false;
    await refreshPush();
    screenShift();
  }
  async function saveSchedule(useStore, time, days) {
    P.busy = true;
    const { error } = await sb.rpc('staff_set_reminder', { p_token: S.token, p_time: useStore ? null : time, p_days: useStore ? null : days, p_off: false });
    P.busy = false;
    if (error) { P.msg = { kind: 'err', text: friendlyError(error) }; return screenShift(); }
    S.ctx.reminder.my_time = useStore ? null : time;
    S.ctx.reminder.my_days = useStore ? null : days;
    P.editing = false;
    P.msg = { kind: 'ok', text: 'Reminder time saved.' };
    screenShift();
  }

  function reminderPanel() {
    const r = S.ctx.reminder;
    if (!r || P.status === 'unavailable') return null;
    const effTime = r.my_time || r.store_time;
    const effDays = r.my_time ? (r.my_days || r.store_days) : r.store_days;
    const when = effTime ? `${fmtClock(effTime)}, ${fmtDays(effDays)}` : null;
    const head = h('div', { class: 'row between' }, h('h2', { text: 'End-of-shift reminder' }),
      P.status === 'on' ? h('span', { class: 'tag on', text: 'On' }) : null);
    const parts = [head];
    const msg = P.msg ? h('div', { class: 'toast ' + P.msg.kind, role: 'status', text: P.msg.text }) : null;

    if (P.status === 'checking') parts.push(h('p', { class: 'muted small', text: 'Checking…' }));
    else if (P.status === 'ios-browser') parts.push(h('p', { class: 'muted small', text: 'To get a reminder at the end of your shift, add this app to your Home Screen first: tap Share, then "Add to Home Screen". Open it from the new icon and turn reminders on there.' }));
    else if (P.status === 'unsupported') parts.push(h('p', { class: 'muted small', text: 'Reminders aren\'t available in this browser. On Android use Chrome; on iPhone add the app to your Home Screen.' }));
    else if (P.status === 'denied') parts.push(h('p', { class: 'muted small', text: 'Notifications are blocked for this app. Turn them on in your phone\'s Settings → Notifications → ChemMax KPIs, then reopen the app.' }));
    else if (P.status === 'off') {
      parts.push(h('p', { class: 'muted small', text: when ? `Get a nudge at ${when} if you haven't logged your shift yet.` : 'Get a nudge at the end of your shift if you haven\'t logged it yet.' }));
      parts.push(h('button', { class: 'btn block', disabled: P.busy, onclick: turnOn }, P.busy ? 'Turning on…' : 'Turn on reminders'));
    } else if (P.status === 'on') {
      if (!P.editing) {
        parts.push(h('p', { class: 'small', text: when ? `We'll remind you at ${when}${r.my_time ? '' : ' (store time)'}, only if you haven't logged that day.` : 'No reminder time is set yet. Pick your own time below.' }));
        parts.push(h('div', { class: 'row' },
          h('button', { class: 'btn ghost sm', onclick: () => { P.editing = true; P.msg = null; screenShift(); } }, 'Change time'),
          h('button', { class: 'btn ghost sm', disabled: P.busy, onclick: turnOff }, 'Turn off')));
      } else {
        let useStore = !r.my_time && !!r.store_time;
        const sel = new Set((r.my_days || r.store_days || [1, 2, 3, 4, 5, 6, 7]).map(Number));
        const time = h('input', { type: 'time', id: 'myRemTime', value: r.my_time || r.store_time || '17:45', 'aria-label': 'My reminder time' });
        const own = h('div', { class: 'stack tight' },
          h('label', { class: 'label', for: 'myRemTime', text: 'My reminder time' }), time,
          h('div', { class: 'label', text: 'Days I work' }),
          h('div', { class: 'chips' }, [1, 2, 3, 4, 5, 6, 7].map(d => {
            const b = h('button', { type: 'button', class: 'chip', 'aria-pressed': String(sel.has(d)), onclick: () => { sel.has(d) ? sel.delete(d) : sel.add(d); b.setAttribute('aria-pressed', String(sel.has(d))); } }, DAY[d]);
            return b;
          })));
        own.hidden = useStore;
        const opt = (val, label) => h('label', { class: 'row', style: 'gap:10px;cursor:pointer' },
          h('input', { type: 'radio', name: 'remmode', value: val, checked: (val === 'store') === useStore, disabled: val === 'store' && !r.store_time,
            onchange: () => { useStore = val === 'store'; own.hidden = useStore; } }), label);
        parts.push(h('div', { class: 'stack tight' },
          opt('store', r.store_time ? `Use the store time (${fmtClock(r.store_time)}, ${fmtDays(r.store_days)})` : 'Use the store time (not set by your manager yet)'),
          opt('own', 'Use my own time and days'),
          own,
          h('div', { class: 'row' },
            h('button', { class: 'btn sm', disabled: P.busy, onclick: () => saveSchedule(useStore, time.value, [...sel].sort()) }, 'Save'),
            h('button', { class: 'btn ghost sm', onclick: () => { P.editing = false; screenShift(); } }, 'Cancel'))));
      }
    }
    if (msg) parts.push(msg);
    return h('div', { class: 'panel stack tight', id: 'reminders' }, parts);
  }

  // ---------- boot ----------
  registerSW();
  if (!sb) return screenNotConfigured();
  if (S.token) loadContext();
  else if (S.code) {
    (async () => {
      const { data, error } = await sb.rpc('staff_store_info', { p_code: S.code });
      if (error) { S.msg = { kind: 'err', text: friendlyError(error) }; return screenCode(); }
      if (!data) { S.msg = { kind: 'err', text: 'That store code isn\'t recognised any more. Ask your manager for the current code.' }; store.set('storeCode', null); return screenCode(); }
      S.storeInfo = data; store.set('storeCode', S.code);
      screenWho();
    })();
  } else screenCode();
})();
