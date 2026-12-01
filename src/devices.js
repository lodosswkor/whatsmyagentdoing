'use strict';

// Allowed devices: on top of the access link, a remote viewer must be a
// tailnet device you approved here. Tailscale tells us who is connecting
// (`tailscale whois <ip>`: the device and the account it is logged in as),
// so a leaked link is useless on any device you did not approve.
//
//   · A device of another Tailscale account: always refused.
//   · A new device of your own account: "pending" until you press 허용 in
//     상세설정 → 원격 접속 → 허용 기기.
//   · Not over Tailscale at all (no whois answer): refused.
//
// Kept in ~/.whatsmyagentdoing/devices.json, keyed by Tailscale's stable node id.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const file = () => path.join(os.homedir(), '.whatsmyagentdoing', 'devices.json');
const BINS = ['tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale'];
const LOOP = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function ts(args) {
  return new Promise((resolve) => {
    const tryBin = (i) => {
      if (i >= BINS.length) return resolve(null);
      execFile(BINS[i], args, { timeout: 3000 }, (err, out) => (err ? tryBin(i + 1) : resolve(out)));
    };
    tryBin(0);
  });
}

async function tailscaleWhois(ip) {
  try {
    const d = JSON.parse(await ts(['whois', '--json', ip]));
    const n = d.Node || {};
    return {
      id: n.StableID || String(n.ID || ''),
      name: n.ComputedName || String(n.Name || '').split('.')[0] || ip,
      os: (n.Hostinfo || {}).OS || '',
      login: (d.UserProfile || {}).LoginName || '',
    };
  } catch { return null; }
}

async function tailscaleOwner() {
  try {
    const d = JSON.parse(await ts(['status', '--json']));
    return d.User[String(d.Self.UserID)].LoginName || null;
  } catch { return null; }
}

// The tailnet address the viewer connects from. Straight to the tailnet
// listener: the socket's peer. Through `tailscale serve` (a loopback
// connection): the address it forwards. A forwarded header on a direct
// tailnet connection is ignored, since the viewer could have written it.
function peerIp(req) {
  const addr = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  if (!LOOP.has(req.socket.remoteAddress)) return addr;
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || null;
}

class Devices {
  constructor({ whois = tailscaleWhois, owner = tailscaleOwner } = {}) {
    this.whois = whois;
    this.ownerFn = owner;
    this.owner = null;
    this.cache = new Map(); // ip -> { at, who }
    this.list = this.load();
  }

  load() { try { const l = JSON.parse(fs.readFileSync(file(), 'utf8')); return Array.isArray(l) ? l : []; } catch { return []; } }
  save() {
    fs.mkdirSync(path.dirname(file()), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file(), JSON.stringify(this.list, null, 2), { mode: 0o600 });
  }

  async who(ip) {
    const c = this.cache.get(ip);
    if (c && Date.now() - c.at < 60_000) return c.who;
    const who = await this.whois(ip);
    this.cache.set(ip, { at: Date.now(), who });
    return who;
  }

  // { ok } or { ok: false, status, message } for a remote viewer.
  async check(req) {
    const ip = peerIp(req);
    const who = ip ? await this.who(ip) : null;
    if (!who || !who.id) return { ok: false, status: 403, message: 'Tailscale 기기에서만 열 수 있어요. / Only Tailscale devices can open this.' };
    this.owner ||= await this.ownerFn();
    let d = this.list.find((x) => x.id === who.id);
    if (!d) {
      const mine = !!this.owner && who.login === this.owner;
      d = { id: who.id, name: who.name, os: who.os, login: who.login, status: mine ? 'pending' : 'blocked', firstAt: Date.now() };
      this.list.push(d);
    }
    d.lastAt = Date.now(); d.name = who.name; d.os = who.os;
    this.save();
    if (d.status === 'allowed' && (!this.owner || d.login === this.owner)) return { ok: true, device: d };
    const message = d.status === 'pending'
      ? `이 기기(${d.name})는 아직 허용되지 않았어요. 대시보드가 도는 컴퓨터의 상세설정 → 원격 접속 → 허용 기기에서 허용을 눌러 주세요. / This device (${d.name}) is not allowed yet: on the computer running the dashboard, open All settings → Remote access → Allowed devices and press Allow.`
      : `이 기기(${d.name})는 접속이 막혀 있어요. / This device (${d.name}) is blocked.`;
    return { ok: false, status: 403, message, device: d };
  }

  summary() { return { owner: this.owner, devices: this.list }; }

  set(id, status) {
    const d = this.list.find((x) => x.id === id);
    if (!d) throw Object.assign(new Error('없는 기기예요'), { status: 404 });
    if (status === 'remove') this.list = this.list.filter((x) => x !== d);
    else if (['allowed', 'blocked'].includes(status)) {
      // Another account's device can't be let in, even by mistake.
      if (status === 'allowed' && this.owner && d.login !== this.owner) throw Object.assign(new Error('다른 Tailscale 계정의 기기는 허용할 수 없어요'), { status: 400 });
      d.status = status;
    } else throw Object.assign(new Error('bad status'), { status: 400 });
    this.save();
    return this.summary();
  }
}

module.exports = { Devices, peerIp };
