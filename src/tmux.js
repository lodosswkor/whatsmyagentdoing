'use strict';

// Bridge to tmux: which pane is on a given terminal (tty), and pasting a
// message into that pane. The pane's session name groups agents the way a
// cmux workspace does.

const { execFile } = require('child_process');

const binary = () => process.env.WMAD_TMUX_BIN || 'tmux';
// WMAD_TMUX_SOCKET: a non-default tmux server (tests use their own).
const socketArgs = () => (process.env.WMAD_TMUX_SOCKET ? ['-S', process.env.WMAD_TMUX_SOCKET] : []);

function run(bin, args, { input, timeout = 4000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(bin, args, { timeout, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr || err.message).trim() || `${bin} failed`));
      else resolve(stdout);
    });
    if (input != null) child.stdin.end(input);
  });
}
const tmux = (args, opts) => run(binary(), [...socketArgs(), ...args], opts);

async function panes() {
  const out = await tmux(['list-panes', '-a', '-F', '#{pane_tty}\t#{pane_id}\t#{session_name}\t#{window_name}']);
  const map = new Map(); // tty -> { pane, session, window }
  for (const line of out.split('\n')) {
    const [tty, pane, session, window] = line.split('\t');
    if (tty && pane) map.set(tty, { pane, session: session || null, window: window || null });
  }
  return map;
}

class Tmux {
  constructor() { this.byTty = new Map(); this.ok = false; }

  async refresh() {
    try { this.byTty = await panes(); this.ok = true; }
    catch { this.byTty = new Map(); this.ok = false; } // no tmux, or no tmux server running
  }

  // The pane on this terminal (e.g. /dev/ttys012), or null.
  pane(tty) { return (tty && this.byTty.get(tty)) || null; }

  // Bracketed paste keeps a multi-line message as one prompt instead of
  // submitting at every newline; then Enter submits it.
  // [보내기 기능 비활성화 2026-12-01] 원격에서 명령이 새는 걸 막으려고 주석 처리. 되살리려면 git 태그 send-feature 참고.
  // async send(pane, text) {
    // await tmux(['load-buffer', '-b', 'wmad-send', '-'], { input: text });
    // await tmux(['paste-buffer', '-p', '-d', '-b', 'wmad-send', '-t', pane]);
    // await new Promise((ok) => setTimeout(ok, 1000));
    // await tmux(['send-keys', '-t', pane, 'Enter']);
  // }
}

module.exports = { Tmux };
