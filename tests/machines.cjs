// Several computers in one office: polling, merging, and passing messages on.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wmad-machines-'));
process.env.HOME = home; process.env.USERPROFILE = home;
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const { Machines, parseLink, splitKey } = require('../src/machines');

// A stand-in for the other computer's dashboard.
function fakeRemote({ role = 'full', down = false } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init });
    if (down) throw new Error('connect ECONNREFUSED');
    if (init.headers.authorization !== 'Bearer TOKEN') return new Response('', { status: 401 });
    const u = new URL(url);
    const json = (d) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } });
    if (u.pathname === '/api/me') return json({ role, canSend: role !== 'read' });
    if (u.pathname === '/api/sessions') return json({ sessions: [
      { key: 'claude:a', agent: 'claude', id: 'a', role: 'db-agent', office: { name: 'nb-b2b' }, term: { running: true, canSend: true, tab: 'db-agent' } },
      { key: 'm:zz:claude:x', agent: 'claude', id: 'x', machine: { id: 'zz', name: 'third' } }, // their merged machine: not passed on
      { key: 'claude:standby', agent: 'claude', id: 'standby', standby: true },
    ] });
    if (u.pathname === '/api/transcript') return json({ messages: [{ role: 'user', text: u.searchParams.get('key') }] });
    if (u.pathname === '/api/send') return role === 'read' ? new Response('', { status: 403 }) : json({ ok: true });
    return new Response('', { status: 404 });
  };
  return { fetchImpl, calls };
}

test('links and keys', () => {
  assert.deepEqual(parseLink('https://home.tail1.ts.net/?token=TOKEN'), { url: 'https://home.tail1.ts.net', token: 'TOKEN' });
  assert.deepEqual(parseLink('http://100.1.2.3:4545/?view=office&token=T'), { url: 'http://100.1.2.3:4545', token: 'T' });
  assert.equal(parseLink('https://home.ts.net/'), null);
  assert.equal(parseLink('file:///etc/passwd?token=x'), null);
  assert.deepEqual(splitKey('m:ab12:claude:a'), { id: 'ab12', key: 'claude:a' });
  assert.equal(splitKey('claude:a'), null);
});

test('merges only the other computer\'s own sessions, under its name; links stay private', async () => {
  const r = fakeRemote();
  const ms = new Machines({ fetchImpl: r.fetchImpl });
  const m = ms.add('집 Mac', 'https://home.tail1.ts.net/?token=TOKEN');
  await ms.refresh();
  const list = ms.sessions();
  assert.deepEqual(list.map((s) => s.key), [`m:${m.id}:claude:a`]);
  assert.equal(list[0].machine.name, '집 Mac');
  assert.equal(list[0].term.canSend, true);
  assert.equal(JSON.stringify(ms.summary()).includes('TOKEN'), false, 'summary never carries the link');
  const saved = path.join(home, '.whatsmyagentdoing', 'machines.json');
  assert.equal(fs.statSync(saved).mode & 0o777, 0o600);
  // Messages and conversations go to that computer with its key.
  assert.deepEqual(await ms.transcript(`m:${m.id}:claude:a`), [{ role: 'user', text: 'claude:a' }]);
  await ms.send(`m:${m.id}:claude:a`, 'hi `x`');
  const sent = r.calls.find((c) => c.url.endsWith('/api/send'));
  assert.deepEqual(JSON.parse(sent.init.body), { key: 'claude:a', text: 'hi `x`' });
  assert.equal(sent.init.headers['x-whatsmyagentdoing'], 'send');
  ms.remove(m.id);
  assert.deepEqual(ms.sessions(), []);
});

test('a read-only link shows agents but never offers sending', async () => {
  const r = fakeRemote({ role: 'read' });
  const ms = new Machines({ fetchImpl: r.fetchImpl });
  const m = ms.add('서버', 'https://srv.ts.net/?token=TOKEN');
  await ms.refresh();
  assert.equal(ms.sessions()[0].term.canSend, false);
  await assert.rejects(ms.send(`m:${m.id}:claude:a`, 'hi'), /서버: HTTP 403/);
  ms.remove(m.id);
});

test('a computer that stops answering is marked, not fatal', async () => {
  const r = fakeRemote({ down: true });
  const ms = new Machines({ fetchImpl: r.fetchImpl });
  const m = ms.add('노트북', 'https://lap.ts.net/?token=TOKEN');
  await ms.refresh();
  assert.deepEqual(ms.sessions(), []);
  assert.equal(ms.summary()[0].ok, false);
  assert.match(ms.summary()[0].error, /ECONNREFUSED/);
  ms.remove(m.id);
});
