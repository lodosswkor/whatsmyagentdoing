'use strict';

// Bridge to cmux (https://cmux.com): which terminal tab each agent session
// lives in, and sending a message into that tab.
//
// Session → tab comes from `cmux sessions list --json` (cmux's own hook
// records), keyed by the agent's session id. Tab names come from
// `cmux tree`. Both are polled in the background; snapshot() only reads the
// cached maps, so a slow or missing cmux never blocks the page.

const fs = require('fs');
const { execFile } = require('child_process');

const APP_BIN = '/Applications/cmux.app/Contents/Resources/bin/cmux';

function binary() {
  if (process.env.WMAD_CMUX_BIN) return process.env.WMAD_CMUX_BIN;
  return fs.existsSync(APP_BIN) ? APP_BIN : 'cmux';
}

// execFile with an argument array: no shell, so backticks, $ and quotes in a
// message reach the agent exactly as typed.
function run(args, timeout = 5000) {
  return new Promise((resolve, reject) => {
    execFile(binary(), args, { timeout, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr || err.message).trim() || 'cmux failed'));
      else resolve(stdout);
    });
  });
}

// A record is only a valid target while that session is the one currently
// running in its surface. cmux keeps old records for a surface after another
// agent starts there; sending to those would type into the wrong agent.
function isLive(r) {
  return !!(r && r.surface_id && r.workspace_id
    && r.active_for_surface === true
    && r.active_surface_session_id === r.session_id
    && r.stored_pid_exists !== false);
}

// Terminal titles that are just a shell prompt or a path say nothing useful.
function usefulTitle(t) {
  return typeof t === 'string' && t.trim() && !/[/@]/.test(t) ? t.trim() : null;
}

function parseSessions(json) {
  const map = new Map();
  const rows = (JSON.parse(json) || {}).sessions || [];
  for (const r of rows) {
    if (!r || !r.session_id) continue;
    const prev = map.get(r.session_id);
    // Keep the live record if a session id shows up more than once.
    if (prev && prev.live && !isLive(r)) continue;
    map.set(r.session_id, { surface: r.surface_id, workspace: r.workspace_id, live: isLive(r) });
  }
  return map;
}

function parseTree(json) {
  const tabs = new Map(); // surface id -> { tab, workspace name }; workspace id -> name under ws:<id>
  for (const w of (JSON.parse(json) || {}).windows || []) {
    for (const ws of w.workspaces || []) {
      if (ws && ws.id) tabs.set(`ws:${ws.id}`, ws.title || null);
      for (const p of ws.panes || []) {
        for (const s of p.surfaces || []) {
          if (!s || !s.id) continue;
          tabs.set(s.id, { tab: usefulTitle(s.title), workspaceName: ws.title || null });
          // By terminal too, for agents cmux has no hook record of (any CLI in a cmux tab).
          if (s.tty) tabs.set(`tty:${s.tty.startsWith('/dev/') ? s.tty : `/dev/${s.tty}`}`, { surface: s.id, workspace: ws.id, tab: usefulTitle(s.title), group: ws.title || null });
        }
      }
    }
  }
  return tabs;
}

class Cmux {
  constructor() {
    this.sessions = new Map();
    this.tabs = new Map();
    this.error = null;
  }

  async refresh() {
    try {
      this.sessions = parseSessions(await run(['sessions', 'list', '--json']));
      this.error = null;
    } catch (e) {
      this.sessions = new Map();
      this.error = e.message;
    }
    // Tab names (and terminals) need the running app (socket); sessions do not.
    try { this.tabs = parseTree(await run(['--json', '--id-format', 'both', 'tree', '--all'])); }
    catch { this.tabs = new Map(); }
  }

  record(s) {
    return this.sessions.get(s.sessionId) || this.sessions.get(s.id) || null;
  }

  // The session's tab and workspace, or null. `live`: it is the session
  // running in that tab right now, the only case where sending is safe.
  info(s) {
    const r = this.record(s);
    if (!r) return null;
    const t = this.tabs.get(r.surface) || {};
    return {
      live: r.live,
      tab: r.live ? t.tab || null : null,
      // The workspace a session belongs to, even after it stopped.
      group: this.tabs.get(`ws:${r.workspace}`) || (r.live ? t.workspaceName : null) || null,
    };
  }

  // The cmux tab on this terminal (e.g. /dev/ttys011), or null.
  byTty(tty) { return (tty && this.tabs.get(`tty:${tty}`)) || null; }

  // Paste the text into the session's tab, then press Enter.
  // No --force: cmux refuses when someone is typing there or a permission
  // dialog is open, and that refusal goes back to the page.
  // [보내기 기능 비활성화 2026-12-01] 원격에서 명령이 새는 걸 막으려고 주석 처리. 되살리려면 git 태그 send-feature 참고.
  // async send(s, body, at) {
    // const r = at || this.record(s);
    // if (!r || !(at || r.live)) throw Object.assign(new Error('this session is not running in a cmux tab right now'), { status: 409 });
    // const where = ['--workspace', r.workspace, '--surface', r.surface];
    // await run(['send', ...where, '--paste', '--', body]);
    // // Give the agent's input box a moment to take the paste before submitting
    // // (1s is what the cmux dispatch scripts use on these same tabs).
    // await new Promise((ok) => setTimeout(ok, 1000));
    // await run(['send-key', ...where, 'enter']);
  // }
}

module.exports = { Cmux, parseSessions, parseTree, isLive };
