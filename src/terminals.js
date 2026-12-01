'use strict';

// Where each agent session is running, and how to reach it.
//
// No single tool is required:
//   · Claude Code's registry (~/.claude/sessions): which Claude sessions are
//     alive and which --agent they run as.
//   · The process list (src/procs.js): running Claude, Codex, OpenCode,
//     Hermes, Gemini and Grok CLIs, their terminal and folder.
//   · cmux, when installed: tab and workspace names, sending.
//   · tmux, when running: pane and session names, sending.
//   · herdr, when running: workspace names, sending. herdr reports its panes'
//     processes itself, so this one also works on Windows.
// A session's terminal (tty) is looked up in cmux, then tmux. Without either
// the page still groups and names agents; only the message box is missing,
// since there is no safe way to type into a plain terminal window.

const path = require('path');
const { readRegistry } = require('./claude-live');
const procs = require('./procs');
const { Cmux } = require('./cmux');
const { Tmux } = require('./tmux');
const { Herdr } = require('./herdr');

const MAX_TEXT = 4000;
const err = (message, status) => Object.assign(new Error(message), { status });

class Terminals {
  constructor({ claudeDir, allowSend = false, interval = 4000, cmux = new Cmux(), tmux = new Tmux(), herdr = new Herdr(), listAgents = procs.listAgents } = {}) {
    this.registryDir = claudeDir ? path.join(claudeDir, 'sessions') : null;
    this.allowSend = allowSend;
    this.interval = interval;
    this.cmux = cmux;
    this.tmux = tmux;
    this.herdr = herdr;
    this.listAgents = listAgents;
    this.live = new Map();   // Claude session id -> { pid, agent }
    this.procs = [];         // running agent CLIs
    this.matched = new Map(); // session key -> proc (set by match())
    this.timer = null;
  }

  async refresh() {
    this.live = this.registryDir ? readRegistry(this.registryDir) : new Map();
    const [list] = await Promise.all([
      this.listAgents().catch(() => []),
      this.cmux ? this.cmux.refresh().catch(() => {}) : null,
      this.tmux ? this.tmux.refresh().catch(() => {}) : null,
      this.herdr ? this.herdr.refresh().catch(() => {}) : null,
    ]);
    // herdr's own view of its panes wins over the same process seen by ps.
    const inHerdr = this.herdr?.procs || [];
    const pids = new Set(inHerdr.map((p) => p.pid).filter(Boolean));
    this.procs = [...inHerdr, ...list.filter((p) => !pids.has(p.pid))];
  }

  // active(): whether anyone is looking; when not, skip the work and check again later.
  start(active = () => true) {
    const tick = () => (active() ? this.refresh() : Promise.resolve()).finally(() => {
      this.timer = setTimeout(tick, this.interval);
      this.timer.unref?.();
    });
    tick();
    return this;
  }

  stop() { clearTimeout(this.timer); }

  // Called with every snapshot: pairs sessions with running processes.
  match(sessions) {
    const known = new Map([...this.live].map(([id, r]) => [r.pid, id]));
    this.matched = procs.match(sessions, this.procs, known);
    this.sessions = sessions;
  }

  proc(s) {
    const m = this.matched.get(s.key);
    if (m) return m;
    // A Claude session in the registry whose process isn't in the list yet.
    const reg = this.live.get(s.sessionId) || this.live.get(s.id);
    return reg ? this.procs.find((p) => p.pid === reg.pid) || null : null;
  }

  // How to reach a session right now. cmux's own hook record is exact; then
  // the session's terminal, looked up in cmux and in tmux.
  route(s) {
    const c = this.cmux?.info(s);
    if (c && c.live) return { kind: 'cmux', tab: c.tab, group: c.group };
    const p = this.proc(s);
    if (!p) return null;
    if (p.herdr) return { kind: 'herdr', tab: p.herdr.tab, group: p.herdr.group, pane: p.herdr.pane };
    const ct = this.cmux?.byTty?.(p.tty);
    if (ct) return { kind: 'cmux', tab: ct.tab, group: ct.group, at: ct };
    const tp = this.tmux?.pane(p.tty);
    if (tp) return { kind: 'tmux', tab: tp.window, group: tp.session, pane: tp.pane };
    return null;
  }

  // What the page needs about a session, or null when nothing is known.
  info(s) {
    const reg = this.live.get(s.sessionId) || this.live.get(s.id);
    const p = this.proc(s);
    const r = this.route(s);
    const c = r ? null : this.cmux?.info(s);
    if (!reg && !p && !r && !c) return null;
    return {
      running: !!(reg || p || r),
      role: reg?.agent || null,
      kind: r?.kind || (c ? 'cmux' : null),
      tab: r?.tab || null,
      group: r?.group || c?.group || null,
      canSend: false, // 보내기 기능 비활성화 (원래: this.allowSend && !!r)
    };
  }

  // [보내기 기능 비활성화 2026-12-01] 원격에서 명령이 새는 걸 막으려고 주석 처리. 되살리려면 git 태그 send-feature 참고.
  // async send(s, text) {
    // if (!this.allowSend) throw err('sending is off (start with --allow-send)', 403);
    // const body = String(text || '').replace(/\r\n?/g, '\n').trim();
    // if (!body) throw err('empty message', 400);
    // if (body.length > MAX_TEXT) throw err(`message longer than ${MAX_TEXT} characters`, 400);
    // // Look again right before sending; the cached lists can be seconds old.
    // await this.refresh();
    // if (this.sessions) this.match(this.sessions);
    // const r = this.route(s);
    // if (!r) throw err('this session is not running in a cmux, tmux or herdr pane right now', 409);
    // if (r.kind === 'cmux') await this.cmux.send(s, body, r.at);
    // else if (r.kind === 'herdr') await this.herdr.send(r.pane, body);
    // else await this.tmux.send(r.pane, body);
  // }
}

module.exports = { Terminals, MAX_TEXT };
