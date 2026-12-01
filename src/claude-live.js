'use strict';

// Claude Code's own list of running sessions: ~/.claude/sessions/<pid>.json,
// one file per live `claude` process, with the session id it is working on
// and the --agent it runs as. Works in any terminal; no cmux or tmux needed.
//
// Only the *.json files are read. The *.key files next to them are secrets
// for Claude Code's peer messaging and are never opened.

const fs = require('fs');
const path = require('path');

function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (e) { return e.code === 'EPERM'; }
}

// sessionId -> { pid, agent, status }
function readRegistry(dir) {
  const map = new Map();
  let names;
  try { names = fs.readdirSync(dir); } catch { return map; }
  for (const name of names) {
    if (!/^\d+\.json$/.test(name)) continue;
    let r;
    try { r = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')); } catch { continue; }
    if (!r || typeof r.sessionId !== 'string' || !alive(r.pid)) continue;
    map.set(r.sessionId, {
      pid: r.pid,
      agent: typeof r.agent === 'string' && r.agent ? r.agent.slice(0, 60) : null,
      status: typeof r.status === 'string' ? r.status : null,
    });
  }
  return map;
}

module.exports = { readRegistry, alive };
