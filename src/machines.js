'use strict';

// Other computers in one office: each runs whatsmyagentdoing with remote
// access on; this one polls their /api/sessions over the tailnet with the
// access link they handed out, and merges what it gets.
//
// Kept in ~/.whatsmyagentdoing/machines.json (mode 600: it holds their links).
// Remote keys look like  m:<machine id>:<their key>  so nothing collides, and
// a computer's own merged machines are never passed on (no loops when two
// computers add each other).

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const file = () => path.join(os.homedir(), '.whatsmyagentdoing', 'machines.json');
const PREFIX = 'm:';

function load() {
  try {
    const list = JSON.parse(fs.readFileSync(file(), 'utf8'));
    return Array.isArray(list) ? list.filter((m) => m && m.id && m.url && m.token) : [];
  } catch { return []; }
}
function save(list) {
  fs.mkdirSync(path.dirname(file()), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file(), JSON.stringify(list, null, 2), { mode: 0o600 });
}

// "https://home.tailnet.ts.net/?token=abc" -> { url: 'https://home.tailnet.ts.net', token: 'abc' }
function parseLink(link) {
  let u;
  try { u = new URL(String(link || '').trim()); } catch { return null; }
  const token = u.searchParams.get('token');
  if (!/^https?:$/.test(u.protocol) || !token) return null;
  return { url: `${u.protocol}//${u.host}`, token };
}

function splitKey(key) {
  if (!String(key).startsWith(PREFIX)) return null;
  const rest = String(key).slice(PREFIX.length);
  const i = rest.indexOf(':');
  return i > 0 ? { id: rest.slice(0, i), key: rest.slice(i + 1) } : null;
}

class Machines {
  constructor({ interval = 5000, fetchImpl = globalThis.fetch } = {}) {
    this.list = load();
    this.state = new Map(); // id -> { ok, error, at, role, sessions }
    this.interval = interval;
    this.fetch = fetchImpl;
    this.timer = null;
  }

  async call(m, pathname, init = {}) {
    const r = await this.fetch(m.url + pathname, {
      ...init,
      headers: { authorization: `Bearer ${m.token}`, ...(init.headers || {}) },
      signal: AbortSignal.timeout(init.timeout || 5000),
      redirect: 'error',
    });
    return r;
  }

  async poll(m) {
    const st = this.state.get(m.id) || {};
    try {
      const [me, snap] = await Promise.all([
        this.call(m, '/api/me').then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))),
        this.call(m, '/api/sessions').then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))),
      ]);
      // Only their own sessions: not the computers they merged in turn.
      const own = (snap.sessions || []).filter((s) => !s.machine && !s.standby);
      this.state.set(m.id, { ok: true, error: null, at: Date.now(), role: me.role, sessions: own });
    } catch (e) {
      this.state.set(m.id, { ...st, ok: false, error: e.message || String(e), sessions: st.sessions || [] });
    }
  }

  async refresh() { await Promise.all(this.list.map((m) => this.poll(m))); }

  start(active = () => true) {
    const tick = () => (active() ? this.refresh() : Promise.resolve()).finally(() => {
      this.timer = setTimeout(tick, this.interval);
      this.timer.unref?.();
    });
    tick();
    return this;
  }

  stop() { clearTimeout(this.timer); }

  // Sessions from every computer that answered recently, ready to merge.
  // A computer that stopped answering keeps its last list for a minute,
  // marked stale, then drops out.
  sessions() {
    const out = [];
    for (const m of this.list) {
      const st = this.state.get(m.id);
      if (!st || !st.sessions) continue;
      if (!st.ok && Date.now() - (st.at || 0) > 60_000) continue;
      for (const s of st.sessions) {
        const term = s.term ? { ...s.term, canSend: false } : s.term; // 보내기 기능 비활성화
        out.push({ ...s, key: `${PREFIX}${m.id}:${s.key}`, term, machine: { id: m.id, name: m.name, stale: !st.ok } });
      }
    }
    return out;
  }

  // For Settings: no tokens leave this machine's own page.
  summary() {
    return this.list.map((m) => {
      const st = this.state.get(m.id) || {};
      return { id: m.id, name: m.name, url: m.url, ok: !!st.ok, error: st.error || null, at: st.at || null, role: st.role || null, count: (st.sessions || []).length };
    });
  }

  add(name, link) {
    const p = parseLink(link);
    if (!p) throw Object.assign(new Error('링크를 읽지 못했어요. 그 컴퓨터의 설정 → 원격 접속에서 복사한 링크를 넣어 주세요.'), { status: 400 });
    const label = String(name || '').trim().slice(0, 30) || new URL(p.url).hostname.split('.')[0];
    const m = { id: crypto.randomBytes(4).toString('hex'), name: label, ...p };
    this.list = [...this.list.filter((x) => x.url !== m.url), m];
    save(this.list);
    this.poll(m);
    return m;
  }

  remove(id) {
    this.list = this.list.filter((m) => m.id !== id);
    this.state.delete(id);
    save(this.list);
  }

  find(key) {
    const k = splitKey(key);
    if (!k) return null;
    const m = this.list.find((x) => x.id === k.id);
    return m ? { machine: m, key: k.key } : null;
  }

  async transcript(key) {
    const f = this.find(key); if (!f) return null;
    const r = await this.call(f.machine, `/api/transcript?key=${encodeURIComponent(f.key)}`);
    return r.ok ? (await r.json()).messages || [] : null;
  }

  // [보내기 기능 비활성화 2026-12-01] 원격에서 명령이 새는 걸 막으려고 주석 처리. 되살리려면 git 태그 send-feature 참고.
  // async send(key, text) {
    // const f = this.find(key);
    // if (!f) throw Object.assign(new Error('no such computer'), { status: 404 });
    // const r = await this.call(f.machine, '/api/send', {
      // method: 'POST', timeout: 20000,
      // headers: { 'x-whatsmyagentdoing': 'send', 'content-type': 'application/json' },
      // body: JSON.stringify({ key: f.key, text }),
    // });
    // const d = await r.json().catch(() => ({}));
    // if (!r.ok || !d.ok) throw Object.assign(new Error(`${f.machine.name}: ${d.error || `HTTP ${r.status}`}`), { status: r.status === 403 ? 403 : 502 });
  // }
}

module.exports = { Machines, parseLink, splitKey };
