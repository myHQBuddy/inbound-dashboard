// Lead Qualification dashboard - a rebuild of the Zoho Analytics views.
//
// Each table owns its filters outright: two tables on the page, two
// independent filter sets, so narrowing one leaves the other untouched.
//
// Row data is
//   [month, poc, source, product, qualified, inWorkingHours, frtSecs]
// see build_kra.py.

const D = JSON.parse(document.getElementById('data').textContent);
const M = D.meta, DIM = D.dims, R = D.rows;
// The unfiltered book. Several readings - the ends grid, the notes under
// the tables - have to describe the whole data set, not whatever the
// tables are currently narrowed to.
const ALL_ROWS = R;
const ROUTE = 13;
const MONTH = 0, POC = 1, SRC = 2, PROD = 3, QUAL = 4, WORK = 5, FRT = 6,
      STAT = 7, LOST = 8, JUNK = 9, ZID = 10, AUTO = 11, CO = 12,
      REACH = 14, R1 = 15, R1W = 16, R2 = 17, R2W = 18, R3 = 19, R3W = 20;
const WEEK = 21, JOURNEY = 26, FIRSTBY = 27, QUALBY = 28;
// Appended by build_kra.py, so it sits past every index above.
const DAY = 36;
// Dials made to this lead, and its age in days at build time.
const ATT = 29, AGE = 30;
// Median talk time across this lead's own calls, and how long it took
// to reach Qualified. Both -1 when the lead has neither.
const TALK = 31, QT = 32;
// 1 when the lead reached Visit, Negotiation or Subscribed.
const VIS = 33, AIQ = 34, BKD = 35;
// How far into its own period each lead falls, one column per grain, so
// "Till date" can cut every period at the point this one has reached.
const EL = { month: 22, week: 23, quarter: 24, year: 25 };
const TODAY = D.today || {};
// A lead is inside the cut when it arrived no later in its period than
// today is in ours. Completed periods are therefore trimmed to the same
// window, which is the whole point of the comparison.
const inTillDate = (r, gran) => {
  const c = TODAY[gran];
  return c === undefined || r[EL[gran]] <= c;
};

const num = n => (n || 0).toLocaleString();
// The Origa Connect Rate table was removed - the Origa Call Funnel
// carries the same connect rate as its "Picked up" column, with the rest
// of the funnel beside it. renderAI and its markup are kept but never
// mounted, so the code can be deleted later without hunting for what
// else touched it. Declared up here because the first guard that reads
// it sits far above where the table used to be built, and a const read
// before its declaration throws.
const T7_ON = !!document.getElementById('t7_filters');
const esc = s => String(s).replace(/[&<>"]/g, c =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
// The ISO week a yyyy-mm-dd falls in, as "2026-W43" - the same key the
// lead tables use, so a week means the same thing on every table here.
const isoWeekOf = d => {
  const t = new Date(d + 'T00:00:00Z');
  const n = new Date(t);
  n.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const y0 = new Date(Date.UTC(n.getUTCFullYear(), 0, 1));
  const wk = Math.ceil(((n - y0) / 86400000 + 1) / 7);
  return n.getUTCFullYear() + '-W' + String(wk).padStart(2, '0');
};
// "2026-10-20" as "20 Oct 2026" - the daily Origa log prints a lot of
// these, and the ISO form is hard to scan down a column.
const dLabel = v => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || '');
  return m ? (+m[3]) + ' ' + MONTHS[+m[2] - 1] + ' ' + m[1] : (v || '');
};
const mLabel = v => /^\d{4}-\d{2}$/.test(v)
  ? MONTHS[+v.slice(5, 7) - 1] + ' ' + v.slice(0, 4) : v;
const rate = (q, n) => n ? (q / n * 100).toFixed(2) : '';

function median(a) {
  if (!a.length) return null;
  const s = a.slice().sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
// Zoho prints d.hh:mm:ss; keep it, with a readable figure beside it.
function dur(secs) {
  if (secs == null) return '';
  const s = Math.max(0, Math.round(secs));
  const p = n => String(n).padStart(2, '0');
  return Math.floor(s / 86400) + '.' + p(Math.floor((s % 86400) / 3600)) +
    ':' + p(Math.floor((s % 3600) / 60)) + ':' + p(s % 60);
}
function human(secs) {
  if (secs == null) return '';
  const s = Math.round(secs);
  if (s < 60) return s + 's';
  if (s < 3600) return Math.round(s / 60) + 'm';
  if (s < 86400) return (s / 3600).toFixed(1) + 'h';
  return (s / 86400).toFixed(1) + 'd';
}

// The same durations as human(), with the unit written out, for the places
// that read as a sentence ("Median = 15.6 hours") rather than a compact
// figure in a dense cell. Singular where the number is exactly 1, so it
// never says "1 hours". Non-breaking space, so the value and its unit
// cannot be split across two lines.
function longDur(secs) {
  if (secs == null) return '';
  const s = Math.round(secs);
  const unit = (v, one, many) => v + ' ' + (v === '1' ? one : many);
  if (s < 60) return unit(String(s), 'second', 'seconds');
  if (s < 3600) return unit(String(Math.round(s / 60)), 'minute', 'minutes');
  if (s < 86400) return unit((s / 3600).toFixed(1), 'hour', 'hours');
  return unit((s / 86400).toFixed(1), 'day', 'days');
}

const FIELD_DEFS = {
  month:   { col: MONTH, opts: () => DIM.month,   label: mLabel },
  product: { col: PROD,  opts: () => DIM.product, label: v => v },
  poc:     { col: POC,   opts: () => DIM.poc,     label: v => v },
  // The real picklist, not a Qualified/Not-qualified collapse: "Junk" and
  // "Duplicate Lead" are not failures to qualify, and lumping them in with
  // Not_Qualified hid a sixth of the book.
  qual:    { col: STAT,  opts: () => DIM.status,  label: v => v },
  src:     { col: SRC,   opts: () => DIM.src,     label: v => v },
  // How the lead was worked: Agent (a Lead Qualified POC is set), Referral
  // brought in and handed straight to an owner). Per table, like every
  // other field - the tables answer different questions and should not be
  // forced to share one setting.
  route:   { col: ROUTE, opts: () => DIM.route,   label: v => v },
  // Who actually reached the lead first, from the call records - SmartFlo
  // for a human, Origa for the AI. Not from OD_POC, which disagrees with
  // the calls on thousands of leads.
  reach:   { col: REACH, opts: () => DIM.reach,   label: v => v },
  // The touchpoint rows carry a plain qualified flag, not a status index,
  // so they filter on yes/no rather than the full picklist.
  // How the lead's calling ENDED - its last two touches, the later being
  // the one it was qualified after. Single-touch and never-called leads are
  // their own values, not folded into a pair they do not have.
  journey: { col: JOURNEY, opts: () => DIM.journey, label: v => v },
  qual2:   { col: -1,    opts: () => ['Not qualified', 'Qualified'],
             label: v => v },
};

// ── one filter set per table ────────────────────────────────────────────
// `id` namespaces every DOM id and every piece of state, so the two tables
// never read each other's selections.
// The two products the sales desk actually works. Every table that can
// filter by product lands on these rather than on everything: the other
// eight products - Virtual Office, Flexi, Meeting Rooms - behave so
// differently that a blended figure describes none of them. "All" is
// one click away on each table, and Reset returns here, not to All.
const DEFAULT_PRODS = ['Dedicated Seats', 'Office Leasing'];
const defaultProdIdx = () => DEFAULT_PRODS
  .map(p => DIM.product.indexOf(p)).filter(i => i >= 0);
// Default AM Date everywhere: the last 6 months, this month included.
// Worked out from today's date, so it rolls forward on its own each month.
const DEFAULT_MON_KEYS = (() => {
  const n = new Date(), out = [];
  for (let i = 0; i < 6; i++) {
    const d = new Date(n.getFullYear(), n.getMonth() - i, 1);
    out.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'));
  }
  return out;
})();
const defaultMonIdx = () => DIM.month
  .map((m, i) => DEFAULT_MON_KEYS.includes(m) ? i : -1).filter(i => i >= 0);
const isDefaultMon = sel => {
  const d = defaultMonIdx();
  return d.length > 0 && sel.size === d.length && d.every(i => sel.has(i));
};
const MON_DEFAULT_LABEL = 'Last 6 months';
// The same default for a picker whose options are month LABELS.
const ssMonDefault = opts => {
  const want = DEFAULT_MON_KEYS.map(mLabel);
  return opts.map((o, i) => want.includes(o) ? i : -1).filter(i => i >= 0);
};
const ssIsMonDefault = (opts, sel) => {
  const d = ssMonDefault(opts);
  return d.length > 0 && sel.size === d.length && d.every(i => sel.has(i));
};

class Filters {
  constructor(id, keys, opts) {
    this.id = id;
    this.keys = keys;
    this.days = 'all';
    // 'all' | 'none' (no outbound call logged) | 'some'. A lead nobody
    // rang is a different problem from one worked and stalled, which is
    // what the Never dialled column used to say; as a filter it says the
    // same about every column at once.
    this.calls = 'all';
    this.hasDays = !!(opts && opts.days);
    this.pick = {};
    keys.forEach(k => { this.pick[k] = new Set(); });
    if (this.pick.product) defaultProdIdx().forEach(i => this.pick.product.add(i));
    if (this.pick.month) defaultMonIdx().forEach(i => this.pick.month.add(i));
  }
  def(k) { return FIELD_DEFS[k]; }
  // Rows passing this table's filters. `except` skips one field so its own
  // popup can count options against the others.
  rows(except) {
    const active = this.keys.filter(k => k !== except && this.pick[k].size);
    const w = this.days === 'in' ? 1 : this.days === 'out' ? 0 : -1;
    const c = this.calls;
    // The custom date range is applied HERE, not in each render, so every
    // consumer honours it alike: the tables, their drill-downs, and the
    // option counts each popup shows. Applying it per-render was the
    // obvious alternative and is wrong - a drill-down would then open
    // rows the table above it had excluded.
    const rng = kFrom || kTo;
    if (!active.length && w < 0 && c === 'all' && !rng) return R;
    return R.filter(r =>
      (w < 0 || r[WORK] === w) &&
      (c === 'all' || (c === 'none' ? r[FRT] < 0 : r[FRT] >= 0)) &&
      (!rng || inRange(r)) &&
      active.every(k => this.pick[k].has(r[this.def(k).col])));
  }
  label(k) {
    const sel = this.pick[k];
    if (!sel.size) return 'All';
    if (k === 'month' && isDefaultMon(sel)) return MON_DEFAULT_LABEL;
    const d = this.def(k);
    if (sel.size === 1) return d.label(d.opts()[[...sel][0]]) || '(blank)';
    return sel.size + ' selected';
  }
  sync(k) {
    const wrap = document.getElementById(this.id + '_ms_' + k);
    if (!wrap) return;
    wrap.classList.toggle('on', this.pick[k].size > 0);
    wrap.querySelector('.ms-val').textContent = this.label(k);
    const c = wrap.querySelector('[data-count]');
    if (c) c.textContent = this.pick[k].size + ' of ' + this.liveCount(k);
  }
  // How many options this field can still offer, given the other filters -
  // the same number buildPopup lists, so the two never disagree.
  liveCount(k) {
    const d = this.def(k), seen = new Set();
    const col = (this.cols && this.cols[k] !== undefined) ? this.cols[k] : d.col;
    for (const r of this.rows(k)) seen.add(r[col]);
    for (const i of this.pick[k]) seen.add(i);
    return seen.size;
  }
  syncAll() { this.keys.forEach(k => this.sync(k)); }
  // Reset returns to the LANDING view, not to an empty one: Product goes
  // back to the two sales products, because that is the state the table
  // opens in and the one people mean by "start again".
  clear() {
    this.keys.forEach(k => this.pick[k].clear());
    if (this.pick.product) defaultProdIdx().forEach(i => this.pick.product.add(i));
    if (this.pick.month) defaultMonIdx().forEach(i => this.pick.month.add(i));
    this.days = 'all';
    this.calls = 'all';
  }
  // the control strip for this table
  markup(labels) {
    const f = this.keys.map(k =>
      '<div class="fg"><span class="fl">' + esc(labels[k]) + '</span>' +
      '<div class="ms" id="' + this.id + '_ms_' + k + '">' +
        '<button type="button" class="ms-btn" data-t="' + this.id +
        '" data-f="' + k + '"><span class="ms-val">All</span><i>&#9660;</i></button>' +
      '</div></div>').join('');
    const days = this.hasDays
      ? '<div class="fg" style="flex:0 0 auto"><span class="fl">Days</span>' +
        '<div class="seg" data-days="' + this.id + '">' +
          '<button class="sg on" data-d="all">Overall</button>' +
          '<button class="sg" data-d="in">Working hours</button>' +
          '<button class="sg" data-d="out">Outside</button>' +
        '</div></div>'
      : '';
    return f + days +
      '<button class="btn" data-reset="' + this.id + '">Reset</button>';
  }
}

const LABELS = {
  route: 'Worked by', reach: 'Reached first by', month: 'AM Date', product: 'Product', poc: 'Lead Qualified POC',
  qual: 'Qualification Status', src: 'Lead Source',
  qual2: 'Qualified', journey: 'Journey',
};

const T1 = new Filters('t1',
  ['month', 'product', 'src', 'journey']);
const TABLES = { t1: T1 };

document.getElementById('t1_filters').innerHTML = T1.markup(LABELS);

// ── shared popup plumbing, keyed by table ───────────────────────────────
function buildPopup(t, key) {
  const d = t.def(key);
  const opts = d.opts();
  // Which column this field occupies in THIS table's rows. Tables that
  // carry their own row layout declare `cols`; the rest use the lead-row
  // index on the field definition.
  const col = (t.cols && t.cols[key] !== undefined) ? t.cols[key] : d.col;
  const counts = new Map();
  // Count against what THIS table can actually show. The reason tables
  // render only Junk, or only Not_Qualified, while rows() stays
  // unscoped because those tables need every lead for the denominator
  // ("junk as a share of all leads"). Without this the popup offered
  // "Agent 25,742" on a table whose whole population is 5,309.
  for (const r of t.rows(key)) {
    if (t.base && !t.base(r)) continue;
    counts.set(r[col], (counts.get(r[col]) || 0) + 1);
  }

  // Only the options that exist under the OTHER filters. Worked by = Agent
  // leaves 19 qualifiers out of 379 names; listing the other 360 at zero
  // makes you scroll past people who cannot be in the answer. A picked
  // option always stays listed, or unticking it would mean hunting for it.
  const live = opts.map((v, i) => i)
    .filter(i => counts.get(i) || t.pick[key].has(i));

  const body = live.map(i =>
    '<label class="ms-o"><input type="checkbox" data-t="' + t.id +
      '" data-f="' + key + '" value="' + i + '"' +
      (t.pick[key].has(i) ? ' checked' : '') + '>' +
      '<span>' + esc(d.label(opts[i]) || '(blank)') + '</span>' +
      '<em>' + num(counts.get(i) || 0) + '</em></label>').join('');

  const hidden = opts.length - live.length;
  return '<div class="ms-pop">' +
    '<input class="ms-q" placeholder="Search…">' +
    '<div class="ms-acts"><a data-act="all" data-t="' + t.id + '" data-f="' + key +
      '">Select all</a><span data-count="' + key + '">' + t.pick[key].size +
      ' of ' + live.length + '</span>' +
      '<a data-act="none" data-t="' + t.id + '" data-f="' + key + '">Clear</a></div>' +
    '<div class="ms-list">' + (body ||
      '<div class="ms-none">Nothing here under the other filters.</div>') +
    '</div>' +
    (hidden ? '<div class="ms-hid">' + num(hidden) +
      ' with no leads under the other filters ' + (hidden === 1 ? 'is' : 'are') +
      ' hidden</div>' : '') +
    '</div>';
}

// Place an open dropdown. Sideways first, then up or down: upward is
// preferred when the strip has scrolled far enough down the window that
// the cards and funnel above it are visible, so a filter's effect can be
// watched as it is set. Falls back to downward whenever up would run
// into the sticky topbar.
// The topbar is 65px; the tab bar below it only overlaps a popup on the
// Outbound tab, and a popup may sit under it by a few pixels without
// hiding anything that matters - the list scrolls. Reserving both in
// full pushed every dropdown back downward, which defeated the point.
const TOPBAR_H = 65;
function placePopup(el) {
  el.classList.remove('flip-up');
  if (el.getBoundingClientRect().right > window.innerWidth - 8)
    el.classList.add('flip-r');
  // Measure the BUTTON, not el.parentNode: the wrapper contains this
  // open popup, so its rect is the union of the two and its .top is the
  // popup's own top once the popup opens downward - which made "room
  // above" read far too small and pinned every dropdown downward.
  const trigger = el.parentNode.querySelector('.ms-btn') || el.parentNode;
  const btn = trigger.getBoundingClientRect();
  const h = el.offsetHeight;
  const below = window.innerHeight - btn.bottom - 16;
  const above = btn.top - TOPBAR_H - 16;
  // Prefer up whenever the list can show a usable number of rows there:
  // the cards and the funnel sit above the strip, and the point of
  // opening upward is to keep them in view while a filter is set. The
  // list scrolls, so "fits" means ~180px of panel, not the whole popup.
  // Down is the fallback for when up would collide with the topbar.
  if (above > Math.min(h, 180) + 8) el.classList.add('flip-up');
  const list = el.querySelector('.ms-list');
  if (list) {
    const r = list.getBoundingClientRect();
    const room = el.classList.contains('flip-up')
      ? r.bottom - TOPBAR_H - 16
      : window.innerHeight - r.top - 16;
    list.style.maxHeight = Math.max(140, room) + 'px';
  }
}

document.addEventListener('click', e => {
  const btn = e.target.closest('.ms-btn');
  const pop = e.target.closest('.ms-pop');
  if (!btn && !pop) {
    document.querySelectorAll('.ms-pop.open').forEach(x => x.classList.remove('open'));
    // the agent table's own popup is created and destroyed, not toggled
    const own = document.querySelector('#t17_ms .ms-pop');
    if (own) own.remove();
    return;
  }
  if (!btn) return;
  // Not every .ms-btn belongs to a Filters table: the agent table builds
  // its own POC picker from aggregates and manages it itself.
  const t = TABLES[btn.dataset.t], key = btn.dataset.f;
  if (!t || !key) return;
  const wrap = document.getElementById(t.id + '_ms_' + key);
  let el = wrap.querySelector('.ms-pop');
  const wasOpen = el && el.classList.contains('open');
  document.querySelectorAll('.ms-pop.open').forEach(x => x.classList.remove('open'));
  if (wasOpen) return;
  if (el) el.remove();
  wrap.insertAdjacentHTML('beforeend', buildPopup(t, key));
  el = wrap.querySelector('.ms-pop');
  el.classList.add('open');
  placePopup(el);
  const q = el.querySelector('.ms-q');
  if (q) q.focus();
});

document.addEventListener('change', e => {
  const cb = e.target.closest('.ms-pop input[type=checkbox]');
  if (!cb) return;
  const t = TABLES[cb.dataset.t], key = cb.dataset.f, v = +cb.value;
  if (!t || !key) return;             // a popup this class does not own
  if (cb.checked) t.pick[key].add(v); else t.pick[key].delete(v);
  t.sync(key);
  draw(t);
});

document.addEventListener('input', e => {
  const q = e.target.closest('.ms-q');
  if (!q) return;
  const s = q.value.trim().toLowerCase();
  q.closest('.ms-pop').querySelectorAll('.ms-o').forEach(o => {
    o.style.display = o.querySelector('span').textContent.toLowerCase().includes(s)
      ? '' : 'none';
  });
});

document.addEventListener('click', e => {
  const a = e.target.closest('.ms-acts a[data-act]');
  if (a) {
    // Other popups reuse .ms-acts with their own data-* names (the
    // headline strip, the call table); without the [data-act] test this
    // caught theirs and threw on TABLES[undefined].
    const t = TABLES[a.dataset.t], key = a.dataset.f, pop = a.closest('.ms-pop');
    if (!t || !key) return;
    if (a.dataset.act === 'all') {
      pop.querySelectorAll('.ms-o').forEach(o => {
        if (o.style.display === 'none') return;      // respect the search box
        const cb = o.querySelector('input');
        cb.checked = true; t.pick[key].add(+cb.value);
      });
    } else {
      t.pick[key].clear();
      pop.querySelectorAll('input').forEach(cb => { cb.checked = false; });
    }
    t.sync(key); draw(t);
    return;
  }
  const sg = e.target.closest('.seg .sg');
  if (sg) {
    const t = TABLES[sg.closest('.seg').dataset.days];
    if (!t || sg.dataset.d === t.days) return;
    t.days = sg.dataset.d;
    [...sg.closest('.seg').querySelectorAll('.sg')].forEach(x =>
      x.classList.toggle('on', x.dataset.d === t.days));
    draw(t);
    return;
  }
  const rs = e.target.closest('[data-reset]');
  if (rs) {
    const t = TABLES[rs.dataset.reset];
    t.clear(); t.syncAll();
    document.querySelectorAll('.ms-pop').forEach(x => x.remove());
    const seg = document.querySelector('[data-days="' + t.id + '"]');
    if (seg) [...seg.querySelectorAll('.sg')].forEach(x =>
      x.classList.toggle('on', x.dataset.d === 'all'));
    draw(t);
  }
});

// ── table 1: Qualification Rate ────────────────────────────────────
// One group, not nine. Repeating LeadID / Qualified / Qualification % for
// every lead source made the table 3,070px wide in a 1,190px frame: 26 of
// its 29 columns were off-screen, reachable only by scrolling sideways, and
// the three that mattered were squeezed against the left edge. The source
// is already a filter above the table, so selecting one answers the same
// question without hiding two thirds of the data.
const GROUPS = [{ id: -1, name: 'Summary' }];
let sortGroup = -1, sortKey = 'q', sortDir = -1;
const open = new Set();

const blank = () => GROUPS.map(() => ({ n: 0, q: 0 }));
function add(acc, r) {
  acc[0].n++; acc[0].q += r[QUAL];
}

// The AM Date axis can roll up by month, quarter or year. Week is listed
// but disabled: the lead rows carry only the created month, so a weekly
// split would have to be invented. By default only the latest 6 periods
// are included - in the rows and in the Grand Summary alike.
let kGran = 'month', kLim = 6, kSpan = 'full';
// The custom date range. Null means no range - every table shows its
// full window, which is the behaviour before this existed.
//
// Ranges are held PER CONTROL, keyed by the id rangeMarkup was given.
// They used to be two globals, which meant every range box on the page
// was the same box wearing different hats: setting a date on the volume
// table silently moved the heatmap and the callback ladder with it.
// Reading one table against a different window is the whole point of
// having the control on each table, so each one now owns its dates.
//
// The KRA tab is the exception, on purpose: its tables are one report
// read at one grain and filter through a single chokepoint, so every
// control there writes one shared range and they move together as
// before. kFrom/kTo ARE that shared range, which is why every reader on
// that tab needs no change.
const RNG = Object.create(null);
// Which controls own a private range. Only the Inbound tab's do: its
// tables answer different questions off a real day calendar, so reading
// one week's ladder against another week's volume is a comparison worth
// supporting. Every KRA-tab table is one report read at one grain and
// filters through a single chokepoint, so they all share one range -
// splitting them would let a table and its own drill-down disagree.
// 'ob' is the Outbound Hourly panel and 't16' the DID Spam Rate: both
// read a real day calendar of their own, so both own their range. An id
// left out of this set silently falls back to the SHARED range, which
// reads as "one table's date box moves every table" - the bug this set
// exists to prevent, so a table gaining a range control must be added
// here at the same time.
const RNG_OWN = new Set(['ib', 't10', 't11', 't12', 'hm', 'hb', 'fn',
                         'ob', 't16']);
const rngShared = id => !RNG_OWN.has(id);
const rngOf = id => RNG[id] || (RNG[id] = { from: null, to: null });
// The shared range, which every KRA-tab reader tests directly.
let kFrom = null, kTo = null;
// A row's own date, needed by the range filter at every grain: the
// range is in days, so it is tested against the day column whatever
// the bars are grouped by.
const rowDate = r => DIM.day[r[DAY]];
const inRange = r => {
  if (!kFrom && !kTo) return true;
  const d = rowDate(r);
  if (!d) return false;
  if (kFrom && d < kFrom) return false;
  if (kTo && d > kTo) return false;
  return true;
};
// No caption under the inputs. It was there to say out loud that the
// table had been narrowed, but the two dates are already sitting in the
// control saying exactly that, and the caption was a third line inside
// one .fg of a flex-end row - so it grew that control taller than its
// neighbours and lifted the whole strip every time a range was picked.
// The row the range now produces is labelled with the range, which
// carries the same information where it actually matters.
// Footer under a period table: latest 6 by default, then 6 more at a time,
// or everything. `attr` names the data attribute the table listens for.
function moreRow(NC, shown, total, attr, gran) {
  const LIM = limFor(gran);
  if (total <= LIM) return '';
  const a = (act, txt) => '<a data-' + attr + '="' + act + '">' + txt + '</a>';
  const acts = [];
  if (shown < total) {
    acts.push(a('more', 'Show ' + Math.min(LIM, total - shown) + ' more'));
    acts.push(a('all', 'Show all'));
  }
  if (shown > LIM) acts.push(a('reset', 'Latest ' + LIM + ' only'));
  return '<tr class="kmore"><td colspan="' + NC + '">' +
    (shown >= total ? 'Showing all ' + total : 'Showing latest ' + shown + ' of ' + total) +
    ' · ' + acts.join(' · ') + '</td></tr>';
}
const nextLim = (cur, act, gran) => act === 'more' ? cur + limFor(gran)
  : act === 'all' ? Infinity : limFor(gran);

// Matches the 6-month AM Date default, so a period table opens showing the
// whole default window rather than cutting a month off the bottom of it.
const K_LIMIT = 6;
// Six rows, every table, every grain - days, weeks, months, quarters,
// years and the ranked campaign list alike. A table opens showing six and
// steps six at a time; "Show all" is there when the whole series is
// wanted. Grain-aware windows were tried and rejected: a table that
// changes how much it shows depending on the grain makes two tables on
// one screen incomparable at a glance.
const K_LIST = K_LIMIT;
const limFor = () => K_LIMIT;
// Year and Quarter follow India's financial year: FY runs 1 Apr - 31 Mar,
// Q1 = Apr-Jun, Q2 = Jul-Sep, Q3 = Oct-Dec, Q4 = Jan-Mar.
const fyOf = (y, m) => m >= 4 ? y : y - 1;
const fyShort = fy => 'FY' + String((fy + 1) % 100).padStart(2, '0');
// Takes the ROW, not a month index: the lead extract now carries an ISO
// week of its own (build_kra.py), and a week cannot be derived from a month.
// The other three grains still come off DIM.month exactly as before.
// Roll a month string ("2026-10") up to the chosen grain. Shared with the
// calls table, whose rows carry their own month column.
const pKeyM = (g, v) => {
  const y = +v.slice(0, 4), m = +v.slice(5, 7);
  const fy = fyOf(y, m);
  if (g === 'year') return String(fy);
  if (g === 'quarter') return fy + '-Q' + (Math.floor(((m + 8) % 12) / 3) + 1);
  return v;
};
// A custom range is ONE period, not a span to be re-split.
//
// Asking for 30 Nov - 14 Dec and getting a November row and a December
// row answers a question nobody asked: the range IS the period, and the
// split put the answer in two halves the reader has to add up. So while
// a range is set every row collapses to one key, whatever grain the
// View-by buttons hold - and the grain buttons keep their state, so
// clearing the range restores the split that was there before.
//
// Both halves of the pair have to agree, or a table keys by RNG_KEY and
// then asks pLabelG for a month label and renders "Invalid date".
const RNG_KEY = '§rng';
// With no id this asks about the shared KRA range, which is what every
// existing caller on that tab means.
const rngOn = id => id === undefined ? !!(kFrom || kTo)
  : !!(rngOf(id).from || rngOf(id).to);
// Does one day fall inside a named control's range? The per-table twin
// of the kFrom/kTo test inRange() does for KRA rows.
const rngKeep = (id, day) => {
  const r = RNG[id];
  if (!r) return true;
  if (r.from && day < r.from) return false;
  if (r.to && day > r.to) return false;
  return true;
};
const pKeyG = (g, r) => rngOn() ? RNG_KEY
  : g === 'day' ? DIM.day[r[DAY]]
  : g === 'week' ? DIM.week[r[WEEK]]
  : pKeyM(g, DIM.month[r[MONTH]]);
// A week reads as "W43 · 19 Oct - 25 Oct". weekLabel() gives the range and
// is declared further down for the calls table - a hoisted function, so it
// is callable from here.
const pWeek = k => {
  const m = /^\d{4}-W(\d{2})$/.exec(k);
  return (m ? 'W' + (+m[1]) + ' · ' : '') + weekLabel(k);
};
// The single range row says which range it is - the caption that used to
// sit under the inputs, moved to where it labels the number it describes.
const rngLabel = id => {
  const r = id === undefined ? { from: kFrom, to: kTo } : rngOf(id);
  return (r.from ? dLabel(r.from) : 'start') +
         ' – ' + (r.to ? dLabel(r.to) : 'today');
};
const pLabelG = (g, k) => k === RNG_KEY ? rngLabel()
  : g === 'day' ? dLabel(k)
  : g === 'week' ? pWeek(k)
  : g === 'month' ? mLabel(k)
  : g === 'quarter' ? k.slice(5) + ' ' + fyShort(+k.slice(0, 4))
  : 'FY ' + k + '-' + String((+k + 1) % 100).padStart(2, '0');
const periodKey = r => pKeyG(kGran, r);
const periodLabel = k => pLabelG(kGran, k);
// The View-by / Period controls, shared by every table that rolls up by period.
// `st` is optional, and only the strips that are REBUILT pass it: a
// strip written once can hardcode the defaults, but the agent table
// redraws its whole strip on a POC change, and marking Month and Full
// period as selected there would contradict a Quarter or Till date the
// state still holds.
const viewByMarkup = (id, weekOK, st) => {
  const gran = (st && st.gran) || 'month';
  const span = (st && st.span) || 'full';
  const on = (a, b) => 'class="sg' + (a === b ? ' on' : '') + '"';
  return '<div class="fg" style="flex:0 0 auto"><span class="fl">View AM Date by</span>' +
  '<div class="seg" data-gran="' + id + '">' +
    (weekOK ? '<button ' + on(gran, 'day') + ' data-g="day">Day</button>'
      + '<button ' + on(gran, 'week') + ' data-g="week">Week</button>'
      : '<button class="sg" data-g="day" disabled title="Needs the lead created date, which this extract does not carry - only the month">Day</button>'
        + '<button class="sg" data-g="week" disabled title="Needs the lead created date, which this extract does not carry - only the month">Week</button>') +
    '<button ' + on(gran, 'month') + ' data-g="month">Month</button>' +
    '<button ' + on(gran, 'quarter') + ' data-g="quarter">Quarter</button>' +
    '<button ' + on(gran, 'year') + ' data-g="year">Year (FY)</button>' +
  '</div></div>' +
  '<div class="fg" style="flex:0 0 auto"><span class="fl">Period</span>' +
  '<div class="seg" data-span="' + id + '">' +
    '<button ' + on(span, 'full') + ' data-s="full">Full period</button>' +
    '<button ' + on(span, 'ytd') + ' data-s="ytd" title="Cuts every period at the point this one has reached (today is ' + (TODAY.label || '') + '), so a part-finished period compares like with like.">Till date</button>' +
  '</div></div>' +
  rangeMarkup(id);
};
// The custom range. Two native date inputs rather than a third segment
// button: a range needs two values, and a segment cannot hold them.
// min/max are pinned to the data's own span so a date outside it
// cannot be picked and silently return nothing.
const DAY_MIN = DIM.day && DIM.day.length ? DIM.day[DIM.day.length - 1] : '';
const DAY_MAX = DIM.day && DIM.day.length ? DIM.day[0] : '';
const rangeMarkup = (id, min, max) => {
  const r = rngShared(id) ? { from: kFrom, to: kTo } : rngOf(id);
  // A table whose data starts later than the KRA calendar gets its own
  // bounds, so a date it cannot answer is not offered.
  const lo = min || DAY_MIN, hi = max || DAY_MAX;
  return '<div class="fg rng" style="flex:0 0 auto"><span class="fl">Custom range</span>' +
  '<div class="rngbox" data-rng="' + id + '">' +
    '<input type="date" class="rin" data-r="from" value="' + (r.from || '') + '"' +
      ' min="' + lo + '" max="' + hi + '" aria-label="From date">' +
    '<span class="rsep">to</span>' +
    '<input type="date" class="rin" data-r="to" value="' + (r.to || '') + '"' +
      ' min="' + lo + '" max="' + hi + '" aria-label="To date">' +
    '<button class="rclr" data-r="clear" title="Clear the range">Clear</button>' +
  '</div></div>';
};
// Both Other Metrics tables are keyed by month. Rolling a month index up
// to a quarter or a financial year is the same job the lead tables do
// with pKeyM, so it is borrowed here rather than reimplemented. Week is
// not offered: these aggregates have no finer grain than a month to
// split, and a Week button that silently showed months would lie.
// NOT range-aware, for the same reason cPKey is not: these aggregates are
// keyed by MONTH INDEX (plus a day-of-month for the Till-date cut), not by
// a date, so a day range cannot be tested against them. Collapsing them
// under a range label would show unfiltered totals as filtered ones.
const mGrainKey = (g, mi) => g === 'month' ? DIM.month[mi]
  : pKeyM(g, DIM.month[mi]);
const mGrainLabel = (g, k) => g === 'month' ? mLabel(k) : pLabelG(g, k);
// Till date cuts every period at the point this one has reached, so a
// part-finished month compares like with like against a whole one. The
// metric aggregates carry the day of the month, so the cut is a day
// comparison rather than dropping the current period.
const mInTillDay = dom => {
  const c = TODAY.month;
  return c === undefined || !dom || dom <= c;
};
// ── a single-select with a search box ──────────────────────────────────
// The multi-selects on the lead tables have always had one; the plain
// <select> pickers did not, and a 17-name POC list or a month list is
// long enough to want it. Same popup chrome as the multi-selects, so the
// two read as one control with and without checkboxes.
//
// State lives on the caller's object under `key` as a Set of option
// indices. An EMPTY set means "all", the same test callers made against
// the old '' - so `sel.size ? ... : everything` reads the control whether
// one value is picked or several.
const SS = {};                 // id -> {opts, all, st, key, redraw}
// Callers hold the set; these are the only places that shape is known.
const ssSet = (st, key) => {
  let v = st[key];
  if (!(v instanceof Set)) {
    // Migrate the old '' / 'index' string form on first touch, so a
    // caller that still initialises with '' keeps working.
    v = new Set(v === '' || v == null ? [] : [+v]);
    st[key] = v;
  }
  return v;
};
// What the button says: the value when one is picked, a count when more.
const ssLabel = (c) => {
  const v = ssSet(c.st, c.key);
  if (c.mon && ssIsMonDefault(c.opts, v)) return MON_DEFAULT_LABEL;
  // Nothing picked and everything picked are the same view, so both read
  // "All ..." rather than one of them saying "9 selected".
  if (!v.size || v.size === c.opts.length) return c.all;
  if (v.size === 1) {
    const o = c.opts[[...v][0]];
    return o === undefined ? c.all : o;
  }
  return v.size + ' selected';
};
function ssMarkup(id, label, all, opts, st, key, hint) {
  const isMon = /mon$/.test(id);
  SS[id] = { opts: opts, all: all, st: st, key: key, mon: isMon };
  const v = ssSet(st, key);
  // AM Date opens on the last 5 months. Only the first time: a strip that
  // is rebuilt later keeps whatever the user has picked since.
  if (isMon) {
    st.__monInit = st.__monInit || {};
    if (!st.__monInit[key]) {
      st.__monInit[key] = 1;
      if (!v.size) ssMonDefault(opts).forEach(i => v.add(i));
    }
  }
  return '<div class="fg"><span class="fl">' + esc(label) +
    (hint ? ' <span class="hint" title="' + esc(hint) + '">?</span>' : '') +
    '</span><div class="ms ss' + (v.size ? ' on' : '') + '" id="ss_' + id +
    '"><button class="ms-btn" type="button" data-ss="' + id + '">' +
    '<span class="ms-val">' + esc(ssLabel(SS[id])) +
    '</span><i>▼</i></button>' +
    '</div></div>';
}
function ssPopup(id) {
  const c = SS[id], v = ssSet(c.st, c.key);
  // Same chrome as the lead tables' multi-selects: a search box, a
  // Select all / count / Clear bar, then the options. One pattern across
  // the page, so a filter works the same wherever it appears.
  const row = (i, text, on) =>
    '<label class="ms-o ss-o"><input type="checkbox" data-ss-cb="' + id +
    '" value="' + i + '"' + (on ? ' checked' : '') + '><span>' +
    esc(text) + '</span></label>';
  return '<div class="ms-pop ss-pop">' +
    '<input class="ms-q" placeholder="Search…">' +
    '<div class="ms-acts"><a data-ssact="all" data-ss="' + id +
      '">Select all</a><span data-sscount="' + id + '">' +
      v.size + ' of ' + c.opts.length + '</span>' +
      '<a data-ssact="none" data-ss="' + id + '">Clear</a></div>' +
    '<div class="ms-list">' +
      c.opts.map((o, i) => row(i, o, v.has(i))).join('') +
    '</div></div>';
}
// Repaint a control after its selection changes: the ticked options, the
// "x of y" count, and the closed button's own label. The strip is markup
// written once, so the control updates itself rather than waiting for a
// caller to rebuild it.
function ssSync(id, pop) {
  const c = SS[id], sel = ssSet(c.st, c.key);
  if (pop) {
    pop.querySelectorAll('input[data-ss-cb]').forEach(cb => {
      cb.checked = sel.has(+cb.value);
    });
    const n = pop.querySelector('[data-sscount]');
    if (n) n.textContent = sel.size + ' of ' + c.opts.length;
  }
  const wrap = document.getElementById('ss_' + id);
  if (wrap) {
    wrap.querySelector('.ms-val').textContent = ssLabel(c);
    wrap.classList.toggle('on', sel.size > 0);
  }
}
// One delegated handler for every searchable multi-select on the page.
document.addEventListener('click', e => {
  const btn = e.target.closest('.ms-btn[data-ss]');
  if (btn) {
    const id = btn.dataset.ss, wrap = document.getElementById('ss_' + id);
    const was = wrap.querySelector('.ms-pop.open');
    document.querySelectorAll('.ms-pop.open').forEach(x => x.classList.remove('open'));
    if (was) return;
    const old = wrap.querySelector('.ms-pop');
    if (old) old.remove();
    wrap.insertAdjacentHTML('beforeend', ssPopup(id));
    const el = wrap.querySelector('.ms-pop');
    el.classList.add('open');
    placePopup(el);
    const q = el.querySelector('.ms-q');
    if (q) q.focus();
    return;
  }
  // Select all / Clear, the same actions the lead tables' filters carry.
  const act = e.target.closest('[data-ssact]');
  if (act) {
    const id = act.dataset.ss, c = SS[id], sel = ssSet(c.st, c.key);
    const pop = act.closest('.ms-pop');
    if (act.dataset.ssact === 'all') {
      // Respects the search box, as the lead tables' Select all does:
      // search "Ban", hit Select all, and you get the matches.
      pop.querySelectorAll('.ss-o').forEach(b => {
        if (b.style.display === 'none') return;
        sel.add(+b.querySelector('input').value);
      });
    } else {
      sel.clear();
    }
    ssSync(id, pop);
    if (c.redraw) c.redraw();
    return;
  }
  const o = e.target.closest('[data-ss-pick]');
  if (o) {
    const id = o.dataset.ssPick, c = SS[id], sel = ssSet(c.st, c.key);
    const i = +o.dataset.v;
    if (sel.has(i)) sel.delete(i); else sel.add(i);
    // The popup stays open: picking several values one at a time is the
    // point, and closing after each would be a click and a re-open each.
    ssSync(id, o.closest('.ms-pop'));
    if (c.redraw) c.redraw();
    return;
  }
});
// The search box: the multi-select handler filters .ms-o labels, these
// options are buttons, so they are filtered here.
document.addEventListener('input', e => {
  const q = e.target.closest('.ss-pop .ms-q');
  if (!q) return;
  const t = q.value.trim().toLowerCase();
  q.closest('.ms-pop').querySelectorAll('.ss-o').forEach(b => {
    b.style.display = b.textContent.toLowerCase().includes(t) ? '' : 'none';
  });
});
document.addEventListener('change', e => {
  const cb = e.target.closest('input[data-ss-cb]');
  if (!cb) return;
  const id = cb.dataset.ssCb, c = SS[id];
  if (!c) return;
  const sel = ssSet(c.st, c.key), i = +cb.value;
  if (cb.checked) sel.add(i); else sel.delete(i);
  ssSync(id, cb.closest('.ms-pop'));
  if (c.redraw) c.redraw();
});
function ssBind(id, redraw) { if (SS[id]) SS[id].redraw = redraw; }
// Read a multi-select for filtering: null when nothing is picked (so the
// caller skips the test), else a Set to test membership against.
const ssPick = (st, key) => {
  const v = ssSet(st, key);
  return v.size ? v : null;
};

// The filter strip both tables share: grain, period, AM Date, Lead
// Source. Product is left out deliberately - neither table is keyed by
// product, and a DID is not owned by one.
function metricFilters(id, st, opts, extra) {
  opts = opts || {};
  return viewByMarkup(id, false, st) +
    ssMarkup(id + 'mon', 'AM Date', 'All months',
             DIM.month.map(mLabel), st, 'mon') +
    // Lead Source belongs to the LEAD. A table with no lead side - the
    // DID one - opts out rather than carrying a control that cannot
    // change its figures.
    (opts.src === false ? '' :
      ssMarkup(id + 'src', 'Lead Source', 'All sources', DIM.src, st, 'src',
        'Lead Source belongs to the lead, not the call, so this narrows ' +
        'the lead columns (qualified, visits) and leaves the call ' +
        'columns whole.')) + (extra || '');
}
// Bound to the FILTER STRIP, not to the two segments inside it. The
// agent table rebuilds its whole strip whenever the POC picker changes,
// which destroys the segment nodes; a handler on them died with the
// first POC change and left View by and Period unclickable. The strip
// itself survives, so the handler lives there and finds the segment at
// click time.
function bindViewBy(id, st, redraw) {
  const strip = document.getElementById(id + '_filters') ||
    document.querySelector('[data-gran="' + id + '"]').closest('.frow');
  if (!strip || strip.dataset.vbBound) return;
  strip.dataset.vbBound = '1';
  // The custom range redraws through the SAME function the grain buttons
  // use. rangeRedraws was declared and iterated but never filled, so
  // onRangeChange() looped over an empty list and picking a date changed
  // nothing on screen until some other control forced a redraw - which is
  // why the filter looked like it only worked after a reset. Registering
  // here rather than at each call site means every table that carries the
  // control is covered, and a table added later is covered by construction.
  (rangeRedraws[id] || (rangeRedraws[id] = [])).push(redraw);
  strip.addEventListener('click', e => {
    const b = e.target.closest('.sg');
    if (!b || b.disabled) return;
    const gran = b.closest('[data-gran="' + id + '"]');
    const span = b.closest('[data-span="' + id + '"]');
    if (gran) {
      if (b.dataset.g === st.gran) return;
      e.stopPropagation();
      st.gran = b.dataset.g; st.lim = limFor(st.gran);
    } else if (span) {
      if (b.dataset.s === (st.span || 'full')) return;
      e.stopPropagation();
      st.span = b.dataset.s;
    } else {
      return;
    }
    b.parentNode.querySelectorAll('.sg')
      .forEach(x => x.classList.toggle('on', x === b));
    redraw();
  });
}
// Range inputs are bound once, on document: several strips carry a
// range box and some are rebuilt on a filter change, which would kill
// a handler bound to the box itself.
// Redraws are registered against the id of the control that should
// trigger them, so a date set on one table repaints that table alone.
const rangeRedraws = Object.create(null);
const onRangeChange = id => {
  // A private range repaints its own table. A shared one repaints every
  // table on the shared range, since they all read the same two dates.
  const run = f => { try { f(); } catch (e) {} };
  if (!rngShared(id)) return (rangeRedraws[id] || []).forEach(run);
  for (const k in rangeRedraws) if (rngShared(k)) rangeRedraws[k].forEach(run);
};
// Read a box's id off the DOM, so one delegated listener serves every
// control however many are on the page.
const rngIdOf = el => (el.closest('.rngbox') || {}).dataset
  ? el.closest('.rngbox').dataset.rng : 'k';
// Write a value back, keeping the KRA tab's shared pair in step: its
// readers test kFrom/kTo directly and would otherwise not see the change.
function rngSet(id, which, v) {
  const r = rngOf(id);
  r[which] = v;
  // A backwards range returns nothing and reads as a bug, so the two
  // values are swapped rather than left to produce an empty table.
  if (r.from && r.to && r.from > r.to) { const t = r.from; r.from = r.to; r.to = t; }
  if (rngShared(id)) { kFrom = r.from; kTo = r.to; }
}
document.addEventListener('change', e => {
  const inp = e.target.closest('.rngbox .rin');
  if (!inp) return;
  const id = rngIdOf(inp);
  rngSet(id, inp.dataset.r === 'from' ? 'from' : 'to', inp.value || null);
  syncRangeInputs(id);
  onRangeChange(id);
});
document.addEventListener('click', e => {
  const b = e.target.closest('.rngbox .rclr');
  if (!b) return;
  const id = rngIdOf(b), r = rngOf(id);
  r.from = r.to = null;
  if (rngShared(id)) kFrom = kTo = null;
  syncRangeInputs(id);
  onRangeChange(id);
});
// Only the boxes sharing this id follow the change. Boxes on other
// tables keep their own dates, which is the point of the per-table
// range: two tables can sit side by side on different windows.
function syncRangeInputs(id) {
  // A shared change reaches every shared box; a private one reaches only
  // the boxes carrying that id. Two tables can then sit side by side on
  // different windows, which is the point of the per-table range.
  const shared = rngShared(id), r = rngOf(id);
  document.querySelectorAll('.rngbox').forEach(box => {
    const bid = box.dataset.rng;
    if (shared ? !rngShared(bid) : bid !== id) return;
    const f = box.querySelector('[data-r="from"]');
    const t = box.querySelector('[data-r="to"]');
    if (f) f.value = r.from || '';
    if (t) t.value = r.to || '';
  });
}
let kKept = null;   // the periods currently shown, for the drill-down

// Columns: LeadID, then each outcome as a share of LeadID with its count
// beside it. Lost = Not_Qualified (the "why we lost them" row below).
const ST_Q = DIM.status.indexOf('Qualified'),
      ST_L = DIM.status.indexOf('Not_Qualified'),
      ST_J = DIM.status.indexOf('Junk'),
      ST_D = DIM.status.indexOf('Duplicate Lead'),
      ST_NV = DIM.status.indexOf('-No Value-');
// In Funnel = still being worked: Not Contacted, Attempt to contacted,
// Request Callback.
const ST_F = ['Not Contacted', 'Attempt to contacted', 'Request Callback']
  .map(v => DIM.status.indexOf(v)).filter(i => i >= 0);
const K_COLS = [
  { k: 'q', label: 'Qualification %', st: ST_Q },
  { k: 'l', label: 'Lost %',          st: ST_L },
  { k: 'j', label: 'Junk %',          st: ST_J },
  { k: 'd', label: 'Duplicate %',     st: ST_D },
  { k: 'f', label: 'In Funnel %',     st: ST_F.join(','), tip: 'Not Contacted + Attempt to contacted + Request Callback' },
  { k: 'v', label: 'No Value %',      st: ST_NV, tip: 'Qualification Status left blank' },
];
const kBlank = () => ({ n: 0, q: 0, l: 0, j: 0, d: 0, f: 0, v: 0 });
function kAdd(a, r) {
  a.n++;
  const s = r[STAT];
  if (s === ST_Q) a.q++; else if (s === ST_L) a.l++;
  else if (s === ST_J) a.j++; else if (s === ST_D) a.d++;
  else if (s === ST_NV) a.v++;
  else if (ST_F.includes(s)) a.f++;
}

function renderKRA() {
  // Till date is suppressed while a range is set - see renderIB.
  const all = (kSpan === 'ytd' && !rngOn())
    ? T1.rows().filter(r => inTillDate(r, kGran))
    : T1.rows();
  const byP = new Map();
  for (const r of all) {
    const k = periodKey(r);
    let a = byP.get(k);
    if (!a) { a = kBlank(); byP.set(k, a); }
    kAdd(a, r);
  }
  const keysAll = [...byP.keys()].sort((a, b) => a < b ? 1 : -1);  // newest first
  const keys = keysAll.slice(0, kLim);
  kKept = new Set(keys);
  const grand = kBlank();
  for (const k of keys) { const a = byP.get(k); for (const f in grand) grand[f] += a[f]; }

  document.getElementById('headrow').innerHTML =
    '<th class="c0">AM Date</th><th class="num">LeadID</th>' +
    K_COLS.map(c => '<th class="num"' + (c.tip ? ' title="' + esc(c.tip) + '"' : '') + '>' + c.label +
      '<span class="hsub">share (count)</span></th>').join('');

  // Every count is clickable and opens exactly those leads; data-st says
  // which status the cell counts (none = all leads in the period).
  const cells = (a, per) => {
    const tag = per == null ? '' : ' data-per="' + esc(per) + '"';
    if (!a.n) return '<td class="num"></td>'.repeat(1 + K_COLS.length);
    return '<td class="num hit"' + tag + '>' + num(a.n) + '</td>' +
      K_COLS.map(c => '<td class="num hit"' + tag + ' data-st="' + c.st + '"' +
        '>' +
        '<span class="pc">' + rate(a[c.k], a.n) + '</span><i class="pct">%</i>' +
        ' <span class="kcnt">(' + num(a[c.k]) + ')</span></td>').join('');
  };

  const NC = 2 + K_COLS.length;
  let html = '<tr class="gs"><td class="c0">Grand Summary:</td>' +
    cells(grand, null) + '</tr>';
  for (const k of keys)
    html += '<tr class="mon"><td class="c0">' + esc(periodLabel(k)) + '</td>' +
      cells(byP.get(k), k) + '</tr>';
  html += moreRow(NC, keys.length, keysAll.length, 'kall', kGran);
  document.getElementById('body').innerHTML = all.length ? html :
    '<tr><td colspan="' + NC + '" class="empty">No leads match these filters.</td></tr>';

  const unit = { month: 'months', quarter: 'quarters', year: 'years' }[kGran];
  document.getElementById('pnote').textContent =
    num(grand.n) + ' leads · ' + num(grand.q) + ' qualified · ' +
    (rate(grand.q, grand.n) || '0') + '% · ' +
    keys.length + ' ' + unit;
  // The cards deliberately do NOT move with this table. They have their
  // own filter strip above them: this table is a working view you narrow
  // all day, the headline answers "how is the book doing", and tying the
  // two together meant the headline could never be left alone.
}

// View-by switch, placed at the start of this table's filter strip.
document.getElementById('t1_filters').insertAdjacentHTML('afterbegin',
  '<div class="fg" style="flex:0 0 auto"><span class="fl">View AM Date by</span>' +
  '<div class="seg" data-gran="t1">' +
    '<button class="sg" data-g="day">Day</button>' +
    '<button class="sg" data-g="week">Week</button>' +
    '<button class="sg on" data-g="month">Month</button>' +
    '<button class="sg" data-g="quarter">Quarter</button>' +
    '<button class="sg" data-g="year">Year (FY)</button>' +
  '</div></div>' +
  '<div class="fg" style="flex:0 0 auto"><span class="fl">Call record' +
    ' <span class="hint" title="Leads with no outbound call logged ' +
    'against them at all. A lead nobody rang is a different problem from ' +
    'one that was worked and stalled.">?</span></span>' +
  '<div class="seg" data-t1calls="1">' +
    '<button class="sg on" data-c="all">All</button>' +
    '<button class="sg" data-c="none">Never dialled</button>' +
    '<button class="sg" data-c="some">Dialled</button>' +
  '</div></div>' +
  '<div class="fg" style="flex:0 0 auto"><span class="fl">Period</span>' +
  '<div class="seg" data-span="t1">' +
    '<button class="sg on" data-s="full">Full period</button>' +
    '<button class="sg" data-s="ytd" title="Cuts every period at the point this one has reached (today is ' + (TODAY.label || '') + '), so a part-finished period compares like with like.">Till date</button>' +
  '</div></div>');
document.querySelector('[data-t1calls="1"]').addEventListener('click', e => {
  const b = e.target.closest('.sg');
  if (!b || b.dataset.c === T1.calls) return;
  e.stopPropagation();
  T1.calls = b.dataset.c;
  b.parentNode.querySelectorAll('.sg').forEach(x => x.classList.toggle('on', x === b));
  draw(T1);
});
document.querySelector('[data-gran="t1"]').addEventListener('click', e => {
  const b = e.target.closest('.sg');
  if (!b || b.disabled || b.dataset.g === kGran) return;
  e.stopPropagation();
  kGran = b.dataset.g; kLim = limFor(kGran);
  b.parentNode.querySelectorAll('.sg').forEach(x => x.classList.toggle('on', x === b));
  renderKRA();
});
document.querySelector('[data-span="t1"]').addEventListener('click', e => {
  const b = e.target.closest('.sg');
  if (!b || b.disabled || b.dataset.s === kSpan) return;
  e.stopPropagation();
  kSpan = b.dataset.s;
  b.parentNode.querySelectorAll('.sg').forEach(x => x.classList.toggle('on', x === b));
  renderKRA();
});


document.getElementById('body').onclick = e => {
  const more = e.target.closest('[data-kall]');
  if (more) { kLim = nextLim(kLim, more.dataset.kall, kGran); renderKRA(); return; }
  const td = e.target.closest('td.hit');
  if (!td) return;
  const per = td.dataset.per;
  let rows = T1.rows().filter(r => kKept.has(periodKey(r)));
  if (per != null) rows = rows.filter(r => periodKey(r) === per);
  const st = td.dataset.st === undefined ? null : td.dataset.st.split(',').map(Number);
  if (st != null) rows = rows.filter(r => st.includes(r[STAT]));
  const stName = st == null ? 'Leads'
    : st.length > 1 ? 'In Funnel' : DIM.status[st[0]];
  openDrill(rows, stName,
    (per != null ? periodLabel(per) : 'all shown periods') + ' · Qualification Rate');
};


// ── table 3: Calls Leads Report ─────────────────────────────────────────
// Unique leads created from an inbound call, by month (expandable to week),
// split by product. A different population from the tables above - sourced
// from calls, not scoped by Worked by - so it carries its own dimensions.
const C = D.calls;
const CM = 0, CW = 1, CP = 2, CWORK = 3;
// Elapsed-in-period, one column per grain, as on the lead rows.
const CEL = { month: 4, week: 5, quarter: 6, year: 7 };
const cInTillDate = r => {
  const c = TODAY[t3st.gran];
  return c === undefined || r[CEL[t3st.gran]] <= c;
};

// This extract has its OWN month list, so the default is looked up by
// name in it rather than by the lead data's indexes.
const cDefMon = () => C.dims.month
  .map((m, i) => DEFAULT_MON_KEYS.includes(m) ? i : -1).filter(i => i >= 0);
// Product opens with nothing selected: a default here hid five of the
// seven products behind a filter nobody set, and the table read as
// though Event Spaces, Flexi, Meeting Rooms and Virtual Office had no
// inbound leads at all. The month default stays - it is a window on
// the same data, not a subset of it.
const T3 = { pick: { month: new Set(cDefMon()), product: new Set() } };
const C_FIELDS = {
  month:   { col: CM, opts: () => C.dims.month,   label: mLabel },
  product: { col: CP, opts: () => C.dims.product, label: v => v },
};
const cOpen = new Set();

function cRows(except) {
  const keys = Object.keys(T3.pick).filter(k => k !== except && T3.pick[k].size);
  if (!keys.length) return C.rows;
  return C.rows.filter(r =>
    keys.every(k => T3.pick[k].has(r[C_FIELDS[k].col])));
}

function cLabelFor(k) {
  const sel = T3.pick[k];
  if (!sel.size) return 'All';
  if (k === 'month') {
    const dm = cDefMon();
    if (dm.length && sel.size === dm.length && dm.every(i => sel.has(i)))
      return MON_DEFAULT_LABEL;
  }
  const d = C_FIELDS[k];
  if (sel.size === 1) return d.label(d.opts()[[...sel][0]]) || '(blank)';
  return sel.size + ' selected';
}
function cSync(k) {
  const wrap = document.getElementById('t3_ms_' + k);
  if (!wrap) return;
  wrap.classList.toggle('on', T3.pick[k].size > 0);
  wrap.querySelector('.ms-val').textContent = cLabelFor(k);
  const c = wrap.querySelector('[data-count]');
  if (c) c.textContent = T3.pick[k].size + ' of ' + C_FIELDS[k].opts().length;
}

// its own control strip, built to match the others
document.getElementById('t3_filters').innerHTML =
  ['month', 'product'].map(k =>
    '<div class="fg"><span class="fl">' +
      (k === 'month' ? 'AM Date' : 'Product') + '</span>' +
      '<div class="ms" id="t3_ms_' + k + '">' +
        '<button type="button" class="ms-btn" data-t3="' + k + '">' +
        '<span class="ms-val">All</span><i>&#9660;</i></button></div></div>').join('') +
  '<button class="btn" data-reset3="1">Reset</button>';

function cBuildPopup(key) {
  const d = C_FIELDS[key];
  const opts = d.opts();
  const counts = new Map();
  for (const r of cRows(key)) counts.set(r[d.col], (counts.get(r[d.col]) || 0) + 1);
  const body = opts.map((v, i) =>
    '<label class="ms-o"><input type="checkbox" data-t3cb="' + key + '" value="' + i +
      '"' + (T3.pick[key].has(i) ? ' checked' : '') + '>' +
      '<span>' + esc(d.label(v) || '(blank)') + '</span>' +
      '<em>' + num(counts.get(i) || 0) + '</em></label>').join('');
  return '<div class="ms-pop">' +
    '<input class="ms-q" placeholder="Search…">' +
    '<div class="ms-acts"><a data-act3="all" data-f="' + key + '">Select all</a>' +
      '<span data-count="' + key + '">' + T3.pick[key].size + ' of ' + opts.length +
      '</span><a data-act3="none" data-f="' + key + '">Clear</a></div>' +
    '<div class="ms-list">' + body + '</div></div>';
}

document.addEventListener('click', e => {
  const btn = e.target.closest('.ms-btn[data-t3]');
  if (btn) {
    const key = btn.dataset.t3;
    const wrap = document.getElementById('t3_ms_' + key);
    let el = wrap.querySelector('.ms-pop');
    const wasOpen = el && el.classList.contains('open');
    document.querySelectorAll('.ms-pop.open').forEach(x => x.classList.remove('open'));
    if (wasOpen) return;
    if (el) el.remove();
    wrap.insertAdjacentHTML('beforeend', cBuildPopup(key));
    el = wrap.querySelector('.ms-pop');
    el.classList.add('open');
    placePopup(el);
    const q = el.querySelector('.ms-q');
    if (q) q.focus();
    return;
  }
  const a = e.target.closest('.ms-acts a[data-act3]');
  if (a) {
    const key = a.dataset.f, pop = a.closest('.ms-pop');
    if (a.dataset.act3 === 'all') {
      pop.querySelectorAll('.ms-o').forEach(o => {
        if (o.style.display === 'none') return;
        const cb = o.querySelector('input');
        cb.checked = true; T3.pick[key].add(+cb.value);
      });
    } else {
      T3.pick[key].clear();
      pop.querySelectorAll('input').forEach(cb => { cb.checked = false; });
    }
    cSync(key); renderCalls();
    return;
  }
  const rs3 = e.target.closest('[data-reset3]');
  if (rs3) {
    Object.keys(T3.pick).forEach(k => T3.pick[k].clear());
    // Reset returns the table to how it loads: every product, the default
    // month window. Re-applying a product default here would put the
    // hidden-products problem back on the first click of Reset.
    cDefMon().forEach(i => T3.pick.month.add(i));
    Object.keys(T3.pick).forEach(cSync);
    document.querySelectorAll('.ms-pop').forEach(x => x.remove());
    renderCalls();
    return;
  }
  const tog = e.target.closest('#t3_body .tog');
  if (tog) {
    const id = tog.dataset.id;
    if (cOpen.has(id)) cOpen.delete(id); else cOpen.add(id);
    renderCalls();
  }
});

document.addEventListener('change', e => {
  const cb = e.target.closest('.ms-pop input[data-t3cb]');
  if (!cb) return;
  const key = cb.dataset.t3cb, v = +cb.value;
  if (cb.checked) T3.pick[key].add(v); else T3.pick[key].delete(v);
  cSync(key); renderCalls();
});

// a week label like 2026-W23 shown as the date range it covers
function weekLabel(w) {
  const m = /^(\d{4})-W(\d{2})$/.exec(w);
  if (!m) return w;
  const jan4 = new Date(Date.UTC(+m[1], 0, 4));
  const monday = new Date(jan4);
  monday.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() + 6) % 7) + (+m[2] - 1) * 7);
  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);
  const f = d => d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()];
  // Within one month the month name is said once - "19–25 Oct" rather than
  // "19 Oct – 25 Oct". Three weeks in four read this way; the one that
  // straddles a month still needs both names and sets the column width.
  if (monday.getUTCMonth() === sunday.getUTCMonth()) {
    return monday.getUTCDate() + '–' + f(sunday);
  }
  return f(monday) + ' – ' + f(sunday);
}

// Unique leads created from an inbound call, laid out like Qualification
// Rate: periods down the side (newest first, latest 5 by default), each
// product as a share of the period's leads with the count in brackets.
// Unlike the lead tables, this extract carries the ISO week, so Week works.
const t3st = { gran: 'month', lim: limFor('month') };
// NOT range-aware, unlike pKeyG and mGrainKey. The calls extract carries
// month and week only - no day column (build_kra.py emits dims month,
// week, product). A day range therefore cannot be applied to these rows
// at all, and collapsing them to a single row labelled with the range
// would print all-time totals under a date-range heading: a number that
// looks filtered and is not. So this table keeps its own grain, and the
// range leaves it alone rather than lying about it.
const cPKey = r => t3st.gran === 'week' ? C.dims.week[r[CW]]
  : pKeyM(t3st.gran, C.dims.month[r[CM]]);
const cPLabel = k => {
  if (t3st.gran !== 'week') return pLabelG(t3st.gran, k);
  const m = /^(\d{4})-W(\d{2})$/.exec(k);
  return m ? 'W' + (+m[2]) + ', ' + m[1] : k;
};

function renderCalls() {
  // Till date cuts every period at the point this one has reached.
  const rs = t3st.span === 'ytd' ? cRows().filter(cInTillDate) : cRows();
  const prods = C.dims.product;
  const blankC = () => ({ n: 0, p: new Array(prods.length).fill(0) });
  const byP = new Map();
  for (const r of rs) {
    const k = cPKey(r);
    let a = byP.get(k);
    if (!a) { a = blankC(); byP.set(k, a); }
    a.n++; a.p[r[CP]]++;
  }
  const keysAll = [...byP.keys()].sort((a, b) => a < b ? 1 : -1);
  const keys = keysAll.slice(0, t3st.lim);
  const grand = blankC();
  for (const k of keys) {
    const a = byP.get(k);
    grand.n += a.n;
    a.p.forEach((v, i) => { grand.p[i] += v; });
  }
  // biggest product first
  const order = prods.map((_, i) => i).sort((a, b) => grand.p[b] - grand.p[a]);

  document.getElementById('t3_head').innerHTML =
    '<th class="c0">AM Date</th>' +
    '<th class="num">Leads<span class="hsub">distinct lead IDs</span></th>' +
    order.map(i => '<th class="num">' + esc(prods[i]) +
      '<span class="hsub">count (% of leads)</span></th>').join('');

  const cells = a => '<td class="num"><b class="cn">' + num(a.n) + '</b></td>' +
    // count first, share of the period's leads in brackets
    order.map(i => '<td class="num"><span class="pc">' + num(a.p[i]) +
      '</span> <span class="kcnt">(' + rate(a.p[i], a.n) +
      '%)</span></td>').join('');

  const NC = 2 + order.length;
  let html = '<tr class="gs"><td class="c0">Grand Summary:</td>' + cells(grand) + '</tr>';
  for (const k of keys) {
    const title = t3st.gran === 'week' ? ' title="' + esc(weekLabel(k)) + '"' : '';
    html += '<tr class="mon"><td class="c0"' + title + '>' + esc(cPLabel(k)) + '</td>' +
      cells(byP.get(k)) + '</tr>';
  }
  html += moreRow(NC, keys.length, keysAll.length, 'c3all', t3st.gran);
  document.getElementById('t3_body').innerHTML = rs.length ? html :
    '<tr><td colspan="' + NC + '" class="empty">No leads match these filters.</td></tr>';

  const unit = { week: 'weeks', month: 'months', quarter: 'quarters', year: 'years' }[t3st.gran];
  document.getElementById('t3_note').textContent =
    num(grand.n) + ' leads created from inbound calls · ' +
    keys.length + ' ' + unit;
}

document.getElementById('t3_filters').insertAdjacentHTML('afterbegin',
  viewByMarkup('t3', true));
bindViewBy('t3', t3st, () => renderCalls());
document.getElementById('t3_body').addEventListener('click', e => {
  const a = e.target.closest('[data-c3all]');
  if (a) { t3st.lim = nextLim(t3st.lim, a.dataset.c3all, t3st.gran); renderCalls(); }
});

// ── go ──────────────────────────────────────────────────────────────────
function draw(t) {
  if (!t || t === T1) renderKRA();
  if (window.__tpReady && t === TABLES.t9) renderTP();
  // the reason tables carry their own render, attached by makeReason
  if (t && t.render) t.render();
  // The Origa block is evaluated after this runs, and T7 is a const, so
  // reaching it early throws - `typeof` does NOT save you here, a const in
  // its temporal dead zone throws even from typeof. A plain flag does, and
  // the Origa section sets it once it is ready.
  if (!t) {
    TABLES.t5.render(); TABLES.t6.render(); renderCalls();
    if (window.__aiReady) renderAI();
    if (window.__tpReady) renderTP();
  }
}

// Last updated, said plainly. The page is rebuilt hourly, so the useful
// question is not only when it was built but whether the feeds behind it
// are current - a page built a minute ago on a feed that stopped last
// week is not fresh, and only the per-feed dates tell the two apart.
(function () {
  const built = M.built_iso ? new Date(M.built_iso) : null;
  const ago = built ? Math.round((Date.now() - built) / 60000) : null;
  const since = ago === null ? ''
    : ago < 2 ? 'just now'
    : ago < 60 ? ago + ' min ago'
    : ago < 1440 ? Math.round(ago / 60) + 'h ago'
    : Math.round(ago / 1440) + 'd ago';

  // A feed more than two days behind is worth saying out loud.
  const dayDiff = d => {
    if (!d) return null;
    const t = new Date((d.length === 7 ? d + '-01' : d) + 'T00:00:00');
    return Math.floor((Date.now() - t) / 86400000);
  };
  const stale = [['Calls', M.last_call], ['AI (Origa)', M.last_ai]]
    .filter(f => f[1] && (dayDiff(f[1]) || 0) > 2);

  document.getElementById('meta').innerHTML =
    '<span class="upd"><b>Last updated</b> ' + esc(M.built) +
      (since ? ' <i>(' + since + ')</i>' : '') + '</span>' +
    // The strip is deliberately one line: when it was last updated, and
    // only when a feed has fallen behind, which one. Lead counts and
    // the window belong on the tables that use them.
    (stale.length
      ? '<span class="stale" title="This feed has no records since then, ' +
        'so anything built on it is that far behind.">' +
        stale.map(f => esc(f[0]) + ' to ' + esc(dLabel(f[1]))).join(' · ') +
        '</span>'
      : '');
})();

// The scope note. Every figure on the page rests on these three filters, so
// they are stated as a chain with the count after each step rather than
// described in prose - the 46% the POC filter removes is the single thing
// most likely to make these numbers disagree with a Zoho report.
// The week-grain caveat, measured rather than asserted: both ends of the
// window are cut - the newest week is still running, the oldest is clipped
// by the June start - and deriving that keeps it true as the sync advances.
// Declared above every consumer: a const read early throws in its TDZ.
// The journey split, measured rather than asserted, so it stays true as the
// data refreshes. Declared above its consumer: a const read early throws.
// The first/last grid, measured so it cannot drift from the data.
const ENDS_NOTE = (() => {
  const n = new Map(), q = new Map();
  for (const r of ALL_ROWS) {
    const k = r[FIRSTBY] + ':' + r[QUALBY];
    n.set(k, (n.get(k) || 0) + 1);
    q.set(k, (q.get(k) || 0) + r[QUAL]);
  }
  const cell = (a, b) => {
    const k = a + ':' + b;
    if (!n.get(k)) return null;
    return DIM.ends[a] + ' → ' + DIM.ends[b] + ' <b>' +
      (100 * q.get(k) / n.get(k)).toFixed(1) + '%</b> (' + num(n.get(k)) + ')';
  };
  const out = [];
  DIM.ends.forEach((_, a) => DIM.ends.forEach((__, b) => {
    const c = cell(a, b);
    if (c) out.push(c);
  }));
  return 'Across the whole book: ' + out.join(', ') + '.';
})();

const WEEK_NOTE = (() => {
  const c = new Map();
  for (const r of ALL_ROWS) c.set(r[WEEK], (c.get(r[WEEK]) || 0) + 1);
  const n = DIM.week.length;
  const mid = [...c.entries()].filter(([i]) => i > 0 && i < n - 1).map(([, v]) => v);
  const avg = Math.round(mid.reduce((a, b) => a + b, 0) / (mid.length || 1));
  return '<b>Week</b> groups by ISO week (Monday–Sunday), labelled with ' +
    'the dates it covers. <b>Both end weeks are partial</b> and read low: ' +
    pWeek(DIM.week[0]) + ' has <b>' + num(c.get(0) || 0) + '</b> leads so ' +
    'far and ' + pWeek(DIM.week[n - 1]) + ' has <b>' + num(c.get(n - 1) || 0) +
    '</b> because the window starts in June, against a full-week average of ' +
    '<b>' + num(avg) + '</b>. A week can straddle two months, so week rows ' +
    'need not add up inside a month.';
})();

document.getElementById('note').innerHTML =
  '<b>What counts as a lead here.</b> Every lead created ' +
  '<b>June–October 2026</b>: <b>68,076</b> of the 187,508 in the extract. ' +
  'Nothing else is filtered out.' +
  '<br><br>' +
  '<b>The columns.</b> Each lead sits in exactly one column, by its ' +
  '<b>Qualification Status</b>, so every row adds up to 100%. Each cell is ' +
  'the share of that row\'s LeadID, with the lead count in brackets:' +
  '<ul class="crit">' +
  '<li><b>Qualification %</b> — status is Qualified. 69.37% (47,226).</li>' +
  '<li><b>Lost %</b> — status is Not_Qualified: worked and lost. ' +
  '5.40% (3,676).</li>' +
  '<li><b>Junk %</b> — status is Junk. 7.51% (5,110).</li>' +
  '<li><b>Duplicate %</b> — status is Duplicate Lead. 2.69% (1,831).</li>' +
  '<li><b>In Funnel %</b> — still being worked: <b>Not Contacted</b> ' +
  '(5,361) + <b>Attempt to contacted</b> (611) + <b>Request Callback</b> ' +
  '(31). 8.82% (6,003).</li>' +
  '<li><b>No Value %</b> — Qualification Status left blank, so it is not ' +
  'known whether the lead was worked. 6.21% (4,230), and rising: 3.24% in ' +
  'June, 9.89% in August.</li>' +
  '</ul>' +
  'Figures above are for all five months with no filters. Click any count ' +
  'to open exactly those leads.' +
  '<br><br>' +
  '<b>View AM Date by.</b> Week, Month, Quarter or Year. Year is the ' +
  'financial year (1 Apr – 31 Mar) and quarters follow it: Q1 Apr–Jun, ' +
  'Q2 Jul–Sep, Q3 Oct–Dec, Q4 Jan–Mar. The latest 5 periods are shown ' +
  'by default, and the Grand Summary counts only those. ' + WEEK_NOTE +
  ' <b>Till date</b> cuts every period at the point this one has reached, so a part-finished period compares like with like — the current month against the same opening days of each earlier one.' +
  '<br><br>' +
  '<b>The two ends of the call chain</b> — who <b>opened</b> the ' +
  'lead, and who made the <b>last touch before it was qualified</b>. ' +
  ENDS_NOTE +
  '<br><br>' +
  '<b>Read these rates within a product, not across the book.</b> ' +
  'The AI and the agents are not handed the same leads, so a raw gap ' +
  'between them is partly channel and partly mix \u2014 set <b>Product</b> ' +
  'first and the comparison becomes like-for-like. And <b>no call ' +
  'record</b> is not a channel verdict at all: those leads were generally ' +
  'qualified by a process that needed no call, which is why they sit above ' +
  'every called combination rather than below them.' +
  '<br><br>' +
  '<b>Dated by Created Time.</b> The Zoho views group by a qualification ' +
  'date not in this extract, so the month split differs. <b>Qualified</b> ' +
  'means Qualification Status is exactly “Qualified”. <b>October is still ' +
  'running</b> and its rate is not comparable yet. Each table filters ' +
  'independently.';



document.getElementById('t5_about').innerHTML =
  '<b>What this counts.</b> Leads whose Qualification Status is ' +
  '<b>Not_Qualified</b> — worked and lost. <b>3,676</b> of the 68,076 ' +
  'created June–October 2026, the same leads as <b>Lost %</b> in ' +
  'Qualification Rate.' +
  '<br><br>' +
  '<b>The columns.</b> Each row is a period:' +
  '<ul class="crit">' +
  '<li><b>Lost %</b> — lost leads as a share of <i>all</i> leads in that ' +
  'period, count in brackets. 5.40% (3,676). Matches Qualification Rate.</li>' +
  '<li><b>Each reason</b> — that Lost_Qualification reason as a share of ' +
  'the period\'s <i>lost</i> leads, count in brackets, so the reasons in ' +
  'a row add up to 100%. Overall: <b>Failed to Connect</b> 67.85% (2,494), ' +
  '<b>Already Taken Workspace</b> 18.82% (692), <b>Requirement on Hold</b> ' +
  '6.50% (239), and <b>-No Value-</b> 6.83% (251) with no reason recorded.</li>' +
  '</ul>' +
  'Worth reading closely: Failed to Connect is about two in three — a ' +
  'reachability problem, not a lead that was heard out and turned down. ' +
  'Click any count to open exactly those leads.' +
  '<br><br>' +
  '<b>View AM Date by.</b> Month, Quarter or Year. Year is the financial ' +
  'year (1 Apr – 31 Mar); Q1 Apr–Jun, Q2 Jul–Sep, Q3 Oct–Dec, Q4 Jan–Mar. ' +
  'The latest 5 periods show by default, and the Grand Summary counts only ' +
  'those. ' + WEEK_NOTE + ' <b>Till date</b> cuts every period at the point this one has reached, so a part-finished period compares like with like — the current month against the same opening days of each earlier one.';

document.getElementById('t6_about').innerHTML =
  '<b>What this counts.</b> Leads whose Qualification Status is ' +
  '<b>Junk</b> — <b>5,110</b> of the 68,076 created June–October 2026, the ' +
  'same leads as <b>Junk %</b> in Qualification Rate.' +
  '<br><br>' +
  '<b>The columns.</b> Each row is a period:' +
  '<ul class="crit">' +
  '<li><b>Junk %</b> — junk leads as a share of <i>all</i> leads in that ' +
  'period, count in brackets. 7.51% (5,110).</li>' +
  '<li><b>The 5 biggest reasons</b> — each as a share of the period\'s ' +
  '<i>junk</i> leads: Not office required 48.81% (2,494), Invalid Number ' +
  '21.29% (1,088), Wants to list property 7.28% (372), Broker Lead 6.20% ' +
  '(317), Workshop / Events 5.42% (277).</li>' +
  '<li><b>Others</b> — the remaining reasons folded together: Looking for ' +
  'a job/internship, Internal Testing, Language Barrier, Marketing Work and ' +
  '-No Value-. <b>Click the Others heading</b> (or Show all reasons at ' +
  'the top right) to give each its own column; the table then scrolls ' +
  'sideways. Click any of those headings to fold them back.</li>' +
  '</ul>' +
  'The reasons in a row add up to 100%. These never belonged in the funnel, ' +
  'so counting them against the qualification rate understates it. Click ' +
  'any count to open exactly those leads.' +
  '<br><br>' +
  '<b>View AM Date by.</b> Month, Quarter or Year. Year is the financial ' +
  'year (1 Apr – 31 Mar); Q1 Apr–Jun, Q2 Jul–Sep, Q3 Oct–Dec, Q4 Jan–Mar. ' +
  'The latest 5 periods show by default, and the Grand Summary counts only ' +
  'those. ' + WEEK_NOTE + ' <b>Till date</b> cuts every period at the point this one has reached, so a part-finished period compares like with like — the current month against the same opening days of each earlier one.';


if (T7_ON) document.getElementById('t7_about').innerHTML =
  '<b>Origa’s own call log</b>, not the CRM’s view of it — one row per ' +
  'call, so a lead dialled four times appears four times. That is the point: ' +
  'two thirds of dials go unanswered and the retrying is most of the work.' +
  '<br><br>' +
  '<b>Why not from Zoho.</b> The CRM undercounts the agent badly. Lead ' +
  'myHQLS455060 has three Origa calls — two connected, 56s and 50s — and ' +
  'both <b>OD_POC</b> and <b>AI_Qualification</b> are blank on it. Anything ' +
  'built on those fields would understate Origa by more than half.' +
  '<br><br>' +
  '<b>The four outcome columns count leads, not calls</b> — a lead dialled ' +
  'four times has one verdict, and counting it four times would inflate ' +
  'every column. They come from Zoho’s <b>AI_Qualification</b> field, ' +
  'joined by phone: 98% of the numbers Origa called carry one. ' +
  '<b>Transferred to human</b> is Origa escalating rather than failing — ' +
  'it reached the lead and handed it on.' +
  '<br><br>' +
  '<b>Product</b> is joined the same way, so a call to a number we hold no ' +
  'lead for shows as <i>(unmatched)</i>.' +
  '<br><br>' +
  '<b>Exports overlap and are de-duplicated.</b> Each pull re-exports ' +
  'earlier calls — “Oct Origa 2” repeats all 1,236 calls in “Oct Origa” ' +
  'and adds eleven more days. Calls are matched on phone, timestamp and ' +
  'status so none is counted twice. They are pulled by hand, unlike the ' +
  'lead and SmartFlo feeds, so check this table’s last month before ' +
  'quoting it.';

document.getElementById('t3_about').innerHTML =
  '<b>A different population from every table above.</b> Criteria:' +
  '<ol class="crit">' +
  '<li><b>Lead Source = Call</b> — the lead came from an inbound call.</li>' +
  '<li>Created <b>June–October 2026</b>.</li>' +
  '<li>Has a product set — drops <b>1</b> lead, matching the source view.</li>' +
  '</ol>' +
  'That gives <b>5,829</b> leads. There is <b>no Worked by filter here</b>, ' +
  'so this cuts across all three routes. Verified against the source view, ' +
  'where August reproduces exactly at 1,231.' +
  '<br><br>' +
  'Dated by when the <b>lead record was created in Zoho</b>, which for a ' +
  'call-sourced lead is close to the call but not the same thing: creation ' +
  'time tracks when the team was at a desk, not when the customer rang.' +
  '<br><br>' +
  '<b>The columns.</b> <b>Leads</b> is the count of distinct lead IDs in ' +
  'the period. Each product is its share of those leads, count in ' +
  'brackets, biggest product first; a row adds up to 100%. Overall: ' +
  'Virtual Office 1,930, Dedicated Seats 1,871, Meeting Rooms 714, Flexi ' +
  'Team Plan 667, Flexi 384, Office Leasing 215, Event spaces 48.' +
  '<br><br>' +
  '<b>View AM Date by.</b> <b>Week</b> works here as it does on the lead ' +
  'tables above (ISO weeks, Monday–Sunday; hover a week for its dates). ' +
  'Month, Quarter and Year follow the ' +
  'financial year (1 Apr – 31 Mar). The latest 5 periods show by default ' +
  'and the Grand Summary counts only those. The newest week is still ' +
  'running, so it is not comparable yet — <b>Till date</b> cuts every period at the point this one has reached, so a part-finished period compares like with like — the current month against the same opening days of each earlier one.';



// Share cell. Plain figures, carrying their unit: a bar behind every row
// drew the eye to the shape of a distribution nobody needed to compare -
// the number is the point, and "49.14%" says it without decoration.
function shareCell(share) {
  if (share === '') return '<td class="num share"></td>';
  return '<td class="num share"><b>' + share + '</b><i>%</i></td>';
}


// Column widths for the stage tables. The month count varies with the filter,
// so the colgroup is rebuilt with the header rather than written into the HTML.
function stageCols(table, months, labelPct) {
  const cg = table.querySelector('colgroup');
  if (!cg) return;
  // Percentages, not pixels, and no trailing spacer. Fixed widths plus a
  // slack-absorbing column left a dead strip up to 406px wide on the right -
  // a third of the table in the worst case. Shares of 100% mean the columns
  // themselves grow to fill the frame at any window size.
  const fixedPct = labelPct + 10 + 9;          // label + leads + share
  const each = (100 - fixedPct) / Math.max(months.length, 1);
  cg.innerHTML =
    '<col style="width:' + labelPct + '%">' +
    '<col style="width:10%"><col style="width:9%">' +
    months.map(() => '<col style="width:' + each.toFixed(3) + '%">').join('');
}

// ── tables 5 & 6: why a lead failed ────────────────────────────────────
// Two drill-downs of the same shape, one per status that carries a reason
// code. Built from one factory rather than copied, because the only things
// that differ are which column to read and which status to scope to.
// ── table 5: Not_Qualified, why we lost them ───────────────────────────
// Transposed to read like Qualification Rate: periods down the side, each
// lost reason across the top as a share of that period's lost leads, with
// the count in brackets. Lost % ties the row back to the first table: lost
// leads as a share of every lead in the period, under the same filters.
function makeReasonT(id, col, dimKey, status, outLabel, topN) {
  const T = new Filters(id,
    ['month', 'product', 'src', 'journey']);
  TABLES[id] = T;
  const st = { gran: 'month', lim: limFor('month'), kept: null, every: false };
  document.getElementById(id + '_filters').innerHTML =
    viewByMarkup(id, true) + T.markup(LABELS);
  bindViewBy(id, st, () => render());
  const si = DIM.status.indexOf(status);
  // What this table shows: one status. The filter popups count against
  // it, so their numbers match the rows underneath.
  T.base = r => r[STAT] === si;
  const NR = DIM[dimKey].length;
  const blank = () => ({ n: 0, l: 0, r: new Array(NR).fill(0) });

  function render() {
    const all = (st.span === 'ytd' && !rngOn())
      ? T.rows().filter(r => inTillDate(r, st.gran))
      : T.rows();
    const byP = new Map();
    for (const r of all) {
      const k = pKeyG(st.gran, r);
      let a = byP.get(k);
      if (!a) { a = blank(); byP.set(k, a); }
      a.n++;
      if (r[STAT] === si) { a.l++; if (r[col] >= 0) a.r[r[col]]++; }
    }
    const keysAll = [...byP.keys()].sort((a, b) => a < b ? 1 : -1);
    const keys = keysAll.slice(0, st.lim);
    st.kept = new Set(keys);
    const grand = blank();
    for (const k of keys) {
      const a = byP.get(k);
      grand.n += a.n; grand.l += a.l;
      a.r.forEach((v, i) => { grand.r[i] += v; });
    }
    // biggest reason first, -No Value- last
    const nv = DIM[dimKey].indexOf('-No Value-');
    const ranked = DIM[dimKey].map((_, i) => i)
      .sort((a, b) => (a === nv) - (b === nv) || grand.r[b] - grand.r[a]);
    // Too many reasons to read across: show the biggest topN and fold the
    // rest into Others, unless the reader asks for every reason.
    const fold = !st.every && ranked.length > topN + 1;
    const order = fold ? ranked.slice(0, topN) : ranked;
    const rest = fold ? ranked.slice(topN) : [];
    st.rest = rest;
    const restOf = a => rest.reduce((t, i) => t + a.r[i], 0);

    document.getElementById(id + '_table').querySelector('colgroup').innerHTML = '';
    // Expanded, the reasons need more room than the card has: give every
    // column a readable width and let the table scroll sideways instead of
    // clipping the counts. AM Date stays pinned on the left.
    const tblEl = document.getElementById(id + '_table');
    const nCols = 2 + (fold ? topN + 1 : ranked.length);
    tblEl.style.minWidth = st.every ? (150 + (nCols - 1) * 130) + 'px' : '';
    tblEl.parentNode.style.overflowX = st.every ? 'auto' : '';
    document.getElementById(id + '_head').innerHTML =
      '<th class="c0">AM Date</th>' +
      '<th class="num">' + outLabel + ' %<span class="hsub">of all leads (count)</span></th>' +
      order.map((i, k) => {
        // once expanded, the reasons that were in Others are marked and
        // clicking any of them folds them back
        const extra = st.every && k >= topN;
        return '<th class="num' + (extra ? ' kx' : '') + '"' +
          (extra ? ' data-every="0" title="Click to fold back into Others"' : '') + '>' +
          esc(DIM[dimKey][i]) + '<span class="hsub">' +
          (extra ? '− fold into Others' : 'of ' + outLabel.toLowerCase() + ' (count)') +
          '</span></th>';
      }).join('') +
      (fold ? '<th class="num kx" data-every="1" title="Click to expand: ' +
        esc(rest.map(i => DIM[dimKey][i]).join(', ')) +
        '">Others <b class="kplus">+</b><span class="hsub">' + rest.length +
        ' reasons · click to expand</span></th>' : '');

    const cells = (a, per) => {
      const tag = per == null ? '' : ' data-per="' + esc(per) + '"';
      if (!a.l) return '<td class="num"><span class="dim">0</span></td>' +
        order.map(() => '<td class="num"></td>').join('') +
        (fold ? '<td class="num"></td>' : '');
      const pc = (v, ri) => '<td class="num' + (v ? ' hit' : '') + '"' + tag +
        ' data-ri="' + ri + '"><span class="pc">' + rate(v, a.l) +
        '</span><i class="pct">%</i> <span class="kcnt">(' + num(v) + ')</span></td>';
      return '<td class="num hit"' + tag + '><span class="pc">' + rate(a.l, a.n) +
        '</span><i class="pct">%</i> <span class="kcnt">(' + num(a.l) + ')</span></td>' +
        order.map(i => pc(a.r[i], i)).join('') +
        (fold ? pc(restOf(a), 'rest') : '');
    };

    const NC = 2 + order.length + (fold ? 1 : 0);
    let html = '<tr class="gs"><td class="c0">Grand Summary:</td>' +
      cells(grand, null) + '</tr>';
    for (const k of keys)
      html += '<tr class="mon"><td class="c0">' + esc(pLabelG(st.gran, k)) + '</td>' +
        cells(byP.get(k), k) + '</tr>';
    html += moreRow(NC, keys.length, keysAll.length, 'kall', st.gran);
    document.getElementById(id + '_body').innerHTML = grand.l ? html :
      '<tr><td colspan="' + NC + '" class="empty">No leads match these filters.</td></tr>';
    document.getElementById(id + '_note').innerHTML =
      num(grand.l) + ' ' + outLabel.toLowerCase() + ' leads · ' +
      (rate(grand.l, grand.n) || '0') + '% of ' + num(grand.n) +
      (ranked.length > topN + 1 ? ' · <a class="kevery" data-every="' +
        (st.every ? 0 : 1) + '">' + (st.every ? 'Top ' + topN + ' + Others'
        : 'Show all ' + ranked.length + ' reasons') + '</a>' : '');
  }

  document.getElementById(id + '_body').onclick = ev => {
    const more = ev.target.closest('[data-kall]');
    if (more) { st.lim = nextLim(st.lim, more.dataset.kall, st.gran); render(); return; }
    const td = ev.target.closest('td.hit');
    if (!td) return;
    const per = td.dataset.per;
    const raw = td.dataset.ri;
    const ri = raw === undefined || raw === 'rest' ? null : +raw;
    let rows = T.rows().filter(r => r[STAT] === si &&
      st.kept.has(pKeyG(st.gran, r)));
    if (per != null) rows = rows.filter(r => pKeyG(st.gran, r) === per);
    if (ri != null) rows = rows.filter(r => r[col] === ri);
    if (raw === 'rest') rows = rows.filter(r => st.rest.includes(r[col]));
    openDrill(rows, ri != null ? DIM[dimKey][ri] : raw === 'rest' ? 'Others' : status,
      (per != null ? pLabelG(st.gran, per) : 'all shown periods') + ' · ' +
      status.replace('_', ' '));
  };

  [id + '_note', id + '_head'].forEach(el =>
    document.getElementById(el).addEventListener('click', ev => {
      const a = ev.target.closest('[data-every]');
      if (a) { st.every = a.dataset.every === '1'; render(); }
    }));
  T.render = render;
  T.gran = () => st.gran;
  return T;
}

const T5 = makeReasonT('t5', LOST, 'lost', 'Not_Qualified', 'Lost', 99);
const T6 = makeReasonT('t6', JUNK, 'junk', 'Junk', 'Junk', 5);

// Every table is declared by this point, so the first paint happens here
// rather than mid-file: T4 is a `const` and reading it earlier throws.
T1.syncAll();
T5.syncAll();
T6.syncAll();
Object.keys(T3.pick).forEach(cSync);
draw();

// ── Drill-down: the leads behind a figure ──────────────────────────────
// Every count on the page is a number of leads, and the first question a
// number provokes is "which ones". The panel answers that in place: click a
// figure, get its leads with the identifier the team searches on, a link
// into Zoho, and a copy button for pasting a list somewhere else.
const LEAD_CAP = 500;          // enough to work with, small enough to render

const zohoId = r => D.idp.zoho + r[ZID];
const leadNo = r => D.idp.auto + r[AUTO];
const coName = r => (r[CO] >= 0 ? DIM.company[r[CO]] : '');

// How to read a row in the drill panel. The lead tables all share one
// layout; the Origa log has its own, so a caller can pass its own accessors
// rather than the panel growing a second copy of itself.
const LEAD_COLS = {
  zoho: r => D.idp.zoho + r[ZID],
  lead: r => D.idp.auto + r[AUTO],
  co:   r => (r[CO] >= 0 ? DIM.company[r[CO]] : ''),
  poc:  r => DIM.poc[r[POC]],
  prod: r => DIM.product[r[PROD]],
  stat: r => DIM.status[r[STAT]],
  when: r => mLabel(DIM.month[r[MONTH]]),
  pocHead: 'POC',
};
let drillCols = LEAD_COLS;
let drillRows = [];
let drillQuery = '';

// Everything the sheet shows for a lead, lowercased once per filter pass.
// Searching the same fields that are on screen is the only behaviour that
// explains itself: you filter by what you can see.
const drillHay = r => {
  const C = drillCols;
  return (C.lead(r) + ' ' + C.zoho(r) + ' ' + C.co(r) + ' ' + C.poc(r) +
    ' ' + C.prod(r) + ' ' + C.stat(r) + ' ' + C.when(r)).toLowerCase();
};

function drillMatches() {
  const q = drillQuery.trim().toLowerCase();
  if (!q) return drillRows;
  return drillRows.filter(r => drillHay(r).indexOf(q) >= 0);
}

// Re-renders the body for the current query. The header line keeps naming
// the whole figure; the count beside the box names what the filter left.
function renderDrill() {
  // The header is rebuilt below, which drops the arrow and would leave
  // the stored direction pointing at a column that may no longer be the
  // same field. A freshly rendered sheet is in renderer order, so the
  // sort state is cleared to match what is actually on screen.
  drillSortReset();
  const C0 = drillCols;
  const rows = drillMatches();
  const shown = rows.slice(0, LEAD_CAP);
  const q = drillQuery.trim();

  // The filter runs over every matching lead, not just the 500 rendered,
  // so say so when it narrows a capped set down to something fully shown.
  document.getElementById('dCount').textContent = !q ? '' :
    num(rows.length) + ' of ' + num(drillRows.length) +
    (rows.length > LEAD_CAP ? ' · first ' + LEAD_CAP + ' shown' : '');

  if (!rows.length) {
    // Keep the sheet's own headings over an empty body: the columns are
    // part of what the card means, and falling back to the generic six
    // made an empty day look like a different table.
    if (C0.heads)
      document.getElementById('dHead').innerHTML =
        C0.heads.map(h => '<th>' + esc(h) + '</th>').join('');
    document.getElementById('dBody').innerHTML =
      '<tr><td colspan="' + (C0.heads ? C0.heads.length : 7) +
      '" class="drill-empty">' +
      (q ? 'No ' + (C0.noun || 'lead') + ' here matches “' +
           esc(q) + '”.'
         : 'Nothing to show — no ' + (C0.noun || 'lead') +
           ' breached this step in the selected period.') +
      '</td></tr>';
    return;
  }

  const C = drillCols;
  // A column spec may describe its OWN columns (heads + cells). The six
  // fixed ones stay the default, because every other drill-down on the
  // page uses them and they are what the filter box searches.
  if (C.heads && C.cells) {
    document.getElementById('dHead').innerHTML =
      C.heads.map(h => '<th>' + esc(h) + '</th>').join('');
    document.getElementById('dBody').innerHTML = shown.map((r, i) =>
      '<tr>' + C.cells(r, i).join('') + '</tr>').join('');
    return;
  }
  document.getElementById('dHead').innerHTML =
    '<th>Lead ID</th><th>Company</th><th id="dPocHead">POC</th>' +
    '<th>Product</th><th>Status</th><th>Month</th>';
  document.getElementById('dBody').innerHTML = shown.map(r =>
    '<tr>' +
    (C.nolink
      ? '<td>' + esc(C.lead(r)) + '</td>'
      : '<td><a href="https://crm.zoho.com/crm/tab/Leads/' + C.zoho(r) +
        '" target="_blank" rel="noopener">' + esc(C.lead(r)) + '</a></td>') +
    '<td class="co">' + (C.co(r) ? esc(C.co(r)) : '<span class="dim">—</span>') + '</td>' +
    '<td>' + esc(C.poc(r) || '—') + '</td>' +
    '<td>' + esc(C.prod(r) || '—') + '</td>' +
    '<td>' + esc(C.stat(r) || '—') + '</td>' +
    '<td class="dim">' + esc(C.when(r)) + '</td></tr>').join('');
  const ph = document.getElementById('dPocHead');
  if (ph) ph.textContent = C.pocHead;
}

function openDrill(rows, title, sub, cols) {
  drillCols = cols || LEAD_COLS;
  drillRows = rows;
  drillQuery = '';
  const box = document.getElementById('dFind');
  box.value = '';
  document.getElementById('dTitle').textContent = title;
  const noun = drillCols.noun || 'lead';
  document.getElementById('dSub').textContent =
    num(rows.length) + ' ' + noun + (rows.length === 1 ? '' : 's') +
    (rows.length > LEAD_CAP ? ' · showing the first ' + LEAD_CAP : '') +
    (sub ? ' · ' + sub : '');

  renderDrill();
  document.getElementById('drill').classList.add('open');
  document.getElementById('drillWrap').classList.add('open');
}

function closeDrill() {
  document.getElementById('drill').classList.remove('open');
  document.getElementById('drillWrap').classList.remove('open');
}

// Stage table: a figure is a status, optionally narrowed to one month.
// Handled Time: a month row, or the summary across all of them.


// Bind by id, but refuse to fail quietly: the close button once bound to
// nothing because the panel markup sat AFTER this script in the document,
// and a null here throws nowhere - the sheet simply never closed.
function bind(id, ev, fn) {
  const el = document.getElementById(id);
  if (!el) throw new Error('kra: #' + id + ' is missing at bind time');
  el.addEventListener(ev, fn);
}

bind('dFind', 'input', e => { drillQuery = e.target.value; renderDrill(); });
bind('dClose', 'click', closeDrill);
bind('drillWrap', 'click', e => {
  if (e.target.id === 'drillWrap') closeDrill();
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  // Inside the filter box, Escape clears the query first; the next one closes.
  if (e.target.id === 'dFind' && e.target.value) {
    e.target.value = ''; drillQuery = ''; renderDrill();
    return;
  }
  closeDrill();
});

// Copy every matching lead number, not just the rendered page of them.
bind('dCopy', 'click', () => {
  const rows = drillMatches();   // copy what the filter left, not the figure
  const text = rows.map(drillCols.lead).join('\n');
  const done = () => {
    const b = document.getElementById('dCopy');
    b.textContent = 'Copied ' + num(rows.length);
    setTimeout(() => {
      b.textContent = 'Copy ' + (drillCols.noun === 'number'
        ? 'numbers' : 'lead IDs');
    }, 1600);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done, done);
  } else {                      // file:// and older browsers have no clipboard API
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch (e) { /* nothing else to try */ }
    document.body.removeChild(ta); done();
  }
});

// ── The "i" notes ──────────────────────────────────────────────────────
// One open at a time: two caveat panels on screen at once is the clutter
// this change set out to remove.
function closeInfo() {
  document.body.classList.remove('info-on');
  document.querySelectorAll('.info-pop.open').forEach(p => p.classList.remove('open'));
  document.querySelectorAll('.info-btn.on').forEach(b => b.classList.remove('on'));
}

document.addEventListener('click', e => {
  const btn = e.target.closest('.info-btn');
  if (btn) {
    const pop = document.getElementById(btn.dataset.info);
    const wasOpen = pop.classList.contains('open');
    closeInfo();
    if (!wasOpen) {
      pop.classList.add('open');
      btn.classList.add('on');
      if (!document.querySelector('.info-scrim'))
        document.body.insertAdjacentHTML('beforeend', '<div class="info-scrim"></div>');
      document.body.classList.add('info-on');
      // flip to the right edge if it would otherwise run off screen
      pop.classList.remove('flip');
      if (pop.getBoundingClientRect().right > window.innerWidth - 12) {
        pop.classList.add('flip');
      }
      // long notes scroll inside the panel, capped to the room below
      const top = pop.getBoundingClientRect().top;
      pop.style.maxHeight = Math.max(200, window.innerHeight - top - 16) + 'px';
    }
    return;
  }
  if (!e.target.closest('.info-pop')) closeInfo();
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeInfo();
});


// ── table 7: Origa connect rate ────────────────────────────────────────
// The per-call log this replaced answered "what did Origa say on call
// 412", which nobody asks monthly. The question that matters is whether
// the AI is reaching anyone at all, and that is one rate by period.
//
// Origa is a separate system from SmartFlo: no DID, no campaign, its own
// status vocabulary. So it gets its own table rather than a column on the
// DID one, where the two would silently look comparable.
const AI_CONNECTED = 'connected';
const t7st = { gran: 'month', span: 'full', lim: K_LIMIT };

if (T7_ON) document.getElementById('t7_filters').innerHTML = viewByMarkup('t7', false, t7st);

function renderAI() {
  const A2 = D.ai || { dims: {}, rows: [] };
  const stats = (A2.dims && A2.dims.status) || [];
  const ci = stats.indexOf(AI_CONNECTED);
  const months = (A2.dims && A2.dims.month) || [];
  const by = new Map();
  for (const r of A2.rows) {
    const k = pKeyM(t7st.gran, months[r[0]]);
    let a = by.get(k);
    if (!a) { a = { n: 0, c: 0, s: new Map() }; by.set(k, a); }
    a.n++;
    if (r[1] === ci) a.c++;
    a.s.set(r[1], (a.s.get(r[1]) || 0) + 1);
  }
  const keysAll = [...by.keys()].sort((x, y) => x < y ? 1 : -1);
  const keys = keysAll.slice(0, t7st.lim);
  const grand = { n: 0, c: 0, s: new Map() };
  for (const k of keys) {
    const a = by.get(k);
    grand.n += a.n; grand.c += a.c;
    a.s.forEach((v, st) => grand.s.set(st, (grand.s.get(st) || 0) + v));
  }

  // The three statuses worth naming; everything else folds into Other, so
  // the row still adds to the dialled total.
  const NAMED = ['dial_no_answer', 'voicemail', 'no_speech']
    .map(x => [x, stats.indexOf(x)]).filter(x => x[1] >= 0);
  const LBL = { dial_no_answer: 'No answer', voicemail: 'Voicemail',
                no_speech: 'No speech' };

  document.getElementById('t7_head').innerHTML =
    '<th class="c0">AM Date</th>' +
    '<th class="num">Dialled</th>' +
    '<th class="num">Connected<span class="hsub">share (count)</span></th>' +
    NAMED.map(([k]) => '<th class="num">' + LBL[k] + '</th>').join('') +
    '<th class="num">Other</th>';

  const row = (lbl, a, cls) => {
    const named = NAMED.reduce((t, [, i]) => t + (a.s.get(i) || 0), 0);
    const other = a.n - a.c - named;
    return '<tr class="' + cls + '"><td class="c0">' + esc(lbl) + '</td>' +
      '<td class="num"><b class="cn">' + num(a.n) + '</b></td>' +
      '<td class="num hit"><span class="pc">' + rate(a.c, a.n) +
        '</span><i class="pct">%</i> <span class="kcnt">(' + num(a.c) +
        ')</span></td>' +
      NAMED.map(([, i]) => '<td class="num">' + num(a.s.get(i) || 0) +
        '</td>').join('') +
      '<td class="num">' + (other > 0 ? num(other) :
        '<span class="dim">\u2014</span>') + '</td></tr>';
  };

  const NC = 3 + NAMED.length + 1;
  let html = row('Grand Summary:', grand, 'gs');
  for (const k of keys) html += row(pLabelG(t7st.gran, k), by.get(k), 'mon');
  html += moreRow(NC, keys.length, keysAll.length, 't7all', t7st.gran);
  document.getElementById('t7_body').innerHTML = A2.rows.length ? html :
    '<tr><td colspan="' + NC + '" class="empty">No Origa calls.</td></tr>';

  document.getElementById('t7_note').textContent =
    num(grand.n) + ' calls dialled \u00b7 ' + rate(grand.c, grand.n) +
    '% connected \u00b7 ' + keys.length + ' ' +
    { month: 'months', quarter: 'quarters', year: 'years' }[t7st.gran];
}

if (T7_ON) {
  bindViewBy('t7', t7st, renderAI);
  window.__aiReady = true;
  renderAI();
}

if (T7_ON) document.getElementById('t7_about').innerHTML =
  '<b>Criteria:</b> every call in Origa\u2019s own export, whatever came ' +
  'of it. A call is <b>connected</b> when Origa reached a person and the ' +
  'conversation started \u2014 not that it qualified them.' +
  '<br><br>' +
  '<b>Why its own table.</b> Origa runs outside SmartFlo: no DID, no ' +
  'dialler campaign, and its own status list. Putting its rate in the DID ' +
  'table would make two unlike things look comparable.' +
  '<br><br>' +
  '<b>The columns</b> are the whole status list, so they add to Dialled. ' +
  '<b>No answer</b> is the number ringing out, <b>Voicemail</b> an ' +
  'answering machine, <b>No speech</b> a pick-up with nobody talking. ' +
  '<b>Other</b> folds in dial failures, busy and errors.' +
  '<br><br>' +
  'Connect rate is a reachability measure, not a quality one. What Origa ' +
  'did once connected shows up in the lead tables above, where its ' +
  'qualifications sit beside the agents\u2019.';

// ── table 9: Touchpoint Journey ─────────────────────────────────────────
// A lead's life as a chain of calls. Step 0 is the first touch, timed from
// lead creation; every later step is the gap from the touch before it. Each
// step shows the median wait from the point before it. A touch is made by
// an AGENT (a person was on the call either way round - we dialled out, or
// the customer rang in) or by the AI (Origa).
//
// The medians are computed here rather than in the builder because the
// channel filter has to re-median a subset, which a pre-aggregated table
// could not do.
const TP = D.tp;
const TP_AI = 0, TP_AGENT = 1;
const chName = c => c === TP_AI ? 'AI' : 'Agent';

// Row layout: [month, product, route, qualified, week,
//              elapsed-in-month/week/quarter/year, inWorkingHours,
//              status, autoId, age, createdMin, zohoId, day, inbFirst,
//              t0, c0, t1, c1, ...]
const TPM = 0, TPP = 1, TPR = 2, TPQ = 3, TPW = 4, TPWORK = 9,
      TPST = 10, TPAUTO = 11, TPAGE = 12,
      // Lead creation in unix MINUTES, and the Zoho id. Both exist so the
      // attempt drill-down can print real clock times and link to the CRM;
      // every touch offset is measured from TPCRT.
      TPCRT = 13, TPZID = 14,
      // The AM date, for the Day grain and the custom range. It sits in
      // the fixed header rather than appended, because the touch pairs
      // run to the end of a variable-length row - so TPHEAD moved 15->16
      // when it was added. Keep them adjacent: TPHEAD is the chain's
      // start offset and must always be one past the last fixed column.
      // The customer rang US before we owed a response. Same placement
      // rule and same reason as TPDAY: it is fixed-width, so it goes
      // before the pairs and TPHEAD moved 16->17 when it was added.
      TPDAY = 15, TPINB = 16, TPHEAD = 17;
// Same four offsets as the lead rows carry, at this table's own indices.
const TPEL = { month: 5, week: 6, quarter: 7, year: 8 };
const tpInTillDate = r => {
  const c = TODAY[t9st.gran];
  return c === undefined || r[TPEL[t9st.gran]] <= c;
};
const tpLen = r => (r.length - TPHEAD) >> 1;        // touches on this lead
const tpAt  = (r, i) => r[TPHEAD + i * 2];          // seconds since creation
const tpCh  = (r, i) => r[TPHEAD + i * 2 + 1];      // 0 AI, 1 Agent

// Journey for each touchpoint row - the same values as the lead-level
// Journey filter: the last two touches, or a single call. Kept on the row
// as a property (not an element) so tpLen, which reads r.length, is unchanged.
TP.rows.forEach(r => {
  const n = tpLen(r);
  // One touch is that channel's own pair: a single AI call is AI → AI.
  // Agent → AI and AI → Agent therefore mean two or more calls
  // that changed hands, which is the only reading of them anyone wants.
  const lbl = n === 0 ? 'No call record'
    : n === 1 ? chName(tpCh(r, 0)) + ' \u2192 ' + chName(tpCh(r, 0))
    : chName(tpCh(r, n - 2)) + ' \u2192 ' + chName(tpCh(r, n - 1));
  r.j = DIM.journey.indexOf(lbl);
});

const T9 = new Filters('t9', ['month', 'product', 'qual2', 'journey'], {});
TABLES.t9 = T9;

// These rows are the touchpoint table's own, with their own column layout,
// so the inherited rows() - which closes over the lead table R - cannot
// serve them. Overriding it keeps every shared control working: the option
// popups count against it, and `except` still excludes one field so a
// popup can count its own options against the others.
const TP_COLS = { month: TPM, product: TPP, qual2: TPQ, journey: 'j' };
T9.cols = TP_COLS;          // so the option popups count the right column
T9.rows = function (except) {
  const keys = this.keys.filter(k => k !== except && this.pick[k].size);
  if (!keys.length) return TP.rows;
  return TP.rows.filter(r =>
    keys.every(k => this.pick[k].has(r[TP_COLS[k]])));
};
// Who made the FIRST touch. The Journey filter names the last two, so it
// cannot answer "what happens when the AI opens the lead" - a lead worked
// Agent, AI, Agent is labelled "AI -> Agent" like one the AI opened.
// null = any opener.
let tpFirst = null;          // TP_AI | TP_AGENT | null
const tpFirstOf = r => tpLen(r) ? tpCh(r, 0) : -1;

const tpRows = () => {
  const rs = T9.rows();
  return tpFirst === null ? rs : rs.filter(r => tpFirstOf(r) === tpFirst);
};
// The same set with Journey left out. The Leads column counts over this:
// Journey describes how a lead's calling ENDED, which cannot change how
// many leads arrived, so letting it move the denominator made the attempt
// shares a percentage of the survivors rather than of the book.
// First touch is NOT excluded - "the AI opened it" is a statement about
// the leads themselves, so it legitimately changes the total.
const tpRowsNoJourney = () => {
  const rs = T9.rows('journey');
  return tpFirst === null ? rs : rs.filter(r => tpFirstOf(r) === tpFirst);
};

// Which channel to show. null means every touch. The filter applies to
// EACH COLUMN on its own: picking AI shows a column's median only where
// that touchpoint was the AI's, so a lead whose 1st touch was an Agent and
// 2nd the AI contributes to the 2nd column and leaves the 1st blank.
// The selected move, "<previous>:<current>", or null for all of them.
let tpMove = null;   // array of selected moves, or null for all
// Working-hours cut: 'in', 'out', or null for every hour.
let tpWork = null;   // 'in' / 'out', or null when both or neither picked
const t9pick = { move: new Set(), work: new Set() };
const TP_WORK = [['in', 'Working hours'], ['out', 'Outside']];
const TP_CHANS = [['agent', TP_AGENT], ['ai', TP_AI]];

// cols: attempt columns shown before the rest fold into one. The data
// carries TP.max of them; 4 is what fits the card without scrolling.
const T9_COLS = 4;
const t9st = { gran: 'month', lim: limFor('month'), measure: 'q', every: false,
  // Attempts or time bands for the columns. First response is always
  // time - it has no attempt dimension - so the toggle hides there.
  axis: 'att' };

// What each step's cell reports. The table has always answered "how long
// did this step take"; these add "what became of the leads that reached
// it", which is the question behind "where are leads qualifying".
//
// Every outcome measure is a share of the leads that REACHED that step
// (and pass the move filter), so reading across a row shows the outcome
// improving, or not, the deeper a lead is worked. The denominator is the
// step's own count, not the row's total, which is why the counts stay
// printed under each figure.
const TP_MEASURES = [
  ['q',    'Qualification %'],
  ['nq',   'Not Qualified %'],
  ['junk', 'Junk %'],
  ['settle', 'Time to settle'],
  ['wait', 'Median wait'],
  ['frt',  'First response'],
];
// First response is the one measure whose columns are NOT attempts. It
// buckets each lead by how long it waited for its first touch, so the
// columns are time bands and the row still adds to 100% - every lead
// falls in exactly one band. Everything else about the table - filters,
// periods, till-date, the Leads column - is unchanged.
const FRT_BANDS = [
  ['≤ 10 min',   600],
  ['10–25 min',  1500],
  ['25 min–1 hr', 3600],
  ['1–2 hr',     7200],
  ['2–5 hr',     18000],
  ['5 hr–1 day', 86400],
  ['1 day +',          Infinity],
];
// The promise the Late column scores against, matching the Lead
// Management dashboard's first bucket.
const FRT_SLA = 600;
const frtBand = secs => {
  const i = FRT_BANDS.findIndex(([, m]) => secs <= m);
  return i < 0 ? FRT_BANDS.length - 1 : i;
};
// The in-funnel split, in the order a lead moves through it.
// Short labels, because three of them share one narrow cell. The full
// status stays on the chip's title.
const TP_FUN = [['Not Contacted', 'Not contacted'],
                ['Attempt to contacted', 'Attempted'],
                ['Request Callback', 'Callback']]
  .map(v => [v[0], DIM.status.indexOf(v[0]), v[1]])
  .filter(x => x[1] >= 0);

// The channel control. It applies to EACH COLUMN independently: picking
// AI shows a column's median only where that touchpoint was the AI's. A
// lead first touched by an Agent and then by the AI therefore has a blank
// first column and a figure in the second.
// One control, not two. A transition IS a pair, so it reads as a pair:
// "Agent -> AI" instead of asking the reader to combine two separate
// segments in their head and remember which one was the earlier touch.
const TP_MOVES = [
  ['', 'All'],
  ['agent:agent', 'Agent \u2192 Agent'],
  ['agent:ai',    'Agent \u2192 AI'],
  ['ai:agent',    'AI \u2192 Agent'],
  ['ai:ai',       'AI \u2192 AI'],
];
// Five options in a row crowded the strip, so the move is a dropdown; the
// working-hours cut sits beside it as another, since both are one-of-N.
document.getElementById('t9_filters').innerHTML =
  viewByMarkup('t9', true) +
  '<div class="fg" style="flex:0 0 auto"><span class="fl">Measure' +
    ' <span class="hint" title="Median wait is how long the step took. ' +
    'The outcome measures are shares of the leads that reached that ' +
    'step, so reading across a row shows whether working a lead further ' +
    'changes where it ends up.">?</span></span>' +
  '<div class="seg" data-t9meas="1">' +
    TP_MEASURES.map(([k, lbl]) => '<button class="sg' +
      (k === t9st.measure ? ' on' : '') + '" data-m="' + k + '">' +
      lbl + '</button>').join('') +
  '</div></div>' +
  // View by attempts or by time. First response is already a time
  // breakdown, so the toggle would be a no-op there and is hidden -
  // see syncAxisCtl, which does the hiding on every measure change.
  '<div class="fg" id="t9_axis_fg" style="flex:0 0 auto' +
    (t9st.measure === 'frt' ? ';display:none' : '') + '"><span class="fl">View by' +
    ' <span class="hint" title="Attempts splits the leads by how many ' +
    'times they were called. Time splits the same leads by how long they ' +
    'took, using the same bands as First response. The measure and every ' +
    'other filter stay as they are.">?</span></span>' +
  '<div class="seg" data-t9axis="1">' +
    [['att', 'Attempts'], ['time', 'Time']].map(([k, lbl]) =>
      '<button class="sg' + (k === t9st.axis ? ' on' : '') +
      '" data-x="' + k + '">' + lbl + '</button>').join('') +
  '</div></div>' +
  ssMarkup('t9work', 'Working hours', 'All hours',
    TP_WORK.map(x => x[1]), t9pick, 'work',
    (M.work || '') + '. Judged on when the LEAD arrived, so a period’s ' +
    'leads are the same set however the touches that followed were timed.') +
  '<div class="fg" style="flex:0 0 auto"><span class="fl">First touch' +
    ' <span class="hint" title="Who opened the lead. Journey names the ' +
    'LAST two touches, so it cannot say who went first - a lead worked ' +
    'Agent then AI then Agent reads as AI to Agent. This picks every ' +
    'journey that starts the way you choose.">?</span></span>' +
  '<div class="seg" data-t9first="1">' +
    [['', 'Any'], ['ai', 'AI first'], ['agent', 'Agent first']]
      .map(([k, lbl]) => '<button class="sg' +
        ((k === '' ? tpFirst === null
          : k === 'ai' ? tpFirst === TP_AI
          : tpFirst === TP_AGENT) ? ' on' : '') +
        '" data-f="' + k + '">' + lbl + '</button>').join('') +
  '</div></div>' +
  T9.markup(LABELS);
T9.syncAll();
bindViewBy('t9', t9st, () => renderTP());

// First touch: one click selects every journey that opens that way.
document.querySelectorAll('[data-t9first] .sg').forEach(b => {
  b.onclick = () => {
    const k = b.dataset.f;
    tpFirst = k === '' ? null : (k === 'ai' ? TP_AI : TP_AGENT);
    b.parentNode.querySelectorAll('.sg').forEach(x =>
      x.classList.toggle('on', x === b));
    t9st.lim = limFor(t9st.gran);
    renderTP();
  };
});

// "Show 5 more" / "Show all", the same footer every period table carries.
document.getElementById('t9_body').addEventListener('click', e => {
  const a = e.target.closest('[data-t9all]');
  if (!a) return;
  t9st.lim = nextLim(t9st.lim, a.dataset.t9all, t9st.gran);
  renderTP();
});

document.querySelector('[data-t9meas="1"]').addEventListener('click', e => {
  const b = e.target.closest('.sg');
  if (!b || b.dataset.m === t9st.measure) return;
  e.stopPropagation();
  t9st.measure = b.dataset.m;
  b.parentNode.querySelectorAll('.sg')
    .forEach(x => x.classList.toggle('on', x === b));
  // The filter strip is built once at load, so the axis toggle cannot
  // hide itself by rebuilding. First response is already a time
  // breakdown and ignores t9st.axis, so leaving the control on screen
  // gave a button that highlighted and did nothing. Hide it here, and
  // put the axis back to Attempts so returning to another measure does
  // not land on a Time view the hidden control appeared to have set.
  if (t9st.measure === 'frt') t9st.axis = 'att';
  syncAxisCtl();
  renderTP();
});
// The strip is static markup, so the axis segment has to be repainted by
// hand: both its visibility and which button reads as selected.
function syncAxisCtl() {
  const fg = document.getElementById('t9_axis_fg');
  if (fg) fg.style.display = t9st.measure === 'frt' ? 'none' : '';
  document.querySelectorAll('[data-t9axis] .sg').forEach(x =>
    x.classList.toggle('on', x.dataset.x === t9st.axis));
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-t9axis] .sg');
  if (!b || b.dataset.x === t9st.axis) return;
  t9st.axis = b.dataset.x;
  syncAxisCtl();
  renderTP();
});

// Touchpoint move was replaced by the Journey filter (a T9 field), so
// tpMove stays null and every touch counts.
// Expand the folded tail, or fold it back - same affordance as the
// reason tables' Others column.
document.getElementById('t9_head').addEventListener('click', e => {
  const th = e.target.closest('[data-t9every]');
  if (!th) return;
  t9st.every = th.dataset.t9every === '1';
  renderTP();
});
ssBind('t9work', () => {
  tpWork = t9pick.work.size === 1 ? TP_WORK[[...t9pick.work][0]][0] : null;
  renderTP();
});

function renderTP() {
  // Working hours is judged on when the LEAD arrived, not each touch, so a
  // period's leads stay the same set however the follow-ups were timed.
  const wantWork = tpWork === 'in' ? 1 : tpWork === 'out' ? 0 : -1;
  const inScope = r =>
    (t9st.span !== 'ytd' || tpInTillDate(r)) &&
    (wantWork < 0 || r[TPWORK] === wantWork);
  const rs = tpRows().filter(inScope);
  // Every lead the row covers, whatever its journey: the Leads column's
  // own population.
  const rsAll = tpRowsNoJourney().filter(inScope);
  // "agent:ai" -> previous touch Agent, this touch AI.
  const cOf = k => TP_CHANS.find(c => c[0] === k)[1];
  const mvs = tpMove ? tpMove.map(m => m.split(':')).map(m => [cOf(m[0]), cOf(m[1])]) : null;

  // Each column is judged on its OWN touchpoint's channel - the touch the
  // wait ends at - and optionally on the one before it, which is how you
  // ask for Agent then AI. Column 1 has no previous touch (the wait runs
  // from lead creation), so a previous-channel filter empties it rather
  // than inventing a predecessor.
  const keepOne = (r, i, prev, chan) => {
    if (tpCh(r, i) !== chan) return false;
    if (i > 0) return tpCh(r, i - 1) === prev;
    // Step 1 has no predecessor - it runs from lead creation. Asking for
    // the SAME channel on both sides still has an obvious reading there
    // ("Agent throughout"), so the first touch answers it; asking for a
    // handover, Agent then AI, cannot describe a first touch at all, and
    // that column stays empty rather than being filled with a half-match.
    return chan === prev;
  };
  const keep = (r, i) => !mvs || mvs.some(m => keepOne(r, i, m[0], m[1]));
  // The wait for step i: creation -> touch 0, else the gap from the one
  // before. null when this lead never took the step.
  const gapOf = (r, i) => {
    const n = tpLen(r);
    if (i === 0) return n ? tpAt(r, 0) : null;
    return n >= i + 1 ? tpAt(r, i) - tpAt(r, i - 1) : null;
  };

  // Rows are AM date at the chosen grain, as on every other table here;
  // the touchpoints run across as columns. pKeyG reads a LEAD row, whose
  // week sits at a different index from a touchpoint row's, so the key is
  // built here from this table's own columns.
  const tpKey = r => t9st.gran === 'day' ? DIM.day[r[TPDAY]]
    : t9st.gran === 'week' ? DIM.week[r[TPW]]
    : pKeyM(t9st.gran, DIM.month[r[TPM]]);
  const byP = new Map();
  // g[i] holds the waits at step i; o[i] tallies what became of the leads
  // that reached it - one slot per status, so every outcome measure reads
  // off the same pass.
  const blank = () => ({
    n: 0,
    // Outcomes over ALL the row's leads, for the Leads column - distinct
    // from `o`, which tallies per attempt over the journey-filtered set.
    tot: new Map(),
    g: Array.from({ length: TP.max }, () => []),
    o: Array.from({ length: TP.max }, () => new Map()),
    // Elapsed from lead creation to the touch the lead settled at - how
    // long the whole sequence took, not the gap between two touches.
    e: Array.from({ length: TP.max }, () => []),
    // First-response measure only: one bucket per time band, plus every
    // first-touch wait so the row can state its own median. A lead with
    // no touch at all contributes to neither - it has no response to time.
    f: FRT_BANDS.map(() => 0),
    fw: [],
    // Time to qualify: elapsed creation -> settling touch, but ONLY for
    // leads that ended Qualified. Time to settle mixes in the leads that
    // were binned, which are quick for the wrong reason.
    eq: Array.from({ length: TP.max }, () => []),
    // The same measures bucketed by TIME rather than by attempt, for the
    // axis toggle. One bucket per FRT band; a lead falls in exactly one,
    // chosen by its own elapsed time, so the row still adds to 100%.
    tb: FRT_BANDS.map(() => ({ o: new Map(), g: [], e: [], eq: [] })),
  });
  for (const r of rs) {
    const k = tpKey(r);
    let a = byP.get(k);
    if (!a) { a = blank(); byP.set(k, a); }
    const st = r[TPST];
    // Exclusive buckets: a lead belongs to the attempt its calling STOPPED
    // at, not to every attempt it passed through. Counting it once is what
    // lets the row add up and lets the outcome shares be compared across
    // columns - the cumulative version put the same lead, with the same
    // status, in all of them.
    //
    // The last bucket is open-ended: everything at TP.max or beyond lands
    // there, so no lead is dropped for being called many times.
    let last = -1;
    for (let i = 0; i < TP.max; i++) {
      if (!keep(r, i)) continue;
      if (gapOf(r, i) != null) last = i;
    }
    const hit = last >= 0;
    if (hit) {
      // The wait recorded is the one for the attempt it settled at.
      a.g[last].push(gapOf(r, last));
      a.e[last].push(tpAt(r, last));
      a.o[last].set(st, (a.o[last].get(st) || 0) + 1);
      if (st === ST_Q) a.eq[last].push(tpAt(r, last));
      // Same lead, filed by how long it took instead of how many tries.
      const el = tpAt(r, last);
      if (el != null && el >= 0) {
        const tb = a.tb[frtBand(el)];
        tb.o.set(st, (tb.o.get(st) || 0) + 1);
        tb.g.push(gapOf(r, last));
        tb.e.push(el);
        if (st === ST_Q) tb.eq.push(el);
      }
    }
    // First response: the wait to the FIRST touch, independent of where
    // the lead settled. Collected in the same pass so the measure costs
    // nothing when it is not selected.
    if (tpLen(r) > 0) {
      const w0 = tpAt(r, 0);
      if (w0 != null && w0 >= 0) {
        a.f[frtBand(w0)]++;
        a.fw.push(w0);
      }
    }
  }

  // The Leads column, counted over every lead in scope regardless of
  // Journey. Done in its own pass so the attempt columns above keep using
  // the journey-filtered rows.
  for (const r of rsAll) {
    const k = tpKey(r);
    let a = byP.get(k);
    if (!a) { a = blank(); byP.set(k, a); }
    a.n++;
    const st = r[TPST];
    a.tot.set(st, (a.tot.get(st) || 0) + 1);
  }

  const keysAll = [...byP.keys()].sort((a, b) => a < b ? 1 : -1);
  const keys = keysAll.slice(0, t9st.lim);
  const grand = blank();
  for (const k of keys) {
    const a = byP.get(k);
    grand.n += a.n;
    a.tot.forEach((v, st) => grand.tot.set(st, (grand.tot.get(st) || 0) + v));
    a.g.forEach((v, i) => { grand.g[i] = grand.g[i].concat(v); });
    a.o.forEach((m, i) => m.forEach((v, st) =>
      grand.o[i].set(st, (grand.o[i].get(st) || 0) + v)));
    a.e.forEach((v, i) => { grand.e[i] = grand.e[i].concat(v); });
    a.eq.forEach((v, i) => { grand.eq[i] = grand.eq[i].concat(v); });
    a.tb.forEach((t, i) => {
      const G = grand.tb[i];
      t.o.forEach((v, st) => G.o.set(st, (G.o.get(st) || 0) + v));
      G.g = G.g.concat(t.g); G.e = G.e.concat(t.e); G.eq = G.eq.concat(t.eq);
    });
    a.f.forEach((v, i) => { grand.f[i] += v; });
    grand.fw = grand.fw.concat(a.fw);
  }

  // Each step is labelled by the leg it measures, with the step number
  // above it, so a row reads as a path: creation to the 1st touch, then
  // 1st to 2nd, and so on.
  // Each column is now a cohort - the leads whose calling stopped at that
  // attempt - so the header names the attempt, not the leg between two.
  // How many attempt columns to draw, and whether the rest fold into one.
  // Column count follows whichever axis is selected.
  const nAxis = t9st.axis === 'time' ? FRT_BANDS.length : TP.max;
  const shown = t9st.every ? nAxis : Math.min(T9_COLS, nAxis);
  const fold = shown < nAxis;
  // The subtitle names what the cell under it holds, so the table still
  // reads correctly in a screenshot that crops the Measure control out.
  // "of leads that reached this step" was wrong on every measure but 'go'.
  // The status measures report what the lead IS TODAY, not what it was at
  // that step - qualifying does not stop the calling, so a lead can be
  // Qualified and still appear at step 4. Only 'go' is a real funnel.
  const MEAS_SUB = {
    wait: 'median wait · leads settled here',
    q:    'qualified · share · median time to qualify',
    nq:   'not qualified · share of all leads',
    junk: 'junk · share of all leads',
    settle: 'median time from lead to last touch',
  };
  // One short label per column. The measure is named once, in the panel
  // note and the Measure control, instead of repeated under every column -
  // five copies of the same sentence was most of the header's bulk.
  const ORD = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th'];
  const tbl = document.getElementById('t9_table');
  const nCols = 2 + shown + (fold ? 1 : 0);
  // Expanded, give every attempt column a readable fixed width and let the
  // card scroll sideways; folded, share the card out in percentages so it
  // fills the frame exactly.
  const AW = 150, DW = 170, LW = 120;
  tbl.style.minWidth = t9st.every
    ? (DW + LW + (nCols - 2) * AW) + 'px' : '';
  tbl.querySelector('colgroup').innerHTML = t9st.every
    ? '<col style="width:' + DW + 'px"><col style="width:' + LW + 'px">' +
      Array.from({ length: nCols - 2 },
        () => '<col style="width:' + AW + 'px">').join('')
    : '<col style="width:16%"><col style="width:12%">' +
      Array.from({ length: nCols - 2 },
        () => '<col style="width:' + (72 / (nCols - 2)).toFixed(2) + '%">').join('');

  // First response swaps the columns for time bands. Everything else -
  // the first two columns, the row set, the filters - is unchanged, so
  // the table reads the same way.
  // First response swaps the columns for time bands. Everything else -
  // the first two columns, the row set, the filters, the fold - keeps the
  // shape the other measures use, so the table reads the same way and
  // never needs to scroll sideways.
  if (t9st.measure === 'frt') {
    const fShown = t9st.every ? FRT_BANDS.length
      : Math.min(T9_COLS, FRT_BANDS.length);
    const fFold = fShown < FRT_BANDS.length;
    const NCF = 2 + fShown + (fFold ? 1 : 0);
    // Percentages only: the card holds every column, so it fits the frame
    // rather than scrolling.
    tbl.style.minWidth = '';
    tbl.querySelector('colgroup').innerHTML =
      '<col style="width:16%"><col style="width:12%">' +
      Array.from({ length: NCF - 2 },
        () => '<col style="width:' + (72 / (NCF - 2)).toFixed(2) + '%">').join('');
    document.getElementById('t9_head').innerHTML =
      '<th class="c0">AM Date</th>' +
      '<th class="num">Leads<span class="hsub">with a first touch</span></th>' +
      FRT_BANDS.slice(0, fShown).map(([l], i) =>
        '<th class="num step' + (t9st.every && i >= T9_COLS ? ' kx' : '') + '"' +
        (t9st.every && i >= T9_COLS
          ? ' data-t9every="0" title="Click to fold back"' : '') +
        '>' + l + '<span class="hsub">' +
        (i ? '&nbsp;' : 'share of leads with a first touch') +
        '</span></th>').join('') +
      (fFold ? '<th class="num step kx" data-t9every="1" title="Click to ' +
        'show every band">' + FRT_BANDS[fShown][0] + '–' +
        FRT_BANDS[FRT_BANDS.length - 1][0] + ' <b class="kplus">+</b>' +
        '<span class="hsub">or slower · click to open</span></th>' : '');

    const frtCells = a => {
      const tot = a.fw.length;
      // Fold the hidden bands into one, so no lead is lost and the row
      // still adds to 100%.
      const parts = a.f.slice(0, fShown);
      if (fFold) parts.push(a.f.slice(fShown).reduce((t, v) => t + v, 0));
      if (!tot) return '<td class="num"><b class="cn">0</b></td>' +
        parts.map(() => '<td class="num step"><span class="dim">' +
          '—</span></td>').join('');
      let run = 0;
      return '<td class="num"><b class="cn">' + num(tot) + '</b>' +
        '<span class="cnt">of ' + num(a.n) + ' leads</span>' +
        '<span class="cum">median ' + human(median(a.fw)) + '</span></td>' +
        parts.map((v, i) => {
          run += v;
          if (!v) return '<td class="num step"><span class="dim">—</span>' +
            '<span class="cnt">no leads</span></td>';
          return '<td class="num step"><span class="med">' + rate(v, tot) +
            '<i class="pct">%</i></span><span class="cnt">' + num(v) +
            ' of ' + num(tot) + ' leads</span>' + (i > 0 ?
            '<span class="cum">' + num(run) + ' · ' + rate(run, tot) +
            '% by here</span>' : '') + '</td>';
        }).join('');
    };

    let fh = '<tr class="gs"><td class="c0">Grand Summary:</td>' +
      frtCells(grand) + '</tr>';
    for (const k of keys)
      fh += '<tr class="mon"><td class="c0">' + esc(pLabelG(t9st.gran, k)) +
        '</td>' + frtCells(byP.get(k)) + '</tr>';
    fh += moreRow(NCF, keys.length, keysAll.length, 't9all', t9st.gran);
    document.getElementById('t9_body').innerHTML = rs.length ? fh :
      '<tr><td colspan="' + NCF + '" class="empty">No leads match ' +
      'these filters.</td></tr>';

    const late = grand.fw.filter(x => x > FRT_SLA).length;
    document.getElementById('t9_note').textContent =
      num(grand.fw.length) + ' leads with a first touch · median ' +
      (grand.fw.length ? human(median(grand.fw)) : '—') +
      ' · ' + num(late) + ' slower than 10 min (' +
      (grand.fw.length ? rate(late, grand.fw.length) : '0') + '%)';
    return;
  }

  document.getElementById('t9_head').innerHTML =
    '<th class="c0">AM Date</th>' +
    '<th class="num">Leads<span class="hsub">touched · ' +
      ({ nq: 'not qualified', junk: 'junk' }[t9st.measure] || 'qualified') + '</span></th>' +
    Array.from({ length: shown }, (_, i) =>
      '<th class="num step' + (t9st.every && i >= T9_COLS ? ' kx' : '') + '"' +
      (t9st.every && i >= T9_COLS
        ? ' data-t9every="0" title="Click to fold back"' : '') +
      '>' + (t9st.axis === 'time' ? FRT_BANDS[i][0]
        : ORD[i] + (i === TP.max - 1 ? '+' : '') + ' attempt') +
      '<span class="hsub">' + (i ? '&nbsp;' : MEAS_SUB[t9st.measure]) +
      '</span></th>').join('') +
    (fold ? '<th class="num step kx" data-t9every="1" title="Click to show ' +
      'every column">' +
      (t9st.axis === 'time'
        ? FRT_BANDS[shown][0] + '–' + FRT_BANDS[nAxis - 1][0]
        : ORD[shown] + '–' + ORD[TP.max - 1]) + ' <b class="kplus">+</b>' +
      '<span class="hsub">or later \u00b7 click to open</span></th>' : '');

  // Median wait, with the number of leads touched at that point beside it.
  // Under the Agent / AI filter that count is the leads touched BY THAT
  // CHANNEL at that step, so the row shows who made each touch as well as
  // how long it took. The Leads column stays the row's own total.
  // Median first and prominent, the count on its own line beneath it: two
  // bare numbers side by side read as one figure and could not be told
  // apart at a glance.
  // One cell, drawn for whichever measure is selected. All of them share
  // the same shape - a headline figure with the step's own lead count
  // under it - so switching measure does not reflow the table.
  // Every cell is the same three lines, each one labelled, because three
  // bare numbers stacked up cannot be told apart without the note:
  //   the share  -  what it is a share OF  -  the running total to here.
  const MEAS_WORD = { q: 'qualified', nq: 'not qualified',
                      junk: 'junk', fun: 'still open' };
  const stepCell = (v, m, cum, tot, el, leads, eq) => {
    if (!v.length)
      return '<td class="num step"><span class="dim">—</span>' +
        '<span class="cnt">no leads</span></td>';
    if (t9st.measure === 'wait')
      return '<td class="num step"><span class="med">' + human(median(v)) +
        '</span><span class="cnt">median wait · ' + num(v.length) +
        ' leads</span><span class="cum">' + rate(v.length, leads) +
        '% of all leads</span>' + cum + '</td>';
    const got = st => m.get(st) || 0;
    if (t9st.measure === 'settle') {
      // How long the whole sequence took for this cohort, creation to the
      // touch it settled at. Rising across the row is the finding: a lead
      // that needs more attempts also takes longer to resolve.
      if (!el.length) return '<td class="num step"><span class="dim">—</span>' +
        '<span class="cnt">no leads</span></td>';
      return '<td class="num step"><span class="med">' + human(median(el)) +
        '</span><span class="cnt">' + num(el.length) + ' leads</span>' +
        '<span class="cum">' + rate(el.length, leads) + '% of all leads</span>' +
        cum + '</td>';
    }
    const st = t9st.measure === 'q' ? ST_Q
      : t9st.measure === 'nq' ? ST_L : ST_J;
    // The denominator is every lead in the row that ended with this
    // outcome, not the leads that stopped at this attempt. So a column
    // answers "what share of our qualifications happened here", the row
    // adds to 100%, and the bracket carries the running total.
    // Share of ALL the row's leads (the Leads column), so the columns add
    // up to the overall % shown under the Leads total.
    const n = got(st);
    // Qualification carries the timing with it: the share answers whether
    // this attempt converts, the median answers what it cost in wall-clock
    // time to get there. Asking those separately meant switching measures
    // and re-reading the same share twice, so they sit in one cell.
    const ttq = (t9st.measure === 'q' && eq && eq.length)
      ? '<span class="cnt">' + human(median(eq)) + ' to qualify</span>' : '';
    return '<td class="num step"><span class="med">' + rate(n, leads) +
      '<i class="pct">%</i></span>' +
      '<span class="cnt">' + num(n) + ' of ' + num(leads) + ' leads ' +
      MEAS_WORD[t9st.measure] + '</span>' + ttq + cum + '</td>';
  };
  // Running totals across the row: leads settled by this attempt, and how
  // many of them carry the selected outcome.
  // The row's own total for the selected outcome is the denominator for
  // every column, so the columns answer "where did our qualifications
  // happen" and add to 100% across the row.
  const cells = a => {
    const want = t9st.measure === 'q' ? [ST_Q]
      : t9st.measure === 'nq' ? [ST_L]
      : t9st.measure === 'junk' ? [ST_J] : null;
    // One column per attempt, or per time band when the axis is Time.
    // Both are exclusive buckets over the same leads, so the folding,
    // the running totals and the cells are identical either way and
    // only the source array changes.
    const src = t9st.axis === 'time'
      ? { g: a.tb.map(t => t.g), o: a.tb.map(t => t.o),
          e: a.tb.map(t => t.e), eq: a.tb.map(t => t.eq), n: FRT_BANDS.length }
      : { g: a.g, o: a.o, e: a.e, eq: a.eq, n: TP.max };
    // Folded, the last column holds every bucket from `shown` on, so no
    // lead is lost and the columns still add to the row total.
    const parts = [];
    for (let i = 0; i < shown; i++)
      parts.push({ v: src.g[i], m: src.o[i], el: src.e[i], eq: src.eq[i] });
    if (fold) {
      const v = [], el = [], eq = [];
      const m = new Map();
      for (let i = shown; i < src.n; i++) {
        src.g[i].forEach(x => v.push(x));
        src.e[i].forEach(x => el.push(x));
        src.eq[i].forEach(x => eq.push(x));
        src.o[i].forEach((n, st) => m.set(st, (m.get(st) || 0) + n));
      }
      parts.push({ v, m, el, eq });
    }
    // Total across every column, including any the fold hides.
    let tot = 0;
    if (want) for (const { m } of parts)
      tot += want.reduce((t, st) => t + (m.get(st) || 0), 0);
    // Leads column: the row's total, then how many of them ended with the
    // selected outcome and what share of the leads that is. Time measures
    // have no outcome of their own, so they show qualified.
    const lw = want || [ST_Q];
    // Counted off a.tot - every lead in the row - not off `parts`, which
    // holds only the journey-filtered attempts. Otherwise picking a
    // Journey moved this figure and the Leads column stopped agreeing
    // with the book.
    let lOut = lw.reduce((t, st) => t + (a.tot.get(st) || 0), 0);
    const lWord = MEAS_WORD[want ? t9st.measure : 'q'];
    let run = 0;
    // How many leads were still in play at the start of each column.
    // A lead whose calling stopped at attempt 2 was never AT attempt 3,
    // so it must leave the denominator - otherwise the running share
    // reads as "x% qualified by attempt N", which the data cannot say.
    let left = a.n;
    const reach = parts.map(({ v }) => { const r = left; left -= v.length; return r; });
    return '<td class="num"><b class="cn">' + num(a.n) + '</b>' +
      '<span class="cnt">' + num(lOut) + ' ' + lWord + '</span>' +
      '<span class="cum">' + rate(lOut, a.n) + '% of leads</span></td>' +
      parts.map(({ v, m, el, eq }, i) => {
        let cum = '';
        if (want && tot) {
          const got = want.reduce((t, st) => t + (m.get(st) || 0), 0);
          run += got;
          // Two different questions, so both are shown.
          //   conditional - of the leads still being called at this
          //     attempt, the share that ended here. Answers "is another
          //     call worth making".
          //   cumulative  - of every lead in the row with this outcome,
          //     the share reached by here. Phrased "by here" to match
          //     the callback table; the two sat side by side saying the
          //     same thing in different words. Answers "where do our
          //     qualifications actually come from". Its denominator is
          //     the row's outcome total, NOT the row's lead count: the
          //     latter reads as "x% of leads qualified by attempt N",
          //     which these cohorts cannot support.
          cum = '<span class="cum">' + num(run) + ' · ' + rate(run, a.n) +
                  '% by here</span>';
        } else if (!want) {
          run += v.length;
          // Time measures have no outcome, so the cumulative is over
          // leads settled - every lead settles somewhere, so this one
          // may divide by the row total honestly.
          cum = '<span class="cum">' + num(run) + ' · ' + rate(run, a.n) +
                  '% by here</span>';
        }
        return stepCell(v, m, cum, tot, el, a.n, eq);
      }).join('');
  };

  const NC = 2 + shown + (fold ? 1 : 0);
  let html = '<tr class="gs"><td class="c0">Grand Summary:</td>' +
    cells(grand) + '</tr>';
  for (const k of keys) {
    html += '<tr class="mon"><td class="c0">' + esc(pLabelG(t9st.gran, k)) +
      '</td>' + cells(byP.get(k)) + '</tr>';
  }
  html += moreRow(NC, keys.length, keysAll.length, 't9all', t9st.gran);
  document.getElementById('t9_body').innerHTML = rs.length ? html :
    '<tr><td colspan="' + NC + '" class="empty">No leads match these filters.</td></tr>';

  const unit = { week: 'weeks', month: 'months', quarter: 'quarters',
                 year: 'years' }[t9st.gran];
  const moveLbl = '';
  const workLbl = tpWork ? ssLabel(SS.t9work) : '';
  const measLbl = (TP_MEASURES.find(x => x[0] === t9st.measure) || [])[1];
  document.getElementById('t9_note').textContent =
    measLbl + ' · ' + num(grand.n) + ' leads with at least one touchpoint' +
    (moveLbl ? ' \u00b7 ' + moveLbl + ' moves' : '') +
    (workLbl ? ' \u00b7 ' + workLbl : '') +
    (t9st.span === 'ytd' ? ' \u00b7 to day ' + (TODAY[t9st.gran] || '?') +
      ' of each ' + t9st.gran : '') +
    ' · ' + num(TP.untouched) + ' with no call record · ' +
    keys.length + ' ' + unit;
}

window.__tpReady = true;
renderTP();

// Derived, not asserted: every figure quoted here is measured off the same
// Derived, not asserted: every figure quoted here is measured off the same
// rows the table draws, so none of it drifts when the data refreshes.
document.getElementById('t9_about').innerHTML = (() => {
  const rs = TP.rows;
  const med = a => human(median(a));
  const firstH = rs.filter(r => tpCh(r, 0) === TP_AGENT).map(r => tpAt(r, 0));
  const firstA = rs.filter(r => tpCh(r, 0) === TP_AI).map(r => tpAt(r, 0));
  // how often a step changes channel, across every step after the first
  let cross = 0, total = 0;
  for (let i = 1; i < TP.max; i++) {
    for (const r of rs) {
      if (tpLen(r) < i + 1) continue;
      total++;
      if (tpCh(r, i - 1) !== tpCh(r, i)) cross++;
    }
  }
  // how many leads survive to each step, for the drop-off sentence
  const reach = [];
  for (let i = 0; i < TP.max; i++) reach.push(rs.filter(r => tpLen(r) >= i + 1).length);

  return '<b>Criteria:</b> the <b>' + num(rs.length) + '</b> leads created ' +
    'June\u2013October 2026 that got <b>at least one call</b>. The other <b>' +
    num(TP.untouched) + '</b> have no call on record in either system and are ' +
    'not in this table \u2014 which is not the same as never contacted, since ' +
    'email and WhatsApp leave no call record.' +
    '<br><br>' +
    '<b>Reading it.</b> Rows are AM date, as on every table above. Each ' +
    'column is one step of the journey. What the figure means depends on ' +
    'the <b>Measure</b> control \u2014 see below. The count under each ' +
    'figure is always how many leads reached that step.' +
    '<br><br>' +
    '<b>Agent means a person was on the call either way round</b> \u2014 we ' +
    'dialled out, or the customer rang in. <b>AI</b> is Origa. An inbound ' +
    'call counts as a touchpoint here, unlike in Handled Time above, where ' +
    'it is excluded because a customer ringing us is not <i>us responding</i>.' +
    '<br><br>' +
    '<b>Each column is a cohort, not a stage.</b> A lead sits in the ' +
    'column for the attempt its calling <b>stopped</b> at, and in no ' +
    'other — so every lead is counted once and the columns add up ' +
    'to the row total. A lead reached on the second attempt is in ' +
    'Attempt 2 and nowhere else.' +
    '<br><br>' +
    '<b>What a Journey value covers.</b> Journey labels a lead by ' +
    'its <b>last two</b> touches. A lead called once counts as its own ' +
    'channel\u2019s pair \u2014 one AI call is <b>AI \u2192 AI</b> \u2014 so ' +
    'single-call leads fill the 1st-attempt column rather than sitting ' +
    'under labels of their own. <b>Agent \u2192 AI</b> and <b>AI \u2192 ' +
    'Agent</b> therefore describe leads with two calls or more, where ' +
    'the work changed hands.' +
    '<br><br>' +
    'The bracket under each figure is <b>how many leads were still ' +
    'being called at that attempt</b>, and the share of those that ' +
    'ended there. It is deliberately not a running total: a lead that ' +
    'qualifies is not dialled again, so a cumulative share reads as ' +
    '“x% qualified by attempt N” — which these cohorts cannot ' +
    'support, because every qualified lead leaves the queue and can ' +
    'only ever appear in an early column.' +
    '<br><br>' +
    '<b>A touchpoint is a call attempt, not a conversation.</b> The ' +
    'whole sequence usually runs inside a day — among leads with ' +
    'four or more touches the median gap from creation to the last one ' +
    'is about 1 day. So the later columns are not leads worked for ' +
    'weeks; they are leads that took more dialling to reach.' +
    '<br><br>' +
    '<b>Settled at</b> is measured from when calling stopped, which is ' +
    'a proxy for when the outcome was decided — the status change ' +
    'itself is not timestamped in this data. For the last column, read ' +
    'it as that attempt <i>or later</i>.' +
    '<br><br>' +
    '<b>Reading it.</b> Qualification falling across the row is the ' +
    'real signal: leads that take more attempts to reach convert less, ' +
    'and Not Qualified climbs sharply in the final column. That is an ' +
    'argument about where to cap attempts. It is a finding about ' +
    '<b>reachability</b>, not proof that calling again makes a lead ' +
    'worse — the cohorts differ.' +
    '<br><br>' +
    '<b>Median wait</b> is the wait for the attempt the lead settled at.' +
    '<br><br>' +
    '<b>Touchpoint move</b> filters <b>each column on its own</b>. A move ' +
    'is the pair of channels either side of the wait: the touch before it, ' +
    'then the touch the wait ends at. Picking <b>Agent \u2192 AI</b> shows ' +
    'each column only where an agent made the earlier touch and the AI the ' +
    'later one \u2014 so the columns are read down, not as one journey ' +
    'across a row, and the same lead can appear in one column and not the ' +
    'next.' +
    '<br><br>' +
    'Step 1 is the exception, because it runs from lead creation and has ' +
    'no touch before it. The <b>same-channel moves still read plainly</b> ' +
    'there \u2014 Agent \u2192 Agent means \u201cagent throughout\u201d \u2014 ' +
    'so step 1 shows that channel\u2019s first touch. A <b>handover</b> ' +
    'cannot describe a first touch at all, so Agent \u2192 AI and ' +
    'AI \u2192 Agent leave that column empty rather than filling it with a ' +
    'half-match.' +
    '<br><br>' +
    '<b>Two things the numbers say.</b> An agent reaches a lead in <b>' +
    med(firstH) + '</b> against the AI\u2019s <b>' + med(firstA) + '</b> \u2014 ' +
    'the widest gap on this page. And <b>a lead rarely changes hands</b>: ' +
    'only <b>' + (100 * cross / (total || 1)).toFixed(1) + '%</b> of later ' +
    'steps switch channel, so one that starts with the AI stays with it, ' +
    'and the same for an agent.' +
    '<br><br>' +
    '<b>Medians, not averages</b>, each over only the leads that actually ' +
    'took that step: <b>' + reach.map(num).join('</b>, then <b>') + '</b> ' +
    'across the ' + TP.max + ' columns. A later column is therefore a ' +
    'median over a smaller, more persistent group, not over everyone.';
})();

// ── Tabs ───────────────────────────────────────────────────────────────
// Outbound is the work we initiate; Inbound is what arrives from calls.
// Both panels are in the DOM from the start and every table renders at
// load, so switching is a class change - no re-render, no stale layout.
document.querySelector('.tabs').addEventListener('click', e => {
  const b = e.target.closest('.tab');
  if (!b || b.classList.contains('on')) return;
  document.querySelectorAll('.tab').forEach(x =>
    x.classList.toggle('on', x === b));
  document.querySelectorAll('.tabpanel').forEach(p =>
    p.classList.toggle('on', p.id === 'tab-' + b.dataset.tab));
  buildRail();
  window.scrollTo({ top: 0 });
});

// ── Section rail ───────────────────────────────────────────────────
// Thirteen tables across four tabs is more than a page can be scrolled
// through comfortably. The rail is built from the DOM rather than from
// a hand-kept list, so adding or reordering a table needs no change
// here, and it is rebuilt on every tab switch because each tab has its
// own set.
function railTargets() {
  const panel = document.querySelector('.tabpanel.on');
  if (!panel) return [];
  return [...panel.querySelectorAll('.pcard')].map(card => {
    const lbl = card.querySelector('.phdr .lbl');
    return lbl ? { el: card, name: lbl.textContent.trim() } : null;
  }).filter(Boolean);
}

let RAIL = [];

// Anchor the rail's top to the sticky bar rather than a hardcoded
// offset, so it begins level with the content it indexes instead of
// floating at an arbitrary height in the margin.
function placeRail() {
  const bar = document.querySelector('.tabs');
  if (!bar) return;
  const top = Math.max(bar.getBoundingClientRect().bottom + 14, 90);
  document.documentElement.style.setProperty('--rail-top', top + 'px');
}

function buildRail() {
  RAIL = railTargets();
  document.getElementById('rail').innerHTML = RAIL.map((t, i) =>
    '<a data-rail="' + i + '" title="' + esc(t.name) + '">' +
    '<i class="dot"></i><span class="nm">' + esc(t.name) + '</span></a>'
  ).join('');
  markRail();
}

// Which table is being read: the last one whose top has passed under the
// sticky header. Measured against the header's real height rather than a
// guess, so it stays right if the bar changes.
function markRail() {
  if (!RAIL.length) return;
  const bar = document.querySelector('.tabs');
  const top = bar ? bar.getBoundingClientRect().bottom : 100;
  let active = 0;
  RAIL.forEach((t, i) => {
    if (t.el.getBoundingClientRect().top <= top + 12) active = i;
  });
  // At the very bottom the last tables can never reach the top of the
  // window, so scroll position alone would leave the final dots
  // unreachable. Within a few pixels of the end, mark the last one.
  if (window.innerHeight + window.scrollY >=
      document.documentElement.scrollHeight - 4) active = RAIL.length - 1;
  document.querySelectorAll('#rail a').forEach((a, i) =>
    a.classList.toggle('on', i === active));
}

document.getElementById('rail').addEventListener('click', e => {
  const a = e.target.closest('[data-rail]');
  if (!a) return;
  const t = RAIL[+a.dataset.rail];
  if (!t) return;
  // Land the card's header just below the sticky bars, not under them.
  const bar = document.querySelector('.tabs').getBoundingClientRect().bottom;
  const y = window.scrollY + t.el.getBoundingClientRect().top - bar - 10;
  window.scrollTo({ top: Math.max(y, 0), behavior: 'smooth' });
  // Mark it straight away rather than waiting for the smooth scroll to
  // settle: the click should feel answered, and a table at the foot of
  // the page may never reach the top for the scroll handler to notice.
  document.querySelectorAll('#rail a').forEach(x => x.classList.remove('on'));
  a.classList.add('on');
});

addEventListener('scroll', () => { markRail(); placeRail(); }, { passive: true });
addEventListener('resize', () => { markRail(); placeRail(); }, { passive: true });
placeRail();
buildRail();

// ── table 10: Inbound Call Volume ───────────────────────────────────────
// Every inbound call by period, split the way SmartFlo splits it. Distinct
// from the Calls Leads Report beside it: that counts LEADS created from
// inbound calls (6,025), this counts the CALLS themselves (33,189). One
// lead can take several calls, and most calls create no lead at all.
const IB = D.ib;

// One AM Date for the whole Inbound tab. The cards are the headline for
// the tables beneath them, so a month picked here moves both together -
// a card reading the full period above a table reading one month would
// be two different reports stacked on one page.
const IB_MONTHS = [...new Set(IB.days.map(d => d.slice(0, 7)))].sort().reverse();
// Held as a set of INDEXES into IB_MONTHS, like every other filter on
// the page; ibKeep maps back to the month string.
const ibst = { mon: new Set(), dow: new Set() };
// Weekday names in the order a week reads, not the order Date gives.
const IB_DOW = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday',
                'Saturday', 'Sunday'];
// getDay() is 0=Sunday; this maps it onto the list above.
const dowIdx = day => (new Date(day + 'T00:00:00').getDay() + 6) % 7;
// A table's OWN weekday pick, applied on top of the tab's. The tab-wide
// filter sets the slice every table shares; this narrows one table inside
// it, so "all days in the cards, Mondays in this table" is expressible.
const dowKeep = (st, day) => !st.dow.size || st.dow.has(dowIdx(day));
// A table's OWN AM Date pick, on top of the tab's.
const monKeep = (st, day) => !(st.mon instanceof Set) || !st.mon.size ||
  st.mon.has(IB_MONTHS.indexOf(day.slice(0, 7)));
const monMarkup = (id, st) =>
  ssMarkup(id + 'mon', 'AM Date', 'All months', IB_MONTHS.map(mLabel), st, 'mon',
    'This table only. The AM Date picker at the top of the tab applies ' +
    'to every table; this one narrows further inside it.');

// ── Segment: which DID the call came in on ─────────────────────────────
//
// Every inbound number routes to the same desk, so the DID is the only
// record of WHERE the caller found us. The seven landing-page numbers
// went live together, so this filter reads as a split of new traffic
// rather than a history: before they existed every call arrived on the
// main website number, which is why that number still carries ~72% of
// the calls and stays in the list rather than being folded into Other.
//
// 'Other' is the 35-odd DIDs that are not part of the register - older
// campaign numbers, direct lines. It is kept visible so the segments on
// screen always sum to the total the table above reports; a filter whose
// parts do not add up to the whole is a filter people stop trusting.
// The inbound calendar's own span. The KRA tab's DAY_MIN/DAY_MAX come
// from the lead dimension, which starts elsewhere; pinning the inbound
// date inputs to the days these tables actually hold stops a reader
// picking a date that can only ever return nothing.
const IB_SORTED = [...IB.days].sort();
const IB_DAY_MIN = IB_SORTED[0] || '';
const IB_DAY_MAX = IB_SORTED[IB_SORTED.length - 1] || '';

const IB_SEGS = IB.segs || [];
// Held as indexes into IB_SEGS, matching segIdx in the rows exactly, so
// the test is a set lookup with no string compare per row.
const segKeep = (st, si) => !(st.seg instanceof Set) || !st.seg.size ||
  st.seg.has(si);
const segMarkup = (id, st) =>
  ssMarkup(id + 'seg', 'Segment', 'All segments', IB_SEGS, st, 'seg',
    'Which number the call came in on. The landing-page DIDs went live ' +
    'together, so earlier calls all sit under the main website number. ' +
    'Other is every DID outside the register.');
// The control each inbound table carries, written once.
const dowMarkup = (id, st) =>
  ssMarkup(id + 'dow', 'Weekday', 'All days', IB_DOW, st, 'dow',
    'This table only. The Weekday picker at the top of the tab applies ' +
    'to every table; this one narrows further inside it.');
const ibKeep = day => {
  // The custom range, tested first because it is the cheapest test and
  // the most selective. The Inbound tab carries a real 199-day calendar
  // (IB.days / CB.days / LD.days), so unlike the month-keyed aggregates
  // on the KRA tab these rows CAN answer a day range honestly.
  //
  // Every inbound table and card funnels through ibKeep, so putting the
  // test here covers the lot - the volume tables, the callback ladder,
  // the funnel, the answer-rate heatmap and the AI cards alike - instead
  // of ten separate filters that could drift apart.
  // The tab-wide range, which the strip at the top of the tab owns. A
  // table's OWN range is applied in its render, on top of this one.
  if (!rngKeep('ib', day)) return false;
  const m = ibst.mon, w = ibst.dow;
  if (m.size) {
    const ym = day.slice(0, 7);
    let hit = false;
    for (const i of m) if (IB_MONTHS[i] === ym) { hit = true; break; }
    if (!hit) return false;
  }
  if (w.size && !w.has(dowIdx(day))) return false;
  return true;
};

// ── Period picker: grain + WHICH period ────────────────────────────────
//
// The View-by segment said what size a period was - Day, Week, Month -
// but never WHICH one, so every table could only ever show all of them
// stacked and the reader did the picking by eye. This adds the second
// half: pick Weekly and you choose Week 50, and the table answers for
// that week alone.
//
// One instance per table, deliberately. The inbound tables ask different
// questions - volume, the callback ladder, dispositions, the heatmap -
// and pinning them to one shared week would stop you reading last week's
// ladder against this week's volume, which is a comparison people
// actually make. The tab-wide AM Date / Weekday strip above still
// narrows all of them together.
//
// The options are built from the days the data actually holds, not from
// a calendar: a week with no rows is never offered, so picking from this
// list cannot land on an empty table.
const PD_GRAINS = [['day', 'Daily'], ['week', 'Weekly'],
                   ['month', 'Monthly'], ['all', 'All']];

// Every period of a grain that the supplied days cover, newest first -
// newest because the question is nearly always about the recent end.
function pdOptions(days, g) {
  if (g === 'all') return [];
  const seen = new Set();
  for (const d of days) {
    seen.add(g === 'day' ? d : g === 'week' ? isoWeekOf(d) : d.slice(0, 7));
  }
  return [...seen].sort().reverse();
}
const pdLabelOf = (g, k) => g === 'day' ? dLabel(k)
  : g === 'week' ? pWeek(k) : mLabel(k);

// A picker's state. `g` is the grain and `at` the chosen period key;
// 'all' ignores `at` entirely. Opens on All so a table still shows its
// whole history until someone narrows it - changing what every inbound
// table shows on load would be a bigger change than the one asked for.
const pdInit = () => ({ g: 'all', at: '' });

// True when this picker is narrowing - the test every render guards with.
const pdOn = st => st.g !== 'all' && !!st.at;
// Does one day belong to the chosen period?
const pdKeep = (st, day) => !pdOn(st) ||
  (st.g === 'day' ? day === st.at
   : st.g === 'week' ? isoWeekOf(day) === st.at
   : day.slice(0, 7) === st.at);

// The control. Grain pills, then a dropdown of the real periods - which
// is hidden on All, because "all of them" has nothing to choose between.
function pdMarkup(id, st, days) {
  const opts = pdOptions(days, st.g);
  const seg = '<div class="seg" data-pdg="' + id + '">' +
    PD_GRAINS.map(([g, lab]) => '<button class="sg' +
      (st.g === g ? ' on' : '') + '" data-g="' + g + '">' + lab +
      '</button>').join('') + '</div>';
  const sel = st.g === 'all' ? '' :
    '<span class="pd-sel"><svg class="pd-cal" viewBox="0 0 16 16" ' +
    'aria-hidden="true"><rect x="1.5" y="3" width="13" height="11" rx="2" ' +
    'fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M1.5 ' +
    '6.5h13M5 1.5v3M11 1.5v3" stroke="currentColor" stroke-width="1.4" ' +
    'stroke-linecap="round"/></svg>' +
    '<select class="pd-in" data-pdat="' + id + '">' +
    opts.map(k => '<option value="' + esc(k) + '"' +
      (k === st.at ? ' selected' : '') + '>' + esc(pdLabelOf(st.g, k)) +
      '</option>').join('') + '</select></span>';
  return '<div class="fg pd" style="flex:0 0 auto" id="' + id + '_pd">' +
    '<span class="fl">View by</span>' + seg + sel + '</div>';
}

// Wires one picker. Re-renders itself in place, so switching grain
// swaps the dropdown's contents without touching the rest of the strip.
function pdBind(id, st, days, onChange) {
  const host = document.getElementById(id + '_pd');
  if (!host) return;
  const redraw = () => {
    host.outerHTML = pdMarkup(id, st, days);
    pdBind(id, st, days, onChange);
  };
  host.addEventListener('click', e => {
    const b = e.target.closest('[data-g]');
    if (!b || b.dataset.g === st.g) return;
    e.stopPropagation();
    st.g = b.dataset.g;
    // Landing on a grain needs a period to land ON. The newest one the
    // data holds is the right default: it is the week or month people
    // mean when they say "this one", and it is never empty because the
    // options come from the rows themselves.
    const opts = pdOptions(days, st.g);
    st.at = opts.length ? opts[0] : '';
    redraw(); onChange();
  });
  host.addEventListener('change', e => {
    const s = e.target.closest('[data-pdat]');
    if (!s) return;
    st.at = s.value;
    onChange();
  });
}

document.getElementById('ib_filters').innerHTML =
  ssMarkup('ibmon', 'AM Date', 'All months',
           IB_MONTHS.map(mLabel), ibst, 'mon') +
  ssMarkup('ibdow', 'Weekday', 'All days', IB_DOW, ibst, 'dow',
    'Compares like days against each other — every Monday in the period against every Tuesday. Applies to the cards and every table below.') +
  rangeMarkup('ib') +
  '<span class="ib-note">applies to the cards and every table below</span>';

// Both tab-wide filters drive the same redraw: the cards are the headline
// for the tables under them, so they must never read a different slice.
const ibRedraw = () => {
  renderICards();
  t10st.lim = limFor(t10st.gran); renderIB();
  t11st.lim = limFor(t11st.gran); renderCB();
  t12st.lim = limFor(t12st.gran); renderLD();
  renderHM(); renderHB(); renderFN(); renderAICards();
};
ssBind('ibmon', ibRedraw);
ssBind('ibdow', ibRedraw);
// The range drives the same redraw the month and weekday pickers do. This
// tab builds its strip by hand rather than through bindViewBy, so it
// registers here instead of being picked up there.
(rangeRedraws.ib || (rangeRedraws.ib = [])).push(ibRedraw);

const ibDate = i => IB.days[i];
const t10st = { gran: 'month', lim: limFor('month'), span: 'full', dow: new Set(),
                seg: new Set() };
// This table's own period picker - see pdInit. Independent of the
// other inbound tables, so volume can sit on one week while the
// ladder below sits on another.
const t10pd = pdInit();

// Day is the natural grain here, so it is offered alongside the usual
// roll-ups rather than the week/month/quarter/year set the lead tables use.
document.getElementById('t10_filters').innerHTML =
  '<div class="fg" style="flex:0 0 auto"><span class="fl">View by</span>' +
  '<div class="seg" data-t10gran="1">' +
    '<button class="sg" data-g="day">Day</button>' +
    '<button class="sg" data-g="week">Week</button>' +
    '<button class="sg on" data-g="month">Month</button>' +
    '<button class="sg" data-g="quarter">Quarter</button>' +
  '</div></div>' +
  '<div class="fg" style="flex:0 0 auto"><span class="fl">Period</span>' +
  '<div class="seg" data-t10span="1">' +
    '<button class="sg on" data-s="full">Full period</button>' +
    '<button class="sg" data-s="ytd" title="Cuts every period at the point ' +
      'this one has reached (today is ' + (TODAY.label || '') + ').">Till date</button>' +
  '</div></div>' +
  pdMarkup('t10pd', t10pd, IB.days) +
  monMarkup('t10', t10st) +
  dowMarkup('t10', t10st) +
  segMarkup('t10', t10st) +
  rangeMarkup('t10', IB_DAY_MIN, IB_DAY_MAX);
pdBind('t10pd', t10pd, IB.days,
       () => { t10st.lim = limFor(t10st.gran); renderIB(); });

// This table's own weekday picker; the tab's applies to every table.
ssBind('t10dow', () => { t10st.lim = limFor(t10st.gran); renderIB(); });
// This table's own range, independent of the tab-wide one above.
(rangeRedraws.t10 || (rangeRedraws.t10 = [])).push(() => { t10st.lim = limFor(t10st.gran); renderIB(); });
ssBind('t10seg', () => { t10st.lim = limFor(t10st.gran); renderIB(); });
ssBind('t10mon', () => { t10st.lim = limFor(t10st.gran); renderIB(); });

// A table collapses to one range row when EITHER the tab-wide range or
// its own range is set. The label names the narrower of the two, since
// that is the window the single row actually covers.
const ibRngOn = id => rngOn('ib') || rngOn(id);
const ibRngLabel = id => rngOn(id) ? rngLabel(id) : rngLabel('ib');

// Range-aware, like pKeyG on the KRA tab: a custom range is ONE period,
// so the table shows a single row for it rather than re-splitting the
// span into the months or weeks it happens to cover.
const ibKey = i => {
  if (ibRngOn('t10')) return RNG_KEY;
  const d = ibDate(i);
  if (t10st.gran === 'day') return d;
  if (t10st.gran === 'month') return d.slice(0, 7);
  if (t10st.gran === 'week') return isoWeekOf(d);
  return pKeyM('quarter', d.slice(0, 7));
};
const ibLabel = k => k === RNG_KEY ? ibRngLabel('t10')
  : t10st.gran === 'day' ? dLabel(k)
  : t10st.gran === 'week' ? pWeek(k)
  : t10st.gran === 'month' ? mLabel(k)
  : pLabelG('quarter', k);

function renderIB() {
  // Till date is suppressed while a range is set: it cuts every period
  // at the day-of-month today has reached, which is what makes two
  // months comparable - but inside an explicit range it would silently
  // drop days the reader asked for by name.
  // Also suppressed while a period is picked, for the same reason the
  // range suppresses it: inside a week or month the reader named,
  // cutting at today's day-of-month would drop days they asked for.
  const cut = t10st.span === 'ytd' && !ibRngOn('t10') && !pdOn(t10pd);
  const acc = new Map();
  for (const r of IB.rows) {
    const d10 = ibDate(r[0]);
    if (!ibKeep(d10)) continue;              // the tab's AM Date picker
    // This table's own period pick - the chosen day, week or month.
    if (!rngKeep('t10', d10)) continue;   // this table's own range
    if (!pdKeep(t10pd, d10)) continue;
    if (!segKeep(t10st, r[1])) continue;     // this table's segment
    if (!dowKeep(t10st, d10)) continue;      // this table's weekday

    if (!monKeep(t10st, d10)) continue;      // this table's AM Date
    if (cut) {
      const d = ibDate(r[0]);
      const c = TODAY[t10st.gran === 'day' ? 'month' : t10st.gran];
      const el = t10st.gran === 'week' ? (new Date(d + 'T00:00:00Z').getUTCDay() || 7)
        : +d.slice(8, 10);
      if (c !== undefined && el > c) continue;
    }
    const k = ibKey(r[0]);
    let a = acc.get(k);
    if (!a) { a = [0, 0, 0, 0]; acc.set(k, a); }
    // Buckets start at 2: the row carries dayIdx then segIdx before them.
    for (let i = 0; i < 4; i++) a[i] += r[2 + i];
  }
  const keysAll = [...acc.keys()].sort((a, b) => a < b ? 1 : -1);
  const keys = keysAll.slice(0, t10st.lim);
  const grand = [0, 0, 0, 0];
  for (const k of keys) {
    const a = acc.get(k);
    for (let i = 0; i < 4; i++) grand[i] += a[i];
  }

  const SHORT = ['Answered', 'Agent missed',
                 'Queue missed<span class="hsub">within hours</span>',
                 'After Hours Missed<span class="hsub">no one on</span>'];
  document.getElementById('t10_head').innerHTML =
    '<th class="c0">AM Date</th>' +
    '<th class="num">Calls<span class="hsub">inbound</span></th>' +
    SHORT.map(h => '<th class="num">' + h + '</th>').join('');

  // Answer rate is the number that matters, so Answered carries its share;
  // the three missed buckets carry theirs against the same total.
  const cells = a => {
    const tot = a[0] + a[1] + a[2] + a[3];
    return '<td class="num"><b class="cn">' + num(tot) + '</b></td>' +
      a.map(v => '<td class="num">' + num(v) +
        '<i class="pct"> ' + (tot ? rate(v, tot) : '0') + '%</i></td>').join('');
  };

  const NC = 2 + SHORT.length;
  let html = '<tr class="gs"><td class="c0">Grand Summary:</td>' +
    cells(grand) + '</tr>';
  keys.forEach((k, i) => {
    html += '<tr class="mon">' +
      '<td class="c0">' + esc(ibLabel(k)) + '</td>' + cells(acc.get(k)) + '</tr>';
  });
  html += moreRow(NC, keys.length, keysAll.length, 't10all', t10st.gran);
  document.getElementById('t10_body').innerHTML = html;

  const tot = grand[0] + grand[1] + grand[2] + grand[3];
  const unit = { day: 'days', week: 'weeks', month: 'months',
                 quarter: 'quarters' }[t10st.gran];
  document.getElementById('t10_note').textContent =
    num(tot) + ' inbound calls · ' + num(grand[0]) + ' answered · ' +
    (tot ? rate(grand[0], tot) : '0') + '% · ' + keys.length + ' ' + unit;
}

document.querySelector('[data-t10gran="1"]').addEventListener('click', e => {
  const b = e.target.closest('.sg');
  if (!b || b.dataset.g === t10st.gran) return;
  e.stopPropagation();
  t10st.gran = b.dataset.g; t10st.lim = limFor(t10st.gran);
  b.parentNode.querySelectorAll('.sg').forEach(x => x.classList.toggle('on', x === b));
  renderIB();
});
document.querySelector('[data-t10span="1"]').addEventListener('click', e => {
  const b = e.target.closest('.sg');
  if (!b || b.dataset.s === t10st.span) return;
  e.stopPropagation();
  t10st.span = b.dataset.s;
  b.parentNode.querySelectorAll('.sg').forEach(x => x.classList.toggle('on', x === b));
  renderIB();
});
document.getElementById('t10_body').addEventListener('click', e => {
  const a = e.target.closest('[data-t10all]');
  if (!a) return;
  t10st.lim = nextLim(t10st.lim, a.dataset.t10all, t10st.gran);
  renderIB();
});

document.getElementById('t10_about').innerHTML = (() => {
  const t = [0, 0, 0, 0];
  for (const r of IB.rows) for (let i = 0; i < 4; i++) t[i] += r[2 + i];
  const tot = t[0] + t[1] + t[2] + t[3];
  return '<b>What this counts.</b> Every <b>inbound call</b> in the window — ' +
    '<b>' + num(tot) + '</b> across ' + IB.days.length + ' days, straight ' +
    'from the SmartFlo records.' +
    '<br><br>' +
    '<b>Not the same as the Calls Leads Report</b> beside it. That counts ' +
    'the <b>leads created</b> from inbound calls; this counts the ' +
    '<b>calls</b>. One lead can take several calls, and most calls create ' +
    'no lead at all, which is why the two totals differ by a wide margin.' +
    '<br><br>' +
    '<b>The split</b> is SmartFlo\u2019s own: <b>Answered</b> ' + num(t[0]) +
    ' (' + rate(t[0], tot) + '%), <b>Agent missed</b> ' + num(t[1]) +
    ' — rang an agent who did not pick up, <b>Queue missed within hours</b> ' +
    num(t[2]) + ' — dropped in the queue during working hours, and ' +
    '<b>After Hours Missed</b> ' + num(t[3]) + ' — arrived when ' +
    'nobody was on. The last of these is a staffing question, not a ' +
    'performance one.';
})();

renderIB();

// ── table 11: Speed of First Callback ──────────────────────────────────
// A missed inbound call starts a clock; the first callback stops it. The
// buckets are the Inbound Call Flow dashboard's own, so the two pages
// cannot disagree about what "within the hour" means.
const CB = D.cb;
// One row per missed NUMBER, carrying both clocks and the attempt count:
//   [number, dayIdx, attempts, reached, waitSecs, missMin, [attemptMins],
//    reconnectSecs, reconnectAttempt, missedInWorkingHours]
// Declared here rather than down in the Inbound section because the
// Speed of First Callback table reads it too, and a const read above
// its declaration throws in its TDZ.
const WL = D.cb.work || [];
const t11pd = pdInit();
const t11st = { gran: 'month', lim: limFor('month'), span: 'full', work: '',
                dow: new Set(), every: false, meas: 'first' };
const MIN_ = 60, HR_ = 3600;
// Eight buckets, the same ladder the Inbound Call Flow dashboard's speed
// chart uses. Fine inside the first hour, where the difference between
// five minutes and an hour is the whole of the response question, then
// coarse beyond it. Never is this table's own: the chart counts only the
// numbers that were called back, this one has to account for the rest.
const CB_BUCKETS = [
  ['0–5m',   w => w >= 0 && w < 5 * MIN_],
  ['5–15m',  w => w >= 5 * MIN_ && w < 15 * MIN_],
  ['15–30m', w => w >= 15 * MIN_ && w < 30 * MIN_],
  ['30–60m', w => w >= 30 * MIN_ && w < HR_],
  ['1–4h',   w => w >= HR_ && w < 4 * HR_],
  ['4–24h',  w => w >= 4 * HR_ && w < 24 * HR_],
  ['1d +',     w => w >= 24 * HR_],
  ['Never',    w => w < 0],
];
// Six bands shown, the rest folded into a '+' column that opens on
// click - the same shape every other table uses. Declared after the list
// it measures: a const read earlier throws in its TDZ.
// 1-4h and 4-24h each earn a column: that is where the callbacks which
// miss the hour actually land, and folding them left the table saying
// only "inside the hour, or some time later". Six is the ceiling - at
// seven the cells are too narrow for the cumulative line to sit on two
// lines without the numbers breaking apart. The fold header labels
// itself from CB_BUCKETS[cShown], so it follows this number on its own.
const CB_COLS = 6;

// ── The three measures this table can read ─────────────────────────────
//
// 'first' is the original question: how long until somebody dialled the
// missed caller back. It stops at the first ATTEMPT, so a number dialled
// four minutes after the miss scores four minutes even if nobody ever
// actually spoke to them.
//
// 'reconnect' stops at the moment contact was re-established - our dial
// that connected, or the customer ringing back in and being answered.
// That is the gap the caller experiences, and it is the longer of the
// two by design: every reconnect is at or after its first attempt.
//
// 'attempt' asks the same question in tries rather than time: how many
// dials it took to get through. A number reached on the customer's own
// callback has no attempt count - nothing of ours connected - so it
// falls into Never alongside the genuinely unreached.
//
// All three are read off cb.work, which carries one row per missed
// number with both clocks on it, so switching measure never changes
// WHICH numbers are counted - only what is measured about them.
const CB_MEAS = [['first', 'First callback'], ['reconnect', 'Reconnect'],
                 ['attempt', 'Attempts to connect']];
// Attempt-wise bands. Small integers, so the ladder is 1, 2, 3 and then
// grouped - the difference between one dial and two is the interesting
// one, between eleven and twelve is not.
const CB_ATT_BUCKETS = [
  ['1 dial',   a => a === 1],
  ['2',        a => a === 2],
  ['3',        a => a === 3],
  ['4–5',    a => a >= 4 && a <= 5],
  ['6–10',   a => a >= 6 && a <= 10],
  ['11 +',     a => a > 10],
  ['Never',    a => a < 0],
];
// Which bucket list and value the current measure reads.
const cbBuckets = () => t11st.meas === 'attempt' ? CB_ATT_BUCKETS : CB_BUCKETS;
// The worklist row's columns: waitSecs, reconnectSecs, reconnectAttempt.
const WLWAIT = 4, WLRCW = 7, WLRCA = 8, WLWORK = 9;
const cbValOf = r => t11st.meas === 'first' ? r[WLWAIT]
  : t11st.meas === 'reconnect' ? r[WLRCW] : r[WLRCA];
// Two of the measures are durations in seconds; the third is a count of
// dials, which longDur would print as "3 seconds".
const cbIsDur = () => t11st.meas !== 'attempt';
const cbLongVal = v => cbIsDur() ? longDur(v)
  : (Math.round(v * 10) / 10) + (v === 1 ? ' dial' : ' dials');
const cbShortVal = v => cbIsDur() ? human(v)
  : (Math.round(v * 10) / 10) + ' dials';
// What the row count means, which changes with the measure: a number can
// be called back without ever being reconnected.
const cbReachedWord = () => t11st.meas === 'first' ? 'called back'
  : t11st.meas === 'reconnect' ? 'reconnected' : 'connected on a dial';
const cbKeyOf = i => {
  if (ibRngOn('t11')) return RNG_KEY;
  const d = CB.days[i];
  if (t11st.gran === 'day') return d;
  if (t11st.gran === 'month') return d.slice(0, 7);
  if (t11st.gran === 'week') return isoWeekOf(d);
  return pKeyM('quarter', d.slice(0, 7));
};
const cbLabelOf = k => k === RNG_KEY ? ibRngLabel('t11')
  : t11st.gran === 'day' ? dLabel(k)
  : t11st.gran === 'week' ? pWeek(k)
  : t11st.gran === 'month' ? mLabel(k) : pLabelG('quarter', k);

// Period / AM Date, the same pair the Outbound tables carry.
document.getElementById('t11_filters').innerHTML =
  '<div class="fg" style="flex:0 0 auto"><span class="fl">View by</span>' +
  '<div class="seg" data-t11gran="1">' +
    '<button class="sg" data-g="day">Day</button>' +
    '<button class="sg" data-g="week">Week</button>' +
    '<button class="sg on" data-g="month">Month</button>' +
    '<button class="sg" data-g="quarter">Quarter</button>' +
  '</div></div>' +
  '<div class="fg" style="flex:0 0 auto"><span class="fl">Period</span>' +
  '<div class="seg" data-t11span="1">' +
    '<button class="sg on" data-s="full">Full period</button>' +
    '<button class="sg" data-s="ytd" title="Cuts every period at the point ' +
      'this one has reached (today is ' + (TODAY.label || '') + ').">Till date</button>' +
  '</div></div>' +
  monMarkup('t11', t11st) +
  '<div class="fg" style="flex:0 0 auto"><span class="fl">Measure' +
    ' <span class="hint" title="First callback stops at the first dial ' +
    'we placed. Reconnect stops when contact was actually ' +
    're-established — our dial that connected, or the customer ' +
    'ringing back in and being answered — so it is the gap the ' +
    'caller experiences. Attempts to connect asks the same question in ' +
    'dials rather than time.">?</span></span>' +
  '<div class="seg" data-t11meas="1">' +
    CB_MEAS.map(([k, lab]) => '<button class="sg' +
      (t11st.meas === k ? ' on' : '') + '" data-m="' + k + '">' + lab +
      '</button>').join('') +
  '</div></div>' +
  '<div class="fg" style="flex:0 0 auto"><span class="fl">Missed during' +
    ' <span class="hint" title="Judged on when the MISS landed (' +
    esc(M.work || '') + '), not the callback — a call missed at 9pm ' +
    'cannot be returned inside working hours.">?</span></span>' +
  '<div class="seg" data-t11work="1">' +
    '<button class="sg on" data-w="">All</button>' +
    '<button class="sg" data-w="in">Working hours</button>' +
    '<button class="sg" data-w="out">Outside</button>' +
  '</div></div>' +
  pdMarkup('t11pd', t11pd, CB.days) +
  dowMarkup('t11', t11st) +
  rangeMarkup('t11', IB_DAY_MIN, IB_DAY_MAX);
pdBind('t11pd', t11pd, CB.days,
       () => { t11st.lim = limFor(t11st.gran); renderCB(); });

// This table's own weekday picker; the tab's applies to every table.
ssBind('t11dow', () => { t11st.lim = limFor(t11st.gran); renderCB(); });
// This table's own range, independent of the tab-wide one above.
(rangeRedraws.t11 || (rangeRedraws.t11 = [])).push(() => { t11st.lim = limFor(t11st.gran); renderCB(); });
ssBind('t11mon', () => { t11st.lim = limFor(t11st.gran); renderCB(); });

function renderCB() {
  // Till date cuts each period at the point this one has reached, judged
  // on the day the clock started.
  // Till date is suppressed while a range is set: it cuts every period
  // at the day-of-month today has reached, which is what makes two
  // months comparable - but inside an explicit range it would silently
  // drop days the reader asked for by name.
  // Also suppressed while a period is picked, for the same reason the
  // range suppresses it: inside a week or month the reader named,
  // cutting at today's day-of-month would drop days they asked for.
  const cut = t11st.span === 'ytd' && !ibRngOn('t11') && !pdOn(t11pd);
  const wantWork = t11st.work === 'in' ? 1 : t11st.work === 'out' ? 0 : -1;
  // Every measure reads cb.work, one row per missed number carrying both
  // clocks and the attempt count, so switching measure changes what is
  // measured and never which numbers are in the table.
  const BK = cbBuckets();
  const acc = new Map();
  for (const r of WL) {
    if (wantWork >= 0 && r[WLWORK] !== wantWork) continue;
    const d = CB.days[r[1]];
    if (!ibKeep(d)) continue;                // the tab's AM Date picker
    // This table's own period pick - the chosen day, week or month.
    if (!pdKeep(t11pd, d)) continue;
    if (!rngKeep('t11', d)) continue;   // this table's own range
    if (!dowKeep(t11st, d)) continue;        // this table's weekday

    if (!monKeep(t11st, d)) continue;      // this table's AM Date
    if (cut) {
      const c = TODAY[t11st.gran === 'day' ? 'month' : t11st.gran];
      const el = t11st.gran === 'week' ? (new Date(d + 'T00:00:00Z').getUTCDay() || 7)
        : t11st.gran === 'month' || t11st.gran === 'day' ? +d.slice(8, 10)
        : null;
      if (el !== null && c !== undefined && el > c) continue;
    }
    const k = cbKeyOf(r[1]);
    let a = acc.get(k);
    if (!a) { a = { n: 0, b: BK.map(() => 0), w: [] }; acc.set(k, a); }
    a.n++;
    const v = cbValOf(r);
    BK.forEach(([, f], i) => { if (f(v)) a.b[i]++; });
    // Negative means it never happened - never called back, never
    // reconnected, never connected on a dial of ours. Those belong in
    // the Never column, not in the median, which would otherwise read
    // an unreached number as instant.
    if (v >= 0) a.w.push(v);
  }
  const keysAll = [...acc.keys()].sort((a, b) => a < b ? 1 : -1);
  const keys = keysAll.slice(0, t11st.lim);
  const grand = { n: 0, b: BK.map(() => 0), w: [] };
  for (const k of keys) {
    const a = acc.get(k);
    grand.n += a.n;
    a.b.forEach((v, i) => { grand.b[i] += v; });
    grand.w = grand.w.concat(a.w);
  }

  // Shown bands, then the fold, then Never. Ten columns never fitted the
  // frame, so the middle bands collapse into one that opens on click -
  // the same control the Touchpoint table uses.
  const cShown = t11st.every ? BK.length
    : Math.min(CB_COLS, BK.length);
  const cFold = cShown < BK.length;
  const NC = 2 + cShown + (cFold ? 1 : 0);
  const t11tbl = document.getElementById('t11_table');
  t11tbl.style.minWidth = '';
  const cg = t11tbl.querySelector('colgroup');
  // The Missed column now carries "Median = 12.1 hours" rather than a
  // bare "12.1h", so it needs the width a sentence takes; 10% clipped it.
  // The bands give up the difference - they hold short figures and had
  // room to spare.
  if (cg) cg.innerHTML = '<col style="width:13%"><col style="width:14%">' +
    Array.from({ length: NC - 2 },
      () => '<col style="width:' + (73 / (NC - 2)).toFixed(2) + '%">').join('');

  document.getElementById('t11_head').innerHTML =
    '<th class="c0">AM Date</th>' +
    '<th class="num">Missed<span class="hsub">numbers</span></th>' +
    BK.slice(0, cShown).map(([l], i) =>
      '<th class="num' + (t11st.every && i >= CB_COLS ? ' kx' : '') + '"' +
      (t11st.every && i >= CB_COLS
        ? ' data-t11every="0" title="Click to fold back"' : '') +
      '>' + l + '<span class="hsub">' +
      (i ? '&nbsp;' : 'share (count)') + '</span></th>').join('') +
    (cFold ? '<th class="num kx" data-t11every="1" title="Click to show ' +
      'every band">' + BK[cShown][0] + '–' +
      BK[BK.length - 1][0] + ' <b class="kplus">+</b>' +
      '<span class="hsub">or never · click to open</span></th>' : '');

  // Each cell carries the running total to that point - "by here"
  // answers "how many had we called back within half an hour", which
  // reading one band at a time cannot. A cumulative is right HERE,
  // unlike in the Touchpoint table: these bands are wait times every
  // missed number passes through, not cohorts a lead leaves on
  // qualifying, so adding them up answers a real question.
  const pc = (v, n, run) => v
    ? '<span class="pc">' + rate(v, n) + '</span><i class="pct">%</i>' +
      ' <span class="kcnt">(' + num(v) + ')</span>' +
      // Non-breaking spaces bind "1,670 · 35.70%" into one unbreakable
      // run, so the only place the line may wrap is before "by here".
      // With six bands the cells are narrow enough that a plain space
      // let the count and its percentage land on separate lines.
      (run != null ? '<span class="cum">' + num(run) + ' · ' +
        rate(run, n) + '% by here</span>' : '')
    : '<span class="dim">—</span>';
  const cells = a => {
    const parts = a.b.slice(0, cShown);
    if (cFold) parts.push(a.b.slice(cShown).reduce((t, v) => t + v, 0));
    let run = 0;
    // Spelled out per row rather than once in the header: the header said
    // "median 15.6h" for the whole table, which read as if it applied to
    // every row. Each row carries its own, named, so there is nothing to
    // carry over from the column title. The unit is written in full -
    // "15.6 hours" not "15.6h" - because this is now a sentence, and a
    // non-breaking space keeps the number and its unit on one line.
    return '<td class="num"><b class="cn">' + num(a.n) + '</b>' +
      '<span class="kcnt">' + (a.w.length
        ? 'Median = ' + cbLongVal(median(a.w)) : 'Median = —') +
      '</span></td>' +
      parts.map((v, i) => {
        run += v;
        // Nothing to add on the first band: the running total and the
        // band are the same number there.
        return '<td class="num">' + pc(v, a.n, i ? run : null) + '</td>';
      }).join('');
  };
  let html = '<tr class="gs"><td class="c0">Grand Summary:</td>' +
    cells(grand) + '</tr>';
  keys.forEach((k, i) => {
    html += '<tr class="mon">' +
      '<td class="c0">' + esc(cbLabelOf(k)) + '</td>' + cells(acc.get(k)) + '</tr>';
  });
  html += moreRow(NC, keys.length, keysAll.length, 't11all', t11st.gran);
  document.getElementById('t11_body').innerHTML = keys.length ? html :
    '<tr><td colspan="' + NC + '" class="empty">No missed calls in this period.</td></tr>';

  const unit = { day: 'days', week: 'weeks', month: 'months',
                 quarter: 'quarters' }[t11st.gran];
  document.getElementById('t11_note').textContent =
    num(grand.n) + ' missed numbers · ' + num(grand.w.length) + ' ' +
    cbReachedWord() + ' · ' +
    (grand.w.length ? 'median ' + cbShortVal(median(grand.w)) : 'none') +
    ' · ' + keys.length + ' ' + unit;
}

// The fold column opens and closes, like the Touchpoint table's.
document.getElementById('t11_head').addEventListener('click', e => {
  const th = e.target.closest('[data-t11every]');
  if (!th) return;
  e.stopPropagation();
  t11st.every = th.dataset.t11every === '1';
  renderCB();
});
document.querySelector('[data-t11gran="1"]').addEventListener('click', e => {
  const b = e.target.closest('.sg');
  if (!b || b.dataset.g === t11st.gran) return;
  e.stopPropagation();
  t11st.gran = b.dataset.g; t11st.lim = limFor(t11st.gran);
  b.parentNode.querySelectorAll('.sg').forEach(x => x.classList.toggle('on', x === b));
  renderCB();
});
document.querySelector('[data-t11span="1"]').addEventListener('click', e => {
  const b = e.target.closest('.sg');
  if (!b || b.dataset.s === t11st.span) return;
  e.stopPropagation();
  t11st.span = b.dataset.s;
  b.parentNode.querySelectorAll('.sg').forEach(x => x.classList.toggle('on', x === b));
  renderCB();
});
document.querySelector('[data-t11meas="1"]').addEventListener('click', e => {
  const b = e.target.closest('.sg');
  if (!b || b.dataset.m === t11st.meas) return;
  e.stopPropagation();
  t11st.meas = b.dataset.m;
  b.parentNode.querySelectorAll('.sg').forEach(x => x.classList.toggle('on', x === b));
  // The fold is reset: the two bucket lists are different lengths, so a
  // table left open on band 7 would ask for a band the new list lacks.
  t11st.every = false;
  renderCB();
});

document.querySelector('[data-t11work="1"]').addEventListener('click', e => {
  const b = e.target.closest('.sg');
  if (!b || (b.dataset.w || '') === t11st.work) return;
  e.stopPropagation();
  t11st.work = b.dataset.w || '';
  b.parentNode.querySelectorAll('.sg').forEach(x => x.classList.toggle('on', x === b));
  renderCB();
});
document.getElementById('t11_body').addEventListener('click', e => {
  const a = e.target.closest('[data-t11all]');
  if (!a) return;
  t11st.lim = nextLim(t11st.lim, a.dataset.t11all, t11st.gran);
  renderCB();
});

document.getElementById('t11_about').innerHTML = (() => {
  const w = CB.rows.filter(r => r[1] >= 0).map(r => r[1]).sort((a, b) => a - b);
  const never = CB.rows.length - w.length;
  const within = w.filter(x => x < 3600).length;
  return '<b>What this counts.</b> Every phone number with a <b>missed ' +
    'inbound call</b> in the window — <b>' + num(CB.rows.length) + '</b> of ' +
    'them — and how long it waited for the <b>first callback</b> to that ' +
    'number. Dated by the first miss.' +
    '<br><br>' +
    '<b>Same definition as the Inbound Call Flow dashboard</b> uses on its ' +
    'Callbacks tab: first miss to first callback, keyed on the number, with ' +
    'the same buckets. The two pages cannot disagree about what ' +
    '\u201cwithin the hour\u201d means.' +
    '<br><br>' +
    '<b>The headline.</b> Only <b>' + num(within) + '</b> of ' +
    num(CB.rows.length) + ' (' + rate(within, CB.rows.length) + '%) get a ' +
    'callback inside an hour, and the median wait is <b>' +
    human(median(w)) + '</b>. <b>' + num(never) + '</b> were never called ' +
    'back at all — though that means no CALL record: email and WhatsApp ' +
    'leave no trace here.' +
    '<br><br>' +
    '<b>Median is over the numbers that were called back</b>, not all of ' +
    'them — a wait that never ended has no length, and scoring it as zero ' +
    'or infinity would both mislead. The Never column carries those.';
})();

renderCB();

// ── table 12: Inbound Leads ────────────────────────────────────────────
// The answered inbound calls carrying a sales product, split the way the
// Inbound Call Flow dashboard's "Leads Over Time" chart splits them: by
// product (AM / VO / OD) and by call disposition. Same definition, so the
// table and the chart cannot disagree.
const LD = D.ld;
const t12pd = pdInit();
const t12st = { gran: 'month', lim: limFor('month'), span: 'full', ct: '', prod: '', dow: new Set() };

document.getElementById('t12_filters').innerHTML =
  '<div class="fg" style="flex:0 0 auto"><span class="fl">View by</span>' +
  '<div class="seg" data-t12gran="1">' +
    '<button class="sg" data-g="day">Day</button>' +
    '<button class="sg" data-g="week">Week</button>' +
    '<button class="sg on" data-g="month">Month</button>' +
    '<button class="sg" data-g="quarter">Quarter</button>' +
  '</div></div>' +
  '<div class="fg" style="flex:0 0 auto"><span class="fl">Period</span>' +
  '<div class="seg" data-t12span="1">' +
    '<button class="sg on" data-s="full">Full period</button>' +
    '<button class="sg" data-s="ytd" title="Cuts every period at the point ' +
      'this one has reached (today is ' + (TODAY.label || '') + ').">Till date</button>' +
  '</div></div>' +
  monMarkup('t12', t12st) +
  ssMarkup('t12ct', 'Disposition', 'All dispositions', LD.cts, t12st, 'ct') +
  ssMarkup('t12prod', 'Product', 'All products', LD.prods, t12st, 'prod') +
  pdMarkup('t12pd', t12pd, LD.days) +
  dowMarkup('t12', t12st) +
  rangeMarkup('t12', IB_DAY_MIN, IB_DAY_MAX);
pdBind('t12pd', t12pd, LD.days,
       () => { t12st.lim = limFor(t12st.gran); renderLD(); });

// This table's own weekday picker; the tab's applies to every table.
ssBind('t12dow', () => { t12st.lim = limFor(t12st.gran); renderLD(); });
// This table's own range, independent of the tab-wide one above.
(rangeRedraws.t12 || (rangeRedraws.t12 = [])).push(() => { t12st.lim = limFor(t12st.gran); renderLD(); });
ssBind('t12mon', () => { t12st.lim = limFor(t12st.gran); renderLD(); });

const ldKey = i => {
  if (ibRngOn('t12')) return RNG_KEY;
  const d = LD.days[i];
  if (t12st.gran === 'day') return d;
  if (t12st.gran === 'month') return d.slice(0, 7);
  if (t12st.gran === 'week') return isoWeekOf(d);
  return pKeyM('quarter', d.slice(0, 7));
};
const ldLabel = k => k === RNG_KEY ? ibRngLabel('t12')
  : t12st.gran === 'day' ? dLabel(k)
  : t12st.gran === 'week' ? pWeek(k)
  : t12st.gran === 'month' ? mLabel(k)
  : pLabelG('quarter', k);

function renderLD() {
  // Till date is suppressed while a range is set: it cuts every period
  // at the day-of-month today has reached, which is what makes two
  // months comparable - but inside an explicit range it would silently
  // drop days the reader asked for by name.
  // Also suppressed while a period is picked, for the same reason the
  // range suppresses it: inside a week or month the reader named,
  // cutting at today's day-of-month would drop days they asked for.
  const cut = t12st.span === 'ytd' && !ibRngOn('t12') && !pdOn(t12pd);
  const ctSel = ssPick(t12st, 'ct');
  const prSel = ssPick(t12st, 'prod');
  // Columns follow the product filter: exactly ONE product selected and
  // the table becomes that product by disposition, the only useful
  // split left. With several picked, the product columns still mean
  // something, so they stay.
  const byDisp = prSel != null && prSel.size === 1;
  const cols = byDisp ? LD.cts : LD.prods;
  const acc = new Map();
  for (const r of LD.rows) {
    const d12 = LD.days[r[0]];
    if (!ibKeep(d12)) continue;              // the tab's AM Date picker
    // This table's own period pick - the chosen day, week or month.
    if (!pdKeep(t12pd, d12)) continue;
    if (!rngKeep('t12', d12)) continue;   // this table's own range
    if (!dowKeep(t12st, d12)) continue;      // this table's weekday

    if (!monKeep(t12st, d12)) continue;      // this table's AM Date
    if (ctSel && !ctSel.has(r[2])) continue;
    if (prSel && !prSel.has(r[1])) continue;
    if (cut) {
      const d = LD.days[r[0]];
      const c = TODAY[t12st.gran === 'day' ? 'month' : t12st.gran];
      const el = t12st.gran === 'week' ? (new Date(d + 'T00:00:00Z').getUTCDay() || 7)
        : +d.slice(8, 10);
      if (c !== undefined && el > c) continue;
    }
    const k = ldKey(r[0]);
    let a = acc.get(k);
    if (!a) { a = cols.map(() => 0); acc.set(k, a); }
    a[byDisp ? r[2] : r[1]] += r[3];
  }
  const keysAll = [...acc.keys()].sort((a, b) => a < b ? 1 : -1);
  const keys = keysAll.slice(0, t12st.lim);
  const grand = cols.map(() => 0);
  for (const k of keys) {
    const a = acc.get(k);
    for (let i = 0; i < cols.length; i++) grand[i] += a[i];
  }

  document.getElementById('t12_head').innerHTML =
    '<th class="c0">AM Date</th>' +
    '<th class="num">Leads<span class="hsub">answered calls</span></th>' +
    cols.map(c => '<th class="num">' + esc(c) +
      '<span class="hsub">of leads (count)</span></th>').join('');

  const cells = a => {
    const tot = a.reduce((x, y) => x + y, 0);
    return '<td class="num"><b class="cn">' + num(tot) + '</b></td>' +
      a.map(v => '<td class="num">' + num(v) +
        '<i class="pct"> ' + (tot ? rate(v, tot) : '0') + '%</i></td>').join('');
  };

  const NC = 2 + cols.length;
  let html = '<tr class="gs"><td class="c0">Grand Summary:</td>' +
    cells(grand) + '</tr>';
  keys.forEach((k, i) => {
    html += '<tr class="mon">' +
      '<td class="c0">' + esc(ldLabel(k)) + '</td>' + cells(acc.get(k)) + '</tr>';
  });
  html += moreRow(NC, keys.length, keysAll.length, 't12all', t12st.gran);
  document.getElementById('t12_body').innerHTML = keysAll.length ? html :
    '<tr><td colspan="' + NC + '" class="empty">No calls match these filters.</td></tr>';

  const tot = grand.reduce((x, y) => x + y, 0);
  const unit = { day: 'days', week: 'weeks', month: 'months',
                 quarter: 'quarters' }[t12st.gran];
  const per = keys.length ? Math.round(tot / keys.length) : 0;
  document.getElementById('t12_note').textContent =
    num(tot) + ' leads · ' + num(per) + ' per ' + unit.slice(0, -1) +
    ' · ' + keys.length + ' ' + unit;
}

document.querySelector('[data-t12gran="1"]').addEventListener('click', e => {
  const b = e.target.closest('.sg');
  if (!b || b.dataset.g === t12st.gran) return;
  e.stopPropagation();
  t12st.gran = b.dataset.g; t12st.lim = limFor(t12st.gran);
  b.parentNode.querySelectorAll('.sg').forEach(x => x.classList.toggle('on', x === b));
  renderLD();
});
document.querySelector('[data-t12span="1"]').addEventListener('click', e => {
  const b = e.target.closest('.sg');
  if (!b || b.dataset.s === t12st.span) return;
  e.stopPropagation();
  t12st.span = b.dataset.s;
  b.parentNode.querySelectorAll('.sg').forEach(x => x.classList.toggle('on', x === b));
  renderLD();
});
ssBind('t12ct', () => { t12st.lim = limFor(t12st.gran); renderLD(); });
ssBind('t12prod', () => { t12st.lim = limFor(t12st.gran); renderLD(); });
document.getElementById('t12_body').addEventListener('click', e => {
  const a = e.target.closest('[data-t12all]');
  if (!a) return;
  t12st.lim = nextLim(t12st.lim, a.dataset.t12all, t12st.gran);
  renderLD();
});

document.getElementById('t12_about').innerHTML = (() => {
  const byP = LD.prods.map(() => 0), byC = LD.cts.map(() => 0);
  let tot = 0;
  for (const r of LD.rows) { byP[r[1]] += r[3]; byC[r[2]] += r[3]; tot += r[3]; }
  return '<b>What this counts.</b> Every <b>answered</b> inbound call that ' +
    'carries a sales product — <b>' + num(tot) + '</b> across ' +
    LD.days.length + ' days. Unanswered calls are excluded: nobody took ' +
    'them, so no product or disposition was ever recorded against them.' +
    '<br><br>' +
    '<b>Same definition as the Inbound Call Flow dashboard’s ' +
    '“Leads Over Time” chart</b> — answered only, product in AM, ' +
    'VO or OD — so the table and the chart cannot disagree.' +
    '<br><br>' +
    '<b>By product:</b> ' + LD.prods.map((p, i) => '<b>' + esc(p) + '</b> ' +
      num(byP[i]) + ' (' + rate(byP[i], tot) + '%)').join(', ') + '.' +
    '<br><br>' +
    '<b>By disposition:</b> ' + LD.cts.map((c, i) => '<b>' + esc(c) + '</b> ' +
      num(byC[i]) + ' (' + rate(byC[i], tot) + '%)').join(', ') + '. ' +
    '<b>Other</b> folds the nine remaining dispositions — Did Not ' +
    'Respond, Undisposed, Completion and the rest — none of which is a ' +
    'call disposition.' +
    '<br><br>' +
    '<b>Picking one product</b> turns the columns into that product’s ' +
    'disposition split, the only breakdown left once the products are ' +
    'down to one.';
})();

renderLD();

// ── Highlight cards ────────────────────────────────────────────────
// The headline figures, above the tables that explain them. Built from
// the same rows and the same status groups the Qualification Rate table
// uses, so a card and the table beneath it can never disagree.
//
// The outbound set follows the Lead Management dashboard: Total Leads,
// Qualified, In Funnel, Lost, Junk, plus the funnel bar. In Funnel there
// is Not Contacted + Attempt to contacted; here it also includes Request
// Callback, because this page's status list carries that value and a
// lead waiting on a callback is plainly still being worked. The card
// says so in its note rather than quietly differing.
//
// Every card opens the leads behind it, like every figure on this page.

const CARD_DEFS = [
  { k: 'n', label: 'Total Leads',  sub: a => num(a.frt.length) + ' answered',
    big: a => num(a.n), st: null },
  // Response time earns its own card: it is the one number here that is
  // about how we behave rather than how the leads turned out.
  { k: 'resp', label: 'Median Response',
    sub: a => rate(a.frt.length, a.n) + '% of leads got one',
    big: a => cardResp(a), st: null, noDrill: true },
  { k: 'q', label: 'Qualified',    sub: a => num(a.q) + ' leads',
    big: a => rate(a.q, a.n) + '%', st: () => ST_Q },
  { k: 'f', label: 'In Funnel',    sub: a => num(a.f) + ' leads still open',
    big: a => rate(a.f, a.n) + '%', st: () => ST_F.join(',') },
  { k: 'l', label: 'Lost',         sub: a => num(a.l) + ' leads',
    big: a => rate(a.l, a.n) + '%', st: () => ST_L },
  { k: 'j', label: 'Junk',         sub: a => num(a.j) + ' · Dup ' + rate(a.d, a.n) + '%',
    big: a => rate(a.j, a.n) + '%', st: () => ST_J },
  // Median of each lead's own median call length, over the leads that
  // held a real conversation. A call that never connected has no length
  // and is not counted as zero.
  { k: 'talk', label: 'Median Conversation',
    sub: a => num(a.talk.length) + ' leads with a call',
    big: a => a.talk.length ? human(median(a.talk)) : '—',
    st: null, noDrill: true },
];

// Median first response, over the leads that got one. A lead never
// responded to has no response time; scoring it as zero would flatter
// the median, and as infinity would destroy it.
function cardResp(a) {
  if (!a.frt.length) return '—';
  const m = median(a.frt);
  return m < 3600 ? Math.round(m / 60) + 'm' : (m / 3600).toFixed(2) + 'h';
}

const FUNNEL_SEGS = [
  { k: 'q', label: 'Qualified', cls: 'sg-q' },
  { k: 'f', label: 'In Funnel', cls: 'sg-f' },
  { k: 'l', label: 'Lost',      cls: 'sg-l' },
  { k: 'j', label: 'Junk',      cls: 'sg-j' },
  { k: 'd', label: 'Duplicate', cls: 'sg-d' },
];

// ── The headline's own filters ─────────────────────────────────────
// The cards and funnel used to follow the Qualification Rate table.
// That tied two different questions together: the table is a working
// view you narrow all day, the headline is "how is the book doing".
// These five controls belong to the headline alone.
//
// Defaults are the view you want on landing, not "everything": the two
// products we actually sell against, in the month now running. Month 0
// is the newest, which is the current one.
const H_DEFAULT_PRODS = ['Dedicated Seats', 'Office Leasing'];
const hst = {
  prod: new Set(H_DEFAULT_PRODS.map(p => DIM.product.indexOf(p))
    .filter(i => i >= 0)),
  mon: new Set(defaultMonIdx()),
  src: new Set(),
  journey: new Set(),
};
// [key, label, options, column, hint]
const H_FIELDS = [
  ['prod',  'Product',         () => DIM.product, PROD,    ''],
  ['mon',   'AM Date',         () => DIM.month.map(mLabel), MONTH, ''],
  ['src',   'Lead Source',     () => DIM.src,     SRC,     ''],
  ['journey', 'Journey',       () => DIM.journey, JOURNEY,
    'How the calling ended: the last two touches, e.g. Agent \u2192 AI. ' +
    'Single-call and never-called leads are their own values.'],
];

function hLabel(key, opts) {
  const sel = hst[key];
  if (!sel.size) return 'All';
  if (key === 'mon' && isDefaultMon(sel)) return MON_DEFAULT_LABEL;
  if (sel.size === 1) return opts[[...sel][0]];
  if (sel.size === opts.length) return 'All';
  return sel.size + ' selected';
}

function hMarkup() {
  return H_FIELDS.map(([key, label, optsOf, , hint]) => {
    const opts = optsOf();
    return '<div class="fg"><span class="fl">' + esc(label) +
      (hint ? ' <span class="hint" title="' + esc(hint) + '">?</span>' : '') +
      '</span><div class="ms' + (hst[key].size ? ' on' : '') +
      '" id="hms_' + key + '">' +
      '<button class="ms-btn" type="button" data-hms="' + key + '">' +
      '<span class="ms-val">' + esc(hLabel(key, opts)) +
      '</span><i>▼</i></button></div></div>';
  }).join('') +
  '<button class="btn hb-reset" type="button" data-hreset="1">Reset</button>';
}

// Options are counted against the OTHER filters, the same way the table
// popups do it, so a count of zero means "nothing under the current
// selection" rather than "nothing at all".
function hRows(except) {
  return ALL_ROWS.filter(r => H_FIELDS.every(([key, , , col]) =>
    key === except || !hst[key].size || hst[key].has(r[col])));
}

function hPopup(key) {
  const f = H_FIELDS.find(x => x[0] === key);
  const opts = f[1] && f[2]();
  const col = f[3];
  const counts = new Map();
  for (const r of hRows(key)) counts.set(r[col], (counts.get(r[col]) || 0) + 1);
  const live = opts.map((_, i) => i)
    .filter(i => counts.get(i) || hst[key].has(i));
  return '<div class="ms-pop">' +
    '<input class="ms-q" placeholder="Search…">' +
    '<div class="ms-acts"><a data-hact="all" data-f="' + key + '">Select all</a>' +
    '<span>' + hst[key].size + ' of ' + live.length + '</span>' +
    '<a data-hact="none" data-f="' + key + '">Clear</a></div>' +
    '<div class="ms-list">' + (live.map(i =>
      '<label class="ms-o"><input type="checkbox" data-hcb="' + key +
      '" value="' + i + '"' + (hst[key].has(i) ? ' checked' : '') + '>' +
      '<span>' + esc(opts[i] || '(blank)') + '</span>' +
      '<em>' + num(counts.get(i) || 0) + '</em></label>').join('') ||
      '<div class="ms-none">Nothing here under the other filters.</div>') +
    '</div></div>';
}

function hSync() {
  for (const [key, , optsOf] of H_FIELDS) {
    const wrap = document.getElementById('hms_' + key);
    if (!wrap) continue;
    wrap.querySelector('.ms-val').textContent = hLabel(key, optsOf());
    wrap.classList.toggle('on', hst[key].size > 0);
  }
}

document.getElementById('hbar').innerHTML = hMarkup();

document.getElementById('hbar').addEventListener('click', e => {
  const btn = e.target.closest('.ms-btn[data-hms]');
  if (btn) {
    const key = btn.dataset.hms, wrap = document.getElementById('hms_' + key);
    const was = wrap.querySelector('.ms-pop.open');
    document.querySelectorAll('.ms-pop.open').forEach(x => x.classList.remove('open'));
    if (was) { was.remove(); return; }
    const old = wrap.querySelector('.ms-pop');
    if (old) old.remove();
    wrap.insertAdjacentHTML('beforeend', hPopup(key));
    const el = wrap.querySelector('.ms-pop');
    el.classList.add('open');
    placePopup(el);
    const q = el.querySelector('.ms-q');
    if (q) q.focus();
    return;
  }
  const a = e.target.closest('.ms-acts a[data-hact]');
  if (a) {
    const key = a.dataset.f, pop = a.closest('.ms-pop');
    if (a.dataset.hact === 'all') {
      pop.querySelectorAll('.ms-o').forEach(o => {
        if (o.style.display === 'none') return;   // respect the search box
        const cb = o.querySelector('input');
        cb.checked = true; hst[key].add(+cb.value);
      });
    } else {
      hst[key].clear();
      pop.querySelectorAll('input[type=checkbox]').forEach(cb => {
        cb.checked = false;
      });
    }
    hSync(); renderCards();
    return;
  }
  if (e.target.closest('[data-hreset]')) {
    H_FIELDS.forEach(([k]) => hst[k].clear());
    H_DEFAULT_PRODS.map(p => DIM.product.indexOf(p))
      .filter(i => i >= 0).forEach(i => hst.prod.add(i));
    defaultMonIdx().forEach(i => hst.mon.add(i));
    document.querySelectorAll('#hbar .ms-pop').forEach(x => x.remove());
    hSync(); renderCards();
  }
});

document.getElementById('hbar').addEventListener('change', e => {
  const cb = e.target.closest('input[data-hcb]');
  if (!cb) return;
  const key = cb.dataset.hcb, v = +cb.value;
  if (cb.checked) hst[key].add(v); else hst[key].delete(v);
  hSync(); renderCards();
});

function renderCards() {
  // The headline's own rows, from its own strip - not the Qualification
  // Rate table's filters.
  const rows = hRows();
  const a = kBlank();
  a.frt = []; a.talk = [];
  for (const r of rows) {
    kAdd(a, r);
    if (r[FRT] >= 0) a.frt.push(r[FRT]);
    if (r[TALK] >= 0) a.talk.push(r[TALK]);
  }

  document.getElementById('cards').innerHTML = a.n
    ? CARD_DEFS.map(c =>
        '<button type="button" class="hcard' + (c.noDrill ? ' nolink' : '') +
        '" data-card="' + c.k + '">' +
        '<span class="hc-l">' + c.label + '</span>' +
        '<span class="hc-v">' + c.big(a) + '</span>' +
        '<span class="hc-s">' + c.sub(a) + '</span></button>').join('')
    : '<div class="hc-empty">No leads match these filters.</div>';

  // The funnel bar: the five outcomes as one length, so the shape of the
  // split is readable without comparing five separate numbers.
  const segs = FUNNEL_SEGS.filter(s => a[s.k] > 0);
  document.getElementById('funnel').innerHTML = a.n
    ? '<div class="fn-h">Lead Qualification Funnel</div>' +
      '<div class="fn-bar">' + segs.map(s =>
        '<i class="' + s.cls + '" style="flex:' + a[s.k] +
        '" title="' + s.label + ': ' + rate(a[s.k], a.n) + '% (' +
        num(a[s.k]) + ')"></i>').join('') + '</div>' +
      '<div class="fn-key">' + segs.map(s =>
        '<span><i class="' + s.cls + '"></i>' + s.label + ': <b>' +
        rate(a[s.k], a.n) + '%</b></span>').join('') + '</div>'
    : '';
}

document.getElementById('cards').addEventListener('click', e => {
  const b = e.target.closest('[data-card]');
  if (!b) return;
  const c = CARD_DEFS.find(x => x.k === b.dataset.card);
  if (!c || c.noDrill) return;
  const rows = hRows();
  const st = c.st && c.st();
  const want = st == null ? null : String(st).split(',').map(Number);
  // The drill says which filters produced the figure, so a card opened
  // under a narrowed headline does not look like it disagrees with the
  // table below it.
  const where = H_FIELDS
    .filter(([k]) => hst[k].size)
    .map(([k, label, optsOf]) => label + ': ' + hLabel(k, optsOf()))
    .join(' · ') || 'all leads';
  openDrill(want ? rows.filter(r => want.includes(r[STAT])) : rows,
    c.label, where);
});

window.__cardsReady = 1;
renderCards();

// ── Inbound highlight cards ────────────────────────────────────────
// The same card treatment as Outbound, but the Inbound tab's headline is
// not a lead funnel - it is how well we pick the phone up and how fast we
// ring back. Each card reads from the block that owns that number, so a
// card and the table under it cannot disagree.
function renderICards() {
  // Calls, from the volume rows: [dayIdx, segIdx, answered, agentMissed,
  // queueWithin, queueAfter]
  const v = [0, 0, 0, 0];
  for (const r of IB.rows) {
    if (!ibKeep(ibDate(r[0]))) continue;
    // The cards read every segment: they are the tab's headline, and the
    // per-table segment pickers narrow their own table, not these.
    for (let i = 0; i < 4; i++) v[i] += r[2 + i];
  }
  const calls = v[0] + v[1] + v[2] + v[3];
  // Missed inside working hours is the actionable number: a call that
  // arrives when nobody is on is a staffing choice, not a miss.
  const missInHours = v[1] + v[2];

  // Callbacks, from the callback rows: [dayIdx, waitSecs, inWorkingHours]
  const waits = [];
  let never = 0, hr = 0, missed = 0;
  for (const r of CB.rows) {
    if (!ibKeep(CB.days[r[0]])) continue;
    missed++;
    if (r[1] >= 0) { waits.push(r[1]); if (r[1] < 3600) hr++; } else never++;
  }

  // Leads, from the answered product calls
  let leads = 0;
  for (const r of LD.rows) if (ibKeep(LD.days[r[0]])) leads += r[3];

  const CARDS = [
    { l: 'Inbound Calls', v: num(calls),
      s: num(v[0]) + ' answered · ' + rate(v[0], calls) + '%' },
    { l: 'Answer Rate', v: rate(v[0], calls) + '%',
      s: num(v[1] + v[2] + v[3]) + ' missed' },
    { l: 'Missed in Hours', v: num(missInHours),
      s: rate(missInHours, calls) + '% of all calls' },
    { l: 'Median Callback', v: waits.length ? human(median(waits)) : '—',
      s: num(hr) + ' inside the hour · ' + rate(hr, missed) + '%' },
    { l: 'Never Called Back', v: rate(never, missed) + '%',
      s: num(never) + ' of ' + num(missed) + ' missed numbers' },
    { l: 'Leads', v: num(leads),
      s: 'answered calls with a product' },
  ];
  document.getElementById('icards').innerHTML = CARDS.map(c =>
    '<div class="hcard nolink"><span class="hc-l">' + c.l + '</span>' +
    '<span class="hc-v">' + c.v + '</span>' +
    '<span class="hc-s">' + c.s + '</span></div>').join('');
}
renderICards();

// ── table 13: Campaign Performance ─────────────────────────────────
// Which marketing campaigns bring leads that qualify, and which bring
// leads that do not. Rows are campaigns, not dates: the question here is
// "which campaign should we stop buying", and that is answered by
// ranking campaigns against each other, not by watching one over time.
//
// Sorted by lead volume, because a 20% qualification rate on 40 leads is
// a rounding error and a 20% rate on 4,000 is a budget decision. The
// minimum-volume filter exists for the same reason.
const CAMP = D.camp || { names: [], cities: [], rows: [] };
const CAMP_CITIES = CAMP.cities || [];
const t13st = { min: 50, sort: 'n', dir: -1, lim: K_LIST, month: '',
                prod: '', src: '', city: '' };

// [campIdx, monthIdx, prodIdx, srcIdx, cityIdx,
//  total, qualified, inFunnel, lost, junk, duplicate]
const CPC = { CAMP: 0, MON: 1, PROD: 2, SRC: 3, CITY: 4,
              N: 5, Q: 6, F: 7, L: 8, J: 9, DUP: 10, NV: 11 };

document.getElementById('t13_filters').innerHTML =
  ssMarkup('t13mon', 'AM Date', 'All months', DIM.month.map(mLabel),
           t13st, 'month') +
  ssMarkup('t13prod', 'Product', 'All products', DIM.product, t13st, 'prod') +
  ssMarkup('t13src', 'Lead Source', 'All sources', DIM.src, t13st, 'src') +
  (CAMP_CITIES.length > 1 ?
    ssMarkup('t13city', 'City', 'All cities', CAMP_CITIES, t13st, 'city',
      'The city the lead asked for — City_Preferred on the lead, not ' +
      'where it was served. Blank on about a third of leads, which is its ' +
      'own bucket here rather than hidden.') : '') +
  '<div class="fg" style="flex:0 0 auto"><span class="fl">Minimum leads' +
    ' <span class="hint" title="A qualification rate over a handful of ' +
    'leads is noise. This hides campaigns too small to judge.">?</span>' +
    '</span>' +
  '<div class="seg" data-t13min="1">' +
    '<button class="sg" data-m="0">All</button>' +
    '<button class="sg on" data-m="50">50 +</button>' +
    '<button class="sg" data-m="200">200 +</button>' +
    '<button class="sg" data-m="500">500 +</button>' +
  '</div></div>' +
  '<div class="fg" style="flex:0 0 auto"><span class="fl">Rank by</span>' +
  '<div class="seg" data-t13sort="1">' +
    '<button class="sg on" data-s="n">Most leads</button>' +
    '<button class="sg" data-s="worst">Worst qualifying</button>' +
    '<button class="sg" data-s="best">Best qualifying</button>' +
    '<button class="sg" data-s="junk">Most junk</button>' +
  '</div></div>';

function renderCP() {
  const mSel = ssPick(t13st, 'month');
  const pSel = ssPick(t13st, 'prod');
  const sSel = ssPick(t13st, 'src');
  const cySel = ssPick(t13st, 'city');
  const acc = new Map();
  for (const r of CAMP.rows) {
    if (mSel && !mSel.has(r[CPC.MON])) continue;
    if (pSel && !pSel.has(r[CPC.PROD])) continue;
    if (sSel && !sSel.has(r[CPC.SRC])) continue;
    if (cySel && !cySel.has(r[CPC.CITY])) continue;
    let a = acc.get(r[CPC.CAMP]);
    if (!a) { a = [0, 0, 0, 0, 0, 0, 0]; acc.set(r[CPC.CAMP], a); }
    for (let i = 0; i < 7; i++) a[i] += r[CPC.N + i];
  }
  let list = [...acc.entries()].filter(([, a]) => a[0] >= t13st.min);
  // Ranking is the point of this table, so the sort is a named question
  // rather than a column click: "worst qualifying" means lowest rate,
  // but only among campaigns big enough for the rate to mean anything.
  const rateOf = a => a[0] ? a[1] / a[0] : 0;
  const junkOf = a => a[0] ? a[4] / a[0] : 0;
  list.sort((x, y) => {
    if (t13st.sort === 'n') return y[1][0] - x[1][0];
    if (t13st.sort === 'worst') return rateOf(x[1]) - rateOf(y[1]) || y[1][0] - x[1][0];
    if (t13st.sort === 'best') return rateOf(y[1]) - rateOf(x[1]) || y[1][0] - x[1][0];
    return junkOf(y[1]) - junkOf(x[1]) || y[1][0] - x[1][0];
  });
  const all = list;
  list = list.slice(0, t13st.lim);

  const grand = [0, 0, 0, 0, 0, 0, 0];
  for (const [, a] of all) for (let i = 0; i < 7; i++) grand[i] += a[i];

  document.getElementById('t13_head').innerHTML =
    '<th class="c0">Campaign</th>' +
    '<th class="num">Leads</th>' +
    '<th class="num">Qualified<span class="hsub">share (count)</span></th>' +
    '<th class="num">In Funnel<span class="hsub">share (count)</span></th>' +
    '<th class="num">Lost<span class="hsub">share (count)</span></th>' +
    '<th class="num">Junk<span class="hsub">share (count)</span></th>' +
    '<th class="num">Duplicate<span class="hsub">share (count)</span></th>' +
    '<th class="num">No value<span class="hsub">share (count)</span></th>';

  const pc = (v, n) => v
    ? '<span class="pc">' + rate(v, n) + '</span><i class="pct">%</i>' +
      '<span class="kcnt">(' + num(v) + ')</span>'
    : '<span class="dim">—</span>';
  const cells = a => '<td class="num"><b class="cn">' + num(a[0]) + '</b></td>' +
    [1, 2, 3, 4, 5, 6].map(i => '<td class="num">' + pc(a[i], a[0]) +
      '</td>').join('');

  const NC = 8;
  let html = '<tr class="gs"><td class="c0">Grand Summary:</td>' +
    cells(grand) + '</tr>';
  for (const [ci, a] of list)
    html += '<tr class="mon"><td class="c0" title="' + esc(CAMP.names[ci]) + '">' +
      esc(CAMP.names[ci]) + '</td>' + cells(a) + '</tr>';
  html += moreRow(NC, list.length, all.length, 't13all', 'list');
  document.getElementById('t13_body').innerHTML = all.length ? html :
    '<tr><td colspan="' + NC + '" class="empty">No campaign reaches this ' +
    'minimum. Lower it, or pick a different month.</td></tr>';

  document.getElementById('t13_note').textContent =
    num(all.length) + ' campaigns · ' + num(grand[0]) + ' leads · ' +
    (grand[0] ? rate(grand[1], grand[0]) : '0') + '% qualified';
}

document.querySelector('[data-t13min="1"]').addEventListener('click', e => {
  const b = e.target.closest('.sg');
  if (!b || +b.dataset.m === t13st.min) return;
  e.stopPropagation();
  t13st.min = +b.dataset.m; t13st.lim = K_LIST;
  b.parentNode.querySelectorAll('.sg').forEach(x => x.classList.toggle('on', x === b));
  renderCP();
});
document.querySelector('[data-t13sort="1"]').addEventListener('click', e => {
  const b = e.target.closest('.sg');
  if (!b || b.dataset.s === t13st.sort) return;
  e.stopPropagation();
  t13st.sort = b.dataset.s; t13st.lim = K_LIST;
  b.parentNode.querySelectorAll('.sg').forEach(x => x.classList.toggle('on', x === b));
  renderCP();
});
// Every t13 picker redraws the same table; the limit resets so a
// narrowed view does not start part-way down a longer list.
['t13mon', 't13prod', 't13src', 't13city'].forEach(id =>
  ssBind(id, () => { t13st.lim = K_LIST; renderCP(); }));
document.getElementById('t13_body').addEventListener('click', e => {
  const a = e.target.closest('[data-t13all]');
  if (!a) return;
  t13st.lim = nextLim(t13st.lim, a.dataset.t13all, 'list');
  renderCP();
});

document.getElementById('t13_about').innerHTML = (() => {
  let tot = 0, q = 0, nv = 0;
  for (const r of CAMP.rows) { tot += r[CPC.N]; q += r[CPC.Q]; nv += r[CPC.NV]; }
  return '<b>What this counts.</b> Every lead carrying a <b>Campaign</b> ' +
    'on its Zoho record — <b>' + num(tot) + '</b> leads across <b>' +
    num(CAMP.names.length) + '</b> campaigns. Leads with no campaign (organic ' +
    'traffic, referrals, inbound calls) are not here at all: they have no ' +
    'campaign to judge.' +
    '<br><br>' +
    '<b>Read it with the minimum.</b> A qualification rate over twenty ' +
    'leads tells you nothing — one lead either way moves it five ' +
    'points. The minimum defaults to 50 so the ranking is made of ' +
    'campaigns big enough to act on; set it to All only to look something ' +
    'up, never to judge.' +
    '<br><br>' +
    '<b>Worst qualifying</b> is the spend question: a campaign bringing ' +
    'volume that does not convert is buying the wrong audience. <b>Most ' +
    'junk</b> is the different question of whether the targeting is ' +
    'reaching people who were never prospects.' +
    '<br><br>' +
    '<b>In Funnel</b> here is Not Contacted + Attempt to contacted + ' +
    '<b>Request Callback</b>. The Lead Management dashboard omits that ' +
    'last one; this page carries the status, and a lead waiting on a ' +
    'callback is plainly still being worked. Expect this column to read a ' +
    'little higher than it does there.' +
    '<br><br>' +
    '<b>Product and Lead Source</b> narrow the table the way the lead ' +
    'tables do, so "which campaign brings junk on Office Leasing" is one ' +
    'question rather than three. A campaign buying two products appears ' +
    'under each, with only that product’s leads counted.' +
    '<br><br>' +
    '<b>No value</b> is leads whose Qualification Status is blank or ' +
    '<i>-No Value-</i> — <b>' + rate(nv, tot) + '%</b> of attributed ' +
    'leads, and for some campaigns all of them. They are shown rather ' +
    'than dropped: without the column the row would not add up, and a ' +
    'campaign bringing a thousand leads nobody ever dispositioned is ' +
    'itself worth seeing.' +
    '<br><br>' +
    '<b>No spend here yet.</b> Cost per qualified lead is the number this ' +
    'table is missing, and it needs the ad-spend feed that the Lead ' +
    'Management dashboard carries. Until that is wired in, this ranks by ' +
    'outcome, not by efficiency.';
})();

renderCP();


// ── table 16: DID tracker ──────────────────────────────────────────
// Rebuilt DID-first. The old shape put months on rows and buried the
// DIDs in an expansion, which meant the thing you act on - a single
// burnt number - was never visible without clicking. Months are a
// filter now, defaulting to the current month, and one DID is one row.
//
// Outbound leads because that is the spam question: a number flagged as
// spam stops being picked up. Inbound is a staffing question (do WE
// answer) and rides a toggle rather than a second set of columns, so
// the two rates are never read as comparable.
const DD = D.did || { names: [], camps: [], rows: [], hours: [], first: [],
                      att: { sf: [], ai: [] }, ai: [] };
const DD_CAMPS = DD.camps || [];
const DDC = { DID: 0, MON: 1, DOM: 2, CAMP: 3, OUT: 4, OUTA: 5, IN: 6, INA: 7 };
// Direction is fixed to OUTBOUND: the DID question is whether a number
// we dial from still gets picked up. Inbound on the same number is a
// staffing question (do WE answer) and was never comparable, so the
// toggle invited a reading the table could not support. `dir` is kept
// because ddVol/ddAns and hrPick read it; it simply no longer varies.
// `sort` is no longer a control - the Sort by toggle was removed once
// every column header became clickable. It stays as the order the
// renderer produces: weakest pickup first, which is the number worth
// investigating. A header click sorts from there; a third click comes
// back to this.
const t16st = { dir: 'out', min: 0, gran: 'month', span: 'full',
                mon: '', camp: '', sort: 'rate', lim: K_LIMIT };

// This table opens on the CURRENT month, not the default last-5. A DID
// that went bad in August is not the question; what is dead right now
// is. ssMarkup fills an empty selection with its own default, so the
// pick is seeded before the strip is built.
(function seedMonth() {
  // DIM.month is NEWEST-FIRST, so the current month is index 0, not the
  // last one. Seeding the far end would have opened the table on June.
  if (!(DIM.month || []).length) return;
  t16st.__monInit = { mon: 1 };
  t16st.mon = new Set([0]);
})();

document.getElementById('t16_filters').innerHTML =
  metricFilters('t16', t16st, { src: false },
  (DD_CAMPS.length > 1 ?
    ssMarkup('t16camp', 'Campaign', 'All campaigns', DD_CAMPS, t16st, 'camp',
      'Which dialler campaign the call belonged to. A DID can serve ' +
      'several, so this says which number was used for which campaign.')
    : '') +
  '<div class="fg" style="flex:0 0 auto"><span class="fl">Minimum calls' +
    ' <span class="hint" title="A pickup rate over a handful of dials ' +
    'is noise.">?</span></span>' +
  '<div class="seg" data-t16min="1">' +
    '<button class="sg on" data-m="0">All</button>' +
    '<button class="sg" data-m="100">100 +</button>' +
    '<button class="sg" data-m="500">500 +</button>' +
  '</div></div>');

// The DID rows carry a month INDEX and a day-of-month rather than a
// date, so a day range has to rebuild the date before it can test it.
// The table carried a Custom range box from the day it was built - it
// came free with the shared filter strip - but nothing ever read it, so
// picking dates there changed nothing on screen.
//
// Rows with no day (dom 0) cannot be placed inside a range. They are
// kept when no range is set and dropped when one is, which is the only
// honest answer: counting them would put calls of unknown date inside a
// window the reader named.
const ddDate = r => {
  const ym = DIM.month[r[DDC.MON]], dom = r[DDC.DOM];
  return (ym && dom) ? ym + '-' + String(dom).padStart(2, '0') : null;
};
const ddKeep = r => {
  if (!rngOn('t16')) return true;
  const d = ddDate(r);
  return d ? rngKeep('t16', d) : false;
};

const ddVol = a => t16st.dir === 'in' ? a[2] : a[0];
const ddAns = a => t16st.dir === 'in' ? a[3] : a[1];

function renderDD() {
  const monSel = ssPick(t16st, 'mon');
  const campSel = ssPick(t16st, 'camp');

  // One bucket per DID, over whatever months are selected.
  const byDid = new Map();
  for (const r of DD.rows) {
    if (monSel && !monSel.has(r[DDC.MON])) continue;
    if (!ddKeep(r)) continue;
    if (campSel && !campSel.has(r[DDC.CAMP])) continue;
    let b = byDid.get(r[DDC.DID]);
    if (!b) { b = [0, 0, 0, 0, new Set()]; byDid.set(r[DDC.DID], b); }
    for (let k = 0; k < 4; k++) b[k] += r[DDC.OUT + k];
    b[4].add(r[DDC.CAMP]);
  }

  // Hourly, same filter. Used for the best/worst hour columns and for
  // the hour strip under the table.
  const byDidHr = new Map();
  const hrAll = new Array(24).fill(null).map(() => [0, 0, 0, 0]);
  for (const r of (DD.hours || [])) {
    if (monSel && !monSel.has(r[1])) continue;
    // Same range as the rows above, so the hour columns narrow with the
    // row beside them instead of staying month-wide.
    if (!ddKeep(r)) continue;
    let m = byDidHr.get(r[0]);
    if (!m) { m = new Map(); byDidHr.set(r[0], m); }
    // Columns shifted by one when the day was added: hour is at 3.
    let b = m.get(r[3]);
    if (!b) { b = [0, 0, 0, 0]; m.set(r[3], b); }
    for (let k = 0; k < 4; k++) {
      b[k] += r[4 + k];
      hrAll[r[3]][k] += r[4 + k];
    }
  }

  // First-dial latency per DID: median of the monthly medians, which is
  // what the payload carries. Weighted by n so a month with 4 dials
  // does not outvote one with 400.
  const byDidFirst = new Map();
  for (const r of (DD.first || [])) {
    if (monSel && !monSel.has(r[1])) continue;
    if (!ddKeep(r)) continue;
    let a = byDidFirst.get(r[0]);
    if (!a) { a = []; byDidFirst.set(r[0], a); }
    // Shifted by one for the same reason: median and n are at 3 and 4.
    a.push([r[3], r[4]]);
  }
  const firstOf = di => {
    const a = byDidFirst.get(di);
    if (!a || !a.length) return null;
    let tot = 0, n = 0;
    for (const [sec, cnt] of a) { tot += sec * cnt; n += cnt; }
    return n ? tot / n : null;
  };

  // A DID is kept when it clears the floor on the direction shown, OR
  // when it has traffic on the other one. The table is outbound-only,
  // so a number that only ever RECEIVES calls used to be missing from
  // it altogether - invisible rather than shown as having no dials.
  let rows = [...byDid.entries()].filter(([, b]) =>
    ddVol(b) >= t16st.min || (ddVol(b) === 0 && (b[2] || b[3])));
  const grand = [0, 0, 0, 0];
  for (const [, b] of byDid) for (let k = 0; k < 4; k++) grand[k] += b[k];

  // Ranked against the median of the DIDs actually on screen, so a slow
  // month does not make every number look broken.
  const rates = rows.map(([, b]) => ddVol(b) ? ddAns(b) / ddVol(b) : 0)
    .filter(x => x > 0).sort((p, q) => p - q);
  const med = rates.length ? rates[Math.floor(rates.length / 2)] : 0;

  rows.sort((x, y) => t16st.sort === 'vol'
    ? ddVol(y[1]) - ddVol(x[1])
    : (ddAns(x[1]) / (ddVol(x[1]) || 1)) - (ddAns(y[1]) / (ddVol(y[1]) || 1)));

  const inb = t16st.dir === 'in';
  document.getElementById('t16_head').innerHTML =
    '<th class="c0">DID<span class="hsub">SmartFlo / agent</span></th>' +
    '<th class="num">' + (inb ? 'Called in' : 'Dialled out') + '</th>' +
    '<th class="num">' + (inb ? 'Answered' : 'Picked up') +
      '<span class="hsub">share (count)</span></th>' +
    '<th class="num">vs peers<span class="hsub">against median</span></th>' +
    '<th class="num">Best hour<span class="hsub">pickup</span></th>' +
    '<th class="num">Worst hour<span class="hsub">pickup</span></th>';
  // First call and Campaigns were dropped on request: the spam question is
  // volume, pickup, how a number ranks, and when it works. Both columns are
  // still computed above - firstOf() and b[4] - so restoring them is a
  // header line and a cell, not a rebuild.
  const NC = 5;

  const pcCell = (v, n) => '<td class="num">' + (n
    ? '<span class="pc">' + rate(v, n) + '</span><i class="pct">%</i>' +
      '<span class="kcnt">(' + num(v) + ')</span>'
    : '<span class="dim">—</span>') + '</td>';

  // Best and worst hour for one DID, over hours carrying enough dials
  // to mean anything. Without a floor the "best hour" is whichever hour
  // had two dials and both picked up.
  const hrPick = (di, want) => {
    const m = byDidHr.get(di);
    if (!m) return '<span class="dim">—</span>';
    const FLOOR = Math.max(20, Math.round(ddVol(byDid.get(di)) * 0.02));
    let best = null;
    for (const [h, b] of m) {
      const n = inb ? b[2] : b[0], a = inb ? b[3] : b[1];
      if (n < FLOOR) continue;
      const r0 = a / n;
      if (!best || (want === 'hi' ? r0 > best[1] : r0 < best[1]))
        best = [h, r0, n];
    }
    if (!best) return '<span class="dim">—</span>';
    const hh = String(best[0]).padStart(2, '0') + ':00';
    return '<span class="pc">' + (best[1] * 100).toFixed(1) + '</span>' +
      '<i class="pct">%</i><span class="kcnt">' + hh + '</span>';
  };

  let html = '<tr class="gs"><td class="c0">Grand Summary:</td>' +
    '<td class="num"><b class="cn">' + num(ddVol(grand)) + '</b></td>' +
    pcCell(ddAns(grand), ddVol(grand)) +
    '<td class="num"><span class="dim">' + num(byDid.size) + ' DIDs</span></td>' +
    '<td class="num"></td><td class="num"></td></tr>';

  const rowsAll = rows;
  rows = rows.slice(0, t16st.lim);
  for (const [di, b] of rows) {
    const n = ddVol(b), a = ddAns(b);
    const r0 = n ? a / n : 0;
    // Red / amber / green against the on-screen median. The words alone
    // made the reader compare four labels; the colour is the whole point
    // of the column, so it carries the rank and the word names it.
    const tag = !n ? '<span class="dim">—</span>'
      : r0 < med * 0.7 ? '<span class="vp vp-bad">well below</span>'
      : r0 < med * 0.9 ? '<span class="vp vp-warn">below</span>'
      : r0 > med * 1.1 ? '<span class="vp vp-good">above</span>'
      : '<span class="vp vp-ok">typical</span>';
    // A number we never dial from reads as a dash plus what it DOES
    // carry, so an empty row cannot be mistaken for a dead number.
    const other = b[2] + b[3] ? b[2] : 0;
    html += '<tr><td class="c0">' + esc(DD.names[di]) +
      (!n && other ? '<span class="hsub">inbound only · ' +
        num(other) + ' in</span>' : '') + '</td>' +
      '<td class="num">' + (n ? num(n) : '<span class="dim">—</span>') + '</td>' +
      pcCell(a, n) +
      '<td class="num">' + tag + '</td>' +
      '<td class="num">' + hrPick(di, 'hi') + '</td>' +
      '<td class="num">' + hrPick(di, 'lo') + '</td></tr>';
  }

  html += moreRow(NC, rows.length, rowsAll.length, 't16all');
  document.getElementById('t16_body').innerHTML = rows.length ? html :
    '<tr><td colspan="' + NC + '" class="empty">No DID carries a call ' +
    'in this selection.</td></tr>';

  document.getElementById('t16_note').textContent =
    num(rows.length) + ' of ' + num(DD.names.length) + ' DIDs shown · ' +
    num(ddVol(grand)) + (inb ? ' calls in · ' : ' dialled · ') +
    (ddVol(grand) ? rate(ddAns(grand), ddVol(grand)) : '0') +
    '% ' + (inb ? 'answered' : 'picked up');

  renderBench(hrAll);
}

// ── the AI-vs-human benchmark ──────────────────────────────────────
// Headline rates alone invert the real picture, so this is shown BY
// ATTEMPT NUMBER. Origa's average is dragged down by a deep tail of
// retries that almost never connect; on the first dial it is ahead.
function renderBench(hrAll) {
  const sf = DD.att && DD.att.sf || [];
  const ai = DD.att && DD.att.ai || [];
  if (!sf.length && !ai.length) {
    document.getElementById('t16_bench').innerHTML = '';
    return;
  }
  const sum = a => a.reduce((t, r) => [t[0] + r[1], t[1] + r[2]], [0, 0]);
  const [sfN, sfA] = sum(sf);
  const [aiN, aiA] = sum(ai);
  const m = new Map();
  for (const [k, n, a] of sf) m.set(k, { k: k, sn: n, sa: a, an: 0, aa: 0 });
  for (const [k, n, a] of ai) {
    const r = m.get(k) || { k: k, sn: 0, sa: 0, an: 0, aa: 0 };
    r.an = n; r.aa = a; m.set(k, r);
  }
  const ks = [...m.values()].sort((x, y) => x.k - y.k);
  const pc = (q, n) => n ? (q / n * 100) : 0;
  const one = ks.find(r => r.k === 1) || { sn: 0, sa: 0, an: 0, aa: 0 };

  // Everything past the first dial, pooled. This is the half of the
  // story the headline average hides: it is where the AI loses, and it
  // is also the part we control, because we choose how deep to retry.
  let rN = 0, rA = 0, rsN = 0, rsA = 0;
  for (const r of ks) {
    if (r.k === 1) continue;
    rN += r.an; rA += r.aa; rsN += r.sn; rsA += r.sa;
  }

  const a1 = pc(one.aa, one.an), s1 = pc(one.sa, one.sn);
  const ar = pc(rA, rN), sr = pc(rsA, rsN);
  const lead = a1 - s1;

  // Stated as a sentence, because the finding is a comparison with a
  // caveat and a table of eight rows does not say it. The two cards
  // below carry the figures the sentence refers to.
  let h = '<div class="bnx">' +
    '<div class="bnhd">AI vs agent pickup</div>' +
    '<p class="bnlede">On the <b>first dial</b> the AI is picked up ' +
    '<b>more</b> often than an agent — ' +
    '<b>' + a1.toFixed(1) + '%</b> against <b>' + s1.toFixed(1) + '%</b>. ' +
    'From the <b>second dial onward</b> it falls behind: ' +
    '<b>' + ar.toFixed(1) + '%</b> against <b>' + sr.toFixed(1) + '%</b>.</p>' +
    '<p class="bnlede dim2">Its overall figure (' + pc(aiA, aiN).toFixed(1) +
    '%) looks worse than the agents\' (' + pc(sfA, sfN).toFixed(1) +
    '%) only because so many of its calls are deep retries. ' +
    'Compare the two on the same attempt, not in total.</p>' +
    '<div class="bncards">' +
      '<div class="bnc"><div class="bnck">First dial</div>' +
        '<div class="bncv">' + (lead > 0 ? '+' : '') + lead.toFixed(1) +
        '<i>pts</i></div>' +
        '<div class="bncs">AI ahead of agents</div></div>' +
      '<div class="bnc"><div class="bnck">Retries (2nd on)</div>' +
        '<div class="bncv">' + (ar - sr > 0 ? '+' : '') +
        (ar - sr).toFixed(1) + '<i>pts</i></div>' +
        '<div class="bncs">AI behind agents</div></div>' +
      '<div class="bnc"><div class="bnck">AI calls that are retries</div>' +
        '<div class="bncv">' + (aiN ? (rN / aiN * 100).toFixed(0) : '0') +
        '<i>%</i></div>' +
        '<div class="bncs">' + num(rN) + ' of ' + num(aiN) + ' dials</div>' +
        '</div>' +
    '</div>' +
    '<button class="bntog" type="button" data-bntog="1">' +
      'Show every attempt</button>' +
    '<div class="bnwrap" hidden>';

  h += '<table class="dt flat bench"><thead><tr>' +
    '<th class="c0">Attempt</th>' +
    '<th class="num">Agent<span class="hsub">pickup (dials)</span></th>' +
    '<th class="num">AI<span class="hsub">pickup (dials)</span></th>' +
    '<th class="num">Difference<span class="hsub">AI − agent</span></th>' +
    '</tr></thead><tbody>';
  for (const r of ks) {
    h += '<tr><td class="c0">' + (r.k >= 8 ? '8th or later' :
        r.k === 1 ? '1st dial' : r.k + (r.k === 2 ? 'nd' : r.k === 3 ?
        'rd' : 'th') + ' dial') + '</td>' +
      '<td class="num"><span class="pc">' + pc(r.sa, r.sn).toFixed(1) +
        '</span><i class="pct">%</i><span class="kcnt">' + num(r.sn) +
        '</span></td>' +
      '<td class="num"><span class="pc">' + pc(r.aa, r.an).toFixed(1) +
        '</span><i class="pct">%</i><span class="kcnt">' + num(r.an) +
        '</span></td>' +
      '<td class="num">' + gapCell(r.aa, r.an, r.sa, r.sn) + '</td></tr>';
  }
  h += '</tbody></table></div></div>';

  // ── the hour strip ───────────────────────────────────────────────
  // Labelled with what it tells you, not with how it is drawn. The
  // best and worst windows are named in words above it so the chart
  // confirms a sentence rather than having to be decoded.
  let peak = 0;
  for (const b of hrAll) if (b[0] > peak) peak = b[0];
  // Only hours carrying real volume can win or lose - otherwise the
  // "best hour" is whichever one had nine dials that happened to land.
  const FL = Math.max(50, peak * 0.05);
  let best = null, worst = null;
  for (let i = 0; i < 24; i++) {
    const b = hrAll[i];
    if (b[0] < FL) continue;
    const r0 = b[1] / b[0];
    if (!best || r0 > best[1]) best = [i, r0];
    if (!worst || r0 < worst[1]) worst = [i, r0];
  }
  const hhmm = x => String(x).padStart(2, '0') + ':00';
  let hs = '<div class="hrstrip"><div class="hrttl">When calls get picked up' +
    '</div>';
  if (best && worst && best[0] !== worst[0]) {
    hs += '<p class="bnlede hrlede">Best around <b>' + hhmm(best[0]) +
      '</b> (<b>' + (best[1] * 100).toFixed(0) + '%</b> picked up), ' +
      'worst around <b>' + hhmm(worst[0]) + '</b> (<b>' +
      (worst[1] * 100).toFixed(0) + '%</b>). Taller bar = more dials; ' +
      'darker bar = better pickup.</p>';
  } else {
    hs += '<p class="bnlede hrlede">Taller bar = more dials made in that ' +
      'hour; darker bar = a higher share of them picked up.</p>';
  }
  hs += '<div class="hrrow">';
  for (let i = 0; i < 24; i++) {
    const b = hrAll[i];
    const n = b[0], a = b[1];
    const r0 = n ? a / n : 0;
    const ht = peak ? Math.max(3, Math.round(n / peak * 46)) : 3;
    const lbl = n ? (r0 * 100).toFixed(0) + '% picked up · ' + num(n) +
      ' dials' : 'no dials';
    hs += '<div class="hrc" title="' + hhmm(i) + ' — ' + lbl +
      '"><div class="hrb" style="height:' + ht +
      'px;opacity:' + (n ? (0.25 + r0 * 1.5).toFixed(2) : '0.08') +
      '"></div><span class="hrx">' + (i % 3 === 0 ? i : '') +
      '</span></div>';
  }
  hs += '</div></div>';

  const host = document.getElementById('t16_bench');
  // The hour strip, the attempt benchmark and the SmartFlo/Origa note were
  // all removed on request - the table alone is what gets read. hs and h
  // are still computed above but no longer mounted. (For the record, every
  // DID row is SmartFlo: Origa runs on its own telephony and carries no
  // DID at all.)
  host.innerHTML = '';
  const tg = host.querySelector('[data-bntog="1"]');
  if (tg) tg.addEventListener('click', () => {
    const w = host.querySelector('.bnwrap');
    const open = !w.hasAttribute('hidden');
    if (open) { w.setAttribute('hidden', ''); tg.textContent = 'Show every attempt'; }
    else { w.removeAttribute('hidden'); tg.textContent = 'Hide the detail'; }
  });
}

function gapCell(aq, an, sq, sn) {
  if (!an || !sn) return '<span class="dim">—</span>';
  const d = (aq / an - sq / sn) * 100;
  const sign = d > 0 ? '+' : '';
  return '<b class="' + (d > 0 ? 'gpos' : 'gneg') + '">' + sign +
    d.toFixed(1) + '</b><i class="pct">pts</i>';
}

bindViewBy('t16', t16st, renderDD);
ssBind('t16camp', renderDD);
ssBind('t16mon', renderDD);
document.querySelector('[data-t16min="1"]').addEventListener('click', e => {
  const b = e.target.closest('.sg');
  if (!b || +b.dataset.m === t16st.min) return;
  e.stopPropagation();
  t16st.min = +b.dataset.m;
  b.parentNode.querySelectorAll('.sg').forEach(x => x.classList.toggle('on', x === b));
  renderDD();
});

document.getElementById('t16_about').innerHTML = (() => {
  let o = 0, oa = 0, i = 0, ia = 0;
  for (const r of DD.rows) {
    o += r[DDC.OUT]; oa += r[DDC.OUTA]; i += r[DDC.IN]; ia += r[DDC.INA];
  }
  const sf = DD.att && DD.att.sf || [], ai = DD.att && DD.att.ai || [];
  const f1 = k => { const r = k.find(x => x[0] === 1); return r ? rate(r[2], r[1]) : '—'; };
  return '<b>One row per DID.</b> Months are a filter, not rows — it ' +
    'opens on the current month, because what is dead <i>now</i> is the ' +
    'question. <b>' + num(DD.names.length) + '</b> numbers, <b>' +
    num(o) + '</b> dialled out and <b>' + num(i) + '</b> called in.' +
    '<br><br>' +
    '<b>Pickup rate is the spam proxy.</b> A number flagged as spam ' +
    'stops being answered, so a DID picking up well below its peers is ' +
    'the one to investigate or retire. Nothing here reads a carrier ' +
    'spam list — that is not in the call records — so this is the ' +
    'behaviour, not the label.' +
    '<br><br>' +
    '<b>vs peers</b> ranks each DID against the median of the DIDs on ' +
    'screen: <b>well below</b> is under 70% of it, <b>below</b> under ' +
    '90%, <b>above</b> over 110%. Relative, because the absolute rate ' +
    'moves with who is being dialled.' +
    '<br><br>' +
    '<b>First call</b> is the median gap between the lead being created ' +
    'and the first dial going out on that DID. Median, never mean: the ' +
    'distribution is bimodal — most leads are dialled within minutes, ' +
    'but one arriving after hours waits for the morning, and a mean ' +
    'reports neither. Only the first dial counts; a retry days later is ' +
    'not a response time. Calls join a lead on the last 10 digits, which ' +
    'resolves <b>94%</b> of dialled numbers; the rest show no figure ' +
    'rather than a guess.' +
    '<br><br>' +
    '<b>Best / worst hour</b> need at least 20 dials in the hour (or 2% ' +
    'of the DID\'s volume, whichever is larger) before an hour can ' +
    'qualify — otherwise the best hour is whichever one had two dials ' +
    'that both picked up.' +
    '<br><br>' +
    '<b>The AI benchmark is shown by attempt number, and that matters.</b> ' +
    'On headline averages the AI looks worse (<b>' + rate(aiTot()[1], aiTot()[0]) +
    '%</b> against <b>' + rate(oa, o) + '%</b>), but that compares ' +
    'different mixes: Origa carries a deep tail of retries that almost ' +
    'never connect. <b>On the first dial Origa is ahead — ' + f1(ai) +
    '% against ' + f1(sf) + '%.</b> Its advantage decays fast on ' +
    'retries where the agents hold up, so the honest read is per ' +
    'attempt, not in aggregate.' +
    '<br><br>' +
    '<b>Origa has no DID.</b> It runs outside SmartFlo — no dialler ' +
    'campaign, its own status list — so it is not a row in the table ' +
    'above; it only appears in the benchmark.' +
    '<br><br>' +
    '<b>Inbound is a different question</b> and rides the toggle rather ' +
    'than a second set of columns. Outbound tests whether <i>they</i> ' +
    'pick up (<b>' + rate(oa, o) + '%</b>); inbound tests whether ' +
    '<i>we</i> do (<b>' + rate(ia, i) + '%</b>). Putting them side by ' +
    'side invites reading them as comparable.' +
    '<br><br>' +
    '<b>There is no separate Outreach direction</b> in the records: ' +
    'SmartFlo labels every call either <i>inbound</i> or <i>callback</i>, ' +
    'so an outreach dial is logged as a callback like any other ' +
    'outbound call.';
})();

function aiTot() {
  let n = 0, a = 0;
  for (const r of (DD.att && DD.att.ai || [])) { n += r[1]; a += r[2]; }
  return [n, a];
}

renderDD();

// ── table 17: Agent productivity ───────────────────────────────────
// AM Date as rows, as on every other table here, with each month
// opening to the agents behind it. Two kinds of number sit side by
// side: call effort, from the SmartFlo records, and the outcome of the
// leads that agent qualified, from Zoho. The two systems name the same
// people differently and are reconciled on a normalised name.
//
// SmartFlo writes agent_name only on ANSWERED calls - the 127,201
// missed rows carry none - so there is no per-agent answer rate here
// and none is shown.
const AG = D.agents || { names: [], rows: [] };
// [agentIdx, monthIdx, dayOfMonth, calls, talkSecs, medianTalk,
//  daysActive, inbound, outbound, qualified, visited]
const AGC = { AG: 0, MON: 1, DOM: 2, N: 3, TALK: 4, MED: 5, DAYS: 6,
              IN: 7, OUT: 8, QUAL: 9, VIS: 10, BKD: 11 };
// The two systems write the same person differently - "Akansha" against
// "Akansha Dhingiya", "Jyoti Singh-Extension" against "Jyoti Singh". The
// builder joins them on this rule; the drill-down has to use the same
// one or it would open the wrong leads. A call-agent name that is only a
// first name matches the POC whose first name it is.
// Full name first. A first-name-only agent ("Akansha", "Rakhi") falls
// back to the POC whose first name it is, but ONLY when exactly one POC
// has it: "Anuj Yadav" and "Anuj Verma" are two people, and matching on
// "anuj" would hand one of them the other's visits.
const POC_BY_FIRST = (() => {
  const m = new Map();
  (DIM.poc || []).forEach(p => {
    const f = p.trim().toLowerCase().split(/\s+/)[0];
    if (!m.has(f)) m.set(f, []);
    if (!m.get(f).includes(p)) m.get(f).push(p);
  });
  return m;
})();
const agKey = v => {
  const n = (v || '').split('-Extension')[0].trim().toLowerCase();
  if (!n) return '';
  if (n.includes(' ')) return n;            // a full name matches as-is
  const only = POC_BY_FIRST.get(n);
  return only && only.length === 1 ? only[0].trim().toLowerCase() : n;
};
const t17st = { sort: 'n', open: null, gran: 'month', span: 'full', lim: K_LIMIT,
                mon: '', src: '', poc: new Set() };

// A plain multi-select, built here rather than through the Filters
// class: that class closes over the lead rows R, and these are agent
// aggregates with their own shape.
function pocMarkup() {
  const sel = t17st.poc;
  const label = !sel.size ? 'All' : sel.size === 1
    ? AG.names[[...sel][0]] : sel.size + ' selected';
  return '<div class="fg"><span class="fl">POC' +
    ' <span class="hint" title="Origa is listed as a POC: the AI ' +
    'qualifies leads like a person does, so it earns a row beside ' +
    'them.">?</span></span>' +
    '<div class="ms' + (sel.size ? ' on' : '') + '" id="t17_ms">' +
    '<button class="ms-btn" type="button" data-t17poc="1">' +
    '<span class="ms-val">' + esc(label) + '</span><i>▼</i></button>' +
    '</div></div>';
}

function t17PocPopup() {
  return '<div class="ms-pop">' +
    '<input class="ms-q" placeholder="Search…">' +
    '<div class="ms-acts"><a data-t17act="all">Select all</a>' +
    '<span>' + t17st.poc.size + ' of ' + AG.names.length + '</span>' +
    '<a data-t17act="none">Clear</a></div>' +
    '<div class="ms-list">' + AG.names.map((n, i) =>
      '<label class="ms-o"><input type="checkbox" data-t17p="' + i + '"' +
      (t17st.poc.has(i) ? ' checked' : '') + '><span>' + esc(n) +
      '</span></label>').join('') + '</div></div>';
}

function t17Filters() {
  document.getElementById('t17_filters').innerHTML =
    metricFilters('t17', t17st, {}, pocMarkup() +
      '<div class="fg" style="flex:0 0 auto"><span class="fl">Rank agents by' +
        ' <span class="hint" title="Applies to the agent rows inside a ' +
        'period.">?</span></span>' +
      '<div class="seg" data-t17sort="1">' +
        '<button class="sg' + (t17st.sort === 'n' ? ' on' : '') +
          '" data-s="n">Calls handled</button>' +
        '<button class="sg' + (t17st.sort === 'perday' ? ' on' : '') +
          '" data-s="perday">Calls per day</button>' +
        '<button class="sg' + (t17st.sort === 'talk' ? ' on' : '') +
          '" data-s="talk">Time on calls</button>' +
        '<button class="sg' + (t17st.sort === 'vis' ? ' on' : '') +
          '" data-s="vis">Visit rate</button>' +
      '</div></div>');
  // The strip is rebuilt whenever the POC picker changes, which recreates
  // the two searchable selects, so their callbacks are reattached here
  // rather than once at start-up.
  ssBind('t17mon', () => { t17st.open = null; renderAG(); });
  ssBind('t17src', () => renderAG());
}
t17Filters();

function renderAG() {
  const byMon = new Map();
  const byMonAg = new Map();
  // days active is a count of distinct days, not a sum: the rows are
  // now one per day, so adding their day counts would square it.
  const blank = () => ({ n: 0, talk: 0, med: [], dayset: new Set(),
                         inb: 0, qual: 0, vis: 0, bkd: 0 });
  const monSel = ssPick(t17st, 'mon');
  const srcSel = ssPick(t17st, 'src');
  // Lead Source lives on the lead, so it can only narrow the lead
  // columns. With a source picked, qualified and visits come from the
  // per-source rows instead; the call columns stay whole and the note
  // says so.
  const srcQV = new Map();
  if (srcSel)
    for (const r of (AG.src || [])) {
      if (!srcSel.has(r[2])) continue;
      if (monSel && !monSel.has(r[1])) continue;
      const k = r[0] + ':' + mGrainKey(t17st.gran, r[1]);
      let v = srcQV.get(k);
      if (!v) { v = [0, 0, 0]; srcQV.set(k, v); }
      v[0] += r[3]; v[1] += r[4]; v[2] += r[5] || 0;
    }
  for (const r of AG.rows) {
    if (monSel && !monSel.has(r[AGC.MON])) continue;
    if (t17st.poc.size && !t17st.poc.has(r[AGC.AG])) continue;
    if (t17st.span === 'ytd' && !mInTillDay(r[AGC.DOM])) continue;
    const m = mGrainKey(t17st.gran, r[AGC.MON]);
    let a = byMon.get(m);
    if (!a) { a = blank(); byMon.set(m, a); }
    let inner = byMonAg.get(m);
    if (!inner) { inner = new Map(); byMonAg.set(m, inner); }
    let b = inner.get(r[AGC.AG]);
    if (!b) { b = blank(); inner.set(r[AGC.AG], b); }
    const qv = srcSel == null ? [r[AGC.QUAL], r[AGC.VIS], r[AGC.BKD]]
      : (srcQV.get(r[AGC.AG] + ':' + m) && !b.srcDone
         ? srcQV.get(r[AGC.AG] + ':' + m) : [0, 0, 0]);
    if (srcSel) b.srcDone = true;
    for (const t of [a, b]) {
      t.n += r[AGC.N]; t.talk += r[AGC.TALK];
      if (r[AGC.N]) t.dayset.add(r[AGC.MON] + ':' + r[AGC.DOM]);
      t.inb += r[AGC.IN]; t.qual += qv[0]; t.vis += qv[1];
      t.bkd += qv[2];
      if (r[AGC.MED]) t.med.push(r[AGC.MED]);
    }
  }
  let months = [...byMon.keys()].sort((x, y) => x < y ? 1 : -1);

  const grand = blank();
  for (const m of months) {
    const a = byMon.get(m);
    grand.n += a.n; grand.talk += a.talk;
    a.dayset.forEach(d => grand.dayset.add(d));
    grand.inb += a.inb; grand.qual += a.qual; grand.vis += a.vis;
    grand.bkd += a.bkd;
    grand.med = grand.med.concat(a.med);
  }

  document.getElementById('t17_head').innerHTML =
    '<th class="c0">AM Date</th>' +
    '<th class="num">Calls handled</th>' +
    '<th class="num">Calls / day<span class="hsub">per active day</span></th>' +
    '<th class="num">Time on calls</th>' +
    '<th class="num">Typical call</th>' +
    '<th class="num">Qualified<span class="hsub">leads</span></th>' +
    '<th class="num">Visits<span class="hsub">share (count)</span></th>' +
    '<th class="num">Booked<span class="hsub">share (count)</span></th>';

  const cells = a =>
    '<td class="num"><b class="cn">' + num(a.n) + '</b></td>' +
    '<td class="num">' + (a.dayset.size
      ? (a.n / a.dayset.size).toFixed(1)
      : '<span class="dim">—</span>') + '</td>' +
    '<td class="num">' + (a.talk ? (a.talk / 3600).toFixed(1) + 'h'
      : '<span class="dim">—</span>') + '</td>' +
    '<td class="num">' + (a.med.length ? human(median(a.med))
      : '<span class="dim">—</span>') + '</td>' +
    '<td class="num">' + (a.qual ? num(a.qual)
      : '<span class="dim">—</span>') + '</td>' +
    '<td class="num' + (a.vis ? ' hit' : '') + '" data-vis="1">' + (a.vis
      ? '<span class="pc">' + rate(a.vis, a.qual) + '</span><i class="pct">%</i>' +
        '<span class="kcnt">(' + num(a.vis) + ')</span>'
      : '<span class="dim">—</span>') + '</td>' +
    // Booked is Subscribed - the deal closed. Shown against qualified
    // leads, as visits are, so the two read on one scale.
    '<td class="num' + (a.bkd ? ' hit' : '') + '" data-bkd="1">' + (a.bkd
      ? '<span class="pc">' + rate(a.bkd, a.qual) + '</span><i class="pct">%</i>' +
        '<span class="kcnt">(' + num(a.bkd) + ')</span>'
      : '<span class="dim">—</span>') + '</td>';

  const perDay = a => a.dayset.size ? a.n / a.dayset.size : 0;
  const visRate = a => a.qual ? a.vis / a.qual : 0;
  const agentsOf = m => [...byMonAg.get(m).entries()].sort((x, y) => {
    if (t17st.sort === 'perday') return perDay(y[1]) - perDay(x[1]);
    if (t17st.sort === 'talk') return y[1].talk - x[1].talk;
    if (t17st.sort === 'vis') return visRate(y[1]) - visRate(x[1]);
    return y[1].n - x[1].n;
  });

  const monthsAll = months;
  months = months.slice(0, t17st.lim);
  let html = '<tr class="gs"><td class="c0">Grand Summary:</td>' +
    cells(grand) + '</tr>';
  for (const m of months) {
    const open = t17st.open === m;
    html += '<tr class="mon t17m' + (open ? ' on' : '') +
      '" data-m="' + m + '" data-ag=""><td class="c0"><span class="tog">' +
      (open ? '−' : '+') + '</span>' +
      esc(mGrainLabel(t17st.gran, m)) + '</td>' + cells(byMon.get(m)) + '</tr>';
    if (open)
      for (const [ai, b] of agentsOf(m))
        html += '<tr class="t17d" data-m="' + m + '" data-ag="' + ai +
          '"><td class="c0">' + esc(AG.names[ai]) + '</td>' +
          cells(b) + '</tr>';
  }
  html += moreRow(8, months.length, monthsAll.length, 't17all', t17st.gran);
  document.getElementById('t17_body').innerHTML = months.length ? html :
    '<tr><td colspan="8" class="empty">No agent activity.</td></tr>';

  document.getElementById('t17_note').textContent =
    num(AG.names.length) + ' agents · ' + num(grand.n) + ' calls · ' +
    (grand.talk / 3600).toFixed(0) + 'h on calls · ' +
    (grand.qual ? rate(grand.vis, grand.qual) : '0') + '% of qualified ' +
    'leads visited · click a month for its agents';
}

// One delegated listener on the strip: it is rebuilt whenever the POC
// label changes, so handlers bound to its children would be lost.
document.getElementById('t17_filters').addEventListener('click', e => {
  const sg = e.target.closest('[data-t17sort="1"] .sg');
  if (sg && sg.dataset.s !== t17st.sort) {
    e.stopPropagation();
    t17st.sort = sg.dataset.s;
    sg.parentNode.querySelectorAll('.sg')
      .forEach(x => x.classList.toggle('on', x === sg));
    renderAG();
    return;
  }
  const open = e.target.closest('[data-t17poc]');
  if (open) {
    e.stopPropagation();
    const wrap = document.getElementById('t17_ms');
    const had = wrap.querySelector('.ms-pop');
    document.querySelectorAll('.ms-pop.open').forEach(x => x.remove());
    if (had) return;
    wrap.insertAdjacentHTML('beforeend', t17PocPopup());
    const pop = wrap.querySelector('.ms-pop');
    pop.classList.add('open');
    placePopup(pop);
    return;
  }
  const act = e.target.closest('[data-t17act]');
  if (act) {
    e.stopPropagation();
    if (act.dataset.t17act === 'all')
      AG.names.forEach((_, i) => t17st.poc.add(i));
    else t17st.poc.clear();
    t17Filters(); renderAG();
    return;
  }
});
document.getElementById('t17_filters').addEventListener('change', e => {
  const cb = e.target.closest('[data-t17p]');
  if (cb) {
    const i = +cb.dataset.t17p;
    if (cb.checked) t17st.poc.add(i); else t17st.poc.delete(i);
    const btn = document.querySelector('#t17_ms .ms-val');
    if (btn) btn.textContent = !t17st.poc.size ? 'All'
      : t17st.poc.size === 1 ? AG.names[[...t17st.poc][0]]
      : t17st.poc.size + ' selected';
    document.getElementById('t17_ms')
      .classList.toggle('on', t17st.poc.size > 0);
    renderAG();
    return;
  }
});
bindViewBy('t17', t17st, () => { t17st.open = null; renderAG(); });
document.getElementById('t17_body').addEventListener('click', e => {
  // The visits figure opens the leads behind it, on the month row and
  // on an agent row alike - the agent table is aggregated, so the leads
  // come from the lead rows, matched on the same normalised name the
  // builder used to join the two rosters.
  const vc = e.target.closest('td.hit[data-vis],td.hit[data-bkd]');
  if (vc) {
    const wantBooked = vc.hasAttribute('data-bkd');
    e.stopPropagation();
    const tr = vc.closest('tr');
    const gk = tr.dataset.m;            // grain key, may span months
    const months = DIM.month
      .map((_, i) => i)
      .filter(i => mGrainKey(t17st.gran, i) === gk);
    const ai = tr.dataset.ag;
    // Match the table exactly: it counts leads this agent QUALIFIED that
    // went on to visit, so the drill must apply the same two filters.
    // On the month row, "all agents" still means the call-centre roster,
    // not every POC in Zoho - otherwise the sheet opens more leads than
    // the figure above it claims.
    // Origa is a POC in this table but is not named in
    // Lead_Qualified_POC, so its leads are found by the AI verdict
    // flag instead. The month row is the union of both, which is what
    // the figure above it counts.
    const AI_NAME = 'Origa (AI)', NO_POC = 'Outside the call desk';
    const nm = ai === '' ? null : AG.names[+ai];
    const isAI = nm === AI_NAME;
    const isNone = nm === NO_POC;
    const who = (nm === null || isAI || isNone) ? null : agKey(nm);
    // A period row must open only the agents the POC filter is showing,
    // or picking Origa and clicking the month opened everyone's leads.
    const picked = t17st.poc.size
      ? AG.names.filter((_, i) => t17st.poc.has(i)) : AG.names;
    const wantAI = picked.includes(AI_NAME);
    const wantNone = picked.includes(NO_POC);
    const roster = new Set(picked
      .filter(n => n !== AI_NAME && n !== NO_POC).map(agKey));
    // "On the desk" has to be decided the same way the builder decides
    // it, or a drill disagrees with the figure it opened. An agent name
    // may be a PREFIX of the Zoho one - "Gagan Preet" against "Gagan
    // Preet Kaur Gandhi" - and a lead tagged "(referral)" or "(owner)"
    // never reached the desk at all.
    const onDesk = p => {
      const k = (p || '').toLowerCase().trim();
      if (!k || / \((referral|owner)\)$/.test(k)) return false;
      return [...roster].some(a => k === a || k.startsWith(a + ' ') ||
        a.startsWith(k + ' '));
    };
    const noPoc = r => !onDesk(DIM.poc[r[POC]]);
    // The Lead Source picker narrows the qualified / visits / booked
    // columns, so the leads behind them must be narrowed the same way -
    // without this, filtering to Referral and clicking the figure
    // opened every source's visits.
    const srcPick = ssPick(t17st, 'src');
    const rows = D.rows.filter(r => (wantBooked ? r[BKD] : r[VIS]) === 1 &&
      months.includes(r[MONTH]) &&
      (!srcPick || srcPick.has(r[SRC])) &&
      r[STAT] === ST_Q &&
      (isAI ? r[AIQ] === 1
       : isNone ? noPoc(r)
       : who === null ? (onDesk(DIM.poc[r[POC]]) ||
                         (wantAI && r[AIQ] === 1) ||
                         (wantNone && noPoc(r)))
       : onDesk(DIM.poc[r[POC]]) &&
         (DIM.poc[r[POC]] || '').toLowerCase().startsWith(who.split(' ')[0])));
    openDrill(rows, wantBooked ? 'Booked' : 'Visits',
      (ai !== '' ? AG.names[+ai]
        : t17st.poc.size === 1 ? picked[0]
        : t17st.poc.size ? t17st.poc.size + ' selected'
        : 'all agents') + ' · ' +
      mGrainLabel(t17st.gran, gk));
    return;
  }
  if (e.target.closest('tr.t17d')) return;
  const tr = e.target.closest('tr.t17m');
  if (!tr) return;
  // The row key is a grain key ("2026-10", "2027-Q3"), not a month
  // index: coercing it with + gave NaN and the row never opened.
  const m = tr.dataset.m;
  t17st.open = t17st.open === m ? null : m;
  renderAG();
});

document.getElementById('t17_about').innerHTML = (() => {
  let n = 0, talk = 0, q = 0, v = 0;
  for (const r of AG.rows) {
    n += r[AGC.N]; talk += r[AGC.TALK]; q += r[AGC.QUAL]; v += r[AGC.VIS];
  }
  return '<b>What this counts.</b> Every <b>answered</b> call by the ' +
    'agent who took it, and the leads that agent qualified — <b>' +
    num(AG.names.length) + '</b> agents, <b>' + num(n) + '</b> calls, ' +
    '<b>' + (talk / 3600).toFixed(0) + '</b> hours on the phone, <b>' +
    num(q) + '</b> leads qualified of which <b>' + num(v) + '</b> (' +
    rate(v, q) + '%) reached a visit. <b>Click a month</b> for its agents.' +
    '<br><br>' +
    '<b>Two systems, one roster.</b> The call records name the agent on ' +
    'the call; the leads name the POC who qualified them. They write the ' +
    'same people differently — “Akansha” against ' +
    '“Akansha Dhingiya”, “Jyoti Singh-Extension” ' +
    'against “Jyoti Singh” — so the two are matched on a ' +
    'normalised name. All 16 call agents resolve to exactly one POC.' +
    '<br><br>' +
    '<b>Calls / day</b> divides by the days that row was active, so on ' +
    'an agent row it is that person’s daily rate and on a period ' +
    'row it is the whole team’s. The two are not comparable with ' +
    'each other, which is why the agents sit inside the period rather ' +
    'than beside it.' +
    '<br><br>' +
    '<b>A period row is the sum of its agents</b>, so a lead that both ' +
    'Origa and a person worked counts on both their rows and twice in ' +
    'the total. The leads behind the figure are de-duplicated, which is ' +
    'why opening a period can show one or two fewer than the number ' +
    'above it.' +
    '<br><br>' +
    '<b>Visits</b> counts a qualified lead whose Dedicated Stage reached ' +
    '<b>Visit</b>, <b>Negotiation</b> or <b>Subscribed</b> — the ' +
    'later stages imply the visit happened. ' +
    '<br><br>' +
    '<b>There is no answer rate here, deliberately.</b> SmartFlo writes ' +
    'the agent name only on calls that were <i>answered</i>; the 127,201 ' +
    'missed rows carry none, so dividing answered by answered would give ' +
    'every agent 100%.' +
    '<br><br>' +
    '<b>Not in this export:</b> logged-in or available hours, wrap-up ' +
    'and idle time. <b>Time on calls</b> is talk time, not a shift, so ' +
    'it cannot be read as utilisation. <b>Typical call</b> is the median ' +
    'answered call, which resists the long tail a mean would follow.';
})();

renderAG();

// ── Outreach ───────────────────────────────────────────────────────
// Resurrected leads the team called again and qualified, by the month
// they were resurrected. Each month opens into its cities; the Booked
// cell opens the leads themselves, which link out to Zoho.
//
// Closed months carry the figures the Zoho pivot reported rather than a
// live reading - see build_kra.py. The city rows underneath are always
// live, so they can sum to a little more than the month line above them.
const OUT = (D.out && D.out.rows) || [];
const t18st = { open: new Set(), lim: K_LIMIT };

// id, LeadID_Auto, company, owner, product, city, date
const OUT_COLS = {
  zoho: r => D.idp.zoho + r[0],
  lead: r => D.idp.auto + r[1],
  co:   r => r[2],
  poc:  r => r[3],
  prod: r => r[4],
  stat: r => r[5],
  when: r => r[6],
  pocHead: 'Owner',
};

function renderOutreach() {
  const head = document.getElementById('t18_head');
  if (!head) return;
  head.innerHTML =
    '<th class="c0">Month<span class="hsub">AM date</span></th>' +
    '<th class="num">Total<span class="hsub">leads</span></th>' +
    '<th class="num">Handled<span class="hsub">of total</span></th>' +
    '<th class="num">Consultant<span class="hsub">1–20 seats</span></th>' +
    '<th class="num">Enterprise<span class="hsub">20+ seats</span></th>' +
    '<th class="num">Visited<span class="hsub">of handled</span></th>' +
    '<th class="num">Booked<span class="hsub">of visited</span></th>';

  // Every rate is against the step before it, so each column answers
  // "how many survived this stage" rather than a share of the top.
  const cell = (v, of) => '<td class="num"><b class="cn">' + num(v) +
    '</b>' + (of ? '<span class="kcnt">' + rate(v, of) + '%</span>' : '') +
    '</td>';
  const metrics = (a, bk, m) =>
    cell(a[0]) + cell(a[2], a[0]) + cell(a[3]) + cell(a[4]) +
    cell(a[5], a[2]) +
    '<td class="num">' + (a[6] && bk && bk.length
      ? '<b class="cn"><a href="#" class="olink" data-obk="' + esc(m) +
        '">' + num(a[6]) + '</a></b>'
      : '<b class="cn">' + num(a[6]) + '</b>') +
    (a[5] ? '<span class="kcnt">' + rate(a[6], a[5]) + '%</span>' : '') +
    '</td>';

  let html = '';
  const tot = [0, 0, 0, 0, 0, 0, 0];
  for (const r of OUT) for (let i = 0; i < 7; i++) tot[i] += r[1 + i];
  html += '<tr class="gs"><td class="c0">Grand Summary:</td>' +
    metrics(tot, null, '') + '</tr>';

  const outShown = OUT.slice(0, t18st.lim);
  for (const r of outShown) {
    const m = r[0], a = r.slice(1, 8), cities = r[8] || [], bk = r[9] || [];
    const open = t18st.open.has(m);
    html += '<tr class="mon"><td class="c0">' +
      '<a href="#" class="otog" data-omon="' + esc(m) + '">' +
      (open ? '&minus;' : '+') + '</a> ' + esc(mLabel(m)) + '</td>' +
      metrics(a, bk, m) + '</tr>';
    if (!open) continue;
    for (const c of cities)
      html += '<tr class="ocity"><td class="c0">' + esc(c[0]) + '</td>' +
        metrics(c.slice(1, 8), null, '') + '</tr>';
  }
  html += moreRow(7, outShown.length, OUT.length, 't18all');
  document.getElementById('t18_body').innerHTML = html ||
    '<tr><td colspan="7" class="empty">No outreach leads.</td></tr>';

  document.getElementById('t18_note').textContent =
    num(tot[0]) + ' leads \u00b7 ' + num(tot[2]) + ' handled \u00b7 ' +
    num(tot[6]) + ' booked \u00b7 ' + OUT.length + ' months';
}

document.getElementById('t18_body').addEventListener('click', e => {
  const tg = e.target.closest('[data-omon]');
  if (tg) {
    e.preventDefault();
    const m = tg.dataset.omon;
    if (t18st.open.has(m)) t18st.open.delete(m); else t18st.open.add(m);
    renderOutreach();
    return;
  }
  const bk = e.target.closest('[data-obk]');
  if (!bk) return;
  e.preventDefault();
  const m = bk.dataset.obk;
  const row = OUT.find(r => r[0] === m);
  if (row && (row[9] || []).length)
    openDrill(row[9], 'Booked \u00b7 ' + mLabel(m), 'outreach', OUT_COLS);
});

document.getElementById('t18_about').innerHTML =
  '<p>Leads that had gone cold, were called again by the outreach team, ' +
  'and qualified. Dated by when the lead was <b>resurrected</b>, not ' +
  'when it was first created - most of these were created years ' +
  'earlier.</p>' +
  '<p><b>Handled</b> is a lead passed to the sales team: a lost lead ' +
  'sits with Vinayak, and when outreach qualifies it the allocation ' +
  'flag is set and the owner changes. <b>Consultant</b> and ' +
  '<b>Enterprise</b> split the handled leads at 20 seats.</p>' +
  '<p><b>Visited</b> and <b>Booked</b> read the Dedicated stage. Each ' +
  'percentage is against the step before it, so they read as a funnel. ' +
  'Click a month to open its cities, or a Booked count to list the ' +
  'leads.</p>';

renderOutreach();

// ── table 19: Origa call funnel ────────────────────────────────────
// Dial to verdict on one line per month. The table deliberately changes
// denominator halfway across and says so in the header, because the two
// halves count different things:
//
//   Dialled / Picked up / Conversation   one row per CALL
//   Qualified / Transferred / Not qual.  one row per LEAD
//
// A lead dialled six times carries its verdict on all six call rows, so
// dividing 431 qualified by 2,503 dials would mix units and understate
// the rate by the average attempt count. The lead half counts distinct
// phones instead, which is what `phoneIdx` is carried for.
//
// Conversation is >30s AS A SHARE OF CONNECTED, not of dialled: it asks
// "once they picked up, did we get a conversation?". Blending it into
// dials would hide which of the two failures happened - nobody answered,
// or they answered and hung up.
const T19C = { MON: 0, ST: 1, PROD: 3, DUR: 5, VD: 6, PH: 7, DAY: 8 };
const T19_TALK = 30;
const t19st = { gran: 'month', span: 'full', prod: '', lim: K_LIMIT };

// Week IS offered here, unlike the other Other-Metrics tables: those
// aggregate by month and have nothing finer to split, but every Origa
// row carries its own date (dims.day), so a week key is real rather
// than a month relabelled.
document.getElementById('t19_filters').innerHTML =
  viewByMarkup('t19', true, t19st) +
  ssMarkup('t19prod', 'Product', 'All products',
           ((D.ai && D.ai.dims && D.ai.dims.product) || []), t19st, 'prod',
           'The product on the lead Origa was calling about. ' +
           '(unmatched) is a call whose number carries no lead in this ' +
           'window - it is kept rather than dropped, so the dialled ' +
           'count still ties to the call log.');

function renderFunnel() {
  const A3 = D.ai || { dims: {}, rows: [] };
  const months = (A3.dims && A3.dims.month) || [];
  const days = (A3.dims && A3.dims.day) || [];
  const stats = (A3.dims && A3.dims.status) || [];
  const verds = (A3.dims && A3.dims.verdict) || [];
  const ci = stats.indexOf(AI_CONNECTED);
  // Week reads the call's own date; every other grain rolls the month up.
  const keyOf = r => {
    const d = days[r[T19C.DAY]];
    if (t19st.gran === 'week') return d ? isoWeekOf(d) : null;
    return pKeyM(t19st.gran, months[r[T19C.MON]]);
  };
  // Till date cuts every period at the point this one has reached, so a
  // part-finished month is compared against the same slice of the whole
  // ones rather than against their totals.
  const cut = t19st.span === 'ytd';
  const tillKeep = r => {
    if (!cut) return true;
    const d = days[r[T19C.DAY]];
    if (!d) return true;
    if (t19st.gran === 'week') {
      const wd = new Date(d + 'T00:00:00Z').getUTCDay() || 7;
      return TODAY.week === undefined || wd <= TODAY.week;
    }
    const dom = +d.slice(8, 10);
    if (t19st.gran === 'month') return !TODAY.month || dom <= TODAY.month;
    if (t19st.gran === 'quarter') {
      const mi = (+d.slice(5, 7) - 1) % 3;
      return TODAY.quarter === undefined || mi * 31 + dom <= TODAY.quarter;
    }
    const mi = (+d.slice(5, 7) + 8) % 12;   // FY starts in April
    return TODAY.year === undefined || mi * 31 + dom <= TODAY.year;
  };

  // Zoho writes the handover verdict two ways - it added the unprefixed
  // 'Transferred to Human' in Nov 2026 beside the older 'ATC ' form.
  // They are one outcome, so they are summed into one column; splitting
  // them would report a Zoho formatting change as a business signal.
  const isXfer = v => v === 'ATC Transferred to Human' ||
                      v === 'Transferred to Human';

  const by = new Map();
  const blank = () => ({ n: 0, c: 0, t: 0,
                         q: new Set(), x: new Set(), nq: new Set(),
                         all: new Set() });
  const prodSel = ssPick(t19st, 'prod');
  for (const r of A3.rows) {
    if (prodSel && !prodSel.has(r[T19C.PROD])) continue;
    if (!tillKeep(r)) continue;
    const k = keyOf(r);
    if (k == null) continue;
    let a = by.get(k);
    if (!a) { a = blank(); by.set(k, a); }
    a.n++;
    if (r[T19C.ST] === ci) {
      a.c++;
      if (r[T19C.DUR] > T19_TALK) a.t++;
    }
    // Lead-level: one phone counted once however often it was dialled.
    const ph = r[T19C.PH];
    if (ph >= 0) {
      a.all.add(ph);
      const v = verds[r[T19C.VD]];
      if (v === 'Qualified') a.q.add(ph);
      else if (isXfer(v)) a.x.add(ph);
      else if (v === 'Not_Qualified') a.nq.add(ph);
    }
  }

  const keys = [...by.keys()].sort((x, y) => x < y ? 1 : -1);
  const grand = blank();
  for (const k of keys) {
    const a = by.get(k);
    grand.n += a.n; grand.c += a.c; grand.t += a.t;
    for (const s of ['q', 'x', 'nq', 'all'])
      a[s].forEach(p => grand[s].add(p));
  }

  document.getElementById('t19_head').innerHTML =
    '<th class="c0">AM Date</th>' +
    '<th class="num">Dialled<span class="usub">calls</span></th>' +
    '<th class="num">Picked up<span class="hsub">share (count)</span></th>' +
    '<th class="num">Conversation<span class="hsub">&gt;30s, of picked up</span></th>' +
    '<th class="num split">Qualified<span class="usub">leads</span></th>' +
    '<th class="num">Not qualified<span class="hsub">share (count)</span></th>' +
    '<th class="num">Transferred<span class="hsub">to a human</span></th>';

  // share (count), with the denominator named by the caller rather than
  // assumed - the two halves of this table do not share one.
  const cell = (v, n, cls) => '<td class="num' + (cls ? ' ' + cls : '') + '">' +
    (n ? '<span class="pc">' + rate(v, n) + '</span><i class="pct">%</i>' +
         '<span class="kcnt">(' + num(v) + ')</span>'
       : '<span class="dim">\u2014</span>') + '</td>';

  const line = (a, lbl, cls) =>
    '<tr' + (cls ? ' class="' + cls + '"' : '') + '>' +
    '<td class="c0">' + lbl + '</td>' +
    '<td class="num"><b class="cn">' + num(a.n) + '</b></td>' +
    cell(a.c, a.n) +
    cell(a.t, a.c) +
    cell(a.q.size, a.all.size, 'split') +
    cell(a.nq.size, a.all.size) +
    cell(a.x.size, a.all.size) +
    '</tr>';

  const keysAll19 = keys;
  const keys19 = keys.slice(0, t19st.lim);
  let html = keys19.length ? line(grand, 'Grand Summary:', 'gs') : '';
  for (const k of keys19) html += line(by.get(k), pLabelG(t19st.gran, k));
  html += moreRow(7, keys19.length, keysAll19.length, 't19all', t19st.gran);
  sortMark('t19_head', t19st);

  document.getElementById('t19_body').innerHTML = html ||
    '<tr><td colspan="7" class="empty">No Origa calls in this selection.</td></tr>';

  document.getElementById('t19_note').textContent =
    num(grand.n) + ' dialled \u00b7 ' + num(grand.all.size) + ' leads \u00b7 ' +
    (grand.n ? rate(grand.c, grand.n) : '0') + '% picked up';
}

bindViewBy('t19', t19st, renderFunnel);
ssBind('t19prod', renderFunnel);
renderFunnel();

document.getElementById('t19_about').innerHTML =
  '<b>Two denominators, on purpose.</b> The first three columns count ' +
  '<b>calls</b>; the last three count <b>leads</b>. The divider marks ' +
  'where it changes. A lead dialled six times carries its verdict on all ' +
  'six call rows, so a verdict share over dials would be wrong \u2014 ' +
  'the lead half counts each number once.' +
  '<br><br>' +
  '<b>Conversation</b> is a call over ' + T19_TALK + ' seconds, as a share ' +
  'of the calls that were <b>picked up</b>. Read down the row: pickup is ' +
  'whether anyone answered, conversation is whether they stayed.' +
  '<br><br>' +
  '<b>Transferred</b> merges Zoho\u2019s two spellings of the same outcome ' +
  '(<i>ATC Transferred to Human</i> and <i>Transferred to Human</i>, the ' +
  'latter new in Nov 2026). They are one thing.' +
  '<br><br>' +
  'The three verdict columns need not sum to 100%: a lead can still be ' +
  'under qualification, or carry no verdict at all.';

// ── click-to-sort, for every table on the page ─────────────────────
// Generic and DOM-level on purpose: each table builds its own rows with
// its own renderer, so a per-table sort would mean touching a dozen
// render functions. This sorts the rows already in the tbody, which
// works whatever produced them.
//
// What it must NOT disturb:
//   tr.gs      the Grand Summary, pinned to the top whatever the sort
//   tr.ocity   drill-down children, which belong under their parent
//   tr.t16d    the same idea on the DID/agent tables
//   .empty     the no-rows placeholder
//
// The sort key is read from the cell's own text, with the number pulled
// out of "33.46% (3,404)" - the percentage is what the eye is ranking,
// not the count beside it. A cell with no number sorts as -Infinity so
// the em-dashes gather at one end instead of scattering.
// table id -> its renderer, so a third click can restore the original
// order instead of leaving the table in whatever sort it was last given.
const SORT_REDRAW = {
  t16_table: () => renderDD(),
  t19_table: () => renderFunnel(),
};
const SORT_SKIP = 'gs ocity t16d t17d t18d empty'.split(' ');
const sortKeyOf = td => {
  if (!td) return { n: -Infinity, s: '' };
  // An explicit sort value always wins. Some columns CANNOT be sorted on
  // what they display: acElapsed prints mixed units, so "45s", "20 min"
  // and "193.2 days" would rank by their leading number and put seconds
  // above days; a date reading "5 Jun 10:06am" would sort on the 5. Those
  // cells carry data-sv with the underlying seconds or epoch, set by the
  // renderer that knows the real value.
  const sv = td.dataset && td.dataset.sv;
  if (sv !== undefined && sv !== '') {
    const v = parseFloat(sv);
    if (!isNaN(v)) return { n: v, s: (td.textContent || '').trim().toLowerCase() };
  }
  const pc = td.querySelector('.pc');
  const txt = (pc ? pc.textContent : td.textContent) || '';
  const m = txt.replace(/,/g, '').match(/-?\d+(\.\d+)?/);
  return { n: m ? parseFloat(m[0]) : -Infinity, s: txt.trim().toLowerCase() };
};
function sortTable(tbl, ci, dir) {
  const body = tbl.tBodies[0];
  if (!body) return;
  const all = [...body.rows];
  // The drill sheet names its placeholder .drill-empty, not .empty, so
  // without this a click on a no-rows sheet would "sort" the message.
  if (all.some(r => r.querySelector('.empty, .drill-empty'))) return;
  // Rows that must not move, remembered with the index they sat at so
  // they can be put back exactly where they were.
  const pinned = [];
  const movable = [];
  all.forEach((r, i) => {
    const cls = r.className || '';
    if (SORT_SKIP.some(c => cls.split(/\s+/).includes(c))) pinned.push([i, r]);
    else movable.push(r);
  });
  movable.sort((a, b) => {
    const x = sortKeyOf(a.cells[ci]), y = sortKeyOf(b.cells[ci]);
    if (x.n !== y.n) return dir === 'asc' ? x.n - y.n : y.n - x.n;
    return dir === 'asc' ? x.s.localeCompare(y.s) : y.s.localeCompare(x.s);
  });
  const out = movable.slice();
  for (const [i, r] of pinned) out.splice(i, 0, r);
  const frag = document.createDocumentFragment();
  out.forEach(r => frag.appendChild(r));
  body.appendChild(frag);
  renumber(tbl);
}

// A leading S.No / rank column counts POSITION, so it has to be rewritten
// after a sort - otherwise row 1 keeps the number of whatever used to sit
// there and the sheet reads as though nothing moved. Only a column the
// renderer filled with 1..n is touched: the check below refuses anything
// that is not already that exact sequence, so a real numeric first column
// (Attempts, Leads) is never overwritten.
function renumber(tbl) {
  const body = tbl.tBodies[0];
  if (!body) return;
  const head = tbl.tHead && tbl.tHead.rows[0];
  const h0 = head && head.cells[0];
  if (!h0 || !/^(s\.?\s*no|#|rank)\b/i.test((h0.textContent || '').trim()))
    return;
  const rows = [...body.rows];
  const cells = rows.map(r => r.cells[0]).filter(Boolean);
  if (cells.length !== rows.length) return;
  const was = cells.map(c => (c.textContent || '').trim());
  if (!was.every((v, i) => v === String(i + 1))) return;
  cells.forEach((c, i) => { c.textContent = String(i + 1); });
}
// One delegated listener for the whole page: tables are re-rendered
// constantly, so binding per-header would leak handlers on every redraw.
document.addEventListener('click', e => {
  const th = e.target.closest('.dt thead th, .drill-tbl thead th');
  if (!th) return;
  const tbl = th.closest('table');
  const tr = th.parentNode;
  if (!tbl || !tbl.tBodies.length) return;
  const ci = [...tr.children].indexOf(th);
  if (ci < 0) return;
  // Third click returns the table to the order its renderer produced.
  const was = tr.dataset.sortCol === String(ci) ? tr.dataset.sortDir : '';
  const dir = was === 'desc' ? 'asc' : was === 'asc' ? '' : 'desc';
  tr.dataset.sortCol = dir ? String(ci) : '';
  tr.dataset.sortDir = dir;
  if (!dir) {
    // Re-running the renderer is the only honest way back to the
    // original order, and every table on this page exposes one.
    const r = SORT_REDRAW[tbl.id];
    if (r) { r(); return; }
  }
  sortTable(tbl, ci, dir || 'desc');
  tr.querySelectorAll('th').forEach(x => x.classList.remove('sa', 'sd'));
  if (dir) th.classList.add(dir === 'asc' ? 'sa' : 'sd');
});
// The drill sheet rebuilds its header on every open and every keystroke
// in the filter box, which wipes both the arrow and the stored direction.
// Clearing the state is the honest thing: a fresh sheet is in renderer
// order, so an arrow left over from the last one would be a lie.
function drillSortReset() {
  const tr = document.getElementById('dHead');
  if (!tr) return;
  tr.dataset.sortCol = '';
  tr.dataset.sortDir = '';
}

// Re-applies the arrow after a redraw wipes the header's classes.
function sortMark(headId, st) {
  const tr = document.getElementById(headId);
  if (!tr || !tr.dataset.sortDir) return;
  const ci = +tr.dataset.sortCol;
  const th = tr.children[ci];
  if (th) th.classList.add(tr.dataset.sortDir === 'asc' ? 'sa' : 'sd');
}

// ══════════════════════════════════════════════════════════════════════
//  ACTION TAB  — the worklist: what is breaching, and who
// ══════════════════════════════════════════════════════════════════════
// Outbound is the response SLA on a new lead: how fast the 1st, 2nd and
// 3rd attempt went out, then whether the lead settled in time. Every
// figure is read off the SAME touchpoint rows the Attempts table uses
// (D.tp), with the same exclusive-bucket arithmetic, so a card and that
// table can never disagree about what a "2nd attempt" is.
//
// A breach is counted over every lead that REACHED that attempt, not
// just the ones that stopped there. The Attempts table buckets a lead
// into the step it settled at, which is right for a median; for a
// worklist it would hide a late 2nd attempt on any lead that went on to
// a 3rd. Both readings are defensible - this one answers "who did we
// keep waiting", which is what a worklist is for.

const AC_SLA = [
  { k: 'a1', step: 0, lim: 900,  label: '1st attempt > 15 min',
    note: 'first touch later than 15 minutes after the lead arrived' },
  { k: 'a2', step: 1, lim: 1800, label: '2nd attempt > 30 min',
    note: 'gap from the 1st touch to the 2nd longer than 30 minutes' },
  { k: 'a3', step: 2, lim: 3600, label: '3rd attempt > 1 hr',
    note: 'gap from the 2nd touch to the 3rd longer than 1 hour' },
];
const AC_SETTLE = 5400;          // 1.5 hours, the target for half of all leads
const AC_SETTLE_TARGET = 50;     // ...and the share that has to meet it
const AC_OPEN_DAYS = 3;          // show leads open longer than this

// Statuses that mean the lead has reached a verdict. Anything else is
// still in the funnel and still someone's job.
const AC_SETTLED = ['Qualified', 'Not_Qualified', 'Junk']
  .map(s => DIM.status.indexOf(s)).filter(i => i >= 0);
const AC_FUNNEL = ['Not Contacted', 'Attempt to contacted', 'Request Callback']
  .map(s => DIM.status.indexOf(s)).filter(i => i >= 0);

// The tab's own filter state. Defaults match the Attempts table's own:
// the two sales products over the last six months, agent-made touches.
// Product defaults to the two sales products, as every other headline on
// this page does, so the Action cards and the Attempts table open on the
// same book rather than quietly differing by the service products.
// `win` is the DAY window and it OVERRIDES the month picker when set.
// The two cannot both be live: "last 4 days" and "Dec 2026" are different
// questions and silently intersecting them would show four days of one
// month and call it both. 0 means the month picker is in charge.
// ── The date picker, shared by both Action panels ──────────────────────
//
// One control replacing the old six-button Window segment. That segment
// could only say "today / yesterday / this week / last 8 days / this
// month / by month" - every span pinned to today, with no way to reach a
// particular day, and no way to ask for a week that was not this one.
//
// This works in REAL DATES throughout. A grain says what one step is
// worth; the stepper walks the data a grain at a time; `All` is the
// whole feed and `Custom` an arbitrary span. Both panels get their own
// instance, because the two tabs are looking at different questions and
// the user may well want a day on one and a month on the other.
const DP_FIRST = IB.days.length ? IB.days[0] : '2026-06-01';
const DP_LAST  = IB.days.length ? IB.days[IB.days.length - 1] : DP_FIRST;

const dpParse = s => new Date(s + 'T00:00:00');
const dpStr = d => d.getFullYear() + '-' +
  String(d.getMonth() + 1).padStart(2, '0') + '-' +
  String(d.getDate()).padStart(2, '0');
const dpAdd = (s, n) => { const d = dpParse(s); d.setDate(d.getDate() + n);
                          return dpStr(d); };
const dpClamp = s => s < DP_FIRST ? DP_FIRST : s > DP_LAST ? DP_LAST : s;
// Monday-start, matching the ISO week the rest of the page uses.
const dpMonday = s => dpAdd(s, -((dpParse(s).getDay() + 6) % 7));
const dpMonth1 = s => s.slice(0, 8) + '01';
const dpMonthEnd = s => {
  const d = dpParse(s); d.setMonth(d.getMonth() + 1, 0); return dpStr(d);
};
const DP_DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dpDay = s => {
  const d = dpParse(s);
  return DP_DOW[d.getDay()] + ' \u00b7 ' + d.getDate() + ' ' +
    d.toLocaleDateString('en-GB', { month: 'short' }) + ' ' + d.getFullYear();
};
const dpShort = s => {
  const d = dpParse(s);
  return d.getDate() + ' ' + d.toLocaleDateString('en-GB', { month: 'short' });
};

// A picker's state: the grain, the anchor date it sits on, and - for
// Custom only - an explicit from/to.
function dpInit(k, home) {
  // Opens on TODAY at day grain: the question people come to this panel
  // with is "what has happened so far today", and an All-time default
  // answered a different one. `home` is kept as the newest day carrying
  // a full day's volume, used only to warn when today is still filling.
  return { k: k, g: 'day', at: DP_LAST, home: home || DP_LAST,
           a: DP_FIRST, b: DP_LAST };
}
// The inclusive [from, to] a picker currently means.
function dpSpan(st) {
  if (st.g === 'all')   return [DP_FIRST, DP_LAST];
  if (st.g === 'custom') return [st.a <= st.b ? st.a : st.b,
                                 st.a <= st.b ? st.b : st.a];
  if (st.g === 'day')   return [st.at, st.at];
  if (st.g === 'd3')    return [dpAdd(st.at, -2), st.at];
  if (st.g === 'week')  { const m = dpMonday(st.at);
                          return [m, dpAdd(m, 6)]; }
  return [dpMonth1(st.at), dpMonthEnd(st.at)];   // month
}
// True when a picker's span reaches today - used to flag that the figures
// are a part-day, since the build cuts mid-working-day.
function dpTouchesToday(st) {
  const [, b] = dpSpan(st);
  const t = new Date();
  const today = t.getFullYear() + '-' +
    String(t.getMonth() + 1).padStart(2, '0') + '-' +
    String(t.getDate()).padStart(2, '0');
  return b >= today;
}
// What the stepper prints between its arrows.
function dpLabel(st) {
  const [a, b] = dpSpan(st);
  if (st.g === 'all') return dpShort(a) + ' \u2013 ' + dpShort(b) + ' ' +
                             dpParse(b).getFullYear();
  if (st.g === 'day') return dpDay(st.at);
  if (st.g === 'd3' || st.g === 'week')
    return dpShort(a) + ' \u2013 ' + dpShort(b) + ' ' +
           dpParse(b).getFullYear();
  return dpParse(st.at).toLocaleDateString('en-GB',
    { month: 'long', year: 'numeric' });
}
// Step one grain. Returns false when the move would leave the data, so
// the arrow can disable rather than silently do nothing.
function dpStep(st, dir) {
  if (st.g === 'all' || st.g === 'custom') return false;
  const n = st.g === 'day' ? 1 : st.g === 'd3' ? 3
          : st.g === 'week' ? 7 : 0;
  let next;
  if (n) next = dpAdd(st.at, dir * n);
  else { const d = dpParse(st.at); d.setMonth(d.getMonth() + dir, 1);
         next = dpStr(d); }
  // A span counts as reachable while any part of it is inside the feed.
  const probe = Object.assign({}, st, { at: next });
  const [a, b] = dpSpan(probe);
  if (b < DP_FIRST || a > DP_LAST) return false;
  st.at = next;
  return true;
}
function dpCanStep(st, dir) {
  return dpStep(Object.assign({}, st), dir);
}

const DP_GRAINS = [['day', 'Daily'], ['d3', 'Last 3 days'],
                   ['week', 'Weekly'], ['month', 'Monthly'],
                   ['all', 'All'], ['custom', 'Custom']];

function dpRender(st, host) {
  const el = document.getElementById(host);
  if (!el) return;
  const seg = '<div class="dp-seg">' + DP_GRAINS.map(([g, lab]) =>
    '<button type="button" class="dp-g' + (st.g === g ? ' on' : '') +
    '" data-g="' + g + '">' + lab + '</button>').join('') + '</div>';
  const body = st.g === 'custom'
    ? '<span class="dp-cust"><input class="dp-in" type="date" data-dp="a"' +
      ' value="' + st.a + '" min="' + DP_FIRST + '" max="' + DP_LAST + '">' +
      '<span class="dp-to">to</span>' +
      '<input class="dp-in" type="date" data-dp="b" value="' + st.b +
      '" min="' + DP_FIRST + '" max="' + DP_LAST + '"></span>'
    : '<span class="dp-nav">' +
      '<button type="button" class="dp-ar" data-s="-1" aria-label="Previous"' +
      (dpCanStep(st, -1) ? '' : ' disabled') + '>\u2039</button>' +
      '<span class="dp-lab">' + dpLabel(st) + '</span>' +
      '<button type="button" class="dp-ar" data-s="1" aria-label="Next"' +
      (dpCanStep(st, 1) ? '' : ' disabled') + '>\u203a</button></span>';
  el.innerHTML = seg + body;
}

// Wires a picker to its host once; `onChange` redraws whatever it feeds.
function dpBind(st, host, onChange) {
  const el = document.getElementById(host);
  if (!el) return;
  el.addEventListener('click', e => {
    const g = e.target.closest('[data-g]');
    if (g) {
      const was = st.g;
      st.g = g.dataset.g;
      // Landing on a grain from All or Custom has no meaningful anchor
      // to keep, so it starts at the newest day that actually carries
      // data. Today is usually near-empty until the feed catches up,
      // and opening a worklist on a blank panel reads as broken. The
      // arrows still reach today; this only sets where a grain starts.
      if (st.g !== 'all' && st.g !== 'custom') {
        if (was === 'all' || was === 'custom') st.at = st.home || DP_LAST;
        st.at = dpClamp(st.at);
      }
      dpRender(st, host); onChange();
      return;
    }
    const a = e.target.closest('[data-s]');
    if (a && !a.disabled) {
      if (dpStep(st, +a.dataset.s)) { dpRender(st, host); onChange(); }
    }
  });
  el.addEventListener('change', e => {
    const i = e.target.closest('[data-dp]');
    if (!i) return;
    st[i.dataset.dp] = dpClamp(i.value || (i.dataset.dp === 'a'
      ? DP_FIRST : DP_LAST));
    dpRender(st, host); onChange();
  });
  dpRender(st, host);
}

const acst = { mon: new Set(), prod: new Set(defaultProdIdx()),
               chan: 'agent', work: 'any' };
// The outbound panel's own picker. Opens on All, which is what the
// month picker used to mean when no window was set.
// The newest day that carries a normal day's volume. Today and often
// yesterday are partial until the feed catches up - today held 3 leads
// against a ~300/day norm at the time of writing - so a Daily view
// anchored on today opens empty and reads as a bug. The threshold is a
// quarter of the median day, which is low enough to accept a quiet day
// and high enough to reject a half-synced one.
const acHome = (() => {
  const byAge = new Map();
  for (const r of TP.rows) byAge.set(r[TPAGE], (byAge.get(r[TPAGE]) || 0) + 1);
  if (!byAge.size) return DP_LAST;
  const counts = [...byAge.values()].sort((a, b) => a - b);
  const med = counts[counts.length >> 1];
  const ages = [...byAge.keys()].sort((a, b) => a - b);
  const hit = ages.find(a => byAge.get(a) >= med / 4);
  const d = new Date(); d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - (hit == null ? 0 : hit));
  return dpClamp(dpStr(d));
})();
const acdp = dpInit('ac', acHome);
// TPAGE is an age in days - 0 is today. The picker speaks real dates,
// so a span becomes an inclusive age range by measuring both ends
// against today. Measured off the clock at read time, like the old
// windows were, so a page left open overnight re-reads correctly.
const acNow = () => new Date();
function acAgeRange() {
  const [a, b] = dpSpan(acdp);
  const t = acNow(); t.setHours(0, 0, 0, 0);
  const age = d => Math.round((t - dpParse(d)) / 86400000);
  return [age(b), age(a)];   // newer date is the SMALLER age
}
// True while the picker is narrower than the whole feed - the month
// picker is only in charge when it is not.
const acWindowed = () => acdp.g !== 'all';

// Every window is a CALENDAR span, expressed as an inclusive range of
// age -> a real date, so a note can name the span rather than say "8 days".
const acAgeDate = a => {
  const d = acNow();
  d.setDate(d.getDate() - a);
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
};
// The freshest lead the feed holds. Used only to WARN that a window
// reaches past the data, never to move the window.
const AC_AGE0 = TP.rows.length
  ? TP.rows.reduce((m, r) => Math.min(m, r[TPAGE]), 1e9) : 0;

// Seconds -> "15m", "1.8h", "46s" - the same shape the Attempts table prints.
function acDur(s) {
  if (s == null) return '–';
  if (s < 90) return Math.round(s) + 's';
  if (s < 5400) return Math.round(s / 60) + 'm';
  if (s < 86400) return (Math.round(s / 360) / 10) + 'h';
  return (Math.round(s / 8640) / 10) + 'd';
}
function acMedian(v) {
  if (!v.length) return null;
  const a = v.slice().sort((x, y) => x - y), m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

// The rows the OPEN card counts. A lead open over 3 days cannot be
// found inside a 4-day window - only the oldest day of it qualifies -
// so this card ignores the day window and always reads the month scope.
// Anything else would print a one-day figure under a four-day heading.
// Working hours, judged on WHEN THE LEAD ARRIVED - the same rule the
// Attempts table uses, and the only one that makes the cards readable:
// a 15-minute SLA on a lead that landed at 11pm is a staffing question,
// not a response-time one, and mixing the two hid both. TPWORK is set in
// build_kra.py from the creation hour against WORK_FROM/WORK_TO (10-19,
// every day), so the cut is on arrival and does not move when the
// follow-ups did.
const acWorkKeep = r =>
  acst.work === 'any' || r[TPWORK] === (acst.work === 'in' ? 1 : 0);

function acOpenRows() {
  return TP.rows.filter(r =>
    (!acst.mon.size  || acst.mon.has(r[TPM])) &&
    (!acst.prod.size || acst.prod.has(r[TPP])) &&
    acWorkKeep(r));
}

// Which touchpoint rows the tab is looking at.
function acRows() {
  // A date span replaces the month test rather than narrowing it: "4 Dec"
  // and "December" are different questions and intersecting them silently
  // would show one day and label it a month.
  const [lo, hi] = acAgeRange(), win = acWindowed();
  return TP.rows.filter(r =>
    (win ? (r[TPAGE] >= lo && r[TPAGE] <= hi)
         : (!acst.mon.size || acst.mon.has(r[TPM]))) &&
    (!acst.prod.size || acst.prod.has(r[TPP])) &&
    acWorkKeep(r));
}
// A touch counts for this step only if it is the right channel, and -
// past the first - follows a touch of that channel too. Same rule as the
// Attempts table's keepOne, so "Agent first" means the same thing here.
const AC_AGENT = 1, AC_AI = 0;
// When the CUSTOMER rang us first, no outbound attempt was owed, so the
// lead sits out the attempt SLAs entirely - it is not scored fast and it
// is not scored slow, because there is no attempt to time. Excusing it
// is not the same as dropping its first touch: doing that would expose
// whatever outbound call came next and book 647 fresh "breaches" against
// leads we never had to chase.
//
// The lead still counts in every other card, in the journey table and in
// the chain, where the inbound call remains a real contact.
function acKeep(r, i) {
  if (r[TPINB]) return false;
  if (acst.chan === 'any') return i < tpLen(r);
  const want = acst.chan === 'ai' ? AC_AI : AC_AGENT;
  if (i >= tpLen(r) || tpCh(r, i) !== want) return false;
  return i === 0 ? true : tpCh(r, i - 1) === want;
}
function acGap(r, i) {
  const n = tpLen(r);
  if (i === 0) return n ? tpAt(r, 0) : null;
  return n >= i + 1 ? tpAt(r, i) - tpAt(r, i - 1) : null;
}

// Everything the five cards need, in one pass over the rows.
function acStats() {
  const rows = acRows();
  const out = { rows: rows, sla: {}, n: rows.length };
  AC_SLA.forEach(s => { out.sla[s.k] = { reached: [], breach: [], waits: [] }; });
  const settled = [], late = [];
  for (const r of rows) {
    AC_SLA.forEach(s => {
      if (!acKeep(r, s.step)) return;
      const g = acGap(r, s.step);
      if (g == null) return;
      const b = out.sla[s.k];
      b.reached.push(r); b.waits.push(g);
      if (g > s.lim) b.breach.push(r);
    });
    const st = r[TPST], n = tpLen(r);
    if (AC_SETTLED.includes(st) && n > 0) {
      // Time to settle is creation -> the touch it settled at, which is
      // the last one on the row. Not the gap between touches.
      const t = tpAt(r, n - 1);
      settled.push(r);
      if (t > AC_SETTLE) late.push(r);
    }
  }
  // Age in days at build time. The card promises "open over 3 days", so
  // it has to test age - counting every in-funnel lead would put leads
  // that arrived this morning on a chase list. Counted over its OWN
  // row set, which is never the day window: see acOpenRows.
  const open = acOpenRows().filter(r =>
    AC_FUNNEL.includes(r[TPST]) && r[TPAGE] > AC_OPEN_DAYS);
  out.settled = settled; out.late = late; out.open = open;
  out.openN = acOpenRows().length;
  out.metPct = settled.length
    ? Math.round((settled.length - late.length) / settled.length * 100) : null;
  return out;
}

// Drill columns for a touchpoint row. Same accessor shape as LEAD_COLS,
// so the sheet, its filter box and Copy lead IDs all work unchanged.
// Company and POC are not on a touchpoint row, so they read as em dashes
// rather than being faked.
const AC_COLS = {
  zoho: () => '',
  lead: r => (r[TPAUTO] ? D.idp.auto + r[TPAUTO] : '—'),
  co:   () => '—',
  poc:  () => '—',
  prod: r => DIM.product[r[TPP]],
  stat: r => DIM.status[r[TPST]],
  when: r => mLabel(DIM.month[r[TPM]]),
  pocHead: 'POC',
};

// ── Attempt drill-down: one row per lead, timed ───────────────────────
//
// The SLA cards are about a GAP, so the sheet behind one shows the two
// ends of that gap and the span between them. For the 1st attempt the
// opening end is the lead arriving; for every later one it is the
// previous touch. Same three columns either way, only the heading and
// the left-hand timestamp change.
const ORD = n => n + (n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th');

// A touch offset (seconds since creation) as a real clock time.
// TPCRT is unix MINUTES, so it is scaled back up here.
const tpClock = (r, secs) => {
  const d = new Date((r[TPCRT] * 60 + secs) * 1000);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) +
    ' ' + d.toLocaleTimeString('en-GB',
      { hour: 'numeric', minute: '2-digit', hour12: true })
      .replace(' ', '').toLowerCase();
};

// A gap in seconds, written the way the Attempts table writes one.
const acElapsed = s => {
  if (s == null) return '–';
  if (s < 60) return Math.round(s) + 's';
  if (s < 5400) return Math.round(s / 60) + ' min';
  if (s < 86400) return (Math.round(s / 360) / 10) + ' hrs';
  return (Math.round(s / 8640) / 10) + ' days';
};

// Built per card, because the columns name the step they are about.
function acAttemptCols(step) {
  const n = step + 1;
  return {
    // Kept so the filter box and Copy lead IDs keep working: both read
    // these accessors, not the rendered cells.
    zoho: r => (r[TPZID] >= 0 ? D.idp.zoho + r[TPZID] : ''),
    lead: r => (r[TPAUTO] ? D.idp.auto + r[TPAUTO] : '—'),
    co:   () => '',
    poc:  () => '',
    prod: r => DIM.product[r[TPP]],
    stat: r => DIM.status[r[TPST]],
    when: r => mLabel(DIM.month[r[TPM]]),
    heads: ['S.No', 'Lead ID',
            step === 0 ? 'Lead Created' : ORD(step) + ' Attempt',
            ORD(n) + ' Attempt', 'Time Elapsed'],
    cells: (r, i) => {
      const from = step === 0 ? 0 : tpAt(r, step - 1);
      const to = tpAt(r, step);
      const zid = r[TPZID] >= 0 ? D.idp.zoho + r[TPZID] : '';
      const id = r[TPAUTO] ? D.idp.auto + r[TPAUTO] : '—';
      return [
        '<td class="dim">' + (i + 1) + '</td>',
        '<td>' + (zid
          ? '<a href="https://crm.zoho.com/crm/tab/Leads/' + zid +
            '" target="_blank" rel="noopener">' + esc(id) + '</a>'
          : esc(id)) + '</td>',
        // data-sv carries what the column MEANS, because none of these
        // three sort correctly on their printed text: the two clocks read
        // "5 Jun 10:06am" and the elapsed column mixes s / min / hrs /
        // days. Minutes since epoch for the clocks, seconds for the gap.
        '<td class="dim" data-sv="' + (r[TPCRT] * 60 + from) + '">' +
          esc(tpClock(r, from)) + '</td>',
        '<td data-sv="' + (r[TPCRT] * 60 + to) + '">' +
          esc(tpClock(r, to)) + '</td>',
        '<td data-sv="' + (to - from) + '"><b>' +
          esc(acElapsed(to - from)) + '</b></td>',
      ];
    },
  };
}

// The open card's scope line: the same as acWhere but never the day
// window, so a drill-down cannot claim a scope it did not use.
// The Open card reads the month scope whatever the picker says, so its
// drill-down must describe that scope rather than the picked span.
function acWhereMon() {
  const save = acdp.g;
  acdp.g = 'all';
  const s = acWhere();
  acdp.g = save;
  return s;
}

function acWhere() {
  const bits = [];
  if (acWindowed()) {
    bits.push(dpLabel(acdp));
  } else bits.push(acst.mon.size
    ? [...acst.mon].map(i => mLabel(DIM.month[i])).join(', ')
    : 'all months');
  if (acst.prod.size)
    bits.push([...acst.prod].map(i => DIM.product[i]).join(', '));
  bits.push(acst.chan === 'any' ? 'any channel'
    : acst.chan === 'ai' ? 'AI first' : 'Agent first');
  if (acst.work !== 'any')
    bits.push(acst.work === 'in' ? 'arrived in working hours'
                                 : 'arrived outside working hours');
  return bits.join(' · ');
}

function renderActionCards() {
  const a = acStats();
  const host = document.getElementById('ocards');
  if (!a.n) {
    // An empty window is usually the feed, not the filters: the lead
    // extract runs behind the call feed, so "Today" can be legitimately
    // empty hours into the day. Say which it is rather than leaving a
    // blank panel that reads as breakage.
    const lagged = acWindowed() && acAgeRange()[0] < AC_AGE0;
    host.innerHTML = '<div class="hc-empty">' +
      (lagged
        ? 'No leads yet for ' + dpLabel(acdp) + '. The lead feed ' +
          'currently reaches ' + acAgeDate(AC_AGE0) + '; calls are more ' +
          'current than leads, so this fills in on the next sync.'
        : 'No leads match these filters.') + '</div>';
    acAboutNote(null);
    return;
  }
  const card = (k, label, big, sub) =>
    '<button type="button" class="hcard" data-ac="' + k + '">' +
    '<span class="hc-l">' + label + '</span>' +
    '<span class="hc-v">' + big + '</span>' +
    '<span class="hc-s">' + sub + '</span></button>';

  let html = AC_SLA.map(s => {
    const b = a.sla[s.k];
    const pc = b.reached.length
      ? Math.round(b.breach.length / b.reached.length * 100) : 0;
    return card(s.k, s.label, num(b.breach.length),
      pc + '% of ' + num(b.reached.length) + ' · median ' +
      acDur(acMedian(b.waits)));
  }).join('');

  // Settle card states the target, because the number only means
  // something against it: 40% met is a miss when the bar is 50%.
  const met = a.metPct;
  html += card('settle', 'Not settled in 1.5 hrs', num(a.late.length),
    (met == null ? 'no settled leads' :
      met + '% met the 1.5 hr bar · target ' + AC_SETTLE_TARGET + '%'));
  // This card names its own scope, because it is deliberately not the
  // one the other four are on whenever a day window is active.
  html += card('open', 'Open over ' + AC_OPEN_DAYS + ' days', num(a.open.length),
    'still in funnel · ' + num(acWindowed() ? a.openN : a.n) + ' leads' +
    (acWindowed() ? ' (all months)' : ' in scope'));
  host.innerHTML = html;

  // The scope used to open a four-line caption under the cards. Only
  // this part of it changed as you filtered, so only this part stays on
  // screen - as chips in the panel header - and the standing caveats
  // move behind the panel's "i".
  acAboutNote(met);
}

function acAboutNote(met) {
  const el = document.getElementById('ac_about');
  if (!el) return;
  el.innerHTML =
    '<span class="ip-h">How these five cards are counted</span>' +
    '<p>Scope: <b>' + acWhere() + '</b>' +
    (met == null ? '' : ', ' + (met < AC_SETTLE_TARGET
      ? '<b>' + (AC_SETTLE_TARGET - met) + ' points below</b> the ' +
        AC_SETTLE_TARGET + '% target'
      : '<b>meeting</b> the ' + AC_SETTLE_TARGET + '% target')) + '.</p>' +
    '<p>A breach counts <b>every lead that reached that attempt</b>, so a ' +
    'late 2nd attempt still counts when the lead went on to a 3rd. The ' +
    'medians are over the same reached population, not over the breaches ' +
    'alone.</p>' +
    '<p>Time to settle runs from the lead <b>arriving</b> to the touch it ' +
    'settled at. The bar is ' + AC_SETTLE_TARGET + '% within 1.5 hrs' +
    (met == null ? '' : ', and ' + met + '% is being met') + '.</p>' +
    '<p>Open leads are counted by status; their age comes from the build, ' +
    'refreshed every 3 hours' +
    (acWindowed() && (acAgeRange()[1] - acAgeRange()[0]) < AC_OPEN_DAYS
      ? ', and that card alone <b>ignores the date picker</b> — a lead ' +
        'open over ' + AC_OPEN_DAYS + ' days cannot be found inside ' +
        dpLabel(acdp)
      : '') + '.</p>' +
    (acWindowed() && acAgeRange()[0] < AC_AGE0
      ? '<p><b>The lead feed reaches ' + acAgeDate(AC_AGE0) + '</b>, so ' +
        'this window is short by its most recent day. Calls are more ' +
        'current than leads; it fills in on the next sync.</p>'
      : '') +
    // Today is still being worked: the span is a part-day, so its counts
    // are not comparable with a finished day's and a dip is not a drop.
    (dpTouchesToday(acdp)
      ? '<p><b>This span includes today</b>, which is still running — ' +
        'the build cut at ' + esc(M.built) + '. Counts here are a ' +
        'part-day and will keep rising; compare them with the same hour ' +
        'of an earlier day, not with a full one.</p>'
      : '');
}

document.getElementById('ocards').addEventListener('click', e => {
  const b = e.target.closest('[data-ac]');
  if (!b) return;
  const k = b.dataset.ac, a = acStats(), w = acWhere();
  if (k === 'settle')
    return openDrill(a.late, 'Not settled within 1.5 hrs', w, AC_COLS);
  if (k === 'open')
    return openDrill(a.open, 'Open over ' + AC_OPEN_DAYS + ' days',
      acWindowed() ? acWhereMon() : w, AC_COLS);
  const s = AC_SLA.find(x => x.k === k);
  // Worst breach first: the sheet is a worklist, and the lead that waited
  // longest is the one to pick up. Sorted on a copy - a.sla is rebuilt
  // each click, but the arrays inside it are the same rows the cards count.
  if (s) openDrill(
    a.sla[k].breach.slice().sort((x, y) => acGap(y, s.step) - acGap(x, s.step)),
    s.label, w + ' · ' + s.note, acAttemptCols(s.step));
});

// ── the tab's filter strip ────────────────────────────────────────────
// Month and Product reuse the shared select-strip so they behave like
// every other filter on the page; First touch is the same three-way
// segment the Attempts table carries, because it is the same question.
document.getElementById('ac_filters').innerHTML =
  ssMarkup('acprod', 'Product', 'All products', DIM.product,
           acst, 'prod') +
  '<div class="fg" style="flex:0 0 auto"><span class="fl">First touch</span>' +
  '<div class="seg" data-acfirst="1">' +
    [['any', 'Any'], ['ai', 'AI first'], ['agent', 'Agent first']]
      .map(([k, lbl]) => '<button class="sg' +
        (acst.chan === k ? ' on' : '') + '" data-f="' + k + '">' +
        lbl + '</button>').join('') +
  '</div></div>' +
  // A segment, not a dropdown: three options fit the strip, and it is the
  // same shape as First touch beside it, which is also a one-of-N cut on
  // the lead rather than on the touches.
  '<div class="fg" style="flex:0 0 auto"><span class="fl">Lead arrived' +
    ' <span class="hint" title="' + esc(M.work || '') + '. Judged on when ' +
    'the LEAD arrived, not when it was worked, so a period’s leads ' +
    'are the same set however the touches that followed were timed. ' +
    'An after-hours lead has no one on to answer it, so its first-attempt ' +
    'clock starts against a shift that has not begun.">?</span></span>' +
  '<div class="seg" data-acwork="1">' +
    [['any', 'Any time'], ['in', 'Working hours'], ['out', 'Outside']]
      .map(([k, lbl]) => '<button class="sg' +
        (acst.work === k ? ' on' : '') + '" data-w="' + k + '">' +
        lbl + '</button>').join('') +
  '</div></div>';

// The outbound picker is now the only date control on this panel.
dpBind(acdp, 'ac_dp', renderActionCards);

document.querySelector('[data-acfirst]').addEventListener('click', e => {
  const b = e.target.closest('[data-f]');
  if (!b) return;
  acst.chan = b.dataset.f;
  b.parentNode.querySelectorAll('.sg').forEach(x =>
    x.classList.toggle('on', x === b));
  renderActionCards();
});

document.querySelector('[data-acwork]').addEventListener('click', e => {
  const b = e.target.closest('[data-w]');
  if (!b || b.dataset.w === acst.work) return;
  acst.work = b.dataset.w;
  b.parentNode.querySelectorAll('.sg').forEach(x =>
    x.classList.toggle('on', x === b));
  renderActionCards();
});

// The select strips call back through the shared machinery, which looks
// for a redraw on the registered id.
ssBind('acprod', renderActionCards);

// ── Inbound section ───────────────────────────────────────────────────
// The callback worklist, carried over from Inbound Flow v2. Every card
// opens the MOBILE NUMBERS behind it, which is the whole point: a count
// of unreached callers you cannot dial is just a number.
//
// Built from cb.work - declared up by the Speed of First Callback table,
// which reads the same rows: one row per missed NUMBER, keyed off the
// same miss-to-callback walk, so the two cannot disagree about who was
// missed.

// The four buckets v2 uses. Each is a different failure, and they want
// different things done about them, which is why they are four cards
// rather than one "unreached" figure:
//   none    nobody has dialled this number at all
//   low     dialled once or twice and dropped - the cheapest to fix
//   mid     properly worked and still not reached
//   high    10+ dials with nothing to show; stop, or try another channel
const AI_CARDS = [
  { k: 'none', label: '0 callbacks made',
    test: a => a === 0,
    note: 'missed, and never dialled back' },
  { k: 'low', label: 'Under 3 attempts',
    test: a => a > 0 && a < 3,
    note: 'dialled once or twice, then dropped' },
  { k: 'mid', label: 'Under 10 attempts',
    test: a => a >= 3 && a < 10,
    note: 'worked, still not reached' },
  { k: 'high', label: '10+ attempts unreached',
    test: a => a >= 10,
    note: 'ten or more dials, never connected' },
];

// Numbers are shown in full - the point is to dial them. There is no
// company or product on a call record, so those read as em dashes
// rather than being invented.
// Worklist row: [number, dayIdx, attempts, reached, waitSecs,
//                missMin, [attemptMins]]
const WLMISS = 5, WLATS = 6;

// phone_key in build_kra.py keeps the last 10 digits, because that is what
// joins across Smartflo and Zoho. It is not what you dial, so the country
// code goes back on for display only - the copied value and the filter
// still work off the stored key. Shared by the callback worklist and the
// funnel drill, so one caller reads the same in both.
const fnPhone = v => /^\d{10}$/.test(v) ? '+91 ' + v : (v || '');

// A unix MINUTE as a clock time, the same shape tpClock prints.
const wlClock = m => {
  if (m == null) return '—';
  const d = new Date(m * 60000);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) +
    ' ' + d.toLocaleTimeString('en-GB',
      { hour: 'numeric', minute: '2-digit', hour12: true })
      .replace(' ', '').toLowerCase();
};

// The same timed breakdown the outbound cards get, in the terms a
// callback list is actually worked in: when they rang, when we last
// tried, and how long that gap has run. A number never dialled back has
// no second end to its gap, so the elapsed column measures to NOW -
// which is the number that decides whether to pick it up.
const AI_ATT_COLS = {
  zoho: () => '',
  lead: r => r[0],
  co: () => '', poc: () => '', prod: () => '',
  stat: r => (r[2] === 0 ? 'Never dialled'
    : r[2] + ' attempt' + (r[2] === 1 ? '' : 's')),
  when: r => dLabel(CB.days[r[1]]),
  noun: 'number',
  heads: ['S.No', 'Phone', 'Attempts', 'Last Missed', 'Last Attempt',
          'Time Elapsed'],
  cells: (r, i) => {
    const ats = r[WLATS] || [];
    const last = ats.length ? ats[ats.length - 1] : null;
    const miss = r[WLMISS];
    // Never dialled: the clock is still running, so measure to now and
    // say so, rather than printing a dash that reads as "no data".
    const secs = last != null ? (last - miss) * 60
                              : (Date.now() / 1000 - miss * 60);
    return [
      '<td class="dim">' + (i + 1) + '</td>',
      '<td><b>' + esc(fnPhone(r[0])) + '</b></td>',
      '<td class="dim">' + r[2] + '</td>',
      // Same reason as the attempt sheet: clocks and a mixed-unit gap.
      // "never dialled" has no timestamp, so it sorts to the bottom
      // rather than being read as the year 1970.
      '<td class="dim" data-sv="' + (miss * 60) + '">' +
        esc(wlClock(miss)) + '</td>',
      '<td data-sv="' + (last != null ? last * 60 : '') + '">' +
        (last != null ? esc(wlClock(last))
          : '<span class="dim">never dialled</span>') + '</td>',
      '<td data-sv="' + Math.round(secs) + '"><b>' +
        esc(acElapsed(secs)) + '</b>' +
        (last == null ? ' <span class="dim">waiting</span>' : '') + '</td>',
    ];
  },
};

const AI_COLS = {
  zoho: () => '',
  lead: r => r[0],
  co:   () => '—',
  poc:  () => '—',
  prod: () => '—',
  stat: r => (r[2] === 0 ? 'Never dialled'
    : r[2] + ' attempt' + (r[2] === 1 ? '' : 's')),
  when: r => dLabel(CB.days[r[1]]),
  pocHead: 'Agent',
  noun: 'number',
  nolink: true,
};

// Unreached only. A caller who was reached needs nothing done, however
// many dials it took, so they do not belong on a worklist.
// The inbound worklist's own picker. It narrows INSIDE whatever the
// Inbound tab's AM Date / Weekday pickers already allow, so the two
// never contradict: this panel can only ever show a subset of what the
// Inbound tab is scoped to.
// Same idea on the worklist, but it only needs a day with any work on
// it at all: a callback list with one name is still a list.
const aiHome = (() => {
  let best = null;
  for (const r of WL) {
    if (r[3]) continue;
    const d = CB.days[r[1]];
    if (d && (best === null || d > best)) best = d;
  }
  return best ? dpClamp(best) : DP_LAST;
})();
const aidp = dpInit('ai', aiHome);
const aiInSpan = day => {
  if (aidp.g === 'all') return true;
  const [a, b] = dpSpan(aidp);
  return day >= a && day <= b;
};
const aiRows = () => WL.filter(r => !r[3] && ibKeep(CB.days[r[1]]) &&
                                    aiInSpan(CB.days[r[1]]));

function renderAICards() {
  const rows = aiRows();
  const host = document.getElementById('acards');
  if (!rows.length) {
    host.innerHTML = '<div class="hc-empty">No unreached callers in this ' +
      'period.</div>';
    const ab = document.getElementById('ai_about');
    if (ab) ab.innerHTML = '<span class="ip-h">Who is on this worklist</span>' +
      '<p>Callers who rang in, were missed, and have not been reached since. ' +
      'Scope follows the AM Date and Weekday pickers on the Inbound tab.</p>';
    return;
  }
  const groups = {};
  for (const c of AI_CARDS) groups[c.k] = [];
  for (const r of rows) {
    const c = AI_CARDS.find(x => x.test(r[2]));
    if (c) groups[c.k].push(r);
  }
  host.innerHTML = AI_CARDS.map(c => {
    const g = groups[c.k];
    return '<button type="button" class="hcard" data-ai="' + c.k + '">' +
      '<span class="hc-l">' + c.label + '</span>' +
      '<span class="hc-v">' + num(g.length) + '</span>' +
      '<span class="hc-s">' + Math.round(g.length / rows.length * 100) +
      '% of unreached · ' + c.note + '</span></button>';
  }).join('');

  // The oldest miss still unreached, because a worklist is only urgent
  // if something on it has been sitting there.
  let oldest = null;
  for (const r of rows) {
    const d = CB.days[r[1]];
    if (!oldest || d < oldest) oldest = d;
  }
  const dialled = rows.filter(r => r[2] > 0).length;
  const ab = document.getElementById('ai_about');
  if (ab) ab.innerHTML =
    '<span class="ip-h">Who is on this worklist</span>' +
    '<p><b>' + num(rows.length) + '</b> callers were missed and still have ' +
    'not been reached — ' + num(rows.length - dialled) + ' never ' +
    'dialled back, ' + num(dialled) + ' dialled without connecting' +
    (oldest ? ', the oldest waiting since <b>' + dLabel(oldest) + '</b>' : '') +
    '.</p>' +
    '<p>Reached callers are <b>not listed</b>: however many dials it took, ' +
    'there is nothing left to do about them. The four cards split the same ' +
    'unreached population by how hard it has already been worked.</p>' +
    '<p>Showing <b>' + dpLabel(aidp) + '</b>. This panel narrows inside ' +
    'the <b>AM Date</b> and <b>Weekday</b> pickers on the Inbound tab, so ' +
    'it can only ever show a subset of what that tab is scoped to.</p>' +
    (dpTouchesToday(aidp)
      ? '<p><b>This span includes today</b>, which is still running — the ' +
        'build cut at ' + esc(M.built) + '. More missed calls will land ' +
        'before the day ends.</p>'
      : '');
}

document.getElementById('acards').addEventListener('click', e => {
  const b = e.target.closest('[data-ai]');
  if (!b) return;
  const c = AI_CARDS.find(x => x.k === b.dataset.ai);
  if (!c) return;
  // Longest-waiting first: same worklist logic as the outbound sheets.
  const wlAge = r => {
    const ats = r[WLATS] || [];
    const last = ats.length ? ats[ats.length - 1] : null;
    return last != null ? (last - r[WLMISS]) * 60
                        : Date.now() / 1000 - r[WLMISS] * 60;
  };
  openDrill(aiRows().filter(r => c.test(r[2]))
              .sort((x, y) => wlAge(y) - wlAge(x)),
            c.label, c.note + ' · unreached', AI_ATT_COLS);
});

renderActionCards();

// ── Inbound hour-of-day and callback funnel ────────────────────────────
// Three readings the Inbound Call Flow page carries and this one did not:
// where in the day the answer rate falls over, the same hours as counts,
// and how far down the callback ladder a missed caller gets.
//
// All three read pre-aggregated rows built in the SAME pass as the daily
// figures above, so a column here can never disagree with the table it
// sits under: summing a day's 24 hours reproduces its ib row exactly.
const IBH = IB.hours || [];
const FN = D.cb.funnel || [], FN_LAD = D.cb.lad || 5;

// The staffed window, read off the data rather than assumed: every call
// before 9 AM or after 6 PM is tagged 'After Hours Missed' and
// answers at 0%. Grading those hours would name 8 AM the worst hour on
// the page, which is not a performance fact - nobody is on. They are
// kept in full on their own row below, where they read as the staffing
// question they are.
// 9 AM to 7 PM, matching WORK_FROM/WORK_TO in build_kra.py. HR_TO is
// INCLUSIVE here (isOffice tests h <= HR_TO) where the Python pair is
// half-open, so 19 in both places means the same last hour: 7 PM.
// This used to be 18, which dropped the 7 PM hour out of the graded
// grid while build_kra.py was still counting it as working time.
const HR_FROM = 9, HR_TO = 19;
const isOffice = h => h >= HR_FROM && h <= HR_TO;
const hr1 = h => {
  const ap = h < 12 ? 'AM' : 'PM', t = h % 12 || 12;
  return t + ' ' + ap;
};
// Shared by both hour tables: the four SmartFlo buckets, short enough to
// head a column.
const HB_SHORT = ['Answered', 'Agent missed',
                  'Queue missed<span class="hsub">within hours</span>',
                  'After Hours Missed<span class="hsub">no one on</span>'];

// ── Answer Rate by Hour ────────────────────────────────────────────────
// A period down the side, hours across. The cell is that hour's answer
// rate, shaded by how far it falls - the point is to find the hour that
// goes dark, not to read a precise number out of a cell.
const hmpd = pdInit();
const hmst = { gran: 'month', dow: new Set(), mon: new Set(), seg: new Set(),
               lim: K_LIMIT };

document.getElementById('hm_filters').innerHTML =
  '<div class="fg" style="flex:0 0 auto"><span class="fl">View by</span>' +
  '<div class="seg" data-hmgran="1">' +
    '<button class="sg" data-g="day">Day</button>' +
    '<button class="sg" data-g="week">Week</button>' +
    '<button class="sg on" data-g="month">Month</button>' +
    '<button class="sg" data-g="dow">Weekday</button>' +
  '</div></div>' +
  pdMarkup('hmpd', hmpd, IB.days) +
  monMarkup('hm', hmst) +
  dowMarkup('hm', hmst) +
  segMarkup('hm', hmst) +
  rangeMarkup('hm', IB_DAY_MIN, IB_DAY_MAX);
pdBind('hmpd', hmpd, IB.days, () => renderHM());
ssBind('hmdow', () => renderHM());
// This table's own range, independent of the tab-wide one above.
(rangeRedraws.hm || (rangeRedraws.hm = [])).push(() => renderHM());
ssBind('hmseg', () => renderHM());
ssBind('hmmon', () => renderHM());

const HM_DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const hmKey = d => {
  if (hmst.gran === 'day') return d;
  if (hmst.gran === 'month') return d.slice(0, 7);
  if (hmst.gran === 'week') return isoWeekOf(d);
  return String(dowIdx(d));
};
const hmLabel = k => hmst.gran === 'day' ? dLabel(k)
  : hmst.gran === 'week' ? pWeek(k)
  : hmst.gran === 'month' ? mLabel(k)
  : HM_DOW[+k];

function renderHM() {
  const hours = [];
  for (let h = HR_FROM; h <= HR_TO; h++) hours.push(h);
  // key -> hour -> [calls, answered]
  const acc = new Map();
  for (const r of IBH) {
    const d = ibDate(r[0]);
    if (!ibKeep(d)) continue;
    // This table's own period pick - the chosen day, week or month.
    if (!rngKeep('hm', d)) continue;   // this table's own range
    if (!pdKeep(hmpd, d)) continue;
    if (!segKeep(hmst, r[2])) continue;
    if (!dowKeep(hmst, d)) continue;
    if (!monKeep(hmst, d)) continue;
    // After office hours is counted, not graded: it goes in its own column
    // as call volume, so the demand we are not staffed for stays visible.
    const late = r[1] > HR_TO;
    if (!late && !isOffice(r[1])) continue;
    const k = hmKey(d);
    let a = acc.get(k);
    if (!a) { a = {}; acc.set(k, a); }
    const c = a[late ? 'late' : r[1]] || (a[late ? 'late' : r[1]] = [0, 0]);
    // Buckets start at 3: dayIdx, hour, segIdx come first.
    const tot = r[3] + r[4] + r[5] + r[6];
    c[0] += tot; c[1] += r[3];
  }
  const box = document.getElementById('hm_table');
  if (!acc.size) {
    box.innerHTML = '<div class="empty">No inbound calls in this period.</div>';
    document.getElementById('hm_note').textContent = '';
    return;
  }
  // Weekday reads Mon-Sun; every other grain reads newest first.
  const keysAll = [...acc.keys()].sort((a, b) =>
    hmst.gran === 'dow' ? (+a) - (+b) : (a < b ? 1 : -1));
  const keys = keysAll.slice(0, hmst.lim);

  // Column totals, so the bottom row says what the whole period did in
  // each hour - that is the line most people actually read.
  const colT = {}, colA = {};
  let gT = 0, gA = 0, lT = 0, lA = 0;
  for (const k of keys) {
    const c = acc.get(k).late; if (c) { lT += c[0]; lA += c[1]; }
  }
  for (const k of keys) for (const h of hours) {
    const c = acc.get(k)[h]; if (!c) continue;
    colT[h] = (colT[h] || 0) + c[0]; colA[h] = (colA[h] || 0) + c[1];
    gT += c[0]; gA += c[1];
  }
  // Shade on ABSOLUTE answer rates, not quantiles of this grid.
  //
  // Quantile bands were tried first and are wrong here. They guarantee the
  // darkest cell is the worst ON SCREEN, which sounds useful and is not:
  // the same 93% hour changed colour as soon as the filters moved, and a
  // grid where every hour was healthy still painted a fifth of it red. A
  // colour that means something different on each render cannot carry a
  // legend, and a legend is what the grid was missing.
  //
  // These cuts are the operational ones: 95 is the target, 90 acceptable,
  // 80 the point where a staffing conversation starts, below 70 is broken.
  // They hold still across filter changes, so a cell's colour is a fact
  // about the hour rather than about the current selection.
  const MIN_N = 8;
  const CUTS = [95, 90, 80, 70];
  // Band 0 best, 4 worst.
  const bandOf = pc => pc >= CUTS[0] ? 0 : pc >= CUTS[1] ? 1
    : pc >= CUTS[2] ? 2 : pc >= CUTS[3] ? 3 : 4;
  const cell = (c, extra, cls) => {
    if (!c || !c[0]) return '<td class="hmc' + (cls ? ' ' + cls : '') +
      '"><span class="hmt hmx">–</span></td>';
    const pc = c[1] / c[0] * 100;
    const thin = c[0] < MIN_N;
    const s = thin ? 'n' : bandOf(pc);
    return '<td class="hmc' + (cls ? ' ' + cls : '') + '" title="' + num(c[1]) +
      ' of ' + num(c[0]) + ' answered' + (thin ? ' — too few calls to shade' : '') +
      '"><span class="hmt hm' + s + (extra ? ' ' + extra : '') + '">' +
      Math.round(pc) + '<small>%</small></span></td>';
  };
  // After-hours cell: the call count alone. It used to print "N missed"
  // underneath, but outside working hours nobody is on, so the miss count
  // is always the call count - two lines saying one thing. The tooltip
  // still carries the answered/missed split for the rare hour that has
  // one.
  const lateCell = c => {
    if (!c || !c[0]) return '<td class="hmc hmlate"><span class="hmt hmx">–</span></td>';
    const miss = c[0] - c[1];
    return '<td class="hmc hmlate" title="' + num(c[0]) + ' calls after ' +
      hr1(HR_TO) + ', ' + num(c[1]) + ' answered, ' + num(miss) + ' missed">' +
      '<span class="hmt hmoff">' + num(c[0]) + '<small> calls</small>' +
      '</span></td>';
  };
  // Weakest hour across the selection (min 20 calls), ringed in the grid.
  let worst = null;
  for (const h of hours) {
    if (!colT[h] || colT[h] < 20) continue;
    const r = colA[h] / colT[h];
    if (!worst || r < worst.r) worst = { h, r, t: colT[h], a: colA[h] };
  }
  let html = '<table class="dt flat hm"><thead><tr>' +
    '<th class="c0">' + (hmst.gran === 'dow' ? 'Weekday' : 'AM Date') + '</th>' +
    hours.map(h => '<th class="num hmh' + (worst && worst.h === h ? ' worst' : '') +
      '"' + (worst && worst.h === h ? ' title="Weakest hour"' : '') + '>' +
      hr1(h) + '</th>').join('') +
    '<th class="num hmall">All day</th>' +
    '<th class="num hmlateh" title="Calls after ' + hr1(HR_TO) +
      ' - counted, not graded">After ' + hr1(HR_TO) + '</th></tr></thead><tbody>';
  for (const k of keys) {
    const a = acc.get(k);
    let t = 0, an = 0;
    for (const h of hours) { const c = a[h]; if (c) { t += c[0]; an += c[1]; } }
    html += '<tr class="mon"><td class="c0">' + esc(hmLabel(k)) + '</td>' +
      hours.map(h => cell(a[h])).join('') +
      cell(t ? [t, an] : null, '', 'hmday') + lateCell(a.late) + '</tr>';
  }
  html += '<tr class="gs"><td class="c0">All ' +
    (hmst.gran === 'dow' ? 'weekdays' : 'periods') + ':</td>' +
    hours.map(h => cell(colT[h] ? [colT[h], colA[h]] : null,
      worst && worst.h === h ? 'worst' : '')).join('') +
    cell(gT ? [gT, gA] : null, '', 'hmday') +
    lateCell(lT ? [lT, lA] : null) + '</tr>';
  // Same six-row cap and footer as every other table on the page. The
  // All-periods row above still totals the WHOLE selection, not the six
  // shown, so capping the rows never changes the figure at the bottom.
  html += moreRow(hours.length + 3, keys.length, keysAll.length, 'hmall');
  html += '</tbody></table>';
  // The ramp names itself. Without this the colours are decoration: a
  // reader can see one cell is redder than another but not what either
  // one means, which is exactly what the blue ramp failed to say.
  html += '<div class="hmleg">' +
    '<span><i style="background:#DFF3E4"></i>95%+</span>' +
    '<span><i style="background:#EAF6E8"></i>90–94%</span>' +
    '<span><i style="background:#F7F8FD;box-shadow:0 0 0 1px #cdd1ec inset"></i>80–89%</span>' +
    '<span><i style="background:#FDF0D6"></i>70–79%</span>' +
    '<span><i style="background:#FDE4E4"></i>under 70%</span>' +
    '<span style="color:var(--faint)"><i style="background:transparent;' +
    'box-shadow:0 0 0 1px #cdd1ec inset"></i>under ' + MIN_N + ' calls</span>' +
    (worst ? '<span><i style="background:transparent;box-shadow:0 0 0 2px #151a7a inset">' +
      '</i>weakest hour</span>' : '') +
    '<span><i style="background:#fff;box-shadow:0 0 0 1px #1E22AA inset"></i>' +
      'after ' + hr1(HR_TO) + ': call count, not graded</span>' +
    '<span class="tgt">Target 95%</span></div>';
  box.innerHTML = html;

  // Name the weakest hour outright (computed above).
  document.getElementById('hm_note').innerHTML =
    num(gT) + ' calls \u00b7 ' + (gT ? Math.round(gA / gT * 100) : 0) +
    '% answered' + (worst ? ' \u00b7 weakest hour <b>' + hr1(worst.h) +
      '</b> at ' + Math.round(worst.r * 100) + '%' : '') +
    (lT ? ' \u00b7 <b>' + num(lT - lA) + '</b> missed after ' + hr1(HR_TO) : '');
}

document.querySelector('[data-hmgran="1"]').addEventListener('click', e => {
  const b = e.target.closest('.sg');
  if (!b || b.dataset.g === hmst.gran) return;
  e.stopPropagation();
  hmst.gran = b.dataset.g;
  b.parentNode.querySelectorAll('.sg').forEach(x => x.classList.toggle('on', x === b));
  renderHM();
});

document.getElementById('hm_about').innerHTML =
  '<b>What this shows.</b> Each cell is the <b>answer rate</b> for that ' +
  'hour in that period \u2014 answered calls as a share of every inbound ' +
  'call that arrived in the hour. Dark green is at or above the 95% ' +
  'target, light green is 90\u201394%, amber (70\u201379%) is a staffing ' +
  'conversation, red (under 70%) is broken \u2014 the bands are fixed ' +
  'rates, so a cell keeps its colour when you change the filters. The ' +
  'outlined cell in the bottom row is the weakest hour.' +
  '<br><br><b>Why hours.</b> The tables above read by day and month, which ' +
  'hides the shape of the day: a month at 79% can be 95% all morning and ' +
  'collapse after 6 PM. This is where you see that.' +
  '<br><br><b>After 6 PM.</b> The last column counts calls that came in ' +
  'after 6 PM and how many were missed. It is volume, not a graded rate: ' +
  'it is the demand we are not staffed for.' +
  '<br><br><b>Before 9 AM.</b> The early hours carry a few real ' +
  'calls but almost nobody on \u2014 they are a staffing question, counted ' +
  'in full on the Hourly Breakdown below rather than shaded here.';

// ── Hourly Breakdown ───────────────────────────────────────────────────
// The same hours as counts rather than rates, split the way SmartFlo
// splits them. This is the answer to "I am looking at one day, how do I
// see that day by hour" - pick the day above, read it here.
const hbpd = pdInit();
const hbst = { dow: new Set(), mon: new Set(), seg: new Set(), per: 'total' };

document.getElementById('hb_filters').innerHTML =
  '<div class="fg" style="flex:0 0 auto"><span class="fl">Show</span>' +
  '<div class="seg" data-hbper="1">' +
    '<button class="sg on" data-p="total">Total</button>' +
    '<button class="sg" data-p="avg" title="Divided by the number of days ' +
      'in the slice, so a six-month period reads as a typical day.">Per day</button>' +
  '</div></div>' +
  pdMarkup('hbpd', hbpd, IB.days) +
  monMarkup('hb', hbst) +
  dowMarkup('hb', hbst) +
  segMarkup('hb', hbst) +
  rangeMarkup('hb', IB_DAY_MIN, IB_DAY_MAX);
pdBind('hbpd', hbpd, IB.days, () => renderHB());
ssBind('hbdow', () => renderHB());
// This table's own range, independent of the tab-wide one above.
(rangeRedraws.hb || (rangeRedraws.hb = [])).push(() => renderHB());
ssBind('hbseg', () => renderHB());
ssBind('hbmon', () => renderHB());

function renderHB() {
  const byHour = {};
  const days = new Set();
  for (const r of IBH) {
    const d = ibDate(r[0]);
    if (!ibKeep(d)) continue;
    // This table's own period pick - the chosen day, week or month.
    if (!rngKeep('hb', d)) continue;   // this table's own range
    if (!pdKeep(hbpd, d)) continue;
    if (!segKeep(hbst, r[2])) continue;
    if (!dowKeep(hbst, d)) continue;
    if (!monKeep(hbst, d)) continue;
    days.add(d);
    const a = byHour[r[1]] || (byHour[r[1]] = [0, 0, 0, 0]);
    // Buckets start at 3: dayIdx, hour, segIdx come first.
    for (let i = 0; i < 4; i++) a[i] += r[3 + i];
  }
  const box = document.getElementById('hb_table');
  if (!days.size) {
    box.innerHTML = '<div class="empty">No inbound calls in this period.</div>';
    document.getElementById('hb_note').textContent = '';
    return;
  }
  const nDays = days.size;
  const per = hbst.per === 'avg';
  // Per-day figures keep one decimal: rounding 0.4 calls an hour to 0
  // would read as "never happens" for something that happens weekly.
  const f = v => per ? (Math.round(v / nDays * 10) / 10).toFixed(1) : num(v);

  const grand = [0, 0, 0, 0];
  for (const h in byHour) for (let i = 0; i < 4; i++) grand[i] += byHour[h][i];

  const line = (label, a, cls) => {
    const tot = a[0] + a[1] + a[2] + a[3], miss = tot - a[0];
    return '<tr class="' + cls + '"><td class="c0">' + label + '</td>' +
      '<td class="num"><b class="cn">' + f(tot) + '</b></td>' +
      '<td class="num">' + f(a[0]) + '</td>' +
      '<td class="num' + (miss ? ' nz' : '') + '"><b class="cn">' + f(miss) +
      '</b></td>' +
      a.slice(1).map(v => '<td class="num">' +
        (v ? f(v) : '<span class="muted">\u2013</span>') + '</td>').join('') +
      '<td class="num"><b class="cn">' + (tot ? Math.round(a[0] / tot * 100) : 0) +
      '%</b></td></tr>';
  };

  let html = '<table class="dt flat"><thead><tr>' +
    '<th class="c0">Hour</th>' +
    '<th class="num">Calls<span class="hsub">inbound</span></th>' +
    '<th class="num">Answered</th><th class="num">Missed</th>' +
    HB_SHORT.slice(1).map(h => '<th class="num">' + h + '</th>').join('') +
    '<th class="num">Answer rate</th></tr></thead><tbody>';
  html += line('Grand Summary:', grand, 'gs');
  // Office hours first in their own order, then the rest - the out-of-hours
  // rows are kept so the Total still equals the headline count.
  const office = [], outside = [0, 0, 0, 0];
  let anyOut = false;
  for (let h = 0; h <= 23; h++) {
    const a = byHour[h]; if (!a) continue;
    if (isOffice(h)) office.push([h, a]);
    else { anyOut = true; for (let i = 0; i < 4; i++) outside[i] += a[i]; }
  }
  for (const [h, a] of office) html += line(hr1(h), a, 'mon');
  if (anyOut) html += line('Outside ' + hr1(HR_FROM) + '\u2013' + hr1(HR_TO),
                           outside, 'mon dim');
  html += '</tbody></table>';
  box.innerHTML = html;

  const tot = grand[0] + grand[1] + grand[2] + grand[3];
  document.getElementById('hb_note').textContent =
    num(tot) + ' inbound calls \u00b7 ' + num(grand[0]) + ' answered \u00b7 ' +
    (tot ? Math.round(grand[0] / tot * 100) : 0) + '% \u00b7 ' +
    nDays + (nDays === 1 ? ' day' : ' days') +
    (per ? ' \u00b7 shown per day' : '');
}

document.querySelector('[data-hbper="1"]').addEventListener('click', e => {
  const b = e.target.closest('.sg');
  if (!b || b.dataset.p === hbst.per) return;
  e.stopPropagation();
  hbst.per = b.dataset.p;
  b.parentNode.querySelectorAll('.sg').forEach(x => x.classList.toggle('on', x === b));
  renderHB();
});

document.getElementById('hb_about').innerHTML =
  '<b>What this counts.</b> The same inbound calls as the Missed Call ' +
  'Breakdown above, laid out by <b>hour of day</b> instead of by date. ' +
  'Summing the hours of any slice reproduces that slice\u2019s row above ' +
  'exactly \u2014 both are built in one pass over the SmartFlo records.' +
  '<br><br><b>Reading one day by hour.</b> Pick a single AM Date at the ' +
  'top of the tab, or on this table, and every row here is that day.' +
  '<br><br><b>Per day</b> divides by the number of days in the slice, so a ' +
  'six-month period reads as a typical day rather than a six-month total.';

// ── Callback Funnel ────────────────────────────────────────────────────
// Every missed caller, by the attempt they were on. A caller enters a row
// only if they reached that attempt WITHOUT being reached, so each row's
// base is genuinely "still unreached at this point".
// Its own Month / Weekday pickers, on top of the tab's AM Date strip.
// The card was the only one in the tab without them: the ladder is the
// card people linger on, and "is the 3rd-call drop-off a Monday problem"
// could not be asked without changing the whole tab. Same two controls,
// same ssBind wiring and same state shape as the heatmap and the hourly
// breakdown above it, so the three read as one family.
const fnpd = pdInit();
const fnst = { mon: new Set(), dow: new Set() };

document.getElementById('fn_filters').innerHTML =
  pdMarkup('fnpd', fnpd, IB.days) +
  monMarkup('fn', fnst) +
  dowMarkup('fn', fnst) +
  rangeMarkup('fn', IB_DAY_MIN, IB_DAY_MAX);
pdBind('fnpd', fnpd, IB.days, () => renderFN());
ssBind('fnmon', () => renderFN());
ssBind('fndow', () => renderFN());
// This table's own range, independent of the tab-wide one above.
(rangeRedraws.fn || (rangeRedraws.fn = [])).push(() => renderFN());

function renderFN() {
  // Ported from inbound-dashboard-v2: a ladder of bars, not a table. The
  // three outcomes of each attempt read as proportions at a glance, which
  // a column of numbers does not give. Rows 4 and 5 of fn_packed are the
  // phone numbers behind 'connected' and 'abandoned', so both segments
  // open the same drill-down box the rest of the page uses.
  const acc = Array.from({ length: FN_LAD }, () => [0, 0, 0, 0]);
  const who = Array.from({ length: FN_LAD }, () => [[], []]);
  for (const r of FN) {
    const d = CB.days[r[0]];
    if (!ibKeep(d)) continue;
    // This table's own period pick - the chosen day, week or month.
    if (!pdKeep(fnpd, d)) continue;
    if (!rngKeep('fn', d)) continue;   // this table's own range
    if (!monKeep(fnst, d)) continue;
    if (!dowKeep(fnst, d)) continue;
    const a = acc[r[1]];
    for (let i = 0; i < 4; i++) a[i] += r[2 + i];
    if (r[6]) who[r[1]][0] = who[r[1]][0].concat(r[6]);
    if (r[7]) who[r[1]][1] = who[r[1]][1].concat(r[7]);
  }
  const box = document.getElementById('fn_table');
  const entered = acc[0][0];
  if (!entered) {
    box.innerHTML = '<div class="empty">No callbacks in this period.</div>';
    document.getElementById('fn_note').textContent = '';
    return;
  }
  const ORD = ['1st', '2nd', '3rd', '4th', '5th'];
  const pc = (q, n) => n ? Math.round(q / n * 100) : 0;
  // Bar width is scaled to the BIGGEST attempt, so a thinning funnel is
  // visible as the rows getting shorter - the proportions inside each row
  // stay out of that row's own base.
  const ladMax = Math.max(1, ...acc.map(a => a[0]));

  box.innerHTML =
    '<div class="lad-key">' +
    '<span><i style="background:#C3CBF2;box-shadow:inset 0 0 0 1px ' +
    'rgba(30,34,170,.16)"></i>Reached</span>' +
    '<span><i style="background:#EEF0FB;box-shadow:inset 0 0 0 1px ' +
    'rgba(30,34,170,.18)"></i>Called again, not reached</span>' +
    '<span><i style="background:#1E22AA"></i>Never attempted again</span>' +
    '</div>' +
    acc.map((a, i) => {
      const [ent, conn, again, drop] = a;
      if (!ent) return '';
      const w = Math.max(8, ent / ladMax * 100);
      const seg = v => v / ent * 100;
      const label = i === FN_LAD - 1 ? FN_LAD + '+ calls' : ORD[i] + ' call';
      const ordLbl = i === FN_LAD - 1 ? 'the ' + FN_LAD + 'th+ call'
        : 'the ' + ORD[i] + ' call';
      // flex-basis, not width: see .lad-s in the stylesheet - width let
      // the label floor each segment and the row overflowed its track.
      //
      // The abandoned segment is 0.5-3.4% of a row, which is 2-15px: too
      // thin to see and too thin to click, on the one number here worth
      // acting on. min-width gives it a floor, and the floor is taken off
      // the segment beside it so the row still totals its own base.
      const MINSEG = 10;
      const cell = (cls, v, title, key, floor) => v
        ? '<span class="lad-s ' + cls + (key ? ' hit' : '') +
          '" style="flex-basis:' + seg(v) + '%' +
          (floor ? ';min-width:' + MINSEG + 'px' : '') +
          '" title="' + esc(title) + '"' +
          (key ? ' data-lad="' + key + '"' : '') + '>' +
          (seg(v) > 11 ? pc(v, ent) + '%' : '') + '</span>'
        : '';
      return '<div class="lad"><div class="lad-main">' +
        '<span class="lad-name">' + label + '</span>' +
        '<span class="lad-lane"><span class="lad-track" style="width:' +
        w + '%">' +
        cell('lad-ok', conn, num(conn) + ' of ' + num(ent) +
             ' reached — picked up this call, or rang in themselves',
             'c' + i) +
        cell('lad-mid', again, num(again) + ' of ' + num(ent) +
             ' weren’t reached on this call and got another attempt') +
        cell('lad-bad', drop, num(drop) + ' of ' + num(ent) +
             ' were never attempted again after this call', 'd' + i, true) +
        '</span></span>' +
        '<span class="lad-side">out of <b>' + num(ent) + '</b></span>' +
        '</div><div class="lad-sub">' +
        '<span><i class="sw c"></i><b>' + num(conn) + '</b> reached</span>' +
        '<span><i class="sw a"></i><b>' + num(again) +
        '</b> called again, not reached</span>' +
        (drop ? '<span class="drop"><i class="sw d"></i><b>' + num(drop) +
          '</b> never attempted again after ' + ordLbl + '</span>' : '') +
        '</div></div>';
    }).join('');

  const totConn = acc.reduce((s2, a) => s2 + a[1], 0);
  const totDrop = acc.reduce((s2, a) => s2 + a[3], 0);
  document.getElementById('fn_note').innerHTML =
    num(entered) + ' callers called back · ' + num(totConn) +
    ' reached (' + pc(totConn, entered) + '%) · <b>' + num(totDrop) +
    '</b> abandoned unreached';

  box.querySelectorAll('[data-lad]').forEach(el => {
    const k = el.dataset.lad, i = +k.slice(1);
    const nth = i === FN_LAD - 1 ? FN_LAD + '+' : ORD[i];
    const nums = who[i][k[0] === 'c' ? 0 : 1];
    // The payload already carries a full row per caller, so pass them
    // straight through - wrapping a bare number in [n] was what limited
    // this box to one column.
    el.onclick = () => openDrill(
      nums,
      k[0] === 'c' ? 'Reached on the ' + nth + ' call'
                   : 'Never attempted again after the ' + nth + ' call',
      // openDrill already prints "N numbers" from the row count; passing
      // it again here read as "26 numbers - 26 numbers".
      '',
      FN_COLS);
  });
}

// Footers for the tables that had no row cap before. Same contract as
// the older ones: the <a> carries the action, the state carries the
// count, and the table redraws. Bound by delegation on the body so a
// redraw does not need them re-bound.
// Unlike bind(), a missing table here is legitimate: t7/t19 only exist
// when the build carries the Origa AI extract (see T7_ON), so this skips
// what is absent instead of throwing and killing the scripts below it.
function moreBind(bodyId, attr, st, redraw) {
  const el = document.getElementById(bodyId);
  if (!el) return;
  el.addEventListener('click', e => {
    const a = e.target.closest('[data-' + attr + ']');
    if (!a) return;
    e.preventDefault();
    st.lim = nextLim(st.lim, a.dataset[attr], st.gran);
    redraw();
  });
}
moreBind('t7_body',  't7all',  t7st,  renderAI);
moreBind('t16_body', 't16all', t16st, renderDD);
moreBind('t17_body', 't17all', t17st, renderAG);
moreBind('t18_body', 't18all', t18st, renderOutreach);
moreBind('t19_body', 't19all', t19st, renderFunnel);
moreBind('hm_table', 'hmall',  hmst,  renderHM);

// The ladder's segments open the callers behind them. The funnel payload
// carries each caller's own row - [number, attempts, missMin,
// lastAttemptMin, queue] - so there is nothing to join to here.
//
// A bare list of numbers was not worth opening: it said who, but not what
// had been tried or when, which is the whole question when you are
// deciding whether to ring one of them now. Times reuse wlClock, so this
// box and the Action tab's callback worklist print a time the same way.
const FN_MISS = 2, FN_LAST = 3, FN_Q = 4;
const FN_COLS = {
  // drillHay searches these accessors, not the rendered cells, so the
  // queue is exposed through one of them - otherwise typing "after-hours"
  // in the filter box would match nothing that is plainly on screen.
  zoho: () => '', lead: r => r[0], co: r => r[FN_Q], poc: () => '',
  prod: () => '', stat: () => '', when: () => '',
  noun: 'number',
  heads: ['S.No', 'Phone', 'Attempts', 'Last missed', 'Last attempt',
          'Campaign / Queue'],
  cells: (r, i) => [
    '<td class="dim">' + (i + 1) + '</td>',
    '<td><b>' + esc(fnPhone(r[0])) + '</b></td>',
    '<td class="num">' + num(r[1]) + '</td>',
    // Clock columns: sort on the minute, not on the printed day number.
    '<td data-sv="' + (r[FN_MISS] != null ? r[FN_MISS] * 60 : '') + '">' +
      esc(wlClock(r[FN_MISS])) + '</td>',
    '<td data-sv="' + (r[FN_LAST] != null ? r[FN_LAST] * 60 : '') + '">' +
      esc(wlClock(r[FN_LAST])) + '</td>',
    '<td>' + (r[FN_Q] ? esc(r[FN_Q]) : '<span class="dim">—</span>') +
      '</td>',
  ],
};

document.getElementById('fn_about').innerHTML =
  '<b>What this counts.</b> Every missed caller we <b>did</b> ring back, ' +
  'placed on the attempt they were on. A caller enters the 3rd row only if ' +
  'the first two dials failed to reach them, so each row\u2019s base is ' +
  '<b>still unreached at this point</b> \u2014 not "stopped after three calls".' +
  '<br><br><b>Connected</b> is a dial that reached a person: answered, and ' +
  'not voicemail. A caller who rang back in themselves and got through ' +
  'counts as reached too \u2014 they were, just not by us.' +
  '<br><br><b>Abandoned</b> is the number that matters: the last dial failed ' +
  'and nobody tried again. That is a caller we missed and then gave up on.' +
  '<br><br>The last row folds in every attempt beyond it, so a caller dialled ' +
  'nine times appears once there, not five times.';


renderHM();
renderHB();
renderFN();
// Bound last, so the worklist exists before the picker first draws it.
dpBind(aidp, 'ai_dp', renderAICards);
renderAICards();


// ── Outbound Hourly Breakdown ──────────────────────────────────────────
//
// When the Lead Qualification campaign's dials actually get picked up.
// The Inbound tab asks this of calls coming in; this asks it of calls
// going out, and both sit on the same 9 AM - 7 PM working window, so an
// hour that is bad for one can be read against the other.
//
// Rows are [dayIdx, hour, dialled, answered], built in the SAME pass
// over the call records as the callback figures, so this table and the
// callback ladder can never disagree about a day's dials.
const OBH = (D.obh && D.obh.rows) || [];
const OBH_DAYS = (D.obh && D.obh.days) || [];
const OBH_CAMP = (D.obh && D.obh.campaign) || 'Lead Qualification';
const OBH_MONTHS = [...new Set(OBH_DAYS.map(d => d.slice(0, 7)))].sort().reverse();
const OBH_SORTED = [...OBH_DAYS].sort();
const OBH_MIN = OBH_SORTED[0] || '';
const OBH_MAX = OBH_SORTED[OBH_SORTED.length - 1] || '';

const obpd = pdInit();
// This table lives on the Outbound tab and owns every one of its
// filters: there is no tab-wide inbound strip above it to inherit from.
const obst = { dow: new Set(), mon: new Set(), per: 'total' };
// Its AM Date list is the outbound calendar's, not the inbound one's.
const obMonKeep = day => !obst.mon.size ||
  obst.mon.has(OBH_MONTHS.indexOf(day.slice(0, 7)));

document.getElementById('ob_filters').innerHTML =
  '<div class="fg" style="flex:0 0 auto"><span class="fl">Show</span>' +
  '<div class="seg" data-obper="1">' +
    '<button class="sg on" data-p="total">Total</button>' +
    '<button class="sg" data-p="avg">Per day</button>' +
  '</div></div>' +
  pdMarkup('obpd', obpd, OBH_DAYS) +
  ssMarkup('obmon', 'AM Date', 'All months', OBH_MONTHS.map(mLabel), obst, 'mon',
    'This table only.') +
  ssMarkup('obdow', 'Weekday', 'All days', IB_DOW, obst, 'dow',
    'Compares like days against each other \u2014 every Monday against every Tuesday.') +
  rangeMarkup('ob', OBH_MIN, OBH_MAX);

pdBind('obpd', obpd, OBH_DAYS, () => renderOB());
ssBind('obmon', () => renderOB());
ssBind('obdow', () => renderOB());
(rangeRedraws.ob || (rangeRedraws.ob = [])).push(() => renderOB());

function renderOB() {
  const byHour = {};
  const days = new Set();
  for (const r of OBH) {
    const d = OBH_DAYS[r[0]];
    if (!d) continue;
    if (!rngKeep('ob', d)) continue;
    if (!pdKeep(obpd, d)) continue;
    if (!dowKeep(obst, d)) continue;
    if (!obMonKeep(d)) continue;
    days.add(d);
    const a = byHour[r[1]] || (byHour[r[1]] = [0, 0]);
    a[0] += r[2]; a[1] += r[3];
  }
  const box = document.getElementById('ob_table');
  const note = document.getElementById('ob_note');
  if (!days.size) {
    box.innerHTML = '<div class="empty">No ' + esc(OBH_CAMP) +
      ' calls in this period.</div>';
    note.textContent = '';
    return;
  }
  const nDays = days.size;
  const per = obst.per === 'avg';
  // Per-day figures keep one decimal, for the same reason the inbound
  // table does: rounding 0.4 dials an hour to 0 reads as "never".
  const f = v => per ? (Math.round(v / nDays * 10) / 10).toFixed(1) : num(v);

  const grand = [0, 0];
  for (const h in byHour) { grand[0] += byHour[h][0]; grand[1] += byHour[h][1]; }

  const line = (label, a, cls) => {
    const unans = a[0] - a[1];
    return '<tr class="' + cls + '"><td class="c0">' + label + '</td>' +
      '<td class="num"><b class="cn">' + f(a[0]) + '</b></td>' +
      '<td class="num">' + f(a[1]) + '</td>' +
      '<td class="num' + (unans ? ' nz' : '') + '"><b class="cn">' +
      f(unans) + '</b></td>' +
      '<td class="num"><b class="cn">' +
      (a[0] ? Math.round(a[1] / a[0] * 100) : 0) + '%</b></td></tr>';
  };

  let html = '<table class="dt flat"><thead><tr>' +
    '<th class="c0">Hour</th>' +
    '<th class="num">Dialled<span class="hsub">outbound</span></th>' +
    '<th class="num">Picked up</th><th class="num">No answer</th>' +
    '<th class="num">Pick-up rate</th></tr></thead><tbody>';
  html += line('Grand Summary:', grand, 'gs');
  // Working hours first, then anything outside them folded into one row,
  // so the Total still equals the headline count.
  const office = [], outside = [0, 0];
  let anyOut = false;
  for (let h = 0; h <= 23; h++) {
    const a = byHour[h]; if (!a) continue;
    if (isOffice(h)) office.push([h, a]);
    else { anyOut = true; outside[0] += a[0]; outside[1] += a[1]; }
  }
  for (const [h, a] of office) html += line(hr1(h), a, 'mon');
  if (anyOut) html += line('Outside ' + hr1(HR_FROM) + '\u2013' + hr1(HR_TO),
                           outside, 'mon dim');
  html += '</tbody></table>';
  box.innerHTML = html;

  note.textContent = num(grand[0]) + ' dialled \u00b7 ' + num(grand[1]) +
    ' picked up \u00b7 ' +
    (grand[0] ? Math.round(grand[1] / grand[0] * 100) : 0) + '% \u00b7 ' +
    nDays + (nDays === 1 ? ' day' : ' days') +
    (per ? ' \u00b7 shown per day' : '');
}

document.querySelector('[data-obper="1"]').addEventListener('click', e => {
  const b = e.target.closest('.sg');
  if (!b || b.dataset.p === obst.per) return;
  e.stopPropagation();
  obst.per = b.dataset.p;
  b.parentNode.querySelectorAll('.sg').forEach(x => x.classList.toggle('on', x === b));
  renderOB();
});

document.getElementById('ob_about').innerHTML =
  '<b>What this counts.</b> Every <b>' + esc(OBH_CAMP) + '</b> call the ' +
  'team dialled out, laid out by <b>hour of day</b> \u2014 so the question ' +
  '\u201cwhen do our calls actually get picked up?\u201d has an answer per ' +
  'hour rather than per month.' +
  '<br><br><b>Picked up</b> is the dial the other side answered. ' +
  '<b>Pick-up rate</b> is that as a share of the hour\u2019s dials, which ' +
  'is the number to compare across hours \u2014 the raw count mostly ' +
  'tracks how hard the team was dialling that hour, not how reachable ' +
  'people were.' +
  '<br><br><b>Read it against the Inbound Hourly Breakdown.</b> Both use ' +
  'the same ' + hr1(HR_FROM) + '\u2013' + hr1(HR_TO) + ' working window, ' +
  'so an hour that is bad for picking up is visible beside an hour that ' +
  'is bad for getting through.' +
  '<br><br><b>Per day</b> divides by the number of days in the slice, so a ' +
  'six-month period reads as a typical day rather than a six-month total.';

renderOB();
