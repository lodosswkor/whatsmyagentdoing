'use strict';

// Running agent CLIs, found from the process list: which agent, which
// terminal (tty), which folder, and any session id on its command line
// (`claude --resume <id>`, `codex resume <id>`, `grok -r <id>` ...).
// This is what ties a session to a terminal for agents that keep no
// registry of their own (Codex, OpenCode, Hermes, Gemini, Grok).
// macOS and Linux; elsewhere it finds nothing and the page just can't send.

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const run = (bin, args) => new Promise((resolve) => {
  execFile(bin, args, { timeout: 4000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => resolve(err ? '' : stdout));
});

// Executable (or the script node/python runs) -> agent name used by the watcher.
const AGENTS = [
  ['claude', /(^|\/)claude$/],
  ['codex', /(^|\/)codex(-[\w-]+)?$|@openai\/codex/],
  ['opencode', /(^|\/)opencode(-[\w-]+)?$/],
  ['hermes', /(^|\/)hermes$/],
  ['gemini', /(^|\/)gemini$|@google\/gemini-cli/],
  ['grok', /(^|\/)grok$/],
];
const RUNTIMES = /(^|\/)(node|bun|deno|python[\d.]*|uv|npx)$/;
// Background helpers of these CLIs, not a session someone is talking to.
// Only the subcommand right after the executable counts: option values can
// hold anything (Codex passes MCP server commands containing "serve").
const HELPER_FLAG = /(^|\s)(--chrome-native-host|--hub)(\s|=|$)/;
const HELPER_CMD = /^(mcp|mcp-server|app-server|serve|server|proto|exec)$/;
// `claude -p`: a one-shot run, not someone's interactive session.
const ONE_SHOT = /(^|\s)(-p|--print)(\s|$)/;
const UUIDISH = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\bses_[A-Za-z0-9]+/g;

function agentOf(args) {
  const words = args.split(/\s+/);
  const candidates = RUNTIMES.test(words[0]) ? [words[0], words[1] || ''] : [words[0]];
  for (const w of candidates) for (const [agent, re] of AGENTS) if (re.test(w)) return agent;
  // Codex ships a native binary deep inside its npm package.
  if (/@openai\/codex.*\/codex$/.test(words[0])) return 'codex';
  return null;
}

function parsePs(out) {
  const list = [];
  for (const line of out.split('\n')) {
    const m = line.match(/^\s*(\d+)\s+(\S+)\s+(.*)$/);
    if (!m) continue;
    const [, pid, tty, args] = m;
    if (tty === '?' || tty === '??') continue; // no terminal: nothing to type into
    const agent = agentOf(args);
    if (!agent || HELPER_FLAG.test(args) || (agent === 'claude' && ONE_SHOT.test(args))) continue;
    const words = args.split(/\s+/);
    const sub = RUNTIMES.test(words[0]) ? words[2] : words[1];
    if (sub && HELPER_CMD.test(sub)) continue;
    list.push({ pid: Number(pid), tty: tty.startsWith('/dev/') ? tty : `/dev/${tty}`, agent, ids: args.match(UUIDISH) || [], cwd: null });
  }
  return list;
}

async function cwds(pids) {
  const out = new Map();
  if (!pids.length) return out;
  if (process.platform === 'linux') {
    for (const pid of pids) { try { out.set(pid, fs.readlinkSync(`/proc/${pid}/cwd`)); } catch { /* gone */ } }
    return out;
  }
  // macOS: lsof prints p<pid> then n<path> per process.
  const txt = await run('lsof', ['-a', '-d', 'cwd', '-Fn', '-p', pids.join(',')]);
  let pid = null;
  for (const line of txt.split('\n')) {
    if (line[0] === 'p') pid = Number(line.slice(1));
    else if (line[0] === 'n' && pid) out.set(pid, line.slice(1));
  }
  return out;
}

async function listAgents() {
  if (process.platform !== 'darwin' && process.platform !== 'linux') return [];
  const list = parsePs(await run('ps', ['-axo', 'pid=,tty=,args=']));
  const dirs = await cwds(list.map((p) => p.pid));
  for (const p of list) p.cwd = dirs.get(p.pid) || null;
  return list;
}

// Pair sessions with processes. A session id on the command line is exact.
// Otherwise a process belongs to the newest session of its agent in its
// folder, and only when it is the one process of that agent there: two
// `codex` runs in one folder can't be told apart, so neither gets a match.
// known: pid -> session id from a registry (Claude's), which beats both.
function match(sessions, procs, known = new Map()) {
  const out = new Map(); // session key -> proc
  const taken = new Set();
  for (const p of procs) {
    const ids = known.has(p.pid) ? [known.get(p.pid)] : p.ids;
    if (!ids.length) continue;
    const s = sessions.find((x) => x.agent === p.agent && ids.some((id) => id === x.id || id === x.sessionId || String(x.id).endsWith(id)));
    if (s) { out.set(s.key, p); taken.add(p); }
  }
  const groups = new Map();
  for (const p of procs) {
    if (taken.has(p) || !p.cwd || known.has(p.pid)) continue;
    const k = `${p.agent}\n${p.cwd}`;
    groups.set(k, [...(groups.get(k) || []), p]);
  }
  for (const [k, ps] of groups) {
    if (ps.length !== 1) continue;
    const [agent, cwd] = k.split('\n');
    const newest = sessions
      .filter((x) => x.agent === agent && !x.subagent && x.cwd && path.resolve(x.cwd) === path.resolve(cwd) && !out.has(x.key))
      .sort((a, b) => (b.lastEventAt || 0) - (a.lastEventAt || 0))[0];
    if (newest) out.set(newest.key, ps[0]);
  }
  return out;
}

const idsIn = (text) => String(text || '').match(UUIDISH) || [];

module.exports = { listAgents, parsePs, agentOf, idsIn, match };
