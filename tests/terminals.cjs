// Where agents run and how messages reach them: Claude Code's registry,
// cmux (a stub binary) and tmux (a real server on its own socket).
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { readRegistry } = require('../src/claude-live');
const { Cmux, parseSessions, parseTree } = require('../src/cmux');
const { Tmux } = require('../src/tmux');
const { Terminals } = require('../src/terminals');

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'wmad-term-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const row = (id, surface, extra = {}) => ({
  session_id: id, surface_id: surface, workspace_id: 'WS',
  active_for_surface: true, active_surface_session_id: id, stored_pid_exists: true, ...extra,
});

test('registry: live processes only, never the .key files', (t) => {
  const dir = tmp(t);
  fs.writeFileSync(path.join(dir, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: 'me', agent: 'db-agent', status: 'idle' }));
  fs.writeFileSync(path.join(dir, '999999.json'), JSON.stringify({ pid: 999999, sessionId: 'gone', agent: 'x' }));
  fs.writeFileSync(path.join(dir, `${process.pid}.abc.key`), 'secret');
  const opened = [];
  const orig = fs.readFileSync;
  fs.readFileSync = function (f, ...a) { opened.push(String(f)); return orig.call(this, f, ...a); };
  let map;
  try { map = readRegistry(dir); } finally { fs.readFileSync = orig; }
  assert.deepEqual([...map.keys()], ['me']);
  assert.equal(map.get('me').agent, 'db-agent');
  assert.ok(opened.every((f) => !f.endsWith('.key')), opened.join());
});

test('without cmux or tmux: running and the agent name still come through, no sending', async (t) => {
  const dir = tmp(t);
  fs.mkdirSync(path.join(dir, 'sessions'));
  fs.writeFileSync(path.join(dir, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: 'me', agent: 'db-agent' }));
  const none = { refresh: async () => {}, info: () => null, pane: () => null };
  const term = new Terminals({ claudeDir: dir, allowSend: true, cmux: none, tmux: none, herdr: null, listAgents: async () => [] });
  await term.refresh();
  assert.deepEqual(term.info({ id: 'me' }), { running: true, role: 'db-agent', kind: null, tab: null, group: null, canSend: false });
  assert.equal(term.info({ id: 'other' }), null);
  await assert.rejects(term.send({ id: 'me' }, 'hi'), /not running in a cmux, tmux or herdr pane/);
});

test('cmux: only the session currently in a tab is reachable; old records keep their workspace', () => {
  const map = parseSessions(JSON.stringify({ sessions: [
    row('now', 'S1'),
    row('old', 'S1', { active_for_surface: false, active_surface_session_id: 'now' }),
    row('dead', 'S2', { stored_pid_exists: false }),
  ] }));
  assert.equal(map.get('now').live, true);
  assert.equal(map.get('old').live, false);
  assert.equal(map.get('dead').live, false);
  const tabs = parseTree(JSON.stringify({ windows: [{ workspaces: [{ id: 'WS', title: 'ELAND-APPS', panes: [{ surfaces: [
    { id: 'S1', title: 'orchestrator-agent' }, { id: 'S2', title: 'me@host:/Users/me/project' },
  ] }] }] }] }));
  assert.equal(tabs.get('S2').tab, null, 'a shell prompt is not a name');
  const c = new Cmux(); c.sessions = map; c.tabs = tabs;
  assert.deepEqual(c.info({ id: 'now' }), { live: true, tab: 'orchestrator-agent', group: 'ELAND-APPS' });
  assert.deepEqual(c.info({ id: 'old' }), { live: false, tab: null, group: 'ELAND-APPS' });
});

test('cmux: send pastes the text unchanged, then presses Enter', async (t) => {
  const dir = tmp(t);
  const log = path.join(dir, 'calls.jsonl');
  const bin = path.join(dir, 'cmux');
  fs.writeFileSync(path.join(dir, 'sessions.json'), JSON.stringify({ sessions: [row('live', 'S1')] }));
  fs.writeFileSync(bin, `#!/usr/bin/env node
const fs = require('fs'); const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + '\\n');
if (args[0] === 'sessions') process.stdout.write(fs.readFileSync(${JSON.stringify(path.join(dir, 'sessions.json'))}));
else if (args.includes('tree')) process.stdout.write('{"windows":[]}');
`, { mode: 0o755 });
  process.env.WMAD_CMUX_BIN = bin;
  t.after(() => { delete process.env.WMAD_CMUX_BIN; });
  const none = { refresh: async () => {}, pane: () => null };
  const term = new Terminals({ allowSend: true, tmux: none, herdr: null, listAgents: async () => [] });
  const text = 'echo `whoami` $HOME "q" \\n done';
  await term.send({ id: 'live' }, text);
  const calls = fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse).filter((a) => a[0] === 'send' || a[0] === 'send-key');
  assert.deepEqual(calls, [
    ['send', '--workspace', 'WS', '--surface', 'S1', '--paste', '--', text],
    ['send-key', '--workspace', 'WS', '--surface', 'S1', 'enter'],
  ]);
  await assert.rejects(new Terminals({ allowSend: false }).send({ id: 'live' }, 'hi'), /--allow-send/);
  await assert.rejects(term.send({ id: 'live' }, '   '), /empty/);
});

const hasTmux = spawnSync('tmux', ['-V']).status === 0;
test('tmux: finds the pane by the process terminal and pastes into it', { skip: !hasTmux && 'tmux not installed' }, async (t) => {
  const dir = tmp(t);
  const sock = path.join(dir, 'sock');
  const tm = (...a) => execFileSync('tmux', ['-S', sock, ...a], { encoding: 'utf8' });
  // A pane running `cat`, standing in for an agent waiting for input.
  tm('new-session', '-d', '-s', 'proj', '-n', 'db-agent', '-x', '120', '-y', '20', 'cat');
  t.after(() => { try { tm('kill-server'); } catch { /* already gone */ } });
  const pid = Number(tm('display-message', '-p', '-t', 'proj', '#{pane_pid}').trim());
  const tty = tm('display-message', '-p', '-t', 'proj', '#{pane_tty}').trim();
  fs.mkdirSync(path.join(dir, 'sessions'));
  fs.writeFileSync(path.join(dir, 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId: 'sess', agent: 'db-agent' }));
  process.env.WMAD_TMUX_SOCKET = sock;
  t.after(() => { delete process.env.WMAD_TMUX_SOCKET; });
  const none = { refresh: async () => {}, info: () => null };
  // The process list as procs.js would report the agent in that pane.
  const listAgents = async () => [{ pid, tty, agent: 'claude', ids: [], cwd: dir }];
  const term = new Terminals({ claudeDir: dir, allowSend: true, cmux: none, tmux: new Tmux(), herdr: null, listAgents });
  await term.refresh();
  term.match([{ key: 'claude:sess', agent: 'claude', id: 'sess', cwd: dir }]);
  assert.deepEqual(term.info({ key: 'claude:sess', id: 'sess' }), { running: true, role: 'db-agent', kind: 'tmux', tab: 'db-agent', group: 'proj', canSend: true });
  await term.send({ key: 'claude:sess', id: 'sess' }, 'hello `x` $y');
  await new Promise((ok) => setTimeout(ok, 300));
  assert.match(tm('capture-pane', '-p', '-t', 'proj'), /hello `x` \$y/);
});

test('process list: agent CLIs with their terminal and session id; helpers and one-shots skipped', () => {
  const { parsePs, match } = require('../src/procs');
  const list = parsePs([
    ' 10 ttys010  /Users/x/.local/bin/claude --resume e68e0469-4429-4984-922f-73e5e8aa1863',
    ' 11 ??       /Users/x/.local/bin/claude --chrome-native-host',
    ' 12 ttys011  /Users/x/.grok/bin/grok -r 01a20c7f-cb59-7230-a3d6-7aa289c85a37',
    ' 13 ttys012  /Users/x/lib/node_modules/@openai/codex/node_modules/@openai/codex-darwin-arm64/vendor/aarch64-apple-darwin/bin/codex',
    ' 14 ttys013  node /usr/local/bin/opencode',
    ' 15 ttys014  python3 /Users/x/.local/bin/hermes',
    ' 16 ttys015  /usr/local/bin/claude -p "one shot"',
    ' 17 ttys016  /usr/bin/vim notes.md',
    ' 19 ttys018  /usr/local/bin/codex mcp-server',
    ' 20 ttys019  /x/bin/codex --disable y -c mcp_servers.a.command="/x/cua serve --socket /s"',
  ].join('\n'));
  assert.deepEqual(list.map((p) => `${p.pid}:${p.agent}:${p.tty}`), ['10:claude:/dev/ttys010', '12:grok:/dev/ttys011', '13:codex:/dev/ttys012', '14:opencode:/dev/ttys013', '15:hermes:/dev/ttys014', '20:codex:/dev/ttys019']);
  list.pop(); // the option-value case only checks parsing
  for (const p of list) p.cwd = '/w';
  const s = (agent, id, at) => ({ key: `${agent}:${id}`, agent, id, cwd: '/w', lastEventAt: at });
  const sessions = [s('claude', 'e68e0469-4429-4984-922f-73e5e8aa1863', 1), s('codex', 'old', 1), s('codex', 'new', 9), s('grok', '01a20c7f-cb59-7230-a3d6-7aa289c85a37', 1), s('opencode', 'o1', 1), s('hermes', 'h1', 1)];
  const m = match(sessions, list);
  // Ids on the command line are exact; otherwise the newest session of that agent in that folder.
  assert.equal(m.get('claude:e68e0469-4429-4984-922f-73e5e8aa1863').pid, 10);
  assert.equal(m.get('grok:01a20c7f-cb59-7230-a3d6-7aa289c85a37').pid, 12);
  assert.equal(m.get('codex:new').pid, 13);
  assert.equal(m.has('codex:old'), false);
  assert.equal(m.get('opencode:o1').pid, 14);
  assert.equal(m.get('hermes:h1').pid, 15);
  // Two codex processes in one folder can't be told apart: neither is matched.
  const two = [...list, { pid: 18, tty: '/dev/ttys017', agent: 'codex', ids: [], cwd: '/w' }];
  assert.equal(match(sessions, two).has('codex:new'), false);
});

test('herdr: a snapshot alone names the pane and finds the session id (no ps needed, as on Windows)', () => {
  const { fromSnapshot } = require('../src/herdr');
  const snap = {
    workspaces: [{ workspace_id: 'w1', label: 'eland-apps' }],
    panes: [{ pane_id: 'w1:p1', workspace_id: 'w1', cwd: 'C:\\work\\eland-apps', label: 'db-agent' }],
    agents: [{ agent: 'codex', pane_id: 'w1:p1', workspace_id: 'w1', cwd: 'C:\\work\\eland-apps' }],
  };
  const infos = new Map([['w1:p1', { foreground_processes: [
    { pid: 4, argv: ['C:\\Users\\me\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\bin\\codex.exe', 'resume', '01a1bdae-33fc-76f0-849f-3944452783ed'], cwd: 'C:\\work\\eland-apps' },
  ] }]]);
  assert.deepEqual(fromSnapshot(snap, infos), [{
    pid: 4, tty: null, agent: 'codex', ids: ['01a1bdae-33fc-76f0-849f-3944452783ed'], cwd: 'C:\\work\\eland-apps',
    herdr: { pane: 'w1:p1', group: 'eland-apps', tab: 'db-agent' },
  }]);
});

const hasHerdr = spawnSync('herdr', ['--version']).status === 0;
test('herdr: finds the agent in a real pane and sends into it', { skip: !hasHerdr && 'herdr not installed' }, async (t) => {
  const dir = tmp(t);
  const session = `wmad-test-${process.pid}`;
  const env = { ...process.env, HERDR_SESSION: session };
  const h = (...a) => execFileSync('herdr', a, { env, encoding: 'utf8' });
  const { spawn } = require('node:child_process');
  const srv = spawn('herdr', ['server'], { env, stdio: 'ignore', detached: true }); srv.unref();
  t.after(() => { try { h('server', 'stop'); } catch { /* gone */ } });
  for (let i = 0; i < 40; i++) { try { h('status', 'server'); break; } catch { await new Promise((ok) => setTimeout(ok, 250)); } }
  // A fake "claude" (cat under another name) with a session id on its command line.
  fs.mkdirSync(path.join(dir, 'bin')); fs.symlinkSync('/bin/cat', path.join(dir, 'bin', 'claude'));
  const sid = 'e68e0469-4429-4984-922f-73e5e8aa1863';
  fs.writeFileSync(path.join(dir, sid), '');
  h('workspace', 'create', '--cwd', dir, '--label', 'proj', '--no-focus');
  await new Promise((ok) => setTimeout(ok, 800));
  h('pane', 'run', 'w1:p1', `${path.join(dir, 'bin', 'claude')} - ${path.join(dir, sid)}`);
  await new Promise((ok) => setTimeout(ok, 1500));
  process.env.HERDR_SESSION = session;
  t.after(() => { delete process.env.HERDR_SESSION; });
  const none = { refresh: async () => {}, info: () => null, pane: () => null };
  // listAgents: nothing, as on Windows. herdr alone has to be enough.
  const term = new Terminals({ allowSend: true, cmux: none, tmux: none, listAgents: async () => [] });
  // herdr notices the agent a moment after it starts.
  let info = null;
  for (let i = 0; i < 20 && !info; i++) {
    await term.refresh();
    term.match([{ key: `claude:${sid}`, agent: 'claude', id: sid, cwd: dir }]);
    info = term.info({ key: `claude:${sid}`, id: sid });
    if (!info) await new Promise((ok) => setTimeout(ok, 500));
  }
  assert.ok(info, 'herdr never reported the agent');
  assert.equal(info.kind, 'herdr'); assert.equal(info.group, 'proj'); assert.equal(info.canSend, true);
  await term.send({ key: `claude:${sid}`, id: sid }, 'hello `x` $y');
  await new Promise((ok) => setTimeout(ok, 500));
  assert.match(h('pane', 'read', 'w1:p1'), /hello `x` \$y/);
});
