'use strict';

const fs = require('fs');
const http = require('http');
const { guessFromPrompts } = require('./lang');
const path = require('path');

const PUBLIC = path.join(__dirname, '..', 'public');
const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/office.js': ['office.js', 'text/javascript; charset=utf-8'],
  '/office3d.js': ['office3d.js', 'text/javascript; charset=utf-8'],
  '/i18n.js': ['i18n.js', 'text/javascript; charset=utf-8'],
  '/popout.js': ['popout.js', 'text/javascript; charset=utf-8'],
};
const TYPES = { '.js': 'text/javascript; charset=utf-8', '.glb': 'model/gltf-binary', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json', '.webp': 'image/webp' };
// 3D models, served as-is (3D view only).
const MOUNTS = { '/assets/': path.join(__dirname, '..', 'assets') };
const scenes = require('./scenes');
const updater = require('./update');
const { ompResumeCommand } = require('./omp');
const { dayKey } = require('./parsers');

const remote = require('./remote');
// What this computer is called next to the others ("macbook-pro").
const MACHINE_NAME = require('os').hostname().replace(/\.local$/, '').split('.')[0];

// Which project (office) a folder belongs to: the git repository it sits in,
// so runs from a subfolder (repo/.claude/skills/x) join the same office.
// Outside git, the folder itself, except tool homes like ~/.claude-mem or
// ~/.config/x, which are background helpers rather than projects.
const projectCache = new Map();
function projectOf(cwd) {
  if (!cwd) return null;
  if (projectCache.has(cwd)) return projectCache.get(cwd);
  let out = null;
  for (let dir = cwd; ; dir = path.dirname(dir)) {
    try { if (fs.existsSync(path.join(dir, '.git'))) { out = dir; break; } } catch { /* unreadable: keep walking */ }
    if (path.dirname(dir) === dir) break;
  }
  const home = require('os').homedir();
  if (!out && cwd !== home && !/[\\/]\./.test(cwd)) out = cwd;
  const r = out ? { key: out, name: path.basename(out) } : null;
  projectCache.set(cwd, r);
  return r;
}
const LOCAL_ONLY = new Set(['/api/devices', '/api/devices/set', '/api/design', '/api/design/select', '/api/chars', '/api/chars/image', '/api/chars/add', '/api/chars/remove', '/api/chars/enabled', '/api/machines', '/api/machines/add', '/api/machines/remove', '/api/float', '/api/shutdown', '/api/update', '/api/scenes/install', '/api/remote', '/api/remote/enable', '/api/remote/disable', '/api/remote/rotate']);

// The tailnet name of this machine (for the access links) and whether
// `tailscale serve` already forwards to our port.
const ts = (args) => new Promise((resolve) => {
  const { execFile } = require('child_process');
  const bins = ['tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale'];
  const tryBin = (i) => {
    if (i >= bins.length) return resolve(null);
    execFile(bins[i], args, { timeout: 3000 }, (err, out) => (err ? tryBin(i + 1) : resolve(out)));
  };
  tryBin(0);
});

// Remote access without `tailscale serve`: a second listener on this Mac's
// tailnet address, so only devices on the tailnet can reach it (WireGuard
// already encrypts that traffic). The loopback listener stays for this Mac.
// Every request on it is remote (needs a link), whatever its Host header says.
async function openTailnet(server, opts, port) {
  if (opts.tailnetServer) return opts.tailnetAddr;
  // `tailscale serve` already forwards https://<name>.ts.net to us: one way in is enough.
  if ((await tailscaleInfo(port)).serving) return null;
  const ip = String((await ts(['ip', '-4'])) || '').trim().split('\n')[0];
  if (!/^100\.\d+\.\d+\.\d+$/.test(ip)) return null;
  const handler = server.listeners('request')[0];
  const tail = http.createServer(handler);
  await new Promise((ok) => {
    tail.once('error', (e) => { console.error(`tailnet listener: ${e.message}`); ok(); });
    tail.listen(port, ip, () => { opts.tailnetServer = tail; opts.tailnetAddr = ip; ok(); });
  });
  return opts.tailnetAddr || null;
}
function closeTailnet(opts) {
  if (!opts.tailnetServer) return;
  opts.tailnetServer.closeAllConnections?.();
  opts.tailnetServer.close();
  opts.tailnetServer = null; opts.tailnetAddr = null;
}

function tailscaleInfo(port) {
  return Promise.all([ts(['status', '--json']), ts(['serve', 'status', '--json'])]).then(([st, serve]) => {
    let host = null;
    try { host = String(JSON.parse(st).Self.DNSName || '').replace(/\.$/, '') || null; } catch { /* no tailscale */ }
    const serving = !!serve && new RegExp(`(127\\.0\\.0\\.1|localhost):${port}\\b`).test(serve);
    return { installed: st != null, host, serving };
  });
}

const chars = require('./chars');
const design = require('./design');
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const parts = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('이미지가 너무 커요'), { status: 413 })); req.destroy(); return; }
      parts.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}

function readJson(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('request too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { reject(Object.assign(new Error('bad JSON'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

function serveFile(res, root, rel) {
  const file = path.normalize(path.join(root, rel));
  const type = TYPES[path.extname(file)];
  if (!type || !file.startsWith(root + path.sep) || !fs.existsSync(file)) {
    res.writeHead(404).end();
    return;
  }
  // no-cache: a reinstalled scene pack or an updated clone must show up on reload
  res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}
const ACTIVE = new Set(['thinking', 'tool', 'typing']);

// Logs only record finished blocks, so a few states need a clock to resolve:
// a reply with no follow-up is a finished turn, and an "active" session that
// has gone silent for a long time was most likely closed mid-turn.
function view(s, now, { privacy }) {
  const quiet = now - (s.lastEventAt || s.mtime || now);
  let status = s.status;
  if (status === 'typing' && !s.explicitLifecycle && quiet > 45_000) status = 'done';
  if (status === 'typing' && s.explicitLifecycle && quiet > 15 * 60_000) status = 'idle';
  if (status === 'thinking' && s.source !== 'magpie' && quiet > 15 * 60_000) status = 'idle';
  if (status === 'tool' && quiet > 45 * 60_000) status = 'idle';
  if ((status === 'waiting' || status === 'error') && quiet > 2 * 3600_000) status = 'idle';
  // Still "active" but silent for a while: likely stuck (a hung tool, a lost prompt).
  const stuckAfter = status === 'tool' ? 10 * 60_000 : status === 'thinking' ? 8 * 60_000 : Infinity;
  const stuck = quiet > stuckAfter ? Math.floor(quiet / 60_000) : 0;

  const out = {
    key: `${s.agent}:${s.id}`,
    agent: s.agent,
    ...(s.source === 'magpie' ? { source: s.source, agentName: s.agentName } : {}),
    id: s.id,
    sessionId: s.sessionId || null,
    ...(s.agentRole ? { role: s.agentRole } : {}),
    parentId: s.parentId,
    subagent: s.subagent,
    cwd: s.cwd,
    ...(s.exec ? { exec: true } : {}),
    project: s.cwd ? `${s.agent === 'copilot' ? 'workspace-' : ''}${path.basename(s.cwd)}` : null,
    title: s.title,
    model: s.model,
    status,
    stuck,
    context: s.context ? { used: s.context, window: s.contextWindow || null } : null,
    today: s.daily && s.daily.day === dayKey(now) ? { turns: s.daily.turns, tokens: s.daily.tokens } : null,
    activity: status === 'tool' || status === 'waiting' ? s.activity : null,
    prompt: s.prompt,
    reply: s.reply,
    error: s.error,
    turnStartedAt: s.turnStartedAt,
    lastEventAt: s.lastEventAt || s.mtime,
    startedAt: s.startedAt,
  };
  if (s.agent === 'omp' && s.source !== 'magpie') {
    out.ompProfile = s.ompProfile || null;
    // OMP subagents can't be resumed on their own.
    out.resumeCommand = s.subagent || !s.file ? null : ompResumeCommand(s);
  }
  if (privacy) {
    out.prompt = out.reply = out.title = null;
    if (out.activity) out.activity = out.activity.split(/[:\s]/)[0];
  }
  return out;
}

// The language the user writes their prompts in (recent sessions first);
// the page uses it as the default UI language.
function promptLanguage(raw) {
  const recent = raw
    .filter((s) => !s.subagent && s.prompt && !s.prompt.startsWith('/'))
    .sort((a, b) => (b.lastEventAt || 0) - (a.lastEventAt || 0))
    .slice(0, 60)
    .map((s) => s.prompt);
  return guessFromPrompts(recent);
}

// Today's totals across every session seen today, main sessions and subagents alike.
function summary(sessions, now) {
  // Folder names are keys here, so no prototype: a project called __proto__ stays a project.
  const out = { day: dayKey(now), turns: 0, tokens: 0, agents: 0, byAgent: Object.create(null), projects: Object.create(null) };
  for (const s of sessions) {
    if (!s.today) continue;
    out.agents += 1;
    out.turns += s.today.turns;
    out.tokens += s.today.tokens;
    const a = (out.byAgent[s.agent] ||= { sessions: 0, turns: 0, tokens: 0 });
    a.sessions += 1; a.turns += s.today.turns; a.tokens += s.today.tokens;
    if (s.project) out.projects[s.project] = (out.projects[s.project] || 0) + s.today.turns;
  }
  return out;
}

// Sessions the user took out of the office ("사무실에서 빼기"), e.g. chats
// deleted in an app that leaves no trace on disk. key -> last activity when
// hidden; a chat that gets new activity comes back.
const HIDDEN_FILE = path.join(__dirname, '..', '.hidden.json');
let hiddenKeys = {};
try { hiddenKeys = JSON.parse(fs.readFileSync(HIDDEN_FILE, 'utf8')) || {}; } catch { /* none yet */ }
const isHidden = (s) => {
  const at = hiddenKeys[`${s.agent}:${s.id}`];
  return at != null && (s.lastEventAt || s.mtime || 0) <= at;
};

// Names the user gave sessions in the agent panel (instead of the folder name).
const NAMES_FILE = path.join(__dirname, '..', '.names.json');
let names = {};
try { names = JSON.parse(fs.readFileSync(NAMES_FILE, 'utf8')) || {}; } catch { /* none yet */ }

// Conversations in the ChatGPT app: the Codex/ChatGPT desktop app keeps a
// local catalog of them (title + last update) in <codex home>/sqlite/codex.db.
// The catalog is account-wide and has no device info, so only the main
// account is used: ~/.codex-work when it exists (the work account), else all.
// No transcript is available, so they show as "replying" for a minute after
// an update, then "done".
function codexDbs() {
  const home = require('os').homedir();
  const work = path.join(home, '.codex-work', 'sqlite', 'codex.db');
  if (fs.existsSync(work)) return [work];
  try {
    return fs.readdirSync(home).filter((d) => /^\.codex(-|$)/.test(d)).map((d) => path.join(home, d, 'sqlite', 'codex.db')).filter((f) => fs.existsSync(f));
  } catch { return []; }
}

let gptCache = { at: 0, list: [], today: 0 };
function chatgptChats(now) {
  if (now - gptCache.at < 5000) return gptCache.list;
  const list = [];
  const midnight = new Date(now); midnight.setHours(0, 0, 0, 0);
  const todayIds = new Set();
  try {
    const { DatabaseSync } = require('node:sqlite');
    const seen = new Set();
    for (const f of codexDbs()) {
      let db;
      try {
        db = new DatabaseSync(f, { readOnly: true });
        const rows = db.prepare("select thread_id id, display_title title, source_updated_at at from local_thread_catalog where source_kind = 'chatgpt' and missing_candidate = 0 and source_updated_at > ? order by source_updated_at desc limit 1").all((now - 3 * 3600_000) / 1000);
        for (const r of rows) {
          if (seen.has(r.id)) continue;
          seen.add(r.id); list.push({ id: r.id, title: r.title, at: Math.round(r.at * 1000) });
        }
        for (const r of db.prepare("select thread_id id from local_thread_catalog where source_kind = 'chatgpt' and missing_candidate = 0 and source_updated_at >= ?").all(midnight.getTime() / 1000)) todayIds.add(r.id);
      } catch { /* app not installed or schema changed */ } finally { try { db && db.close(); } catch { /* ignore */ } }
    }
  } catch { /* no node:sqlite on this Node */ }
  gptCache = { at: now, list, today: todayIds.size };
  return list;
}

function snapshot(watcher, opts) {
  const now = Date.now();
  // One-off `codex exec` runs leave the office a few minutes after they finish.
  const raw = watcher.sessions().filter((s) => !isHidden(s)
    && !(s.exec && ['done', 'idle', 'interrupted'].includes(s.status) && now - (s.lastEventAt || s.mtime || 0) > 5 * 60_000));
  const sessions = raw.map((s) => view(s, now, opts));
  for (const g of opts.hub ? [] : chatgptChats(now)) {
    const s = { agent: 'chatgpt', id: g.id, title: g.title, status: now - g.at < 60_000 ? 'typing' : 'done', explicitLifecycle: true, lastEventAt: g.at };
    if (isHidden(s)) continue;
    const v = view(s, now, opts);
    v.project = 'ChatGPT';
    sessions.push(v);
  }
  // A `codex exec` run in the same folder as a Claude session is Claude asking
  // Codex for help (a review, a second opinion): call it Claude's helper.
  for (const s of sessions) {
    if (s.agent !== 'codex' || !s.exec) continue;
    const boss = sessions.find((o) => o.agent === 'claude' && o.cwd && o.cwd === s.cwd);
    if (boss) { s.label = 'Claude 도우미'; s.helperOf = boss.key; if (!s.title) s.title = 'Claude가 부탁한 일'; }
    else s.label = 'Codex 실행';
  }
  // Claude and Codex always have someone in the office: with no conversation
  // of their own, a stand-in waits there (idle, no transcript, can't resume).
  // (A hub has no agents of its own, so no stand-ins either.)
  for (const agent of opts.hub ? [] : ['claude', 'codex', 'chatgpt']) {
    if (sessions.some((s) => s.agent === agent && !s.subagent && !s.exec)) continue;
    const r = view({ agent, id: 'standby', status: 'idle', title: '대기 중', lastEventAt: now - 6 * 3600_000 }, now, opts);
    r.project = { codex: 'Codex', chatgpt: 'ChatGPT' }[agent] || 'Claude';
    r.standby = true;
    r.label = r.project;
    sessions.push(r);
  }
  // Chats handed over from the ChatGPT app live in an ID-named project folder.
  for (const s of sessions) if (s.cwd && /[\\/]\.chatgpt-projects[\\/]/.test(s.cwd)) s.project = 'ChatGPT';
  for (const s of sessions) if (names[s.key]) { s.folder = s.project; s.project = names[s.key]; s.renamed = true; delete s.label; }
  for (const s of sessions) { if (!s.standby) { const p = projectOf(s.cwd); if (p) s.office = p; } }
  // Where each session runs (cmux tab, tmux pane) and whether the page may
  // type into it; see src/terminals.js. Works without either: then only
  // `running` and the --agent role come through.
  if (opts.terminals) {
    opts.terminals.match?.(sessions);
    for (const s of sessions) {
      if (s.standby) continue;
      const t = opts.terminals.info(s);
      if (!t) continue;
      if (t.role && !s.role) s.role = t.role;
      delete t.role;
      s.term = t;
    }
    // Older sessions with no record still belong to a group (cmux workspace,
    // tmux session) when their folder is used by exactly one group.
    const byCwd = new Map();
    for (const s of sessions) {
      if (!s.cwd || !s.term?.group) continue;
      const set = byCwd.get(s.cwd) || new Set(); set.add(s.term.group); byCwd.set(s.cwd, set);
    }
    for (const s of sessions) {
      if (s.standby || s.term?.group || !s.cwd) continue;
      const set = byCwd.get(s.cwd);
      if (set && set.size === 1) s.term = { ...(s.term || { running: false, kind: null, tab: null, canSend: false }), group: [...set][0], guessed: true };
    }
    // The same tab name (orchestrator-agent, db-agent) is common across groups:
    // name those by group too, so a message never goes to the wrong project.
    const count = {};
    for (const s of sessions) if (s.term?.tab) count[s.term.tab] = (count[s.term.tab] || 0) + 1;
    for (const s of sessions) {
      if (!s.term?.tab) continue;
      s.term.label = count[s.term.tab] > 1 && s.term.group ? `${s.term.group} › ${s.term.tab}` : s.term.tab;
    }
  }
  // Other computers' sessions (src/machines.js), already resolved over there.
  if (opts.machines) for (const s of opts.machines.sessions()) { if (names[s.key]) { s.folder = s.project; s.project = names[s.key]; s.renamed = true; } sessions.push(s); }
  sessions.sort((a, b) => (b.lastEventAt || 0) - (a.lastEventAt || 0));
  const sum = summary(sessions, now);
  // ChatGPT keeps no turn/token counts locally: just how many chats you had today.
  if (gptCache.today) { sum.byAgent.chatgpt = { sessions: gptCache.today, chats: gptCache.today, turns: null, tokens: null }; sum.agents += gptCache.today; }
  // A hub has no prompts of its own: guess the language from the other computers' agents.
  const langFrom = opts.hub && opts.machines ? opts.machines.sessions() : raw;
  return { now, lang: opts.demo ? null : promptLanguage(langFrom), sessions, summary: sum, machine: MACHINE_NAME };
}

function createServer(watcher, opts, { onShutdown, onRestart } = {}) {
  const clients = new Set();
  let last = '';

  const push = (force) => {
    let body;
    try { body = JSON.stringify(snapshot(watcher, opts)); } catch (e) { console.error('snapshot failed:', e.message); return; }
    // Compare without the timestamp so idle ticks don't spam clients.
    const sig = body.replace(/^\{"now":\d+,/, '{');
    if (!force && sig === last) return;
    last = sig;
    for (const res of clients) res.write(`data: ${body}\n\n`);
  };
  watcher.on('change', () => push(false));
  // Status can flip with no new log lines (see view()), so re-check on a clock.
  setInterval(() => push(false), 5000).unref();
  setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 20000).unref();

  // Someone is looking (a page here, or another computer polling us): the
  // terminal and machine pollers only run then, so an unwatched dashboard
  // costs next to nothing.
  let lastView = 0;
  opts.viewing = () => clients.size > 0 || Date.now() - lastView < 20_000;

  const server = http.createServer(async (req, res) => {
    // Refuse anything not addressed to loopback (blocks DNS-rebinding pages
    // from reading your prompts through this server). With --remote, other
    // hosts get in with the access token instead; see src/remote.js.
    const url = new URL(req.url, 'http://localhost');
    const role = remote.gate(req, res, url, opts);
    if (!role) return;
    // A remote viewer must also be an approved tailnet device (src/devices.js).
    if (role !== 'local' && opts.devices) {
      const d = await opts.devices.check(req);
      if (!d.ok) {
        if (url.pathname.startsWith('/api/') || url.pathname === '/events') {
          res.writeHead(d.status, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: d.message }));
        } else {
          res.writeHead(d.status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
          res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Waiting</title><body style="font-family:system-ui;padding:32px;line-height:1.6;color:#4a3428;background:#faf6f0"><h2>🔒 아직 들어올 수 없어요 · Not allowed yet</h2>${String(d.message).replace(/[<>&]/g, '').split(' / ').map((t) => `<p>${t}</p>`).join('')}<p>허용한 뒤 이 페이지를 새로고침하세요. · Reload this page after allowing it.</p></body>`);
        }
        return;
      }
    }
    if (url.pathname === '/api/sessions' || url.pathname === '/events') lastView = Date.now();
    // Things that start programs, change this install or hand out access stay local-only.
    if (LOCAL_ONLY.has(url.pathname) && role !== 'local') { res.writeHead(403).end(); return; }
    // A read-only link can look at everything and change nothing.
    if (role === 'read' && req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(403).end(); return; }
    if (url.pathname === '/') {
      // The page, with this computer's design set (src/design.js) handed in up front:
      // the office has to know 2D or 3D, and which characters, before it is built.
      let d = { mode: '2d', chars: '*' };
      try { d = design.forPage(); } catch (e) { console.error('design:', e.message); }
      const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8')
        .replace('<script src="/i18n.js"></script>', `<script>window.WMAD_DESIGN = ${JSON.stringify(d).replace(/</g, '\\u003c')}; window.WMAD_HUB = ${opts.hub ? 'true' : 'false'};</script>\n<script src="/i18n.js"></script>`);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(html);
    } else if (STATIC[url.pathname]) {
      const [file, type] = STATIC[url.pathname];
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
      fs.createReadStream(path.join(PUBLIC, file)).pipe(res);
    } else if (Object.keys(MOUNTS).some((m) => url.pathname.startsWith(m))) {
      const m = Object.keys(MOUNTS).find((k) => url.pathname.startsWith(k));
      let rel;
      try { rel = decodeURIComponent(url.pathname.slice(m.length)); }
      catch { res.writeHead(400).end(); return; }
      serveFile(res, MOUNTS[m], rel);
    } else if (url.pathname.startsWith('/scenes/')) {
      let rel;
      try { rel = decodeURIComponent(url.pathname.slice('/scenes/'.length)); }
      catch { res.writeHead(400).end(); return; }
      const [id, ...rest] = rel.split('/');
      const dir = scenes.sceneDir(id);
      if (!dir) res.writeHead(404).end();
      else serveFile(res, dir, rest.join('/'));
    } else if (url.pathname === '/api/scenes') {
      const cat = scenes.catalog();
      const icon = (x) => x.icon || (cat.find((c) => c.id === x.id) || {}).icon || '🗺️';
      const have = scenes.installed().map((x) => ({ ...x, icon: icon(x) }));
      const ids = new Set(have.map((x) => x.id));
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({
        installed: have.map(({ id, name, version, credits, icon }) => ({ id, name, version, credits, icon })),
        available: cat.filter((x) => !ids.has(x.id)).map(({ id, name, version, size, credits, icon }) => ({ id, name, version, size, credits, icon: icon || '🗺️' })),
      }));
    } else if (url.pathname === '/api/scenes/install' && req.method === 'POST') {
      // Same guard as shutdown: a custom header web pages can't send cross-site.
      if (req.headers['x-whatsmyagentdoing'] !== 'install') { res.writeHead(403).end(); return; }
      const id = url.searchParams.get('id') || '';
      scenes.install(id).then(
        (x) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, id: x.id })); },
        (e) => { res.writeHead(400, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: String(e.message || e) })); },
      );
    } else if (url.pathname === '/api/transcript') {
      // --private hides prompts and replies everywhere, so it hides the conversation too.
      const key = url.searchParams.get('key') || '';
      const reply = (messages) => {
        res.writeHead(messages ? 200 : opts.privacy ? 403 : 404, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify(messages ? { messages } : { messages: [], private: !!opts.privacy }));
      };
      if (opts.privacy || key.length > 600) reply(null);
      else if (opts.machines?.find(key)) opts.machines.transcript(key).then(reply, () => reply(null));
      else reply(watcher.transcript?.(key));
    } else if (url.pathname === '/api/sessions') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(snapshot(watcher, opts)));
    } else if (url.pathname === '/api/float' && req.method === 'POST') {
      // Pop out into the floating desktop app (desktop/build.sh), if it's built.
      // Same custom-header guard as shutdown, so other sites can't trigger it.
      // Mac: the Swift app. Windows/Linux (or Mac without it): the Electron app in desktop/windows.
      const appPath = path.join(require('os').homedir(), 'Applications', 'Floating Office.app');
      const winDir = path.join(__dirname, '..', 'desktop', 'windows');
      const exe = process.platform === 'win32' ? 'electron.exe'
        : process.platform === 'darwin' ? path.join('Electron.app', 'Contents', 'MacOS', 'Electron') : 'electron';
      const electron = path.join(winDir, 'node_modules', 'electron', 'dist', exe);
      const mac = process.platform === 'darwin' && fs.existsSync(appPath);
      if (req.headers['x-whatsmyagentdoing'] !== 'float' || (!mac && !fs.existsSync(electron))) {
        res.writeHead(404).end();
        return;
      }
      const cp = require('child_process');
      if (mac) cp.spawn('open', [appPath], { stdio: 'ignore', detached: true }).unref();
      else cp.spawn(electron, [winDir], { stdio: 'ignore', detached: true, windowsHide: false }).unref();
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } else if (url.pathname === '/api/hide' && req.method === 'POST') {
      // Same custom-header guard as shutdown, so other sites can't trigger it.
      if (req.headers['x-whatsmyagentdoing'] !== 'hide') { res.writeHead(403).end(); return; }
      const key = String(url.searchParams.get('key') || '').slice(0, 300);
      const s = watcher.sessions().find((x) => `${x.agent}:${x.id}` === key)
        || chatgptChats(Date.now()).map((g) => ({ agent: 'chatgpt', id: g.id, lastEventAt: g.at })).find((x) => `chatgpt:${x.id}` === key);
      if (!s) { res.writeHead(404).end(); return; }
      hiddenKeys[key] = s.lastEventAt || s.mtime || Date.now();
      try { fs.writeFileSync(HIDDEN_FILE, JSON.stringify(hiddenKeys)); } catch (e) { console.error('hide:', e.message); }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      push(true);
    } else if (url.pathname === '/api/rename' && req.method === 'POST') {
      if (req.headers['x-whatsmyagentdoing'] !== 'rename') { res.writeHead(403).end(); return; }
      const key = String(url.searchParams.get('key') || '').slice(0, 300);
      const name = String(url.searchParams.get('name') || '').trim().slice(0, 40);
      if (!key) { res.writeHead(400).end(); return; }
      if (name) names[key] = name; else delete names[key];
      try { fs.writeFileSync(NAMES_FILE, JSON.stringify(names)); } catch (e) { console.error('rename:', e.message); }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      push(true);
    } else if (url.pathname === '/api/shutdown' && req.method === 'POST') {
      // Only our CLI sends this header; a web page can't add a custom header
      // to a cross-site request without a CORS preflight, which we never allow.
      if (req.headers['x-whatsmyagentdoing'] !== 'stop' || !onShutdown) {
        res.writeHead(403).end();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      for (const c of clients) c.end();
      setTimeout(onShutdown, 50);
    } else if (url.pathname === '/api/version') {
      updater.checkLatest().finally(() => {
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify(updater.info()));
      });
    } else if (url.pathname === '/api/update' && req.method === 'POST') {
      // Same guard as shutdown: web pages can't send this header cross-site.
      if (req.headers['x-whatsmyagentdoing'] !== 'update') { res.writeHead(403).end(); return; }
      updater.update().then(
        (version) => {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: true, version }));
          for (const c of clients) c.end();
          if (onRestart) setTimeout(onRestart, 100);
        },
        (e) => { res.writeHead(400, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: String(e.message || e) })); },
      );
    // [보내기 기능 비활성화 2026-12-01] 원격에서 명령이 새는 걸 막으려고 주석 처리. 되살리려면 git 태그 send-feature 참고.
    // } else if (url.pathname === '/api/send' && req.method === 'POST') {
    //   // Type a message into the agent's cmux tab or tmux pane. Off unless --allow-send.
    //   if (req.headers['x-whatsmyagentdoing'] !== 'send' || !opts.terminals) { res.writeHead(403).end(); return; }
    //   readJson(req, 64 * 1024).then(async (b) => {
    //     const key = String(b.key || '').slice(0, 400);
    //     // Another computer's agent: that computer types it into its own terminal.
    //     if (opts.machines?.find(key)) {
    //       await opts.machines.send(key, b.text);
    //       res.writeHead(200, { 'content-type': 'application/json' });
    //       res.end(JSON.stringify({ ok: true }));
    //       return;
    //     }
    //     const s = watcher.sessions().find((x) => `${x.agent}:${x.id}` === key);
    //     if (!s) throw Object.assign(new Error('no such session'), { status: 404 });
    //     await opts.terminals.send({ ...s, key }, b.text);
    //     res.writeHead(200, { 'content-type': 'application/json' });
    //     res.end(JSON.stringify({ ok: true }));
    //   }).catch((e) => {
    //     res.writeHead(e.status || 502, { 'content-type': 'application/json' });
    //     res.end(JSON.stringify({ ok: false, error: String(e.message || e) }));
    //   });
    } else if (url.pathname === '/api/devices') {
      // 상세설정 → 원격 접속 → 허용 기기 (this computer only).
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(opts.devices ? opts.devices.summary() : { owner: null, devices: [] }));
    } else if (url.pathname === '/api/devices/set' && req.method === 'POST') {
      if (req.headers['x-whatsmyagentdoing'] !== 'devices' || !opts.devices) { res.writeHead(403).end(); return; }
      try {
        const d = opts.devices.set(String(url.searchParams.get('id') || ''), String(url.searchParams.get('status') || ''));
        res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, ...d }));
      } catch (e) { res.writeHead(e.status || 400, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: e.message })); }
    } else if (url.pathname === '/api/design') {
      // Settings → 디자인 세트 (this computer only).
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(design.list()));
    } else if (url.pathname === '/api/design/select' && req.method === 'POST') {
      if (req.headers['x-whatsmyagentdoing'] !== 'design') { res.writeHead(403).end(); return; }
      readJson(req, 1024).then((b) => {
        const d = design.select(String(b.id || ''));
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, ...d }));
      }).catch((e) => { res.writeHead(e.status || 400, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: String(e.message || e) })); });
    } else if (url.pathname.startsWith('/api/chars')) {
      // Settings → 캐릭터 (this computer only): your own character sheets.
      const ok = (d) => { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(d)); };
      const fail = (e) => { res.writeHead(e.status || 400, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: String(e.message || e) })); };
      if (url.pathname === '/api/chars' && req.method === 'GET') { ok(chars.read()); return; }
      if (req.method !== 'POST' || req.headers['x-whatsmyagentdoing'] !== 'chars') { res.writeHead(403).end(); return; }
      const run = (fn) => Promise.resolve().then(fn).then((d) => ok({ ok: true, ...d }), fail);
      if (url.pathname === '/api/chars/image') run(async () => ({ name: chars.saveImage(await readBody(req, chars.MAX_BYTES + 1)) }));
      else if (url.pathname === '/api/chars/add') run(async () => chars.addSet(await readJson(req, 4096)));
      else if (url.pathname === '/api/chars/remove') run(() => chars.removeSet(url.searchParams.get('i')));
      else if (url.pathname === '/api/chars/enabled') run(() => chars.setEnabled(url.searchParams.get('on') === '1'));
      else res.writeHead(404).end();
    } else if (url.pathname === '/api/machines') {
      // Settings → 컴퓨터 (this Mac only). Never includes the stored links.
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ self: MACHINE_NAME, machines: opts.machines ? opts.machines.summary() : [] }));
    } else if (url.pathname === '/api/machines/add' && req.method === 'POST') {
      if (req.headers['x-whatsmyagentdoing'] !== 'machines' || !opts.machines) { res.writeHead(403).end(); return; }
      readJson(req, 8 * 1024).then((b) => {
        const m = opts.machines.add(b.name, b.link);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, id: m.id }));
      }).catch((e) => {
        res.writeHead(e.status || 400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: String(e.message || e) }));
      });
    } else if (url.pathname === '/api/machines/remove' && req.method === 'POST') {
      if (req.headers['x-whatsmyagentdoing'] !== 'machines' || !opts.machines) { res.writeHead(403).end(); return; }
      opts.machines.remove(String(url.searchParams.get('id') || ''));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      push(true);
    } else if (url.pathname === '/api/me') {
      // What this viewer may do: the page hides what it can't use.
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ role, canSend: false })); // 보내기 기능 비활성화
    } else if (url.pathname === '/api/remote') {
      // Settings → remote access (this machine only): the links to open on a phone.
      const port = req.socket.localPort;
      tailscaleInfo(port).then((ts) => {
        // `tailscale serve` (https, no port) when it is set up; then the direct
        // tailnet listener is closed, so there is a single way in.
        if (ts.serving) closeTailnet(opts);
        const base = !ts.host ? null : ts.serving ? `https://${ts.host}` : `http://${ts.host}:${port}`;
        ts.direct = !!opts.tailnetAddr;
        const link = (t) => (base && t ? `${base}/?token=${encodeURIComponent(t)}` : null);
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify({
          enabled: !!opts.remote, port, tailscale: ts, serveCommand: `tailscale serve --bg ${port}`,
          canSend: !!opts.terminals?.allowSend,
          links: opts.remote ? { read: link(opts.remoteReadToken) } : null,
        }));
      });
    } else if (url.pathname === '/api/remote/enable' && req.method === 'POST') {
      if (req.headers['x-whatsmyagentdoing'] !== 'remote') { res.writeHead(403).end(); return; }
      opts.remote = true;
      opts.remoteToken ||= remote.loadToken('full');
      opts.remoteReadToken ||= remote.loadToken('read');
      remote.remember(true);
      openTailnet(server, opts, req.socket.localPort).finally(() => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      });
    } else if (url.pathname === '/api/remote/disable' && req.method === 'POST') {
      // Off: every remote device gets 403 from the next request on. Links stay valid for turning it back on.
      if (req.headers['x-whatsmyagentdoing'] !== 'remote') { res.writeHead(403).end(); return; }
      opts.remote = false;
      remote.remember(false);
      closeTailnet(opts);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } else if (url.pathname === '/api/remote/rotate' && req.method === 'POST') {
      // A new link: every device on the old one is cut off at its next request.
      if (req.headers['x-whatsmyagentdoing'] !== 'remote' || !opts.remote) { res.writeHead(403).end(); return; }
      // Both tokens: all remote links are read-only now, so a new link retires every old one.
      opts.remoteReadToken = remote.rotateToken('read');
      opts.remoteToken = remote.rotateToken('full');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } else if (url.pathname === '/api/ping') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ app: 'whatsmyagentdoing' }));
    } else if (url.pathname === '/events') {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-store',
        connection: 'keep-alive',
      });
      res.write(`data: ${JSON.stringify(snapshot(watcher, opts))}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
    } else {
      res.writeHead(404).end();
    }
  });
  return server;
}

module.exports = { createServer, snapshot, openTailnet };
