'use strict';

// Settings → 캐릭터: managing your own character sheets from the page instead
// of editing assets/chars/chars.json by hand (see CHARACTERS.md for the sheet
// format). assets/chars/ is git-ignored, so pictures you add stay on this computer.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// WMAD_CHARS_DIR: somewhere else (tests). The page always loads /assets/chars/.
const dirPath = () => process.env.WMAD_CHARS_DIR || path.join(__dirname, '..', 'assets', 'chars');
const configPath = () => path.join(dirPath(), 'chars.json');
const MAX_BYTES = 15 * 1024 * 1024;
// Raster images only: an SVG served from this origin could carry script.
const KINDS = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.(png|jpg|webp)$/;

function read() {
  try {
    const c = JSON.parse(fs.readFileSync(configPath(), 'utf8'));
    return { enabled: c.enabled !== false, sheets: Array.isArray(c.sheets) ? c.sheets : [], workaholic: c.workaholic };
  } catch { return { enabled: true, sheets: [], workaholic: undefined }; }
}

function write(cfg) {
  fs.mkdirSync(dirPath(), { recursive: true });
  const out = { sheets: cfg.sheets };
  if (!cfg.enabled) out.enabled = false;
  if (Number.isInteger(cfg.workaholic)) out.workaholic = cfg.workaholic;
  fs.writeFileSync(configPath(), `${JSON.stringify(out, null, 2)}\n`);
}

// Checks the bytes, not just the declared type: a PNG starts with \x89PNG, a JPEG with FFD8, WebP with RIFF....WEBP.
function sniff(buf) {
  if (buf.length > 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

function saveImage(buf) {
  if (!buf.length || buf.length > MAX_BYTES) throw Object.assign(new Error('이미지는 15MB 이하여야 해요'), { status: 413 });
  const kind = sniff(buf);
  if (!kind) throw Object.assign(new Error('PNG, JPG, WebP 이미지만 올릴 수 있어요'), { status: 415 });
  fs.mkdirSync(dirPath(), { recursive: true });
  const name = `u-${crypto.randomBytes(6).toString('hex')}${KINDS[kind]}`;
  fs.writeFileSync(path.join(dirPath(), name), buf);
  return name;
}

function addSet({ dir, walk, rows, label }) {
  for (const f of [dir, walk]) {
    if (!SAFE_NAME.test(String(f || '')) || !fs.existsSync(path.join(dirPath(), f))) throw Object.assign(new Error('먼저 시트 이미지를 올려 주세요'), { status: 400 });
  }
  const n = Number(rows);
  if (!Number.isInteger(n) || n < 1 || n > 20) throw Object.assign(new Error('줄 수는 1~20 사이로 넣어 주세요'), { status: 400 });
  const cfg = read();
  cfg.sheets.push({ dir, walk, rows: n, ...(label ? { label: String(label).slice(0, 30) } : {}) });
  write(cfg);
  return cfg;
}

// Remove a set; its pictures go too unless another set still uses them.
function removeSet(index) {
  const cfg = read();
  const i = Number(index);
  // splice(NaN) would quietly remove the first set.
  const gone = Number.isInteger(i) && i >= 0 ? cfg.sheets.splice(i, 1)[0] : null;
  if (!gone) throw Object.assign(new Error('없는 캐릭터 세트예요'), { status: 404 });
  write(cfg);
  const used = new Set(cfg.sheets.flatMap((s) => [s.dir, s.walk]));
  for (const f of [gone.dir, gone.walk]) {
    if (!used.has(f) && SAFE_NAME.test(f)) fs.rmSync(path.join(dirPath(), f), { force: true });
  }
  return cfg;
}

function setEnabled(on) {
  const cfg = read();
  cfg.enabled = !!on;
  write(cfg);
  return cfg;
}

module.exports = { read, saveImage, addSet, removeSet, setEnabled, sniff, MAX_BYTES };
