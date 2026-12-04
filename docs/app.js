/* DraftByte Command Center — vanilla JS, no deps, no build step.
 * Fetches state.json (GitHub data) + agent events (Worker URL with /data/agents.json fallback),
 * renders catalog & timeline, and draws an isometric "dev office" canvas with agent sprites.
 */
'use strict';

/* ============ CONFIG ============ */
const CONFIG = {
  // Live agent events Worker URL (filled by parent when the Worker exists).
  AGENTS_WORKER_URL: null, // e.g. 'https://agents-worker.example.workers.dev/events'
  STATE_URL: 'data/state.json',
  AGENTS_FALLBACK_URL: 'data/agents.json',
  STALE_MINUTES: 20,          // age-chip turns tangerine past this
  FRESH_MINUTES: 5,           // pink within this window
  CANVAS_FPS: 20,             // ~20fps target
  GRID_WORKSTATIONS: [
    { name: 'Research Desk' },
    { name: 'Code Bay' },
    { name: 'Test Rig' },
    { name: 'Review Board' },
    { name: 'Ops Pit' },
    { name: 'Idle Lounge' },
  ],
};

const WORKSTATION_FOR_STATE = {
  thinking: 0,
  writing: 1,
  testing: 2,
  reviewing: 3,
  debugging: 2,
  idle: 5,
  done: 3,
  error: 4,
};

const STATE_COLORS = {
  thinking: '#6c4df6',
  writing: '#d8f34e',
  testing: '#ff8a3d',
  reviewing: '#ff6b9a',
  debugging: '#ff8a3d',
  idle: '#55504a',
  done: '#d8f34e',
  error: '#ff6b9a',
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
  } catch {
    return null;
  }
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

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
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
    el.dataset.stale = 'true';
    delete el.dataset.fresh;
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

/* ============ Timeline (latest events derived from state.json) ============ */
function collectEvents(state, now) {
  const events = [];
  const repos = (state && Array.isArray(state.repos)) ? state.repos : [];
  for (const r of repos) {
    const push = r.pushed_at
      ? { when: r.pushed_at, repo: r.name, kind: 'push', text: 'code pushed' }
      : null;
    const rel = r.releases && r.releases.latest && r.releases.latest.published_at
      ? { when: r.releases.latest.published_at, repo: r.name, kind: 'release', text: `released ${r.releases.latest.tag}` }
      : null;
    const ci = r.ci && r.ci.last_run && r.ci.last_run.created_at
      ? { when: r.ci.last_run.created_at, repo: r.name, kind: 'ci', text: `CI run ${r.ci.last_run.conclusion || r.ci.last_run.status || 'unknown'}` }
      : null;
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
  list.innerHTML = events.map((e) => `
    <li>
      <span class="tl-kind">${esc(e.kind)}</span>
      <span class="tl-repo">${esc(e.repo)}</span>
      <span>${esc(e.text)}</span>
      <span class="tl-when">${esc(relTime(e.when, now))}</span>
    </li>`).join('');
}

/* ============ Agent fidelity badges ============ */
function fidelityBadge(agent) {
  const f = agent.fidelity || 'inferred';
  const title = f === 'inferred' ? 'inferred from log activity' : '';
  const label = f === 'simulated' ? 'SIMULATED' : esc(f);
  return `<span class="badge-status badge-fidelity-${esc(f)}" title="${esc(title)}">${label}</span>`;
}

/* ============ Isometric canvas office ============ */
class IsoOffice {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.agents = [];
    this.sprites = [];
    this.running = false;
    this.timer = null;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.workstations = [];
    this.resize();
    window.addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.stop(); else if (this.sprites.length) this.start();
    });
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    const rect = this.canvas.getBoundingClientRect();
    this.w = rect.width;
    this.h = rect.height;
    this.canvas.width = Math.max(1, Math.round(this.w * dpr));
    this.canvas.height = Math.max(1, Math.round(this.h * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.layoutWorkstations();
    if (!this.sprites.length) this.drawFrame();
  }

  layoutWorkstations() {
    // Isometric tile grid: 2 rows x 3 cols of workstations, centered.
    const tileW = Math.min(110, this.w / 4.2);
    const tileH = tileW * 0.5;
    const cx = this.w / 2;
    const cy = this.h / 2 - tileH;
    this.workstations = CONFIG.GRID_WORKSTATIONS.map((ws, i) => {
      const col = i % 3;
      const row = Math.floor(i / 3);
      const x = cx + (col - 1) * tileW * 1.18;
      const y = cy + (row - 0.5) * tileH * 1.5;
      return { ...ws, x, y, tileW, tileH };
    });
  }

  isoToScreen(gx, gy) { return { x: gx, y: gy }; }

  syncSprites(agents) {
    this.agents = Array.isArray(agents) ? agents : [];
    this.sprites = this.agents.map((a, i) => {
      const wsIdx = WORKSTATION_FOR_STATE[a.state] != null ? WORKSTATION_FOR_STATE[a.state] : 5;
      const target = this.workstations[wsIdx] || this.workstations[5];
      const jitter = (i % 5) * 8 - 16;
      return {
        agent: a,
        x: (i % 2 === 0 ? 30 : this.w - 30),
        y: (i < this.agents.length / 2 ? 20 : this.h - 20),
        tx: target.x + jitter,
        ty: target.y - 14 + jitter * 0.3,
        phase: Math.random() * Math.PI * 2,
      };
    });
    const emptyEl = $('#canvas-empty');
    if (emptyEl) emptyEl.classList.toggle('hidden', this.agents.length > 0);
    if (this.reducedMotion) {
      // Snap to stations, no animation loop.
      for (const s of this.sprites) { s.x = s.tx; s.y = s.ty; }
      this.drawFrame();
    } else if (this.sprites.length) {
      this.start();
    } else {
      this.drawFrame();
    }
  }

  start() {
    if (this.running || document.hidden) return;
    this.running = true;
    const interval = 1000 / CONFIG.CANVAS_FPS;
    let last = 0;
    const loop = (t) => {
      if (!this.running) return;
      if (t - last >= interval) { last = t; this.step(); this.drawFrame(); }
      this.timer = requestAnimationFrame(loop);
    };
    this.timer = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    if (this.timer) cancelAnimationFrame(this.timer);
  }

  step() {
    const speed = 2.2;
    for (const s of this.sprites) {
      const dx = s.tx - s.x, dy = s.ty - s.y;
      const d = Math.hypot(dx, dy);
      if (d > 1) { s.x += dx / d * Math.min(speed, d); s.y += dy / d * Math.min(speed, d); }
      s.phase += 0.08;
    }
  }

  drawTile(ws) {
    const { ctx } = this;
    const { x, y, tileW, tileH } = ws;
    // Diamond tile (isometric floor plate)
    ctx.beginPath();
    ctx.moveTo(x, y - tileH);
    ctx.lineTo(x + tileW, y);
    ctx.lineTo(x, y + tileH);
    ctx.lineTo(x - tileW, y);
    ctx.closePath();
    ctx.fillStyle = '#2a2620';
    ctx.fill();
    ctx.strokeStyle = '#55504a';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // Desk block
    ctx.fillStyle = '#191713';
    ctx.fillRect(x - tileW * 0.35, y - tileH * 0.9, tileW * 0.7, tileH * 0.5);
    ctx.strokeStyle = '#faf6ed';
    ctx.lineWidth = 1;
    ctx.strokeRect(x - tileW * 0.35, y - tileH * 0.9, tileW * 0.7, tileH * 0.5);
    ctx.fillStyle = '#d8f34e';
    ctx.font = '700 9px "Space Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(ws.name.toUpperCase(), x, y + tileH + 12);
  }

  drawSprite(s) {
    const { ctx } = this;
    const color = STATE_COLORS[s.agent.state] || '#faf6ed';
    const bob = Math.sin(s.phase) * 2;
    const x = s.x, y = s.y + bob;
    // Sprite: little isometric body
    ctx.fillStyle = color;
    ctx.strokeStyle = '#191713';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(x, y - 8, 6, 0, Math.PI * 2); // head
    ctx.fill(); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - 6, y + 6); ctx.lineTo(x + 6, y + 6); ctx.lineTo(x, y - 4); ctx.closePath();
    ctx.fill(); ctx.stroke();
    // Fidelity marker: solid = verified, outline ring = inferred, dashed ring = simulated
    const f = s.agent.fidelity || 'inferred';
    ctx.beginPath();
    ctx.arc(x, y - 8, 9, 0, Math.PI * 2);
    ctx.lineWidth = 2;
    if (f === 'verified') { ctx.strokeStyle = '#faf6ed'; ctx.stroke(); }
    else if (f === 'inferred') { ctx.strokeStyle = '#55504a'; ctx.setLineDash([]); ctx.stroke(); }
    else { ctx.strokeStyle = '#ff8a3d'; ctx.setLineDash([3, 3]); ctx.stroke(); ctx.setLineDash([]); }
    // State label
    ctx.fillStyle = '#faf6ed';
    ctx.font = '9px "Space Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${s.agent.agent_id || '?'}·${s.agent.state || 'idle'}`, x, y + 16);
    if (f === 'simulated') {
      ctx.fillStyle = '#ff8a3d';
      ctx.font = '700 8px "Space Mono", monospace';
      ctx.fillText('SIMULATED', x, y - 22);
    }
  }

  drawFrame() {
    const { ctx } = this;
    ctx.clearRect(0, 0, this.w, this.h);
    // dot grid floor
    ctx.fillStyle = 'rgba(250,246,237,.08)';
    for (let gx = 0; gx < this.w; gx += 26) {
      for (let gy = 0; gy < this.h; gy += 26) ctx.fillRect(gx, gy, 1.5, 1.5);
    }
    for (const ws of this.workstations) this.drawTile(ws);
    for (const s of this.sprites) this.drawSprite(s);
  }
}

/* ============ Timeline of agents (fidelity-honest list under canvas legend) ============ */
function renderAgentList(agents) {
  // Agent details also appear in the timeline section header area, appended.
  const list = $('#timeline');
  if (!list || !agents || !agents.length) return;
  const frag = agents.map((a) => {
    const d = a.detail || {};
    return `<li>
      <span class="tl-kind agent">agent</span>
      <span class="tl-repo">${esc(a.agent_id || '?')}</span>
      <span>${esc(a.task_title || '')} · state ${esc(a.state || '?')} · ${fidelityBadge(a)}</span>
      <span class="tl-when">${esc(relTime(a.since))}${d.duration_s != null ? ` · ${esc(d.duration_s)}s` : ''}</span>
    </li>`;
  }).join('');
  list.insertAdjacentHTML('afterbegin', frag);
}

/* ============ Boot ============ */
async function main() {
  tickClock();
  setInterval(tickClock, 1000);

  const [state, workerAgents, fileAgents] = await Promise.all([
    fetchJson(CONFIG.STATE_URL),
    fetchJson(CONFIG.AGENTS_WORKER_URL),
    fetchJson(CONFIG.AGENTS_FALLBACK_URL),
  ]);
  // Worker first, fallback to committed file; both must match agents schema.
  const agentsData = (workerAgents && Array.isArray(workerAgents.agents)) ? workerAgents
    : (fileAgents && Array.isArray(fileAgents.agents)) ? fileAgents : null;

  const account = state && state.account;
  if ($('#account') && account) $('#account').textContent = `@${account.login || ''}`;

  renderDataAge(state && state.generated_at);
  renderCatalog(state);
  renderTimeline(state, Date.now());

  const office = new IsoOffice($('#office'));
  const agents = agentsData ? agentsData.agents : [];
  office.syncSprites(agents);
  renderAgentList(agents);

  // Keep the "synced X min ago" honest without refetching.
  setInterval(() => renderDataAge(state && state.generated_at), 30000);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', main);
} else {
  main();
}
