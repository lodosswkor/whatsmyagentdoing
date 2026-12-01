'use strict';

// Bridge to herdr (https://herdr.dev), the agent multiplexer: which pane each
// agent runs in, and sending a message into that pane.
//
// Everything comes from herdr itself (`herdr api snapshot`, `herdr pane
// process-info`), not from ps/lsof, so this also works on Windows, where
// herdr runs natively and the process-list scan in procs.js finds nothing.
// HERDR_SESSION / HERDR_SOCKET_PATH pick a non-default herdr session.

const { execFile } = require('child_process');
const { agentOf, idsIn } = require('./procs');

const binary = () => process.env.WMAD_HERDR_BIN || 'herdr';

function herdr(args, timeout = 4000) {
  return new Promise((resolve, reject) => {
    execFile(binary(), args, { timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err) return reject(new Error(String(stderr || err.message).trim() || 'herdr failed'));
      // Action commands (pane run) print nothing on success.
      if (!String(stdout).trim()) return resolve(null);
      try { resolve(JSON.parse(stdout).result); } catch { reject(new Error('herdr: unexpected output')); }
    });
  });
}

// One entry per pane where herdr sees an agent, shaped like procs.js entries
// (agent, ids, cwd) plus where to reach it.
function fromSnapshot(snap, infos) {
  const wsName = new Map((snap.workspaces || []).map((w) => [w.workspace_id, w.label || null]));
  const paneOf = new Map((snap.panes || []).map((p) => [p.pane_id, p]));
  const out = [];
  for (const a of snap.agents || []) {
    const pane = paneOf.get(a.pane_id) || {};
    const fg = (infos.get(a.pane_id) || {}).foreground_processes || [];
    // The foreground process that is the agent (not the shell around it).
    const proc = fg.find((p) => agentOf((p.argv || [p.cmdline || '']).join(' '))) || fg[fg.length - 1] || {};
    const argv = (proc.argv || []).join(' ') || proc.cmdline || '';
    const agent = agentOf(argv) || String(a.agent || '').toLowerCase() || null;
    if (!agent) continue;
    const ids = idsIn(argv);
    const sid = pane.agent_session?.session_id || pane.agent_session?.id || a.agent_session?.session_id;
    if (sid) ids.unshift(String(sid));
    out.push({
      pid: proc.pid || null, tty: null, agent, ids,
      cwd: proc.cwd || a.foreground_cwd || a.cwd || pane.foreground_cwd || pane.cwd || null,
      herdr: { pane: a.pane_id, group: wsName.get(a.workspace_id || pane.workspace_id) || null, tab: pane.label || null },
    });
  }
  return out;
}

class Herdr {
  constructor() { this.procs = []; this.ok = false; }

  async refresh() {
    try {
      const snap = (await herdr(['api', 'snapshot'])).snapshot || {};
      const panes = (snap.agents || []).map((a) => a.pane_id);
      const infos = new Map();
      await Promise.all(panes.map((id) => herdr(['pane', 'process-info', '--pane', id])
        .then((r) => infos.set(id, r.process_info || {}))
        .catch(() => {})));
      this.procs = fromSnapshot(snap, infos);
      this.ok = true;
    } catch {
      this.procs = []; this.ok = false; // not installed, or no herdr server running
    }
  }

  // `pane run` pastes the text (bracketed when the app asks for it) and
  // presses Enter in one step.
  // [보내기 기능 비활성화 2026-12-01] 원격에서 명령이 새는 걸 막으려고 주석 처리. 되살리려면 git 태그 send-feature 참고.
  // async send(pane, text) {
    // await herdr(['pane', 'run', pane, text], 10000);
  // }
}

module.exports = { Herdr, fromSnapshot };
