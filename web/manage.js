// Manager & head-office portal.
(function () {
  const { h, iso, parseIso, addDays, mondayOf, daysBetween, todayIn, fmtDay, fmtTime, store, makeClient, friendlyError } = window.KPI;
  const app = document.getElementById('app');
  const headerControls = document.getElementById('headerControls');
  const sb = makeClient({ auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });

  const TIMEZONES = ['Australia/Melbourne', 'Australia/Sydney', 'Australia/Hobart', 'Australia/Brisbane', 'Australia/Adelaide',
    'Australia/Darwin', 'Australia/Perth', 'Pacific/Auckland'];
  // Quick buttons, then everything else in the "More periods" menu.
  const QUICK = [['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['lastmonth', 'Last month']];
  const MORE = [
    ['Days', [['yesterday', 'Yesterday'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days']]],
    ['Weeks', [['lastweek', 'Last week (Mon–Sun)']]],
    ['Quarters', [['quarter', 'This quarter'], ['lastquarter', 'Last quarter']]],
    ['Years', [['fy', 'This financial year (Jul–Jun)'], ['lastfy', 'Last financial year'], ['year', 'This calendar year'], ['lastyear', 'Last calendar year']]],
  ];
  const HISTORY_MONTHS = 36;   // how far back the month list goes
  const RANGE_NAMES = Object.fromEntries([...QUICK, ...MORE.flatMap(g => g[1])]);

  const M = {
    user: null, isAdmin: false, pharmacies: [],
    current: store.get('current') || null,   // 'ho' or pharmacy id
    tab: store.get('tab') || 'dashboard',
    range: store.get('range') || 'week',
    data: null,          // loaded data for current view
    msg: null,
    authMode: 'signin',
    confirm: null,       // id of an inline confirmation currently open
    recovery: /type=recovery/.test(location.hash),
  };

  const toast = () => M.msg ? h('div', { class: 'toast ' + M.msg.kind, role: 'status', text: M.msg.text }) : null;
  const flash = (kind, text) => { M.msg = { kind, text }; };
  function show(...nodes) { app.replaceChildren(...nodes.flat().filter(Boolean)); }

  // ---------- auth ----------
  function screenAuth() {
    headerControls.replaceChildren();
    setTitle('Manager portal', 'For store managers and head office');
    const mode = M.authMode;
    const email = h('input', { id: 'email', type: 'email', class: 'full', autocomplete: 'email', placeholder: 'you@pharmacy.com.au', required: true });
    const pw = h('input', { id: 'password', type: 'password', class: 'full', autocomplete: mode === 'signup' ? 'new-password' : 'current-password', minlength: '8', required: mode !== 'forgot' });
    const btn = h('button', { class: 'btn block', type: 'submit' }, mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Create account' : 'Email me a reset link');
    const submit = async e => {
      e.preventDefault();
      btn.disabled = true;
      let res;
      if (mode === 'signin') res = await sb.auth.signInWithPassword({ email: email.value.trim(), password: pw.value });
      else if (mode === 'signup') res = await sb.auth.signUp({ email: email.value.trim(), password: pw.value, options: { emailRedirectTo: location.origin + location.pathname } });
      else res = await sb.auth.resetPasswordForEmail(email.value.trim(), { redirectTo: location.origin + location.pathname });
      btn.disabled = false;
      if (res.error) { flash('err', friendlyError(res.error)); return screenAuth(); }
      if (mode === 'signup') {
        if (res.data.session) return; // auth listener takes over
        flash('ok', 'Check your email and tap the confirmation link, then sign in here.');
        M.authMode = 'signin'; return screenAuth();
      }
      if (mode === 'forgot') { flash('ok', 'If that email has an account, a reset link is on its way.'); M.authMode = 'signin'; return screenAuth(); }
    };
    const sw = (m, label) => h('button', { type: 'button', class: 'btn link', onclick: () => { M.authMode = m; M.msg = null; screenAuth(); } }, label);
    show(h('div', { class: 'wrap', style: 'padding:0;max-width:440px;width:100%' },
      h('form', { class: 'panel stack', onsubmit: submit },
        h('h2', { text: mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Create a manager account' : 'Reset your password' }),
        mode === 'signup' ? h('p', { class: 'muted small', text: 'After you create an account, head office links it to your pharmacy.' }) : null,
        h('div', { class: 'field' }, h('label', { class: 'label', for: 'email', text: 'Email' }), email),
        mode !== 'forgot' ? h('div', { class: 'field' }, h('label', { class: 'label', for: 'password', text: 'Password' + (mode === 'signup' ? ' (8+ characters)' : '') }), pw) : null,
        toast(), btn,
        h('div', { class: 'row between' },
          mode === 'signin' ? sw('signup', 'Create an account') : sw('signin', 'Back to sign in'),
          mode === 'signin' ? sw('forgot', 'Forgot password?') : null)),
      h('p', { class: 'muted small', style: 'margin-top:12px' }, 'Staff don\'t need an account. They use the staff app with the store code and their PIN.')));
  }

  function screenNewPassword() {
    const pw = h('input', { id: 'newpw', type: 'password', class: 'full', minlength: '8', autocomplete: 'new-password', required: true });
    show(h('form', { class: 'panel stack', style: 'max-width:440px', onsubmit: async e => {
      e.preventDefault();
      const { error } = await sb.auth.updateUser({ password: pw.value });
      if (error) { flash('err', friendlyError(error)); return screenNewPassword(); }
      flash('ok', 'Password updated.');
      M.recovery = false; M.booted = null; history.replaceState(null, '', location.pathname);
      boot();
    } }, h('h2', { text: 'Choose a new password' }), h('label', { class: 'label', for: 'newpw', text: 'New password (8+ characters)' }), pw, toast(),
      h('button', { class: 'btn block', type: 'submit' }, 'Save password')));
  }

  function setTitle(t, s) { document.getElementById('title').textContent = t; document.getElementById('subtitle').textContent = s; }

  // ---------- data ----------
  async function fetchAll(build) {
    const out = []; const size = 1000;
    for (let from = 0; ; from += size) {
      const { data, error } = await build().range(from, from + size - 1);
      if (error) throw error;
      out.push(...data);
      if (data.length < size) break;
    }
    return out;
  }

  // Month helpers. Months are 'YYYY-MM'.
  const monthOf = d => d.slice(0, 7);
  function shiftMonth(ym, n) {
    let [y, m] = ym.split('-').map(Number);
    m += n; while (m < 1) { m += 12; y--; } while (m > 12) { m -= 12; y++; }
    return `${y}-${String(m).padStart(2, '0')}`;
  }
  function monthEnd(ym) { return addDays(shiftMonth(ym, 1) + '-01', -1); }
  const monthName = ym => new Date(+ym.slice(0, 4), +ym.slice(5, 7) - 1, 1).toLocaleDateString('en-AU', { month: 'long', year: 'numeric' });

  const quarterStart = ym => { const [y, m] = ym.split('-').map(Number); return `${y}-${String(m - ((m - 1) % 3)).padStart(2, '0')}`; };
  const fyStart = today => { const y = +today.slice(0, 4), m = +today.slice(5, 7); return `${m >= 7 ? y : y - 1}-07-01`; };
  const cap = (a, b, today) => [a, b > today ? today : b];
  const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s);

  // Ranges: a name from QUICK/MORE, a month 'm:YYYY-MM', or a custom span 'c:YYYY-MM-DD:YYYY-MM-DD'.
  function rangeBounds(today) {
    const r = M.range, ym = monthOf(today);
    switch (r) {
      case 'today': return [today, today];
      case 'yesterday': { const y = addDays(today, -1); return [y, y]; }
      case 'week': return [mondayOf(today), today];
      case 'lastweek': { const mon = addDays(mondayOf(today), -7); return [mon, addDays(mon, 6)]; }
      case 'month': return [ym + '-01', today];
      case 'lastmonth': { const p = shiftMonth(ym, -1); return [p + '-01', monthEnd(p)]; }
      case '7': return [addDays(today, -6), today];
      case '30': return [addDays(today, -29), today];
      case '90': return [addDays(today, -89), today];
      case 'quarter': return [quarterStart(ym) + '-01', today];
      case 'lastquarter': { const q = shiftMonth(quarterStart(ym), -3); return [q + '-01', monthEnd(shiftMonth(q, 2))]; }
      case 'fy': return [fyStart(today), today];
      case 'lastfy': { const s = fyStart(today); return [(+s.slice(0, 4) - 1) + '-07-01', addDays(s, -1)]; }
      case 'year': return [today.slice(0, 4) + '-01-01', today];
      case 'lastyear': { const y = +today.slice(0, 4) - 1; return [`${y}-01-01`, `${y}-12-31`]; }
    }
    if (/^m:\d{4}-\d{2}$/.test(r)) {
      const m = r.slice(2);
      if (m > ym) { M.range = 'month'; return rangeBounds(today); }
      return cap(m + '-01', monthEnd(m), today);
    }
    if (/^c:\d{4}-\d{2}-\d{2}:\d{4}-\d{2}-\d{2}$/.test(r)) {
      let [a, b] = r.slice(2).split(':');
      if (a > b) [a, b] = [b, a];
      if (a > today) a = today;
      return cap(a, b, today);
    }
    M.range = 'week';
    return rangeBounds(today);
  }

  async function loadAccess() {
    const uid = M.user.id;
    const [adm, ph] = await Promise.all([
      sb.from('org_admins').select('user_id').eq('user_id', uid),
      sb.from('pharmacies').select('*').order('name'),
    ]);
    if (adm.error) throw adm.error; if (ph.error) throw ph.error;
    M.isAdmin = adm.data.length > 0;
    M.pharmacies = ph.data;
    const ids = M.pharmacies.map(p => p.id);
    if (M.current === 'ho' && !M.isAdmin) M.current = null;
    if (M.current && M.current !== 'ho' && !ids.includes(M.current)) M.current = null;
    if (!M.current) M.current = M.isAdmin ? 'ho' : (M.pharmacies.find(p => p.active) || M.pharmacies[0] || {}).id || null;
    store.set('current', M.current);
  }

  async function loadView() {
    show(h('div', { class: 'empty', text: 'Loading…' }));
    try {
      if (M.current === 'ho') {
        const today = iso(new Date());
        const [a, b] = rangeBounds(today);
        const [kpis, staff, entries] = await Promise.all([
          fetchAll(() => sb.from('kpis').select('id,pharmacy_id,name,daily_target,active,sort_order').order('id')),
          fetchAll(() => sb.from('staff').select('id,pharmacy_id,name,active').order('id')),
          fetchAll(() => sb.from('shift_entries').select('id,pharmacy_id,staff_id,shift_date,counts').gte('shift_date', addDays(a, -1)).lte('shift_date', addDays(b, 1)).order('id')),
        ]);
        M.data = { kind: 'ho', kpis, staff, entries, a, b };
      } else {
        const ph = M.pharmacies.find(p => p.id === M.current);
        const today = todayIn(ph.timezone);
        const [a, b] = rangeBounds(today);
        const [kpis, staff, entries, managers] = await Promise.all([
          fetchAll(() => sb.from('kpis').select('*').eq('pharmacy_id', ph.id).order('sort_order').order('created_at')),
          fetchAll(() => sb.from('staff').select('id,pharmacy_id,name,active,created_at').eq('pharmacy_id', ph.id).order('name')),
          fetchAll(() => sb.from('shift_entries').select('*').eq('pharmacy_id', ph.id).gte('shift_date', a).lte('shift_date', b).order('shift_date', { ascending: false }).order('id')),
          sb.rpc('list_managers', { p_pharmacy: ph.id }).then(r => { if (r.error) throw r.error; return r.data; }),
        ]);
        M.data = { kind: 'pharmacy', ph, today, a, b, kpis, staff, entries, managers };
      }
    } catch (err) {
      flash('err', friendlyError(err));
      M.data = null;
    }
    render();
  }

  // ---------- header ----------
  function renderHeader() {
    const opts = [];
    if (M.isAdmin) opts.push(h('option', { value: 'ho', selected: M.current === 'ho' }, 'All pharmacies (head office)'));
    for (const p of M.pharmacies) opts.push(h('option', { value: p.id, selected: M.current === p.id }, p.name + (p.active ? '' : ' (archived)')));
    const picker = (M.isAdmin || M.pharmacies.length > 1)
      ? h('select', { class: 'picker', id: 'picker', 'aria-label': 'Pharmacy', onchange: e => { M.current = e.target.value; store.set('current', M.current); M.msg = null; M.confirm = null; loadView(); } }, opts)
      : null;
    headerControls.replaceChildren(...[picker, h('button', { class: 'btn ghost sm', onclick: () => sb.auth.signOut() }, 'Sign out')].filter(Boolean));
  }

  function render() {
    renderHeader();
    if (!M.current) {
      setTitle('Manager portal', M.user.email);
      return show(h('div', { class: 'empty' }, h('strong', { text: 'Your account isn\'t linked to a pharmacy yet' }),
        `Ask head office to add ${M.user.email} as a manager of your pharmacy, then reload this page.`));
    }
    if (!M.data) return show(toast(), h('button', { class: 'btn', onclick: loadView }, 'Try again'));
    if (M.data.kind === 'ho') return renderHO();
    renderPharmacy();
  }

  function setRange(v) { M.range = v; M.customOpen = false; store.set('range', v); loadView(); }
  function rangeSeg() {
    const today = iso(new Date());
    const thisMonth = monthOf(today);
    const isQuick = QUICK.some(q => q[0] === M.range);
    const custom = M.range.startsWith('c:');
    const opts = [h('option', { value: '', selected: isQuick && !M.customOpen }, isQuick ? 'More periods…' : 'More periods')];
    for (const [group, items] of MORE)
      opts.push(h('optgroup', { label: group }, items.map(([v, l]) => h('option', { value: v, selected: M.range === v }, l))));
    const months = [];
    for (let i = 0; i < HISTORY_MONTHS; i++) {
      const ym = shiftMonth(thisMonth, -i);
      months.push(h('option', { value: 'm:' + ym, selected: M.range === 'm:' + ym }, monthName(ym) + (i === 0 ? ' (so far)' : '')));
    }
    opts.push(h('optgroup', { label: 'Months' }, months));
    opts.push(h('optgroup', { label: 'Your own dates' }, h('option', { value: 'custom', selected: custom || M.customOpen }, custom ? 'Custom range (change dates)' : 'Custom range…')));

    const parts = [
      h('div', { class: 'seg', role: 'group', 'aria-label': 'Date range' },
        QUICK.map(([v, l]) => h('button', { 'aria-pressed': String(M.range === v), onclick: () => setRange(v) }, l))),
      h('select', { id: 'periodPick', class: 'picker' + (isQuick && !M.customOpen ? '' : ' active'), 'aria-label': 'More periods',
        onchange: e => {
          const v = e.target.value;
          if (!v) return;
          if (v === 'custom') { M.customOpen = true; render(); setTimeout(() => { const f = document.getElementById('fromDate'); if (f) f.focus(); }, 0); return; }
          setRange(v);
        } }, opts),
    ];
    if (custom || M.customOpen) {
      const [ca, cb] = custom ? M.range.slice(2).split(':') : [addDays(today, -13), today];
      const from = h('input', { type: 'date', id: 'fromDate', value: ca, max: today, 'aria-label': 'From' });
      const to = h('input', { type: 'date', id: 'toDate', value: cb, max: today, 'aria-label': 'To' });
      const err = h('span', { class: 'small', style: 'color:var(--danger)' });
      parts.push(h('form', { class: 'custom-range', onsubmit: e => {
        e.preventDefault();
        if (!isDate(from.value) || !isDate(to.value)) { err.textContent = 'Pick both dates.'; return; }
        if (from.value > to.value) { err.textContent = '"From" must be on or before "To".'; return; }
        setRange(`c:${from.value}:${to.value}`);
      } },
        h('label', { class: 'label', for: 'fromDate', text: 'From' }), from,
        h('label', { class: 'label', for: 'toDate', text: 'To' }), to,
        h('button', { class: 'btn sm', type: 'submit' }, 'Show'),
        M.customOpen && !custom ? h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { M.customOpen = false; render(); } }, 'Cancel') : null,
        err));
    }
    return h('div', { class: 'stack tight' }, h('div', { class: 'range-bar' }, parts.slice(0, 2)), parts[2] || null);
  }
  const fmtLong = s => parseIso(s).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
  function rangeLabel(a, b) {
    const r = M.range;
    const span = a === b ? fmtDay(a) + ' ' + a.slice(0, 4) : (a.slice(0, 4) === b.slice(0, 4) && a.slice(0, 4) === iso(new Date()).slice(0, 4) ? `${fmtDay(a)} – ${fmtDay(b)}` : `${fmtLong(a)} – ${fmtLong(b)}`);
    if (r.startsWith('m:') || r === 'month' || r === 'lastmonth') {
      const full = b === monthEnd(monthOf(a));
      return full ? monthName(monthOf(a)) : `${monthName(monthOf(a))} (to ${fmtDay(b)})`;
    }
    if (r === 'fy' || r === 'lastfy') { const y = +a.slice(0, 4); return `FY ${y}–${String(y + 1).slice(2)} · ${span}`; }
    if (r.startsWith('c:')) return `Custom · ${span}`;
    return RANGE_NAMES[r] && r !== 'today' ? `${RANGE_NAMES[r].replace(/ \(.*\)$/, '')} · ${span}` : span;
  }

  // ---------- head office ----------
  function renderHO() {
    setTitle('All pharmacies', 'Head office view');
    const { kpis, staff, entries, a, b } = M.data;
    const showToday = b >= iso(new Date());
    const norm = s => s.trim().toLowerCase().replace(/\s+/g, ' ');
    const kpiById = new Map(kpis.map(k => [k.id, k]));
    // Columns: KPI names used by active KPIs, most common first.
    const nameCount = new Map(); const display = new Map();
    for (const k of kpis) if (k.active) { const n = norm(k.name); nameCount.set(n, (nameCount.get(n) || 0) + 1); if (!display.has(n)) display.set(n, k.name); }
    const cols = [...nameCount.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).slice(0, 12).map(x => x[0]);

    const active = M.pharmacies.filter(p => p.active);
    const rows = active.map(p => {
      const today = todayIn(p.timezone);
      const [pa, pb] = rangeBounds(today);
      const mine = entries.filter(e => e.pharmacy_id === p.id && e.shift_date >= pa && e.shift_date <= pb);
      const totals = {};
      for (const e of mine) for (const [kid, v] of Object.entries(e.counts || {})) {
        const k = kpiById.get(kid); if (!k) continue;
        const n = norm(k.name); totals[n] = (totals[n] || 0) + (Number(v) || 0);
      }
      const activeStaff = staff.filter(s => s.pharmacy_id === p.id && s.active).length;
      const todayCount = new Set(entries.filter(e => e.pharmacy_id === p.id && e.shift_date === today).map(e => e.staff_id)).size;
      const hasKpi = new Set(kpis.filter(k => k.pharmacy_id === p.id && k.active).map(k => norm(k.name)));
      return { p, shifts: mine.length, activeStaff, todayCount, totals, hasKpi };
    });

    const table = active.length ? h('div', { class: 'tablewrap' }, h('table', null,
      h('thead', null, h('tr', null, h('th', { text: 'Pharmacy' }), showToday ? h('th', { text: 'Submitted today' }) : null, h('th', { text: 'Shifts logged' }),
        cols.map(c => h('th', { text: display.get(c) })))),
      h('tbody', null, rows.map(r => h('tr', { class: 'click', tabindex: '0', title: 'Open ' + r.p.name,
          onclick: () => { M.current = r.p.id; store.set('current', r.p.id); M.tab = 'dashboard'; loadView(); },
          onkeydown: e => { if (e.key === 'Enter') e.currentTarget.click(); } },
        h('td', { text: r.p.name }),
        showToday ? h('td', { text: `${r.todayCount} / ${r.activeStaff}` }) : null,
        h('td', { text: String(r.shifts) }),
        cols.map(c => r.hasKpi.has(c) ? h('td', { text: String(r.totals[c] || 0) }) : h('td', { class: 'dim', text: '—' }))))),
      rows.length > 1 ? h('tfoot', null, h('tr', null, h('td', { class: 'total', text: 'All pharmacies' }),
        showToday ? h('td', { class: 'total', text: `${rows.reduce((s, r) => s + r.todayCount, 0)} / ${rows.reduce((s, r) => s + r.activeStaff, 0)}` }) : null,
        h('td', { class: 'total', text: String(rows.reduce((s, r) => s + r.shifts, 0)) }),
        cols.map(c => h('td', { class: 'total', text: String(rows.reduce((s, r) => s + (r.totals[c] || 0), 0)) })))) : null))
      : h('div', { class: 'empty' }, h('strong', { text: 'No pharmacies yet' }), 'Add your first pharmacy below, then assign its manager.');

    show(
      rangeSeg(),
      h('div', { class: 'label', text: rangeLabel(a, b) }),
      toast(),
      table,
      h('p', { class: 'muted small', text: 'KPIs are matched across pharmacies by name, so keep names consistent (e.g. "Loyalty sign-ups") to compare stores. A dash means that store doesn\'t track it. Tap a pharmacy to open it.' }),
      h('div', { class: 'grid2' }, pharmaciesPanel(), headOfficePanel()));
  }

  function pharmaciesPanel() {
    const name = h('input', { id: 'newPhName', class: 'full', placeholder: 'e.g. Mitcham', maxlength: '100' });
    const tz = h('select', { id: 'newPhTz', class: 'full' }, TIMEZONES.map(t => h('option', { value: t }, t.replace('_', ' '))));
    const add = async e => {
      e.preventDefault();
      if (!name.value.trim()) return;
      const { data, error } = await sb.rpc('create_pharmacy', { p_name: name.value.trim(), p_timezone: tz.value });
      if (error) { flash('err', friendlyError(error)); return render(); }
      flash('ok', `${data.name} added with store code ${data.store_code}. Next: add its manager in the pharmacy's Store tab.`);
      await loadAccess(); loadView();
    };
    const archived = M.pharmacies.filter(p => !p.active);
    return h('div', { class: 'panel stack' },
      h('h2', { text: 'Add a pharmacy' }),
      h('form', { class: 'stack tight', onsubmit: add },
        h('label', { class: 'label', for: 'newPhName', text: 'Pharmacy name' }), name,
        h('label', { class: 'label', for: 'newPhTz', text: 'Time zone' }), tz,
        h('button', { class: 'btn', type: 'submit' }, 'Add pharmacy')),
      archived.length ? h('div', { class: 'stack tight' }, h('div', { class: 'label', text: 'Archived pharmacies' }),
        archived.map(p => h('div', { class: 'row between' }, h('span', { text: p.name }),
          h('button', { class: 'btn ghost sm', onclick: async () => {
            const { error } = await sb.rpc('update_pharmacy', { p_id: p.id, p_name: null, p_timezone: null, p_active: true });
            if (error) flash('err', friendlyError(error)); else flash('ok', `${p.name} restored.`);
            await loadAccess(); loadView();
          } }, 'Restore')))) : null);
  }

  function headOfficePanel() {
    const box = h('div', { class: 'stack tight' }, h('span', { class: 'muted small', text: 'Loading…' }));
    sb.rpc('list_head_office').then(({ data, error }) => {
      if (error) return box.replaceChildren(h('span', { class: 'muted small', text: friendlyError(error) }));
      box.replaceChildren(...data.map(u => h('div', { class: 'row between' }, h('span', { text: u.email }),
        u.user_id === M.user.id ? h('span', { class: 'tag on', text: 'You' }) :
          h('button', { class: 'btn ghost sm', onclick: async () => {
            const { error } = await sb.rpc('remove_head_office', { p_user: u.user_id });
            if (error) flash('err', friendlyError(error)); else flash('ok', `${u.email} removed from head office.`);
            render();
          } }, 'Remove'))));
    });
    const email = h('input', { id: 'hoEmail', type: 'email', class: 'full', placeholder: 'colleague@company.com.au' });
    return h('div', { class: 'panel stack' },
      h('h2', { text: 'Head office users' }),
      h('p', { class: 'muted small', text: 'Head office can see and manage every pharmacy. They create an account in this portal first.' }),
      box,
      h('form', { class: 'row', onsubmit: async e => {
        e.preventDefault(); if (!email.value.trim()) return;
        const { error } = await sb.rpc('add_head_office', { p_email: email.value.trim() });
        if (error) flash('err', friendlyError(error)); else flash('ok', `${email.value.trim()} added to head office.`);
        render();
      } }, h('div', { class: 'grow', style: 'flex:1 1 200px;min-width:0' }, email), h('button', { class: 'btn sm', type: 'submit' }, 'Add')));
  }

  // ---------- pharmacy ----------
  function renderPharmacy() {
    const { ph } = M.data;
    setTitle(ph.name, ph.active ? 'Store dashboard' : 'Archived pharmacy');
    const tabs = [['dashboard', 'Dashboard'], ['kpis', 'KPIs'], ['staff', 'Staff'], ['store', 'Store']];
    if (!tabs.some(t => t[0] === M.tab)) M.tab = 'dashboard';
    const bar = h('div', { class: 'tabs', role: 'tablist' }, tabs.map(([v, l]) =>
      h('button', { role: 'tab', 'aria-selected': String(M.tab === v), onclick: () => { M.tab = v; store.set('tab', v); M.msg = null; M.confirm = null; render(); } }, l)));
    const body = M.tab === 'dashboard' ? pharmacyDashboard() : M.tab === 'kpis' ? kpiSettings() : M.tab === 'staff' ? staffSettings() : storeSettings();
    show(bar, body);
  }

  function pharmacyDashboard() {
    const { kpis, staff, entries, a, b, today } = M.data;
    const activeKpis = kpis.filter(k => k.active);
    const staffName = id => (staff.find(s => s.id === id) || {}).name || 'Former staff';
    const days = daysBetween(a, b);
    if (!activeKpis.length) return [h('div', { class: 'empty' }, h('strong', { text: 'No KPIs yet' }), 'Add the KPIs your team ticks off each shift in the KPIs tab.')];

    const totals = {}; for (const k of activeKpis) totals[k.id] = 0;
    for (const e of entries) for (const k of activeKpis) totals[k.id] += Number(e.counts && e.counts[k.id]) || 0;
    const tiles = h('div', { class: 'tiles' }, activeKpis.map(k => {
      const goal = (k.daily_target || 0) * days;
      const pct = goal ? Math.min(100, Math.round(totals[k.id] / goal * 100)) : 0;
      return h('div', { class: 'tile' }, h('div', { class: 'n', text: k.name }), h('div', { class: 'v', text: String(totals[k.id]) }),
        goal ? h('div', { class: 'bar' + (pct < 100 ? ' under' : '') }, h('i', { style: `width:${pct}%` })) : null,
        h('div', { class: 't', text: goal ? `${pct}% of ${goal} target` : 'No target set' }));
    }));

    const activeStaff = staff.filter(s => s.active);
    const doneToday = new Set(entries.filter(e => e.shift_date === today).map(e => e.staff_id));
    const todayPanel = b !== today ? null : h('div', { class: 'panel stack tight' },
      h('div', { class: 'row between' }, h('h2', { text: 'Submitted today' }), h('span', { class: 'muted', text: `${[...doneToday].filter(id => activeStaff.some(s => s.id === id)).length} of ${activeStaff.length}` })),
      activeStaff.length ? h('div', { class: 'chips' }, activeStaff.map(s => h('span', { class: 'chip static ' + (doneToday.has(s.id) ? 'done' : 'wait') }, (doneToday.has(s.id) ? '✓ ' : '') + s.name)))
        : h('p', { class: 'muted small', text: 'No staff yet. Add them in the Staff tab.' }));

    const by = new Map();
    for (const e of entries) {
      const r = by.get(e.staff_id) || { shifts: 0, c: {} }; r.shifts++;
      for (const k of activeKpis) r.c[k.id] = (r.c[k.id] || 0) + (Number(e.counts && e.counts[k.id]) || 0);
      by.set(e.staff_id, r);
    }
    const rows = [...by.entries()].map(([id, r]) => ({ id, name: staffName(id), ...r, total: Object.values(r.c).reduce((x, y) => x + y, 0) }))
      .sort((x, y) => y.total - x.total || x.name.localeCompare(y.name));
    const board = rows.length ? h('div', { class: 'tablewrap' }, h('table', null,
      h('thead', null, h('tr', null, h('th', { text: 'Staff' }), h('th', { text: 'Shifts' }), activeKpis.map(k => h('th', { text: k.name })), h('th', { text: 'Total' }))),
      h('tbody', null, rows.map(r => h('tr', null, h('td', { text: r.name }), h('td', { text: String(r.shifts) }),
        activeKpis.map(k => h('td', { text: String(r.c[k.id] || 0) })), h('td', { class: 'total', text: String(r.total) }))))))
      : h('div', { class: 'empty' }, h('strong', { text: 'No shifts logged in this range' }), 'Once staff submit their end-of-shift counts, they show here ranked by total.');

    const log = entries.length ? h('div', { class: 'panel' }, h('h2', { text: 'Shift log' }),
      entries.length > 60 ? h('p', { class: 'muted small', text: `Showing the latest 60 of ${entries.length} shifts. Use Export CSV to see them all.` }) : null,
      entries.slice(0, 60).map(e => h('div', { class: 'shift' },
        h('div', { class: 'who' }, staffName(e.staff_id), h('span', { text: `${fmtDay(e.shift_date)} · ${fmtTime(e.updated_at)}` })),
        h('div', { class: 'counts', text: activeKpis.map(k => `${k.name}: ${Number(e.counts && e.counts[k.id]) || 0}`).join(' · ') }),
        e.notes ? h('div', { class: 'note', text: e.notes }) : null,
        M.confirm === 'del' + e.id
          ? h('div', { class: 'row' }, h('span', { class: 'small', text: 'Delete this shift?' }),
              h('button', { class: 'btn danger sm', onclick: async () => {
                const { error } = await sb.from('shift_entries').delete().eq('id', e.id);
                M.confirm = null; if (error) flash('err', friendlyError(error)); else flash('ok', 'Shift deleted.');
                loadView(); } }, 'Delete'),
              h('button', { class: 'btn ghost sm', onclick: () => { M.confirm = null; render(); } }, 'Cancel'))
          : h('div', null, h('button', { class: 'btn link small', onclick: () => { M.confirm = 'del' + e.id; render(); } }, 'Delete'))))) : null;

    const exportBtn = entries.length ? h('button', { class: 'btn ghost sm', onclick: () => exportCsv(activeKpis, staffName) }, 'Export CSV') : null;

    return [rangeSeg(), h('div', { class: 'row between' }, h('div', { class: 'label', text: rangeLabel(a, b) }), exportBtn), toast(), tiles, todayPanel,
      h('h2', { text: 'Leaderboard' }), board, log];
  }

  function exportCsv(activeKpis, staffName) {
    const { ph, entries, a, b } = M.data;
    const q = v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const lines = [['Pharmacy', 'Date', 'Staff', ...activeKpis.map(k => k.name), 'Notes', 'Last updated'].map(q).join(',')];
    for (const e of [...entries].sort((x, y) => x.shift_date.localeCompare(y.shift_date)))
      lines.push([ph.name, e.shift_date, staffName(e.staff_id), ...activeKpis.map(k => Number(e.counts && e.counts[k.id]) || 0), e.notes || '', e.updated_at].map(q).join(','));
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = h('a', { href: url, download: `${ph.name.replace(/[^\w-]+/g, '_')}_shifts_${a}_to_${b}.csv` });
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  // ----- KPIs tab -----
  function kpiSettings() {
    const { kpis, ph } = M.data;
    const save = async (k, patch, okText) => {
      const { error } = await sb.from('kpis').update(patch).eq('id', k.id);
      if (error) { flash('err', friendlyError(error)); return loadView(); }
      Object.assign(k, patch); if (okText) { flash('ok', okText); render(); }
    };
    const move = async (i, d) => {
      const list = kpis; const j = i + d; if (j < 0 || j >= list.length) return;
      const x = list[i], y = list[j];
      const updates = list.map((k, idx) => ({ k, order: idx === i ? j + 1 : idx === j ? i + 1 : idx + 1 }));
      for (const u of updates) if (u.k.sort_order !== u.order) {
        const { error } = await sb.from('kpis').update({ sort_order: u.order }).eq('id', u.k.id);
        if (error) { flash('err', friendlyError(error)); break; }
      }
      void x; void y; loadView();
    };
    const name = h('input', { id: 'newKpi', class: 'full', placeholder: 'e.g. Flu vaccinations', maxlength: '60' });
    const target = h('input', { id: 'newKpiTarget', type: 'number', min: '0', inputmode: 'numeric', class: 'num', value: '0', 'aria-label': 'Daily store target' });
    return [toast(),
      h('div', { class: 'panel stack tight' },
        h('h2', { text: 'KPIs staff tick off each shift' }),
        h('p', { class: 'muted small', text: 'Targets are for the whole store per day (0 = no target). Hiding a KPI removes it from the staff app but keeps its history. Changes show on staff phones straight away.' }),
        kpis.length ? kpis.map((k, i) => h('div', { class: 'editrow' },
          h('input', { class: 'grow', id: 'kname_' + k.id, value: k.name, maxlength: '60', 'aria-label': 'KPI name',
            onchange: e => { const v = e.target.value.trim(); if (v && v !== k.name) save(k, { name: v }, 'KPI renamed.'); } }),
          h('input', { class: 'num', id: 'ktgt_' + k.id, type: 'number', min: '0', inputmode: 'numeric', value: String(k.daily_target), 'aria-label': 'Daily target for ' + k.name,
            onchange: e => save(k, { daily_target: Math.max(0, parseInt(e.target.value, 10) || 0) }, 'Target saved.') }),
          h('span', { class: 'tag' + (k.active ? ' on' : ''), text: k.active ? 'Showing' : 'Hidden' }),
          h('button', { class: 'iconbtn', 'aria-label': 'Move up', onclick: () => move(i, -1), disabled: i === 0 }, '↑'),
          h('button', { class: 'iconbtn', 'aria-label': 'Move down', onclick: () => move(i, 1), disabled: i === kpis.length - 1 }, '↓'),
          h('button', { class: 'btn ghost sm', onclick: () => save(k, { active: !k.active }, k.active ? `${k.name} hidden from staff.` : `${k.name} is showing again.`) }, k.active ? 'Hide' : 'Show')))
          : h('p', { class: 'muted', text: 'No KPIs yet.' })),
      h('form', { class: 'panel stack tight', onsubmit: async e => {
        e.preventDefault(); const n = name.value.trim(); if (!n) return;
        const maxOrder = kpis.reduce((m, k) => Math.max(m, k.sort_order || 0), 0);
        const { error } = await sb.from('kpis').insert({ pharmacy_id: ph.id, name: n, daily_target: Math.max(0, parseInt(target.value, 10) || 0), sort_order: maxOrder + 1 });
        if (error) flash('err', friendlyError(error)); else flash('ok', `${n} added.`);
        loadView();
      } },
        h('h2', { text: 'Add a KPI' }),
        h('div', { class: 'row' }, h('div', { style: 'flex:1 1 220px;min-width:0' }, name),
          h('label', { class: 'small muted', for: 'newKpiTarget', text: 'Daily target' }), target,
          h('button', { class: 'btn sm', type: 'submit' }, 'Add KPI')))];
  }

  // ----- Staff tab -----
  function staffSettings() {
    const { staff, ph } = M.data;
    const randPin = () => String(Math.floor(1000 + Math.random() * 9000));
    const upd = async (s, patch, okText) => {
      const { error } = await sb.rpc('update_staff', { p_staff: s.id, p_name: patch.name ?? null, p_active: patch.active ?? null, p_pin: patch.pin ?? null });
      if (error) { flash('err', friendlyError(error)); return render(); }
      flash('ok', okText); M.confirm = null; loadView();
    };
    const name = h('input', { id: 'newStaffName', class: 'full', placeholder: 'First name and initial', maxlength: '60' });
    const pin = h('input', { id: 'newStaffPin', inputmode: 'numeric', pattern: '[0-9]{4,6}', maxlength: '6', class: 'num', value: randPin(), 'aria-label': 'PIN' });
    const sorted = [...staff].sort((x, y) => (y.active - x.active) || x.name.localeCompare(y.name));
    return [toast(),
      h('form', { class: 'panel stack tight', onsubmit: async e => {
        e.preventDefault(); const n = name.value.trim(); const p = pin.value.trim(); if (!n) return;
        const { error } = await sb.rpc('add_staff', { p_pharmacy: ph.id, p_name: n, p_pin: p });
        if (error) flash('err', friendlyError(error)); else flash('ok', `${n} added. Give them their PIN privately: ${p}`);
        loadView();
      } },
        h('h2', { text: 'Add a staff member' }),
        h('p', { class: 'muted small', text: 'Staff sign in on their phone with the store code, their name and this PIN. Use a different PIN for each person.' }),
        h('div', { class: 'row' }, h('div', { style: 'flex:1 1 220px;min-width:0' }, name),
          h('label', { class: 'small muted', for: 'newStaffPin', text: 'PIN' }), pin,
          h('button', { type: 'button', class: 'btn ghost sm', onclick: () => { pin.value = randPin(); } }, 'New PIN'),
          h('button', { class: 'btn sm', type: 'submit' }, 'Add'))),
      h('div', { class: 'panel stack tight' },
        h('h2', { text: `Staff (${staff.filter(s => s.active).length} active)` }),
        sorted.length ? sorted.map(s => h('div', { class: 'editrow' },
          h('input', { class: 'grow', id: 'sname_' + s.id, value: s.name, maxlength: '60', 'aria-label': 'Staff name',
            onchange: e => { const v = e.target.value.trim(); if (v && v !== s.name) upd(s, { name: v }, 'Name updated.'); } }),
          h('span', { class: 'tag' + (s.active ? ' on' : ''), text: s.active ? 'Active' : 'Left' }),
          M.confirm === 'pin' + s.id
            ? (() => {
                const np = h('input', { inputmode: 'numeric', maxlength: '6', class: 'num', value: randPin(), 'aria-label': 'New PIN for ' + s.name, id: 'np_' + s.id });
                return h('span', { class: 'row' }, np,
                  h('button', { class: 'btn sm', onclick: () => upd(s, { pin: np.value.trim() }, `PIN for ${s.name} changed to ${np.value.trim()}. Their phone will ask them to sign in again.`) }, 'Save PIN'),
                  h('button', { class: 'btn ghost sm', onclick: () => { M.confirm = null; render(); } }, 'Cancel'));
              })()
            : h('button', { class: 'btn ghost sm', onclick: () => { M.confirm = 'pin' + s.id; M.msg = null; render(); } }, 'Reset PIN'),
          h('button', { class: 'btn ghost sm', onclick: () => upd(s, { active: !s.active }, s.active ? `${s.name} marked as left. Their past shifts stay in reports.` : `${s.name} is active again.`) }, s.active ? 'Mark as left' : 'Reactivate')))
          : h('p', { class: 'muted', text: 'No staff yet.' }))];
  }

  // ----- Store & access tab -----
  function storeSettings() {
    const { ph, managers } = M.data;
    const base = location.origin + location.pathname.replace(/[^/]*$/, '');
    const link = `${base}?store=${encodeURIComponent(ph.store_code)}`;
    let qrSvg = '';
    try { const qr = window.qrcode(0, 'M'); qr.addData(link); qr.make(); qrSvg = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); } catch {}
    const qrBox = h('div', { class: 'qr', 'aria-label': 'QR code for the staff app link' }); qrBox.innerHTML = qrSvg;
    const linkInput = h('input', { id: 'staffLink', class: 'full small', readonly: true, value: link, onfocus: e => e.target.select() });
    const copy = async () => {
      try { await navigator.clipboard.writeText(link); flash('ok', 'Staff link copied.'); }
      catch { linkInput.focus(); linkInput.select(); flash('warn', 'Press copy on your keyboard or phone to copy the selected link.'); }
      render();
    };

    const nm = h('input', { id: 'phName', class: 'full', value: ph.name, maxlength: '100' });
    const tz = h('select', { id: 'phTz', class: 'full' }, [...new Set([ph.timezone, ...TIMEZONES])].map(t => h('option', { value: t, selected: t === ph.timezone }, t.replace('_', ' '))));
    const mEmail = h('input', { id: 'mgrEmail', type: 'email', class: 'full', placeholder: 'manager@pharmacy.com.au' });

    return [toast(), h('div', { class: 'grid2' },
      h('div', { class: 'panel stack' },
        h('h2', { text: 'Staff sign-in' }),
        h('div', null, h('div', { class: 'label', text: 'Store code' }), h('div', { class: 'code', text: ph.store_code })),
        h('p', { class: 'muted small', text: 'Staff scan this QR code (or open the link) on their phone, tap their name and enter their PIN. Then they add it to their home screen.' }),
        qrBox,
        h('div', { class: 'row' }, h('div', { style: 'flex:1 1 220px;min-width:0' }, linkInput), h('button', { class: 'btn ghost sm', onclick: copy }, 'Copy link')),
        M.confirm === 'newcode'
          ? h('div', { class: 'toast warn stack tight' }, 'Everyone at this store will be signed out and must use the new code.',
              h('div', { class: 'row' },
                h('button', { class: 'btn danger sm', onclick: async () => {
                  const { error } = await sb.rpc('regenerate_store_code', { p_id: ph.id });
                  M.confirm = null; if (error) flash('err', friendlyError(error)); else flash('ok', 'New store code created. Share the new link or QR code with staff.');
                  await loadAccess(); loadView(); } }, 'Create new code'),
                h('button', { class: 'btn ghost sm', onclick: () => { M.confirm = null; render(); } }, 'Cancel')))
          : h('button', { class: 'btn link', style: 'justify-self:start', onclick: () => { M.confirm = 'newcode'; render(); } }, 'Create a new store code (if the code has leaked)')),
      h('div', { class: 'stack' },
        h('form', { class: 'panel stack tight', onsubmit: async e => {
          e.preventDefault();
          const { error } = await sb.rpc('update_pharmacy', { p_id: ph.id, p_name: nm.value.trim(), p_timezone: tz.value, p_active: null });
          if (error) flash('err', friendlyError(error)); else flash('ok', 'Store details saved.');
          await loadAccess(); loadView();
        } },
          h('h2', { text: 'Store details' }),
          h('label', { class: 'label', for: 'phName', text: 'Pharmacy name' }), nm,
          h('label', { class: 'label', for: 'phTz', text: 'Time zone (sets when "today" starts)' }), tz,
          h('button', { class: 'btn sm', type: 'submit', style: 'justify-self:start' }, 'Save details')),
        reminderSettings(ph),
        h('div', { class: 'panel stack tight' },
          h('h2', { text: 'Managers' }),
          h('p', { class: 'muted small', text: 'Managers can see this pharmacy only. They create an account in this portal, then you add their email here.' }),
          managers.length ? managers.map(m => h('div', { class: 'row between' }, h('span', { text: m.email }),
            h('button', { class: 'btn ghost sm', onclick: async () => {
              const { error } = await sb.rpc('remove_manager', { p_pharmacy: ph.id, p_user: m.user_id });
              if (error) flash('err', friendlyError(error)); else flash('ok', `${m.email} removed.`);
              if (m.user_id === M.user.id && !M.isAdmin) { await loadAccess(); }
              loadView(); } }, m.user_id === M.user.id ? 'Remove me' : 'Remove')))
            : h('p', { class: 'muted small', text: 'No managers yet.' }),
          h('form', { class: 'row', onsubmit: async e => {
            e.preventDefault(); if (!mEmail.value.trim()) return;
            const { error } = await sb.rpc('add_manager', { p_pharmacy: ph.id, p_email: mEmail.value.trim() });
            if (error) flash('err', friendlyError(error)); else flash('ok', `${mEmail.value.trim()} can now manage ${ph.name}.`);
            loadView();
          } }, h('div', { style: 'flex:1 1 200px;min-width:0' }, mEmail), h('button', { class: 'btn sm', type: 'submit' }, 'Add manager'))),
        M.isAdmin ? h('div', { class: 'panel stack tight' },
          h('h2', { text: ph.active ? 'Archive pharmacy' : 'Restore pharmacy' }),
          h('p', { class: 'muted small', text: ph.active ? 'Archiving stops staff signing in. All history is kept and you can restore it any time.' : 'Restoring lets staff sign in again.' }),
          M.confirm === 'archive'
            ? h('div', { class: 'row' },
                h('button', { class: 'btn danger sm', onclick: async () => {
                  const { error } = await sb.rpc('update_pharmacy', { p_id: ph.id, p_name: null, p_timezone: null, p_active: !ph.active });
                  M.confirm = null; if (error) flash('err', friendlyError(error)); else flash('ok', ph.active ? `${ph.name} archived.` : `${ph.name} restored.`);
                  await loadAccess(); loadView(); } }, ph.active ? 'Yes, archive' : 'Yes, restore'),
                h('button', { class: 'btn ghost sm', onclick: () => { M.confirm = null; render(); } }, 'Cancel'))
            : h('button', { class: 'btn ghost sm', style: 'justify-self:start', onclick: () => { M.confirm = 'archive'; render(); } }, ph.active ? 'Archive…' : 'Restore…')) : null))];
  }


  // ----- Store reminder settings -----
  function reminderSettings(ph) {
    const DAY = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    if (!Array.isArray(ph.reminder_days)) {
      return h('div', { class: 'panel stack tight' }, h('h2', { text: 'End-of-shift reminders' }),
        h('p', { class: 'muted small', text: 'Reminders aren\'t switched on for your organisation yet. Head office needs to run the reminders setup.' }));
    }
    const sel = new Set(ph.reminder_days.map(Number));
    const cur = ph.reminder_time ? ph.reminder_time.slice(0, 5) : '';
    const time = h('input', { type: 'time', id: 'remTime', value: cur || '17:45', 'aria-label': 'Reminder time' });
    const stats = h('p', { class: 'muted small', text: ' ' });
    sb.rpc('reminder_stats', { p_pharmacy: ph.id }).then(({ data }) => {
      if (data) stats.textContent = `${data.with_reminders} of ${data.active_staff} active staff have reminders turned on in their app.`;
    });
    const save = async t => {
      const { error } = await sb.rpc('set_store_reminder', { p_id: ph.id, p_time: t, p_days: [...sel].sort() });
      if (error) flash('err', friendlyError(error));
      else flash('ok', t ? `Reminders set for ${t} on ${[...sel].sort().map(d => DAY[d]).join(', ')}.` : 'Store reminders turned off. Staff with their own reminder time still get theirs.');
      await loadAccess(); loadView();
    };
    return h('div', { class: 'panel stack tight' },
      h('div', { class: 'row between' }, h('h2', { text: 'End-of-shift reminders' }),
        h('span', { class: 'tag' + (cur ? ' on' : ''), text: cur ? 'On' : 'Off' })),
      h('p', { class: 'muted small', text: 'Staff who haven\'t logged their shift get a phone notification at this time. Set it about 15 minutes before closing. Staff on different shifts can choose their own time in the app.' }),
      h('label', { class: 'label', for: 'remTime', text: 'Reminder time' }), time,
      h('div', { class: 'label', text: 'Days the store is open' }),
      h('div', { class: 'chips' }, [1, 2, 3, 4, 5, 6, 7].map(d => {
        const b = h('button', { type: 'button', class: 'chip', 'aria-pressed': String(sel.has(d)),
          onclick: () => { sel.has(d) ? sel.delete(d) : sel.add(d); b.setAttribute('aria-pressed', String(sel.has(d))); } }, DAY[d]);
        return b;
      })),
      h('div', { class: 'row' },
        h('button', { class: 'btn sm', onclick: () => { if (!sel.size) { flash('err', 'Pick at least one day.'); return render(); } save(time.value); } }, cur ? 'Save reminder' : 'Turn on reminders'),
        cur ? h('button', { class: 'btn ghost sm', onclick: () => save(null) }, 'Turn off') : null),
      stats);
  }

  // ---------- boot ----------
  async function boot() {
    if (!sb) {
      return show(h('div', { class: 'empty' }, h('strong', { text: 'App not connected yet' }), 'Add your Supabase URL and anon key to the top of common.js. See the setup guide.'));
    }
    const { data: { session } } = await sb.auth.getSession();
    if (M.recovery && session) { M.user = session.user; return screenNewPassword(); }
    if (!session) { M.user = null; return screenAuth(); }
    if (M.booted === session.user.id) return;
    M.booted = session.user.id;
    M.user = session.user;
    try { await loadAccess(); } catch (err) { flash('err', friendlyError(err)); return show(toast()); }
    loadView();
  }

  if (sb) sb.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY') { M.recovery = true; M.user = session && session.user; return screenNewPassword(); }
    if (event === 'SIGNED_IN' && !M.recovery && M.booted !== (session && session.user.id)) { M.msg = null; setTimeout(boot, 0); }
    if (event === 'SIGNED_OUT') { M.user = null; M.booted = null; M.data = null; M.msg = null; screenAuth(); }
  });
  boot();
})();
