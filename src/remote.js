'use strict';

// Opening the dashboard from another device (a phone on your tailnet).
//
// Local use is unchanged: a request addressed to localhost from this machine
// needs nothing. Everything else is refused unless the server runs with
// --remote, and then it needs the access token, which the server prints as a
// ?token= link. The first visit trades the link for an HttpOnly cookie and
// redirects, so the token doesn't stay in the address bar.
//
// The token is what keeps DNS-rebinding pages out in remote mode: they reach
// us under their own host name, so they never carry our cookie.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const COOKIE = 'wmad_token';
const LOOP_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const LOOP_ADDRS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

// Two links: 'full' (look and send) and 'read' (look only).
const tokenFile = (kind = 'full') => path.join(os.homedir(), '.whatsmyagentdoing', kind === 'read' ? 'remote-token-read' : 'remote-token');

function writeToken(kind) {
  const file = tokenFile(kind);
  const t = crypto.randomBytes(24).toString('base64url');
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, `${t}\n`, { mode: 0o600 });
  return t;
}

// Kept across restarts so a bookmark or home-screen icon keeps working.
// Rotating (or deleting the file) cuts off every device using that link.
function loadToken(kind = 'full') {
  const env = kind === 'read' ? process.env.WMAD_REMOTE_READ_TOKEN : process.env.WMAD_REMOTE_TOKEN;
  if (env) return env;
  try {
    const t = fs.readFileSync(tokenFile(kind), 'utf8').trim();
    if (t.length >= 32) return t;
  } catch {}
  return writeToken(kind);
}

function rotateToken(kind) { return writeToken(kind); }

// Turned on from Settings: remembered so a restart keeps it on.
const flagFile = () => path.join(os.homedir(), '.whatsmyagentdoing', 'remote-on');
function rememberedOn() { return fs.existsSync(flagFile()); }
function remember(on) {
  try {
    if (on) { fs.mkdirSync(path.dirname(flagFile()), { recursive: true, mode: 0o700 }); fs.writeFileSync(flagFile(), ''); }
    else fs.rmSync(flagFile(), { force: true });
  } catch { /* still applies until restart */ }
}

// This machine, talking to itself directly. A reverse proxy such as
// `tailscale serve` also connects from loopback, but it marks the request with
// forwarding headers, so proxied requests count as remote.
function isLocal(req) {
  const host = String(req.headers.host || '').replace(/:\d+$/, '');
  const proxied = req.headers['x-forwarded-for'] || req.headers.forwarded || req.headers['tailscale-user-login'];
  return LOOP_HOSTS.has(host) && LOOP_ADDRS.has(req.socket.remoteAddress)
    && LOOP_ADDRS.has(req.socket.localAddress) && !proxied;
}

function cookieToken(req) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
  }
  return '';
}

function same(a, b) {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
}

// Remote access is look-only: every remote link is 'read', whichever token
// it carries (older "full" links keep working, without sending). Sending
// to agents happens only from this computer itself (role 'local').
function roleOf(t, opts) {
  if (same(t, opts.remoteToken) || same(t, opts.remoteReadToken)) return 'read';
  return null;
}

// Who is asking: 'local' (this machine) or 'read' (a remote link).
// null: a response (403, 401 or the cookie redirect) was already sent.
function gate(req, res, url, opts) {
  if (isLocal(req)) return 'local';
  if (!opts.remote || !opts.remoteToken) { res.writeHead(403).end(); return null; }
  const fromLink = url.searchParams.get('token');
  if (fromLink != null) {
    const role = roleOf(fromLink, opts);
    if (!role) { res.writeHead(401).end(); return null; }
    url.searchParams.delete('token');
    const https = req.headers['x-forwarded-proto'] === 'https';
    res.writeHead(302, {
      'set-cookie': `${COOKIE}=${fromLink}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${https ? '; Secure' : ''}`,
      location: url.pathname + url.search,
      'cache-control': 'no-store',
    });
    res.end();
    return null;
  }
  const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const role = roleOf(cookieToken(req), opts) || roleOf(bearer, opts);
  if (role) return role;
  res.writeHead(401, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('whatsmyagentdoing: open the access link from Settings on the Mac running the dashboard.\n');
  return null;
}

module.exports = { gate, isLocal, loadToken, rotateToken, tokenFile, rememberedOn, remember, COOKIE };
