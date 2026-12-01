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

const tokenFile = () => path.join(os.homedir(), '.whatsmyagentdoing', 'remote-token');

// Kept across restarts so a bookmark or home-screen icon keeps working.
// Delete the file to revoke every device at once.
function loadToken() {
  if (process.env.WMAD_REMOTE_TOKEN) return process.env.WMAD_REMOTE_TOKEN;
  const file = tokenFile();
  try {
    const t = fs.readFileSync(file, 'utf8').trim();
    if (t.length >= 32) return t;
  } catch {}
  const t = crypto.randomBytes(24).toString('base64url');
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, `${t}\n`, { mode: 0o600 });
  return t;
}

// This machine, talking to itself directly. A reverse proxy such as
// `tailscale serve` also connects from loopback, but it marks the request with
// forwarding headers, so proxied requests count as remote.
function isLocal(req) {
  const host = String(req.headers.host || '').replace(/:\d+$/, '');
  const proxied = req.headers['x-forwarded-for'] || req.headers.forwarded || req.headers['tailscale-user-login'];
  return LOOP_HOSTS.has(host) && LOOP_ADDRS.has(req.socket.remoteAddress) && !proxied;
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

// true: go on. false: a response (403, 401 or the cookie redirect) was sent.
function gate(req, res, url, opts) {
  if (isLocal(req)) return true;
  if (!opts.remote || !opts.remoteToken) { res.writeHead(403).end(); return false; }
  const token = opts.remoteToken;
  const fromLink = url.searchParams.get('token');
  if (fromLink != null) {
    if (!same(fromLink, token)) { res.writeHead(401).end(); return false; }
    url.searchParams.delete('token');
    const https = req.headers['x-forwarded-proto'] === 'https';
    res.writeHead(302, {
      'set-cookie': `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${https ? '; Secure' : ''}`,
      location: url.pathname + url.search,
      'cache-control': 'no-store',
    });
    res.end();
    return false;
  }
  const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (same(cookieToken(req), token) || same(bearer, token)) return true;
  res.writeHead(401, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('whatsmyagentdoing: open the link with ?token=… that the server printed at startup.\n');
  return false;
}

module.exports = { gate, isLocal, loadToken, tokenFile, COOKIE };
