/* DraftByte Command Center v2 — vanilla JS, no deps, no build step.
 * Truthful isometric "dev office" canvas: 7 rooms incl. Command Desk,
 * per-state diegetic motion, Imhof label placement, container tiers,
 * bottom sheet, HUD chip strip, 90s soft-refresh poll, reduced-motion branches.
 */
'use strict';

/* ============ CONFIG ============ */
const CONFIG = {
  AGENTS_WORKER_URL: 'https://cc-collector.draftbyte.workers.dev/state',
  STATE_URL: 'data/state.json',
  AGENTS_FALLBACK_URL: 'data/agents.json',
  STALE_MINUTES: 20,
  FRESH_MINUTES: 5,
  CANVAS_FPS: 20,
  REFETCH_SECONDS: 90,      // 90s poll, setTimeout chain (spec §4a)
  DURATION_RERENDER_SECONDS: 30,
  MAX_SPRITES_TIER_S: 6,
};

/* ============ §2a Canonical state model (single source of truth) ============ */
const STATE_MODEL = {
  orchestrating: { room: 'Command Desk', color: '#6c4df6', motion: 'pulse-halo' },
  thinking:      { room: 'Research Desk', color: '#6c4df6', motion: 'pulse' },
  writing:       { room: 'Code Bay', color: '#d8f34e', motion: 'stroke' },
  testing:       { room: 'Test Rig', color: '#ff8a3d', motion: 'bob-flicker' },
  debugging:     { room: 'Test Rig', color: '#ff8a3d', motion: 'bob-hatch' },
  reviewing:     { room: 'Review Board', color: '#ff6b9a', motion: 'sway' },
  done:          { room: 'Review Board', color: '#ff6b9a', motion: 'flash-settle' },
  idle:          { room: 'Idle Lounge', color: '#55504a', motion: 'static-dim' },
  error:         { room: 'Ops Pit', color: '#e8452c', motion: 'blink' },
};
const UNKNOWN_MODEL = { room: 'Idle Lounge', color: '#faf6ed', motion: 'static-unknown' };

function modelFor(state) {
  return STATE_MODEL[state] || UNKNOWN_MODEL;
}

/* Rooms in draw order: Command Desk centered above the 2×3 grid (spec §3). */
const ROOMS = [
  { name: 'Command Desk', color: '#6c4df6', landmark: 'holoprojector' },
  { name: 'Research Desk', color: '#6c4df6', landmark: 'bookstack' },
  { name: 'Code Bay', color: '#d8f34e', landmark: 'monitor' },
  { name: 'Test Rig', color: '#ff8a3d', landmark: 'beaker' },
  { name: 'Review Board', color: '#ff6b9a', landmark: 'board' },
  { name: 'Ops Pit', color: '#e8452c', landmark: 'console' },
  { name: 'Idle Lounge', color: '#55504a', landmark: 'couch' },
];

/* §2b fidelity mark spec — used verbatim by canvas rings, legend dots, badges. */
const FIDELITY_MARKS = {
  verified:  { canvas: { color: '#faf6ed', dash: null },  css: 'background:#faf6ed' },
  inferred:  { canvas: { color: '#6c4df6', dash: null },  css: 'background:#6c4df6' },
  simulated: { canvas: { color: '#ff8a3d', dash: [4, 3] }, css: 'border-style:dashed;color:#ff8a3d' },
};

/* ============ Small helpers ============ */
const $ = (sel) => document.querySelector(sel);

function safeJsonParse(text) {
  try { return JSON.parse(text); } catch { return null; }
}

async function fetchJson(url) {
  if (!url) return null;
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return null;
    return safeJsonParse(await res.text());
  } catch { return null; }
}

function relTime(iso, now) {
  if (!iso) return 'unknown time';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return 'unknown time';
  const diff = Math.max(0, (now || Date.now()) - t);
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.floor(h / 24)} d ago`;
}

function sinceShort(iso, now) {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const m = Math.max(0, Math.floor(((now || Date.now()) - t) / 60000));
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h${m % 60 ? (m % 60) + 'm' : ''}`;
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

/* ============ Theme (DS v2: dark-first Ink Night + light override) ============ */
function cssVar(name, fallback) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

/* Canvas constants read the SAME tokens the stylesheet uses (DS §1: one
   token source). Called at boot and on theme change; never breaks rendering
   because every read has a hardcoded fallback. */
function applyThemeTokens() {
  const violet = cssVar('--violet', '#a08bff');
  const lime = cssVar('--accent', '#d8f34e');
  const tangerine = cssVar('--tangerine', '#ff9d5c');
  const pink = cssVar('--pink', '#ff8fb0');
  const error = cssVar('--error', '#ff7a5c');
  const muted = cssVar('--ink-muted', '#b3ac9e');
  const paper = cssVar('--paper', '#faf6ed');
  STATE_MODEL.orchestrating.color = violet;
  STATE_MODEL.thinking.color = violet;
  STATE_MODEL.writing.color = lime;
  STATE_MODEL.testing.color = tangerine;
  STATE_MODEL.debugging.color = tangerine;
  STATE_MODEL.reviewing.color = pink;
  STATE_MODEL.done.color = pink;
  STATE_MODEL.idle.color = muted;
  STATE_MODEL.error.color = error;
  UNKNOWN_MODEL.color = paper;
  for (const room of ROOMS) {
    if (room.name === 'Command Desk' || room.name === 'Research Desk') room.color = violet;
    else if (room.name === 'Code Bay') room.color = lime;
    else if (room.name === 'Test Rig') room.color = tangerine;
    else if (room.name === 'Review Board') room.color = pink;
    else if (room.name === 'Ops Pit') room.color = error;
    else room.color = muted;
  }
  FIDELITY_MARKS.verified.canvas.color = paper;
  FIDELITY_MARKS.inferred.canvas.color = violet;
  FIDELITY_MARKS.simulated.canvas.color = tangerine;
}

function initThemeToggle() {
  const btn = document.getElementById('theme-toggle');
  if (!btn) return;
  const sync = () => {
    btn.textContent = document.documentElement.getAttribute('data-theme') === 'light'
      ? 'dark mode' : 'light mode';
  };
  btn.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('cc-theme', next); } catch (e) { /* private mode */ }
    sync();
    document.dispatchEvent(new CustomEvent('cc-themechange'));
  });
  sync();
}

function easeInOutQuad(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }

function shade(hex, pct) {
  // pct negative darkens, positive lightens. Precomputed per layout (§4f).
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  r = clamp(Math.round(r * (1 + pct)), 0, 255);
  g = clamp(Math.round(g * (1 + pct)), 0, 255);
  b = clamp(Math.round(b * (1 + pct)), 0, 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

/* ============ Header: clock & data age ============ */
function tickClock() {
  const el = $('#clock');
  if (el) el.textContent = new Date().toLocaleTimeString('en-GB');
}

function renderDataAge(generatedAt) {
  const el = $('#data-age');
  if (!el) return;
  if (!generatedAt) {
    el.textContent = 'no sync data';
    el.dataset.stale = 'true'; delete el.dataset.fresh;
    return;
  }
  const ageMin = (Date.now() - new Date(generatedAt).getTime()) / 60000;
  el.textContent = `synced ${relTime(generatedAt)}`;
  el.dataset.stale = String(ageMin > CONFIG.STALE_MINUTES);
  el.dataset.fresh = String(ageMin <= CONFIG.FRESH_MINUTES);
}

/* ============ Catalog ============ */
function ciStatusPill(repo) {
  const run = repo.ci && repo.ci.last_run;
  if (!run) return '<span class="pill ci-none">CI: no runs</span>';
  const ok = run.conclusion === 'success' || run.status === 'success';
  const cls = ok ? 'ci-pass' : 'ci-fail';
  const label = run.conclusion || run.status || 'unknown';
  return `<span class="pill ${cls}" title="last CI run ${esc(run.created_at || '')}">CI: ${esc(label)}</span>`;
}

function renderCatalog(state) {
  const wrap = $('#catalog');
  const totals = $('#totals');
  if (!wrap) return;
  const repos = (state && Array.isArray(state.repos)) ? state.repos : [];
  if (totals) {
    const t = (state && state.totals) || {};
    totals.innerHTML = [
      t.repos != null ? `<span><b>${esc(t.repos)}</b> repos</span>` : '',
      t.commits_30d != null ? `<span><b>${esc(t.commits_30d)}</b> commits (30d)</span>` : '',
      t.releases != null ? `<span><b>${esc(t.releases)}</b> releases</span>` : '',
    ].join('') || '<span>no totals yet</span>';
  }
  if (!repos.length) {
    wrap.innerHTML = '<p class="mono ink-soft">No repositories reported yet — waiting for the first sync.</p>';
    return;
  }
  wrap.innerHTML = repos.map((r) => {
    const lang = r.language ? `<span class="chip lang">${esc(r.language)}</span>` : '';
    const stars = r.stars != null ? `<span class="chip stars">★ ${esc(r.stars)}</span>` : '';
    const topics = (r.topics || []).slice(0, 3).map((t) => `<span class="chip topics">${esc(t)}</span>`).join('');
    const rel = r.releases && r.releases.latest
      ? `<div class="release-line">⟶ ${esc(r.releases.latest.tag)} · ${relTime(r.releases.latest.published_at)}</div>`
      : '<div class="release-line">no releases yet</div>';
    const issues = r.open_issues != null ? `<span class="chip topics">${esc(r.open_issues)} issues</span>` : '';
    return `
      <article class="repo-card">
        <h3><a href="https://github.com/draftbyte/${esc(r.name)}" target="_blank" rel="noopener">${esc(r.name)}</a></h3>
        <p class="desc">${esc(r.description || 'No description.')}</p>
        <div class="meta">${lang}${stars}${issues}${ciStatusPill(r)}</div>
        ${rel}
        <div class="meta">${topics}<span class="chip topics">pushed ${relTime(r.pushed_at)}</span></div>
      </article>`;
  }).join('');
}

/* ============ Timeline (audit #14 hierarchy) ============ */
function collectEvents(state, now) {
  const events = [];
  const repos = (state && Array.isArray(state.repos)) ? state.repos : [];
  for (const r of repos) {
    const push = r.pushed_at
      ? { when: r.pushed_at, repo: r.name, kind: 'push', text: 'code pushed' } : null;
    const rel = r.releases && r.releases.latest && r.releases.latest.published_at
      ? { when: r.releases.latest.published_at, repo: r.name, kind: 'release', text: `released ${r.releases.latest.tag}` } : null;
    const ci = r.ci && r.ci.last_run && r.ci.last_run.created_at
      ? { when: r.ci.last_run.created_at, repo: r.name, kind: 'ci', ok: (r.ci.last_run.conclusion === 'success' || r.ci.last_run.status === 'success'), text: `CI run ${r.ci.last_run.conclusion || r.ci.last_run.status || 'unknown'}` } : null;
    for (const e of [push, rel, ci]) if (e) events.push(e);
  }
  events.sort((a, b) => new Date(b.when) - new Date(a.when));
  return events.slice(0, 12);
}

function renderTimeline(state, now) {
  const list = $('#timeline');
  if (!list) return;
  const events = collectEvents(state, now);
  if (!events.length) {
    list.innerHTML = '<li class="mono ink-soft">No events yet — state.json has no timestamps to show.</li>';
    return;
  }
  const hourAgo = (now || Date.now()) - 3600000;
  list.innerHTML = events.map((e) => {
    const classes = [];
    if (e.kind === 'ci' && !e.ok) classes.push('tl-alert');      // tangerine, bold
    if (e.kind === 'ci' && e.ok) classes.push('tl-ci');
    const recent = new Date(e.when).getTime() >= hourAgo ? ' tl-recent' : '';
    return `
    <li class="${classes.join(' ')}">
      <span class="tl-kind">${esc(e.kind)}</span>
      <span class="tl-repo">${esc(e.repo)}</span>
      <span>${esc(e.text)}</span>
      <span class="tl-when${recent}">${esc(relTime(e.when, now))}</span>
    </li>`;
  }).join('');
}

/* ============ Agent fidelity badges (§2b canonical) ============ */
function fidelityBadge(agent) {
  const f = agent.fidelity || 'inferred';
  const label = f === 'simulated' ? 'SIMULATED' : esc(f);
  return `<span class="badge-status fidelity-ring ${esc(f)}" title="fidelity: ${esc(f)}">${label}</span>`;
}

/* ============ Isometric canvas office ============ */
class IsoOffice {
  constructor(canvas) {
    this.canvas = canvas;
    this.frame = canvas.closest('.canvas-frame') || canvas.parentElement;
    this.ctx = canvas.getContext('2d');
    this.agents = [];
    this.sprites = [];
    this.running = false;
    this.timer = null;
    this.lastFrame = 0;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.workstations = [];
    this.shaded = null;          // cached shaded colors per layout
    this.labels = [];            // placed label rects (for programmatic tests)
    this.hover = null;           // {type:'sprite'|'room', ref}
    this.selected = -1;          // keyboard cursor index over focusables
    this.provisioned = new Set();// states ever reported (empty-vs-unprovisioned §2a)
    this.pathTraceUntil = {};    // spriteId -> timestamp (reduced-motion trace)
    this.resizeQueued = false;

    this.ro = new ResizeObserver(() => this.queueResize());
    if (this.frame) this.ro.observe(this.frame);
    this.resize();

    canvas.addEventListener('pointermove', (e) => this.onPointer(e, 'move'));
    canvas.addEventListener('pointerdown', (e) => this.onPointer(e, 'down'));
    canvas.addEventListener('pointerleave', () => { this.hover = null; this.start(); });
    canvas.addEventListener('keydown', (e) => this.onKey(e));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.stop(); else this.start();
    });
  }

  /* ---------- §3 container tiers ---------- */
  currentTier() {
    const w = (this.frame || this.canvas).clientWidth;
    if (w < 480) return 'S';
    if (w <= 900) return 'M';
    return 'L';
  }

  applyTier() {
    const tier = this.currentTier();
    const section = this.canvas.closest('.canvas-section') || document.body;
    section.classList.remove('tier-S', 'tier-M', 'tier-L');
    section.classList.add(`tier-${tier}`);
    document.body.classList.remove('tier-S', 'tier-M', 'tier-L');
    document.body.classList.add(`tier-${tier}`);
    this.tier = tier;
    return tier;
  }

  /* ---------- §4b resize pipeline ---------- */
  queueResize() {
    if (this.resizeQueued) return;
    this.resizeQueued = true;
    requestAnimationFrame(() => { this.resizeQueued = false; this.resize(); });
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    const rect = this.canvas.getBoundingClientRect();
    this.w = Math.max(1, rect.width);
    this.h = Math.max(1, rect.height);
    this.canvas.width = Math.max(1, Math.round(this.w * dpr));
    this.canvas.height = Math.max(1, Math.round(this.h * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const prevTier = this.tier;
    this.applyTier();
    this.layoutWorkstations();
    this.retargetSprites();
    // Tier change alters the Tier-S display cap (§3): re-apply the cap and HUD.
    if (prevTier && prevTier !== this.tier) {
      this.syncSprites(this.agents, { soft: true });
      if (typeof renderHud === 'function') renderHud(this.agents, this.hiddenAgents, this.hiddenCount);
    }
    this.drawFrame();
  }

  /* ---------- §3 camera-fit layout ---------- */
  layoutWorkstations() {
    const w = this.w, h = this.h;
    // Camera-fit: tile size from the height budget (3 stacked room rows), gaps
    // then stretched horizontally so the scene bbox fills ≥85% of the canvas (§3).
    const tileW = clamp(Math.min(h / 3.15, 0.225 * w), 54, 170);
    const tileH = tileW * 0.5;
    const gapX = Math.max(tileW * 1.18, (0.94 * w - 2 * tileW) / 2);
    const rowGapY = tileH * 1.5;
    const cx = w / 2;
    const totalH = rowGapY * 2.5 + tileH * 2;
    const gridTop = (h - totalH) / 2 + rowGapY * 0.9 + tileH;
    const cmdY = Math.max(tileH + 8, gridTop - rowGapY * 0.9);
    const slots = [
      { x: cx, y: cmdY },                                     // Command Desk
      { x: cx - gapX, y: gridTop }, { x: cx, y: gridTop }, { x: cx + gapX, y: gridTop },
      { x: cx - gapX, y: gridTop + rowGapY * 1.6 }, { x: cx, y: gridTop + rowGapY * 1.6 }, { x: cx + gapX, y: gridTop + rowGapY * 1.6 },
    ];
    // Shaded colors precomputed once per layout (§4f, §6 perf).
    this.shaded = {
      floor: '#2a2620', floorEdge: shade('#2a2620', 0.12),
      deskTop: '#3a352c', deskLeft: shade('#2a2620', -0.20), deskRight: shade('#2a2620', -0.38),
      ink: '#191713',
    };
    this.workstations = ROOMS.map((room, i) => ({
      ...room,
      x: slots[i].x, y: slots[i].y, tileW, tileH,
      screen: { x: slots[i].x - tileW * 0.30, y: slots[i].y - tileH * 1.05, w: tileW * 0.60, h: tileH * 0.42 },
    }));
    this.sceneBBox = this.computeSceneBBox();
  }

  computeSceneBBox() {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const ws of this.workstations) {
      minX = Math.min(minX, ws.x - ws.tileW); maxX = Math.max(maxX, ws.x + ws.tileW);
      minY = Math.min(minY, ws.y - ws.tileH * 2); maxY = Math.max(maxY, ws.y + ws.tileH + 14);
    }
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }

  sceneFillRatio() {
    if (!this.sceneBBox || !this.w) return 0;
    return (this.sceneBBox.w * this.sceneBBox.h) / (this.w * this.h);
  }

  /* ---------- sprite targets ---------- */
  workstationFor(agent) {
    const m = modelFor(agent.state);
    return this.workstations.find((r) => r.name === m.room) || this.workstations[6];
  }

  stationPoint(agent, i) {
    const ws = this.workstationFor(agent);
    // Per-sprite offset so multiple agents in one room don't stack (spread along iso axis).
    const roomies = this.agents.filter((a) => modelFor(a.state).room === ws.name);
    const idx = Math.max(0, roomies.indexOf(agent));
    const spread = (idx - (roomies.length - 1) / 2) * 22;
    return { x: ws.x + spread, y: ws.y - ws.tileH * 0.5 + Math.abs(spread) * 0.12 };
  }

  retargetSprites() {
    // §4b: recompute tx/ty from CURRENT state; walkers keep path progress ratio.
    for (const s of this.sprites) {
      const t = this.stationPoint(s.agent, s.idx);
      s.tx = t.x; s.ty = t.y;
      if (this.reducedMotion) {
        s.x = s.tx; s.y = s.ty;
      } else if (s.path && s.path.length > 1) {
        const progress = clamp(s.pathPos / (s.path.length - 1), 0, 1);
        s.path = computePath({ x: s.x, y: s.y }, { x: s.tx, y: s.ty });
        s.pathPos = progress * (s.path.length - 1);
        if (progress >= 1) { s.x = s.tx; s.y = s.ty; s.path = null; }
      } else {
        s.x = s.tx; s.y = s.ty;
      }
    }
  }

  /* ---------- §4a sync (soft merge) ---------- */
  syncSprites(agents, opts = {}) {
    const soft = !!opts.soft;
    const incoming = Array.isArray(agents) ? agents.slice() : [];
    this.agents = incoming;
    // provisioned states: any state seen in data (drives empty-room alpha floor)
    for (const a of incoming) if (a.state != null) this.provisioned.add(a.state);

    const cap = this.tier === 'S' ? CONFIG.MAX_SPRITES_TIER_S : incoming.length;
    // Priority: error > orchestrating/thinking > writing/testing/reviewing > done/idle/unknown
    const prio = { error: 0, orchestrating: 1, thinking: 2, writing: 3, testing: 4, debugging: 4, reviewing: 5, done: 6, idle: 7 };
    const sorted = incoming.slice().sort((a, b) => (prio[a.state] ?? 8) - (prio[b.state] ?? 8));
    const shown = sorted.slice(0, cap);
    this.hiddenCount = Math.max(0, incoming.length - shown.length);
    this.hiddenAgents = sorted.slice(cap);

    const prev = new Map(this.sprites.map((s) => [s.agent.agent_id, s]));
    const nextSprites = [];
    shown.forEach((a, i) => {
      const old = prev.get(a.agent_id);
      if (old) {
        const stateChanged = old.agent.state !== a.state;
        old.agent = a; old.idx = i;
        if (stateChanged) {
          old.stateChangedAt = Date.now();
          old.flashUntil = Date.now() + 1500;
          if (a.state === 'done') old.settleAt = Date.now() + 600;
          const t = this.stationPoint(a, i);
          if (!this.reducedMotion) { old.path = computePath({ x: old.x, y: old.y }, t); old.pathPos = 0; }
          old.tx = t.x; old.ty = t.y;
          if (this.reducedMotion) { old.x = t.x; old.y = t.y; this.pathTraceUntil[a.agent_id] = Date.now() + 1500; }
        }
        nextSprites.push(old);
        prev.delete(a.agent_id);
      } else {
        // new agent: enter via walk from nearest canvas edge
        const t = this.stationPoint(a, i);
        const edge = { x: i % 2 === 0 ? 24 : this.w - 24, y: 20 };
        const s = {
          agent: a, idx: i, x: edge.x, y: edge.y, tx: t.x, ty: t.y,
          phase: Math.random() * Math.PI * 2,
          stateChangedAt: Date.now(), flashUntil: Date.now() + 1500,
          alpha: 1, settleAt: a.state === 'done' ? Date.now() + 600 : null,
        };
        if (this.reducedMotion) { s.x = t.x; s.y = t.y; this.pathTraceUntil[a.agent_id] = Date.now() + 1500; }
        else s.path = computePath(edge, t);
        nextSprites.push(s);
      }
    });
    // vanished agents walk to nearest edge then are removed
    const now = Date.now();
    for (const gone of prev.values()) {
      if (this.reducedMotion) continue;
      const edge = { x: gone.x < this.w / 2 ? 24 : this.w - 24, y: this.h - 20 };
      gone.path = computePath({ x: gone.x, y: gone.y }, edge);
      gone.pathPos = 0;
      gone.leaving = true;
      nextSprites.push(gone);
    }
    this.sprites = nextSprites;
    for (const s of this.sprites) if (s.leaving && (!s.path)) s.dead = true;
    this.sprites = this.sprites.filter((s) => !s.dead || s.path);

    const emptyEl = $('#canvas-empty');
    if (emptyEl) emptyEl.classList.toggle('hidden', incoming.length > 0);

    const anyMotion = this.sprites.some((s) => modelFor(s.agent.state).motion !== 'static-dim');
    if (this.reducedMotion) { this.drawFrame(); }
    else if (this.sprites.length && (anyMotion || this.sprites.some((s) => s.path))) this.start();
    else this.drawFrame();
  }

  /* ---------- render loop (§4c: suspend when idle) ---------- */
  needsAnimation() {
    if (this.sprites.some((s) => s.path && !s.pathDone)) return true;
    return this.sprites.some((s) => {
      const m = modelFor(s.agent.state).motion;
      if (this.reducedMotion) return false;
      return ['pulse', 'pulse-halo', 'stroke', 'bob-flicker', 'bob-hatch', 'sway', 'blink'].includes(m);
    }) || this.sprites.some((s) => s.flashUntil && Date.now() < s.flashUntil);
  }

  start() {
    if (this.running || document.hidden) return;
    this.running = true;
    const interval = 1000 / CONFIG.CANVAS_FPS;
    this.lastFrame = 0;
    const loop = (t) => {
      if (!this.running) return;
      if (t - this.lastFrame >= interval) {
        this.lastFrame = t;
        this.step(t);
        this.drawFrame();
        if (!this.needsAnimation() && !this.hover) { this.running = false; return; }
      }
      this.timer = requestAnimationFrame(loop);
    };
    this.timer = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    if (this.timer) cancelAnimationFrame(this.timer);
  }

  wake() { if (!this.running) this.start(); }

  /* ---------- §4d walk paths ---------- */
  step(t) {
    const dt = this.lastFrame ? Math.min(200, t - this.lastStep || 50) : 50;
    this.lastStep = t;
    const WALK_MS = 900;
    for (const s of this.sprites) {
      s.phase += 0.08;
      if (s.path && !s.pathDone) {
        s.walkElapsed = (s.walkElapsed || 0) + dt;
        const p = easeInOutQuad(clamp(s.walkElapsed / WALK_MS, 0, 1));
        const fi = p * (s.path.length - 1);
        const i0 = Math.floor(fi), i1 = Math.min(s.path.length - 1, i0 + 1);
        const f = fi - i0;
        s.x = s.path[i0].x + (s.path[i1].x - s.path[i0].x) * f;
        s.y = s.path[i0].y + (s.path[i1].y - s.path[i0].y) * f;
        if (p >= 1) { s.pathDone = true; s.x = s.tx; s.y = s.ty; s.path = null; s.walkElapsed = 0; }
      }
      if (s.leaving && s.pathDone) s.dead = true;
    }
    if (this.sprites.some((s) => s.dead)) this.sprites = this.sprites.filter((s) => !s.dead);
  }

  /* ---------- §4f room rendering ---------- */
  drawRoom(ws) {
    const { ctx } = this;
    const { x, y, tileW, tileH } = ws;
    const sh = this.shaded;
    const occupants = this.sprites.filter((s) => !s.leaving && modelFor(s.agent.state).room === ws.name);
    const active = occupants.length > 0;
    // Empty vs unprovisioned (§2a): never-provisioned rooms render at 35% alpha floor.
    const everProvisioned = this.agents.some((a) => modelFor(a.state).room === ws.name);
    let alpha = 1;
    if (!active && !everProvisioned) alpha = 0.35;
    ctx.save();
    ctx.globalAlpha = alpha;

    // Roof/canopy: single iso plane, alpha 0.15, only when room has no active agent (§4f).
    if (!active) {
      ctx.save();
      ctx.globalAlpha = alpha * 0.15;
      ctx.beginPath();
      ctx.moveTo(x, y - tileH * 2.05);
      ctx.lineTo(x + tileW * 0.95, y - tileH * 1.05);
      ctx.lineTo(x, y - tileH * 0.15);
      ctx.lineTo(x - tileW * 0.95, y - tileH * 1.05);
      ctx.closePath();
      ctx.fillStyle = sh.deskTop;
      ctx.fill();
      ctx.strokeStyle = sh.ink;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }

    // Floor diamond
    ctx.beginPath();
    ctx.moveTo(x, y - tileH);
    ctx.lineTo(x + tileW, y);
    ctx.lineTo(x, y + tileH);
    ctx.lineTo(x - tileW, y);
    ctx.closePath();
    ctx.fillStyle = sh.floor;
    ctx.fill();
    ctx.strokeStyle = sh.floorEdge;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Soft ellipse shadow beneath desk
    const grad = ctx.createRadialGradient(x, y + tileH * 0.45, 2, x, y + tileH * 0.45, tileW * 0.5);
    grad.addColorStop(0, 'rgba(25,23,19,.35)');
    grad.addColorStop(1, 'rgba(25,23,19,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(x, y + tileH * 0.45, tileW * 0.5, tileH * 0.4, 0, 0, Math.PI * 2);
    ctx.fill();

    // Desk block: three-face shading + ink outline
    const dw = tileW * 0.62, dh = tileH * 0.55, dhh = tileH * 0.45;
    const dxL = x - dw / 2, dxT = y - tileH * 0.55;
    // top face (parallelogram)
    ctx.beginPath();
    ctx.moveTo(dxL, dxT);
    ctx.lineTo(dxL + dw, dxT);
    ctx.lineTo(dxL + dw - dhh * 0.5, dxT + dhh);
    ctx.lineTo(dxL - dhh * 0.5, dxT + dhh);
    ctx.closePath();
    ctx.fillStyle = sh.deskTop; ctx.fill();
    ctx.strokeStyle = sh.ink; ctx.lineWidth = 2; ctx.stroke();
    // left face
    ctx.beginPath();
    ctx.moveTo(dxL - dhh * 0.5, dxT + dhh);
    ctx.lineTo(dxL + dw / 2 - dhh * 0.5, dxT + dhh);
    ctx.lineTo(dxL + dw / 2 - dhh * 0.5, dxT + dhh + dh);
    ctx.lineTo(dxL - dhh * 0.5, dxT + dhh + dh);
    ctx.closePath();
    ctx.fillStyle = sh.deskLeft; ctx.fill();
    ctx.strokeStyle = sh.ink; ctx.stroke();
    // right face
    ctx.beginPath();
    ctx.moveTo(dxL + dw / 2 - dhh * 0.5, dxT + dhh);
    ctx.lineTo(dxL + dw - dhh * 0.5, dxT + dhh);
    ctx.lineTo(dxL + dw - dhh * 0.5, dxT + dhh + dh);
    ctx.lineTo(dxL + dw / 2 - dhh * 0.5, dxT + dhh + dh);
    ctx.closePath();
    ctx.fillStyle = sh.deskRight; ctx.fill();
    ctx.strokeStyle = sh.ink; ctx.stroke();

    // Screen on desk: dark charcoal with centered — when empty (§2a)
    const scr = ws.screen;
    ctx.fillStyle = active ? shade(ws.color, -0.55) : '#191713';
    ctx.fillRect(scr.x, scr.y, scr.w, scr.h);
    ctx.strokeStyle = sh.ink; ctx.lineWidth = 1; ctx.strokeRect(scr.x, scr.y, scr.w, scr.h);
    if (!active) {
      ctx.fillStyle = 'rgba(250,246,237,.5)';
      ctx.font = `${Math.max(10, tileW * 0.14)}px "Space Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.fillText('—', scr.x + scr.w / 2, scr.y + scr.h * 0.72);
    }

    // Landmark: solid iso polygon in room color
    this.drawLandmark(ws);

    // Room name: Tier L permanent; M/L on hover; hidden at Tier S
    if (this.roomNameVisible(ws)) {
      ctx.fillStyle = '#faf6ed';
      const fs = Math.max(12, clamp(tileW * 0.13, 12, 14));
      ctx.font = `700 ${fs}px "Space Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.fillText(ws.name.toUpperCase(), x, y + tileH + fs + 2);
    }
    ctx.restore();
  }

  drawLandmark(ws) {
    const { ctx } = this;
    const { x, y, tileW, tileH } = ws;
    const c = ws.color;
    ctx.save();
    ctx.strokeStyle = '#191713';
    ctx.lineWidth = 1.5;
    if (ws.landmark === 'holoprojector') {
      ctx.fillStyle = c;
      ctx.beginPath(); ctx.ellipse(x + tileW * 0.45, y + tileH * 0.15, tileW * 0.12, tileH * 0.14, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(x + tileW * 0.45, y - tileH * 0.35, tileW * 0.20, tileH * 0.22, 0, 0, Math.PI * 2);
      ctx.globalAlpha = 0.35; ctx.stroke(); ctx.globalAlpha = 1;
    } else if (ws.landmark === 'bookstack') {
      ctx.fillStyle = c;
      ctx.fillRect(x - tileW * 0.60, y + tileH * 0.05, tileW * 0.30, tileH * 0.16); ctx.strokeRect(x - tileW * 0.60, y + tileH * 0.05, tileW * 0.30, tileH * 0.16);
      ctx.fillRect(x - tileW * 0.56, y - tileH * 0.08, tileW * 0.22, tileH * 0.13); ctx.strokeRect(x - tileW * 0.56, y - tileH * 0.08, tileW * 0.22, tileH * 0.13);
    } else if (ws.landmark === 'monitor') {
      ctx.fillStyle = c;
      ctx.fillRect(x + tileW * 0.30, y - tileH * 0.30, tileW * 0.24, tileH * 0.28); ctx.strokeRect(x + tileW * 0.30, y - tileH * 0.30, tileW * 0.24, tileH * 0.28);
      ctx.beginPath(); ctx.moveTo(x + tileW * 0.42, y - tileH * 0.02); ctx.lineTo(x + tileW * 0.42, y + tileH * 0.14); ctx.stroke();
    } else if (ws.landmark === 'beaker') {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.moveTo(x + tileW * 0.42, y - tileH * 0.35);
      ctx.lineTo(x + tileW * 0.42, y - tileH * 0.05);
      ctx.lineTo(x + tileW * 0.52, y + tileH * 0.15);
      ctx.lineTo(x + tileW * 0.32, y + tileH * 0.15);
      ctx.closePath(); ctx.fill(); ctx.stroke();
    } else if (ws.landmark === 'board') {
      ctx.fillStyle = c;
      ctx.save();
      ctx.translate(x - tileW * 0.45, y - tileH * 0.25);
      ctx.rotate(-0.35);
      ctx.fillRect(-tileW * 0.13, -tileH * 0.10, tileW * 0.26, tileH * 0.30);
      ctx.strokeRect(-tileW * 0.13, -tileH * 0.10, tileW * 0.26, tileH * 0.30);
      ctx.restore();
    } else if (ws.landmark === 'console') {
      ctx.fillStyle = c;
      ctx.fillRect(x + tileW * 0.38, y + tileH * 0.02, tileW * 0.20, tileH * 0.24);
      ctx.strokeRect(x + tileW * 0.38, y + tileH * 0.02, tileW * 0.20, tileH * 0.24);
    } else { // couch
      ctx.fillStyle = c;
      ctx.fillRect(x - tileW * 0.58, y + tileH * 0.10, tileW * 0.36, tileH * 0.20);
      ctx.strokeRect(x - tileW * 0.58, y + tileH * 0.10, tileW * 0.36, tileH * 0.20);
    }
    ctx.restore();
  }

  /* ---------- §4e Imhof 8-position label placement ---------- */
  labelCollides(rect, self) {
    if (rect.x < 2 || rect.y < 2 || rect.x + rect.w > this.w - 2 || rect.y + rect.h > this.h - 2) return true;
    for (const ws of this.workstations) if (rectIntersectsDiamond(rect, ws)) return true;
    for (const p of this.labels) if (rectsOverlap(rect, p)) return true;
    // sprite bodies (excluding self) and Tier-L room names are obstacles too
    for (const o of this.sprites) {
      if (self && o === self) continue;
      if (rectsOverlap(rect, this.spriteBBox(o))) return true;
    }
    // desk blocks + screens are obstacles (labels must not sit on desks)
    for (const ws of this.workstations) {
      const dw = ws.tileW * 0.62, dhh = ws.tileH * 0.45;
      const desk = { x: ws.x - dw / 2 - dhh * 0.5, y: ws.y - ws.tileH * 0.55, w: dw + dhh, h: ws.tileH * 0.55 + ws.tileH * 0.45 + ws.tileH * 0.55 };
      if (rectsOverlap(rect, desk)) return true;
      if (rectsOverlap(rect, ws.screen)) return true;
    }
    for (const ws of this.workstations) {
      if (!this.roomNameVisible(ws)) continue;
      const nr = { x: ws.x - ws.tileW, y: ws.y + ws.tileH, w: ws.tileW * 2, h: 16 };
      if (rectsOverlap(rect, nr)) return true;
    }
    return false;
  }

  roomNameVisible(ws) {
    if (this.tier === 'L' && ws.tileW >= 62) return true;
    return !!(this.hover && this.hover.type === 'room' && this.hover.ref === ws);
  }

  placeLabel(s, text) {
    const { ctx } = this;
    const fs = Math.max(12, clamp((this.workstations[0].tileW || 80) * 0.13, 12, 14));
    ctx.font = `700 ${fs}px "Space Mono", monospace`;
    const tw = ctx.measureText(text).width;
    const th = fs + 4;
    const pad = 3;
    const r = 14;
    const bw = tw + pad * 2, bh = th;
    const order = ['S', 'N', 'E', 'W', 'SE', 'SW', 'NE', 'NW'];
    const dirs = {
      N: [0, -(r + 6 + bh / 2)], S: [0, r + 6 + bh / 2],
      E: [r + 6 + bw / 2, 0], W: [-(r + 6 + bw / 2), 0],
      NE: [r * 0.8 + bw / 2, -(r * 0.8 + bh / 2)], NW: [-(r * 0.8 + bw / 2), -(r * 0.8 + bh / 2)],
      SE: [r * 0.8 + bw / 2, r * 0.8 + bh / 2], SW: [-(r * 0.8 + bw / 2), r * 0.8 + bh / 2],
    };
    const placed = this.labels;
    for (const d of order) {
      const [ox, oy] = dirs[d];
      const cx0 = s.x + ox, cy0 = s.y - 10 + oy;
      const rect = { x: cx0 - bw / 2, y: cy0 - bh / 2, w: bw, h: bh };
      if (this.labelCollides(rect, s)) continue;
      placed.push(rect);
      // draw pill
      ctx.fillStyle = 'rgba(25,23,19,.85)';
      ctx.strokeStyle = '#191713';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(rect.x, rect.y, rect.w, rect.h, 4);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#faf6ed';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, cx0, cy0);
      ctx.textBaseline = 'alphabetic';
      return rect;
    }
    // Leader-line fallback: 1px paper line to a free spot ≥12px away
    const spot = this.findFreeSpot(s, bw, bh);
    if (spot) {
      ctx.strokeStyle = '#faf6ed';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(s.x, s.y - 12); ctx.lineTo(spot.cx, spot.cy - bh / 2 - 2); ctx.stroke();
      ctx.fillStyle = 'rgba(25,23,19,.85)';
      ctx.fillRect(spot.rect.x, spot.rect.y, spot.rect.w, spot.rect.h);
      ctx.strokeRect(spot.rect.x, spot.rect.y, spot.rect.w, spot.rect.h);
      ctx.fillStyle = '#faf6ed';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, spot.cx, spot.cy);
      ctx.textBaseline = 'alphabetic';
      placed.push(spot.rect);
      return spot.rect;
    }
    return null;
  }

  findFreeSpot(s, bw, bh) {
    for (let dist = 36; dist <= 180; dist += 14) {
      for (let a = 0; a < Math.PI * 2; a += Math.PI / 12) {
        const cx0 = clamp(s.x + Math.cos(a) * dist, bw / 2 + 4, this.w - bw / 2 - 4);
        const cy0 = clamp(s.y + Math.sin(a) * dist, bh / 2 + 4, this.h - bh / 2 - 4);
        const rect = { x: cx0 - bw / 2, y: cy0 - bh / 2, w: bw, h: bh };
        if (this.labelCollides(rect, s)) continue;
        return { cx: cx0, cy: cy0, rect };
      }
    }
    return null;
  }

  /* ---------- §4d/§2a sprite rendering with per-state motion ---------- */
  drawSprite(s, now) {
    const { ctx } = this;
    const m = modelFor(s.agent.state);
    const unknown = !STATE_MODEL[s.agent.state];
    const color = m.color;
    const motion = this.reducedMotion ? 'reduced' : m.motion;
    const ph = s.phase;
    let bob = 0, swayX = 0, alpha = 1;
    let pulseR = 0, pulseA = 0;
    let halo = false;
    let screenFlicker = null;

    switch (motion) {
      case 'pulse':
      case 'pulse-halo': {
        const amp = 2, period = 3000;
        pulseR = Math.sin((now % period) / period * Math.PI * 2) * amp;
        pulseA = 0.5 + 0.5 * Math.sin((now % period) / period * Math.PI * 2);
        halo = motion === 'pulse-halo';
        break;
      }
      case 'bob-flicker':
      case 'bob-hatch':
        bob = Math.sin(ph * 2) * 1.5;
        screenFlicker = 0.4 + 0.6 * Math.abs(Math.sin(ph * 3));
        break;
      case 'sway':
        swayX = Math.sin(ph * 0.7) * 1;
        break;
      case 'flash-settle':
        if (s.settleAt && now < s.settleAt) alpha = 1 - 0.65 * Math.abs(Math.sin((s.settleAt - now) / 600 * Math.PI));
        else alpha = 0.6;
        break;
      case 'static-dim':
        alpha = 0.55;
        break;
      case 'blink':
        alpha = 0.4 + 0.6 * Math.abs(Math.sin((now % 1000) / 1000 * Math.PI));
        break;
      case 'reduced':
        alpha = m.motion === 'static-dim' ? 0.55 : 1;
        break;
    }

    const x = s.x + swayX, y = s.y + bob;
    ctx.save();
    ctx.globalAlpha = alpha * (s.fadeAlpha != null ? s.fadeAlpha : 1);

    // Soft ellipse shadow under sprite
    const grad = ctx.createRadialGradient(x, y + 8, 1, x, y + 8, 12);
    grad.addColorStop(0, 'rgba(25,23,19,.4)');
    grad.addColorStop(1, 'rgba(25,23,19,0)');
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.ellipse(x, y + 8, 12, 4, 0, 0, Math.PI * 2); ctx.fill();

    // Mini three-face body: triangle base with side shading; head flat circle
    ctx.strokeStyle = '#191713';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x - 7, y + 6); ctx.lineTo(x, y - 6); ctx.lineTo(x + 7, y + 6); ctx.closePath();
    ctx.fillStyle = color; ctx.fill(); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - 7, y + 6); ctx.lineTo(x, y + 6); ctx.lineTo(x, y - 6);
    ctx.fillStyle = 'rgba(25,23,19,.25)'; ctx.fill();
    ctx.beginPath(); ctx.arc(x, y - 11, 6, 0, Math.PI * 2);
    ctx.fillStyle = color; ctx.fill(); ctx.stroke();

    // debugging: cross-hatch overlay (2 diagonal ink lines)
    if (motion === 'bob-hatch') {
      ctx.strokeStyle = '#191713';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x - 5, y + 1); ctx.lineTo(x + 5, y - 3); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x - 5, y + 5); ctx.lineTo(x + 5, y + 1); ctx.stroke();
    }

    // unknown state: dashed "?" marker
    if (unknown) {
      ctx.setLineDash([3, 2]);
      ctx.strokeStyle = '#55504a';
      ctx.beginPath(); ctx.arc(x, y - 11, 10, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#faf6ed';
      ctx.font = '700 11px "Space Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText('?', x, y - 7);
    }

    // Per-state extras
    if (halo) { // orchestrating rotating dotted halo
      const rot = (now % 3000) / 3000 * Math.PI * 2;
      ctx.strokeStyle = '#6c4df6';
      ctx.setLineDash([3, 4]);
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(x, y - 4, 16 + pulseR, rot, rot + Math.PI * 1.6); ctx.stroke();
      ctx.setLineDash([]);
    }
    if (motion === 'stroke') { // lime dashes sweeping across own room's screen
      const ws = this.workstationFor(s.agent);
      const t = (now % 1800) / 1800;
      ctx.save();
      ctx.beginPath(); ctx.rect(ws.screen.x, ws.screen.y, ws.screen.w, ws.screen.h); ctx.clip();
      ctx.strokeStyle = '#d8f34e'; ctx.lineWidth = 2;
      const yy = ws.screen.y + ws.screen.h / 2;
      for (const off of [0, 0.35]) {
        const p = ((t + off) % 1);
        const lx = ws.screen.x + p * ws.screen.w;
        ctx.beginPath(); ctx.moveTo(lx - 4, yy); ctx.lineTo(lx + 4, yy); ctx.stroke();
      }
      ctx.restore();
    }
    if (screenFlicker != null) {
      const ws = this.workstationFor(s.agent);
      ctx.fillStyle = `rgba(255,138,61,${screenFlicker * 0.5})`;
      ctx.fillRect(ws.screen.x, ws.screen.y, ws.screen.w, ws.screen.h);
    }

    // Fidelity ring §2b: r+3 outside body, lw 2.5
    const f = s.agent.fidelity || 'inferred';
    const mark = FIDELITY_MARKS[f] || FIDELITY_MARKS.inferred;
    ctx.beginPath();
    ctx.arc(x, y - 11, 12 + Math.max(0, pulseR), 0, Math.PI * 2);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = mark.canvas.color;
    if (mark.canvas.dash) ctx.setLineDash(mark.canvas.dash);
    ctx.stroke();
    ctx.setLineDash([]);

    // hover / keyboard selection highlight
    if ((this.hover && this.hover.type === 'sprite' && this.hover.ref === s) ||
        (this.selected >= 0 && this.focusables()[this.selected] && this.focusables()[this.selected].type === 'sprite' && this.focusables()[this.selected].ref === s)) {
      ctx.strokeStyle = '#faf6ed';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([2, 3]);
      ctx.beginPath(); ctx.arc(x, y - 4, 20, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();

    // tiny since-duration under active agents (§2c)
    const dur = sinceShort(s.agent.since, now);
    if (dur && m.motion !== 'static-dim' && m.motion !== 'flash-settle') {
      ctx.fillStyle = 'rgba(250,246,237,.75)';
      ctx.font = '12px "Space Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(dur, x, y + 20);
    }

    // SIMULATED honesty tag
    if (f === 'simulated') {
      ctx.fillStyle = '#ff8a3d';
      ctx.font = '700 12px "Space Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText('SIM', x, y - 24);
    }
  }

  /* ---------- frame ---------- */
  drawFrame(now = Date.now()) {
    const { ctx } = this;
    ctx.clearRect(0, 0, this.w, this.h);
    // dot grid floor
    ctx.fillStyle = 'rgba(250,246,237,.08)';
    for (let gx = 0; gx < this.w; gx += 26) {
      for (let gy = 0; gy < this.h; gy += 26) ctx.fillRect(gx, gy, 1.5, 1.5);
    }
    this.labels = [];
    for (const ws of this.workstations) this.drawRoom(ws);

    // label rules by tier (§3): S = active only; M = hover/tap + flash; L = all
    const activeStates = ['error', 'orchestrating', 'thinking'];
    for (const s of this.sprites) {
      const isActive = activeStates.includes(s.agent.state);
      const flashing = s.flashUntil && now < s.flashUntil;
      let show = false;
      let text = s.agent.agent_id || '?';
      if (this.tier === 'L') show = true;
      else if (this.tier === 'M') show = !!this.hover && this.hover.type === 'sprite' && this.hover.ref === s;
      else show = isActive;
      if (flashing) { show = true; text = `${text} · ${s.agent.state}`; }
      if (this.hover && this.hover.type === 'sprite' && this.hover.ref === s) show = true;
      if (s.leaving) show = false;
      if (show) this.placeLabel(s, text);
    }

    for (const s of this.sprites) this.drawSprite(s, now);

    // reduced-motion static path trace (§4i): dotted line for 1.5s after reposition
    if (this.reducedMotion) {
      for (const s of this.sprites) {
        const until = this.pathTraceUntil[s.agent.agent_id];
        if (until && now < until) {
          ctx.strokeStyle = 'rgba(250,246,237,.6)';
          ctx.setLineDash([2, 3]);
          ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.tx, s.ty); ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    }
  }

  /* ---------- §4h hit-testing & interaction ---------- */
  spriteBBox(s) {
    return { x: s.x - 16, y: s.y - 30, w: 32, h: 46 };
  }

  hitTest(px, py) {
    const slop = 8;
    for (const s of this.sprites) {
      const b = this.spriteBBox(s);
      if (px >= b.x - slop && px <= b.x + b.w + slop && py >= b.y - slop && py <= b.y + b.h + slop) {
        return { type: 'sprite', ref: s };
      }
    }
    for (const ws of this.workstations) {
      if (pointInDiamond(px, py, ws)) return { type: 'room', ref: ws };
    }
    return null;
  }

  onPointer(e, kind) {
    const rect = this.canvas.getBoundingClientRect();
    const px = e.clientX - rect.left, py = e.clientY - rect.top;
    const hit = this.hitTest(px, py);
    if (kind === 'move') {
      const changed = JSON.stringify(hit && hit.type === 'sprite' ? hit.ref.agent.agent_id : hit ? hit.ref.name : null)
        !== JSON.stringify(this.hover && this.hover.type === 'sprite' ? this.hover.ref.agent.agent_id : this.hover ? this.hover.ref.name : null);
      this.hover = hit;
      if (changed) this.wake();
    } else if (kind === 'down' && hit) {
      if (hit.type === 'sprite') openSheet(hit.ref.agent);
      else openRoomSheet(hit.ref);
      this.wake();
    }
  }

  focusables() {
    const list = this.sprites.filter((s) => !s.leaving).map((s) => ({ type: 'sprite', ref: s }));
    for (const ws of this.workstations) list.push({ type: 'room', ref: ws });
    return list;
  }

  announce(msg) {
    const el = $('#canvas-a11y');
    if (el) el.textContent = msg;
  }

  onKey(e) {
    const items = this.focusables();
    if (!items.length) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      this.selected = (this.selected + 1) % items.length;
      e.preventDefault();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      this.selected = (this.selected - 1 + items.length) % items.length;
      e.preventDefault();
    } else if (e.key === 'Enter' || e.key === ' ') {
      const cur = items[this.selected] || items[0];
      if (cur.type === 'sprite') openSheet(cur.ref.agent); else openRoomSheet(cur.ref);
      e.preventDefault();
      return;
    } else if (e.key === 'Escape') {
      this.selected = -1;
      return;
    } else {
      return;
    }
    const cur = items[this.selected];
    this.wake();
    if (cur.type === 'sprite') {
      const a = cur.ref.agent;
      this.announce(`${a.agent_id}: ${a.state || 'unknown'}${a.since ? ', ' + relTime(a.since) : ''}`);
    } else {
      this.announce(`${cur.ref.name} room`);
    }
  }
}

/* geometry helpers */
function rectsOverlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function pointInDiamond(px, py, ws) {
  const dx = Math.abs(px - ws.x) / ws.tileW;
  const dy = Math.abs(py - ws.y) / ws.tileH;
  return dx + dy <= 1;
}

function rectIntersectsDiamond(rect, ws) {
  const corners = [
    [rect.x, rect.y], [rect.x + rect.w, rect.y],
    [rect.x, rect.y + rect.h], [rect.x + rect.w, rect.y + rect.h],
  ];
  if (corners.some(([px, py]) => pointInDiamond(px, py, ws))) return true;
  if (pointInDiamond(rect.x + rect.w / 2, rect.y + rect.h / 2, ws)) return true;
  return false;
}

/* §4d: L-shaped isometric path sampled every ~6px */
function computePath(from, to) {
  const pts = [];
  const mid = { x: from.x, y: to.y }; // iso-orthogonal second segment
  const pushSeg = (a, b) => {
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    const n = Math.max(1, Math.round(d / 6));
    for (let i = 0; i <= n; i++) {
      pts.push({ x: a.x + (b.x - a.x) * i / n, y: a.y + (b.y - a.y) * i / n });
    }
  };
  pushSeg(from, mid);
  pushSeg(mid, to);
  return pts;
}

/* ============ HUD chip strip (§4g) ============ */
function renderHud(agents, hiddenAgents, hiddenCount) {
  const hud = $('#agent-hud');
  if (!hud) return;
  const prio = { error: 0, orchestrating: 1, thinking: 2, writing: 3, testing: 4, debugging: 4, reviewing: 5, done: 6, idle: 7 };
  const sorted = (agents || []).slice().sort((a, b) => (prio[a.state] ?? 8) - (prio[b.state] ?? 8));
  let html = sorted.map((a) => {
    const m = modelFor(a.state);
    const unknown = !STATE_MODEL[a.state];
    return `<button class="hud-chip" data-agent="${esc(a.agent_id)}" title="${esc(a.task_title || '')}">
      <i class="hud-dot" style="background:${m.color}"></i>
      <span class="hud-name">${esc(a.agent_id)}</span>
      <span class="hud-state mono">${esc(unknown ? '?' : a.state)}</span>
      <span class="hud-dur mono">${esc(sinceShort(a.since) || '—')}</span>
    </button>`;
  }).join('');
  if (hiddenCount > 0) {
    html += `<button class="hud-chip hud-more" id="hud-more" title="${esc((hiddenAgents || []).map((a) => a.agent_id).join(', '))}">+${hiddenCount} more</button>`;
  }
  hud.innerHTML = html || '<span class="mono ink-soft hud-empty">No agents yet — canvas shows honest empty rooms.</span>';
  for (const btn of hud.querySelectorAll('.hud-chip[data-agent]')) {
    btn.addEventListener('click', () => {
      const a = (agents || []).find((x) => x.agent_id === btn.dataset.agent);
      if (a) openSheet(a);
    });
  }
  const more = $('#hud-more');
  if (more) more.addEventListener('click', () => {
    openSheet({ agent_id: `+${hiddenCount} more`, state: 'idle', fidelity: 'inferred',
      _hidden: hiddenAgents, task_title: 'Agents beyond Tier-S display cap' });
  });
}

/* ============ Bottom sheet (§4h) ============ */
function stageStepper(events) {
  if (!events.length) return '<p class="sheet-empty mono">no run data for this agent</p>';
  return `<div class="stepper" role="list">${events.map((e) => `
    <div class="step ${e.kind === 'ci' && e.ok === false ? 'step-fail' : ''}" role="listitem">
      <span class="step-kind">${esc(e.kind)}</span>
      <span class="step-repo mono">${esc(e.repo)}</span>
      <span class="step-when mono">${esc(relTime(e.when))}</span>
    </div>`).join('')}</div>`;
}

function openSheet(agent) {
  const sheet = $('#sheet');
  if (!sheet) return;
  const body = $('#sheet-body');
  const title = $('#sheet-title');
  if (agent._hidden) {
    title.textContent = `${agent.agent_id}`;
    body.innerHTML = `<p class="mono ink-soft">Agents beyond the small-screen cap:</p>
      <ul class="sheet-hidden">${agent._hidden.map((a) => `<li><b>${esc(a.agent_id)}</b> · ${esc(a.state)} · ${fidelityBadge(a)}</li>`).join('')}</ul>`;
  } else {
    title.textContent = agent.agent_id || '?';
    const st = agent.state || 'unknown';
    const runEvents = agent.run_stages
      ? agent.run_stages.map((s) => ({ when: s.when, repo: s.repo, kind: s.kind, ok: s.ok }))
      : collectEvents(window.__lastState, Date.now()).slice(0, 6);
    body.innerHTML = `
      <div class="sheet-row"><span class="hud-dot" style="background:${modelFor(st).color}"></span>
        <span class="sheet-state">${esc(st)}</span> ${fidelityBadge(agent)}</div>
      <p class="mono ink-soft sheet-task">${esc(agent.task_title || '')}</p>
      <h3 class="sheet-h">Per-run stage timeline</h3>
      ${stageStepper(runEvents)}`;
  }
  sheet.hidden = false;
  sheet.querySelector('.sheet-overlay').onclick = closeSheet;
  const closeBtn = sheet.querySelector('.sheet-close');
  if (closeBtn) closeBtn.onclick = closeSheet;
  const panel = sheet.querySelector('.sheet-panel');
  if (panel) panel.focus();
  sheet.addEventListener('keydown', sheetKeyTrap);
}

function openRoomSheet(ws) {
  const sheet = $('#sheet');
  if (!sheet) return;
  $('#sheet-title').textContent = ws.name;
  const occupants = (window.__office && window.__office.sprites || [])
    .filter((s) => modelFor(s.agent.state).room === ws.name).map((s) => s.agent);
  $('#sheet-body').innerHTML = occupants.length
    ? `<ul class="sheet-hidden">${occupants.map((a) => `<li><b>${esc(a.agent_id)}</b> · ${esc(a.state)} · ${fidelityBadge(a)}</li>`).join('')}</ul>`
    : `<p class="sheet-empty mono">Empty room — no agent currently here.${ws.name}</p>`;
  sheet.hidden = false;
  sheet.querySelector('.sheet-overlay').onclick = closeSheet;
  const closeBtn = sheet.querySelector('.sheet-close');
  if (closeBtn) closeBtn.onclick = closeSheet;
  const panel = sheet.querySelector('.sheet-panel');
  if (panel) panel.focus();
  sheet.addEventListener('keydown', sheetKeyTrap);
}

function sheetKeyTrap(e) {
  if (e.key === 'Escape') { closeSheet(); return; }
  if (e.key !== 'Tab') return;
  const sheet = $('#sheet');
  const focusables = sheet.querySelectorAll('button, a, [tabindex]');
  if (!focusables.length) return;
  const first = focusables[0], last = focusables[focusables.length - 1];
  if (e.shiftKey && document.activeElement === first) { last.focus(); e.preventDefault(); }
  else if (!e.shiftKey && document.activeElement === last) { first.focus(); e.preventDefault(); }
}

function closeSheet() {
  const sheet = $('#sheet');
  if (!sheet) return;
  sheet.hidden = true;
  sheet.removeEventListener('keydown', sheetKeyTrap);
  const canvas = $('#office');
  if (canvas) canvas.focus();
}

/* ============ Agent list rows (violet hierarchy, audit #14) ============ */
function renderAgentList(agents) {
  const list = $('#timeline');
  if (!list || !agents || !agents.length) return;
  // Guard against duplicate rows: drop any previously inserted agent rows first.
  for (const old of list.querySelectorAll('li.tl-agent')) old.remove();
  const frag = agents.map((a) => {
    const d = a.detail || {};
    return `<li class="tl-agent">
      <span class="tl-kind agent">agent</span>
      <span class="tl-repo">${esc(a.agent_id || '?')}</span>
      <span>${esc(a.task_title || '')} · state ${esc(a.state || '?')} · ${fidelityBadge(a)}</span>
      <span class="tl-when">${esc(relTime(a.since))}${d.duration_s != null ? ` · ${esc(d.duration_s)}s` : ''}</span>
    </li>`;
  }).join('');
  list.insertAdjacentHTML('afterbegin', frag);
}

/* ============ §4a refresh & poll ============ */
let refreshInFlight = false;
let refreshTimer = null;

async function refreshData(office) {
  if (refreshInFlight) return;
  refreshInFlight = true;
  try {
    const forceFile = new URLSearchParams(location.search).get('source') === 'file';
    let state = window.__lastState;
    let agentsData = window.__lastAgentsData;
    const [newState, workerAgents, fileAgents] = await Promise.all([
      fetchJson(CONFIG.STATE_URL),
      forceFile ? null : fetchJson(CONFIG.AGENTS_WORKER_URL),
      fetchJson(CONFIG.AGENTS_FALLBACK_URL),
    ]);
    if (newState) state = newState;
    const candidate = (workerAgents && Array.isArray(workerAgents.agents)) ? workerAgents
      : (fileAgents && Array.isArray(fileAgents.agents)) ? fileAgents : null;
    if (candidate) agentsData = candidate;

    const agents = agentsData ? agentsData.agents : [];
    const agentsSig = JSON.stringify(agents.map((a) => [a.agent_id, a.state, a.since, a.fidelity]));
    const stateSig = JSON.stringify([state && state.generated_at, state && (state.repos || []).map((r) => r.name)]) +
      '|' + JSON.stringify(state);
    if (stateSig !== window.__stateSig) {
      window.__stateSig = stateSig;
      window.__lastState = state;
      renderDataAge(state && state.generated_at);
      renderCatalog(state);
      renderTimeline(state, Date.now());
      renderAgentList(agents);
    }
    if (agentsSig !== window.__agentsSig) {
      window.__agentsSig = agentsSig;
      window.__lastAgentsData = agentsData;
      office.syncSprites(agents, { soft: true });
      renderAgentList(agents);
    }
    renderHud(agents, office.hiddenAgents, office.hiddenCount);
  } finally {
    refreshInFlight = false;
    refreshTimer = setTimeout(() => refreshData(office), CONFIG.REFETCH_SECONDS * 1000);
  }
}

/* ============ Boot ============ */
async function main() {
  tickClock();
  setInterval(tickClock, 1000);

  // DS v2: resolve canvas constants from the token sheet, wire the theme toggle.
  applyThemeTokens();
  initThemeToggle();
  document.addEventListener('cc-themechange', () => {
    applyThemeTokens();
    if (window.__office) {
      window.__office.layoutWorkstations();
      window.__office.retargetSprites();
      window.__office.drawFrame();
      renderHud(window.__office.agents, window.__office.hiddenAgents, window.__office.hiddenCount);
    }
  });

  const forceFile = new URLSearchParams(location.search).get('source') === 'file';
  const [state, workerAgents, fileAgents] = await Promise.all([
    fetchJson(CONFIG.STATE_URL),
    forceFile ? null : fetchJson(CONFIG.AGENTS_WORKER_URL),
    fetchJson(CONFIG.AGENTS_FALLBACK_URL),
  ]);
  const agentsData = (workerAgents && Array.isArray(workerAgents.agents)) ? workerAgents
    : (fileAgents && Array.isArray(fileAgents.agents)) ? fileAgents : null;
  window.__lastState = state;
  window.__lastAgentsData = agentsData;
  window.__stateSig = JSON.stringify(state);
  window.__agentsSig = null;

  const account = state && state.account;
  if ($('#account') && account) $('#account').textContent = `@${account.login || ''}`;

  renderDataAge(state && state.generated_at);
  renderCatalog(state);
  renderTimeline(state, Date.now());

  const office = new IsoOffice($('#office'));
  window.__office = office;
  const agents = agentsData ? agentsData.agents : [];
  office.syncSprites(agents);
  renderAgentList(agents);
  renderHud(agents, office.hiddenAgents, office.hiddenCount);

  // Honest "synced X min ago" without refetching (between polls).
  setInterval(() => {
    renderDataAge(window.__lastState && window.__lastState.generated_at);
    renderHud(office.agents, office.hiddenAgents, office.hiddenCount);
  }, CONFIG.DURATION_RERENDER_SECONDS * 1000);

  refreshData(office); // starts the 90s setTimeout chain
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', main);
} else {
  main();
}
