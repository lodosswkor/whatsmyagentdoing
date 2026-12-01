// Allowed devices: a remote viewer must be an approved tailnet device of your account.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wmad-dev-'));
process.env.HOME = home; process.env.USERPROFILE = home;
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const { Devices, peerIp } = require('../src/devices');

const ME = 'me@example.com';
const NODES = {
  '100.1.1.1': { id: 'nPHONE', name: 'my-phone', os: 'iOS', login: ME },
  '100.2.2.2': { id: 'nGUEST', name: 'guest-laptop', os: 'windows', login: 'other@example.com' },
};
const req = (remoteAddress, headers = {}) => ({ socket: { remoteAddress }, headers });
const make = () => new Devices({ whois: async (ip) => NODES[ip] || null, owner: async () => ME });

test('where a viewer connects from: the socket, or what tailscale serve forwards', () => {
  assert.equal(peerIp(req('100.1.1.1', { 'x-forwarded-for': '100.9.9.9' })), '100.1.1.1', 'a forged header on a direct connection is ignored');
  assert.equal(peerIp(req('127.0.0.1', { 'x-forwarded-for': '100.1.1.1' })), '100.1.1.1');
});

test('my new device waits for approval, then gets in; others never do', async () => {
  const d = make();
  let r = await d.check(req('100.1.1.1'));
  assert.equal(r.ok, false); assert.equal(r.device.status, 'pending'); assert.match(r.message, /my-phone/);
  d.set('nPHONE', 'allowed');
  assert.equal((await d.check(req('100.1.1.1'))).ok, true);
  r = await d.check(req('100.2.2.2'));
  assert.equal(r.ok, false); assert.equal(r.device.status, 'blocked');
  assert.throws(() => d.set('nGUEST', 'allowed'), /다른 Tailscale 계정/);
  assert.equal((await d.check(req('100.3.3.3'))).ok, false, 'not a tailnet device');
  d.set('nPHONE', 'blocked');
  d.cache.clear();
  assert.equal((await d.check(req('100.1.1.1'))).ok, false);
  // Kept on disk, owner-only.
  const f = path.join(home, '.whatsmyagentdoing', 'devices.json');
  assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  assert.equal(make().list.length, 2);
});
