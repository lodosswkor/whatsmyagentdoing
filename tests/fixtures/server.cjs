const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
assert.ok(process.argv[3], 'Run through tests/server.cjs with an isolated home');
assert.equal(process.env.HOME, process.argv[3]);
const { createServer } = require('../../src/server');
const { USER_DIR } = require('../../src/scenes');

const scene = path.join(USER_DIR, 'fixture');
fs.mkdirSync(scene, { recursive: true });
fs.writeFileSync(path.join(scene, 'manifest.json'), '{"name":"Fixture"}');
fs.writeFileSync(path.join(scene, 'hello world.json'), '{"fixture":true}\n');
fs.writeFileSync(path.join(scene, 'literal%name.json'), '{"percent":true}\n');
fs.writeFileSync(path.join(scene, 'blocked.txt'), 'not an allowed HTTP MIME type');
fs.writeFileSync(path.join(USER_DIR, 'outside.json'), '{"outside":true}');

const watcher = new EventEmitter();
const TOKEN = 't'.repeat(40);
const READ = 'r'.repeat(40);
const sent = [];
const live = { agent: 'claude', id: 'live-1', status: 'idle', cwd: '/w', lastEventAt: Date.now() };
const gone = { agent: 'claude', id: 'gone-1', status: 'idle', cwd: '/w', lastEventAt: Date.now() };
watcher.sessions = () => process.argv[2] === 'remote' ? [live, gone] : [];
watcher.transcript = () => [{ role: 'user', text: 'secret prompt', at: 0 }];
// Stand-in for src/terminals.js: only live-1 is running in a tab.
const terminals = {
  info: (s) => ({ running: s.id === 'live-1', kind: 'cmux', tab: s.id === 'live-1' ? 'orchestrator-agent' : null, group: 'W', canSend: s.id === 'live-1', role: 'orchestrator-agent' }),
  send: async (s, text) => {
    if (s.id !== 'live-1') throw Object.assign(new Error('not running'), { status: 409 });
    sent.push([s.id, text]);
  },
};
// Stand-in for src/machines.js: one other computer with one agent.
const relayed = [];
const machines = {
  sessions: () => [{ key: 'm:home:claude:h1', agent: 'claude', id: 'h1', status: 'idle', lastEventAt: Date.now(), machine: { id: 'home', name: '집 Mac' }, term: { canSend: true } }],
  find: (key) => (key.startsWith('m:home:') ? { key: key.slice(7) } : null),
  transcript: async () => [{ role: 'user', text: 'from home' }],
  send: async (key, text) => { relayed.push([key, text]); },
  summary: () => [], add: () => ({ id: 'x' }), remove: () => {},
};
const server = createServer(watcher, process.argv[2] === 'remote' ? { remote: true, remoteToken: TOKEN, remoteReadToken: READ, terminals, machines } : {});

function request(url, host = 'localhost', { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port: server.address().port, path: url, method,
      headers: { host: `${host}:${server.address().port}`, ...headers },
    }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.setTimeout(2000, () => req.destroy(new Error(`Request timed out: ${url}`)));
    req.end(body);
  });
}

async function remoteScenario() {
  const phone = 'macbook-pro.tail1c3a5a.ts.net';
  const cookie = { cookie: `wmad_token=${TOKEN}` };
  // Without the token, other hosts see nothing: not the page, not prompts, not the stream.
  for (const url of ['/', '/api/sessions', '/api/transcript?key=claude:live-1', '/events']) {
    assert.equal((await request(url, phone)).status, 401, url);
  }
  assert.equal((await request('/?token=wrong', phone)).status, 401);
  // A proxied request from loopback (tailscale serve) is still remote.
  assert.equal((await request('/api/sessions', 'localhost', { headers: { 'x-forwarded-for': '100.1.2.3' } })).status, 401);
  // The link trades the token for a cookie and drops it from the address bar.
  const link = await request(`/?view=office&token=${TOKEN}`, phone);
  assert.equal(link.status, 302);
  assert.equal(link.headers.location, '/?view=office');
  assert.match(link.headers['set-cookie'][0], /^wmad_token=t+; Path=\/; HttpOnly; SameSite=Lax/);
  const page = await request('/api/sessions', phone, { headers: cookie });
  assert.equal(page.status, 200);
  const rows = JSON.parse(page.body).sessions;
  assert.equal(rows.find(r => r.id === 'live-1').term.canSend, true);
  assert.equal(rows.find(r => r.id === 'gone-1').term.canSend, false);
  assert.equal(rows.find(r => r.id === 'live-1').role, 'orchestrator-agent');
  assert.equal(rows.find(r => r.id === 'live-1').term.role, undefined);
  assert.equal((await request('/api/sessions', phone, { headers: { authorization: `Bearer ${TOKEN}` } })).status, 200);
  // Program-starting endpoints stay local-only even with the token.
  for (const url of ['/api/shutdown', '/api/update', '/api/float']) {
    assert.equal((await request(url, phone, { method: 'POST', headers: { ...cookie, 'x-whatsmyagentdoing': 'stop' } })).status, 403, url);
  }
  // Sending needs the token and the custom header, and only reaches a live tab.
  const send = (key, text, headers) => request('/api/send', phone, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ key, text }),
  });
  assert.equal((await send('claude:live-1', 'hi', { 'x-whatsmyagentdoing': 'send' })).status, 401);
  assert.equal((await send('claude:live-1', 'hi', cookie)).status, 403);
  assert.equal((await send('claude:gone-1', 'hi', { ...cookie, 'x-whatsmyagentdoing': 'send' })).status, 409);
  assert.equal((await send('claude:nope', 'hi', { ...cookie, 'x-whatsmyagentdoing': 'send' })).status, 404);
  const text = 'run `ls $HOME` \\ "quoted"';
  const ok = await send('claude:live-1', text, { ...cookie, 'x-whatsmyagentdoing': 'send' });
  assert.equal(ok.status, 200, String(ok.body));
  assert.deepEqual(sent, [['live-1', text]]);
  // Other computers' agents are merged in; their conversation and messages are relayed.
  const merged = JSON.parse((await request('/api/sessions', phone, { headers: cookie })).body).sessions;
  assert.equal(merged.find((r) => r.key === 'm:home:claude:h1').machine.name, '집 Mac');
  assert.match(String((await request('/api/transcript?key=m:home:claude:h1', phone, { headers: cookie })).body), /from home/);
  assert.equal((await send('m:home:claude:h1', 'hi home', { ...cookie, 'x-whatsmyagentdoing': 'send' })).status, 200);
  assert.deepEqual(relayed, [['m:home:claude:h1', 'hi home']]);
  // Adding or listing computers (their links) is for this machine only.
  assert.equal((await request('/api/machines', phone, { headers: cookie })).status, 403);
  // So is changing the characters.
  assert.equal((await request('/api/chars', phone, { headers: cookie })).status, 403);
  assert.equal((await request('/api/chars/image', phone, { method: 'POST', headers: { ...cookie, 'x-whatsmyagentdoing': 'chars' } })).status, 403);
  assert.equal((await request('/api/machines/add', phone, { method: 'POST', headers: { ...cookie, 'x-whatsmyagentdoing': 'machines' } })).status, 403);
  // A read-only link sees everything and changes nothing.
  const ro = { cookie: `wmad_token=${READ}` };
  assert.equal((await request('/api/sessions', phone, { headers: ro })).status, 200);
  assert.equal((await request('/api/transcript?key=claude:live-1', phone, { headers: ro })).status, 200);
  assert.deepEqual(JSON.parse((await request('/api/me', phone, { headers: ro })).body), { role: 'read', canSend: false });
  assert.equal((await send('claude:live-1', 'hi', { ...ro, 'x-whatsmyagentdoing': 'send' })).status, 403);
  assert.equal((await send('m:home:claude:h1', 'hi', { ...ro, 'x-whatsmyagentdoing': 'send' })).status, 403);
  assert.equal((await request('/api/rename?key=claude:live-1&name=x', phone, { method: 'POST', headers: { ...ro, 'x-whatsmyagentdoing': 'rename' } })).status, 403);
  assert.equal(sent.length, 1, 'nothing sent through the read-only link');
  const roLink = await request(`/?token=${READ}`, phone);
  assert.equal(roLink.status, 302);
  // Handing out links (and rotating them) is for this machine only.
  for (const [url, method] of [['/api/remote', 'GET'], ['/api/remote/rotate?kind=full', 'POST'], ['/api/remote/enable', 'POST']]) {
    assert.equal((await request(url, phone, { method, headers: { ...cookie, 'x-whatsmyagentdoing': 'remote' } })).status, 403, url);
  }
  assert.equal(JSON.parse((await request('/api/me')).body).role, 'local');
  // Rotating the read-only link cuts off devices using it; the full link keeps working.
  assert.equal((await request('/api/remote/rotate?kind=read', 'localhost', { method: 'POST', headers: { 'x-whatsmyagentdoing': 'remote' } })).status, 200);
  assert.equal((await request('/api/sessions', phone, { headers: ro })).status, 401);
  assert.equal((await request('/api/sessions', phone, { headers: cookie })).status, 200);
  // This machine itself still needs nothing.
  assert.equal((await request('/api/sessions')).status, 200);
}

async function ping(host) {
  const res = await request('/api/ping', host);
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(res.body), { app: 'whatsmyagentdoing' });
}

async function resource(url, file, type, cache = 'no-cache') {
  const res = await request(url);
  assert.equal(res.status, 200, url);
  assert.equal(res.headers['content-type'], type);
  assert.equal(res.headers['cache-control'], cache);
  assert.deepEqual(res.body, fs.readFileSync(file), url);
}

async function main() {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const scenario = process.argv[2];
    if (scenario === 'remote') await remoteScenario();
    else if (scenario === 'assets' || scenario === 'scenes') {
      const prefixes = scenario === 'assets' ? ['/assets/'] : ['/scenes/', '/scenes/fixture/'];
      for (const prefix of prefixes) {
        for (const suffix of ['%', '%2', '%GG', '%E0%A4', '%FF']) {
          const url = prefix + suffix;
          assert.equal((await request(url)).status, 400, url);
          await ping();
          if (scenario === 'assets') {
            await resource('/assets/agents%2F%63laude.png', path.join(__dirname, '../../assets/agents/claude.png'), 'image/png');
          } else {
            await resource('/scenes/fixture/hello%20world.json', path.join(scene, 'hello world.json'), 'application/json');
          }
        }
      }
    } else {
      assert.equal(scenario, 'guards');
      for (const url of ['/assets/%', '/scenes/%']) {
        assert.equal((await request(url, 'untrusted.example')).status, 403, url);
      }
      for (const host of ['localhost', '127.0.0.1', '[::1]']) await ping(host);
      for (const url of [
        '/assets/%2e%2e%2fpackage.json', '/scenes/fixture/%2e%2e%2foutside.json',
        '/scenes/%2e%2e%2ffixture/manifest.json', '/assets/agents/README.md',
        '/scenes/fixture/blocked.txt', '/assets/missing.png', '/scenes/missing/manifest.json',
      ]) assert.equal((await request(url)).status, 404, url);
      await resource('/scenes/fixture/literal%25name.json', path.join(scene, 'literal%name.json'), 'application/json');
      await resource('/office.js', path.join(__dirname, '../../public/office.js'), 'text/javascript; charset=utf-8', 'no-store');
      await ping();
    }
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
