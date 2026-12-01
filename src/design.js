'use strict';

// Design sets: one choice that sets how the office looks.
//   · 2D sets: the pastel 2D office with a group of character sheets
//     (grouped by the name given when uploading, Settings → 캐릭터), or the
//     built-in example characters.
//   · 3D sets: the 3D office in a scene (Office built in; Café, Pirate Cove …
//     downloaded as scene packs).
// The choice lives in ~/.whatsmyagentdoing/design.json and is handed to the
// page when it loads, so every viewer of this computer (a phone included)
// sees the same set. No choice (e.g. a hub computer): 2D with every
// registered character, as before.

const fs = require('fs');
const os = require('os');
const path = require('path');
const chars = require('./chars');
const scenes = require('./scenes');

const file = () => path.join(os.homedir(), '.whatsmyagentdoing', 'design.json');
const MY_CHARS = '내 캐릭터';

function chosen() {
  try { return String(JSON.parse(fs.readFileSync(file(), 'utf8')).set || ''); } catch { return ''; }
}

function name(n) { return typeof n === 'string' ? n : (n && (n.ko || n.en)) || ''; }

// Every set you can pick right now, plus 3D scenes you could add.
function list() {
  const c = chars.read();
  const groups = [];
  for (const s of c.sheets) {
    const label = s.label || MY_CHARS;
    const g = groups.find((x) => x.label === label);
    if (g) { g.count += s.rows; } else groups.push({ label, count: s.rows, preview: s.dir });
  }
  const cat = scenes.catalog();
  const have = scenes.installed();
  const icon = (id) => (cat.find((x) => x.id === id) || {}).icon || '🗺️';
  // Illustrated scene icons (assets/scene-icons/<id>.png) when there is one.
  const art = (id) => (fs.existsSync(path.join(__dirname, '..', 'assets', 'scene-icons', `${id}.png`)) ? `/assets/scene-icons/${id}.png` : undefined);
  const newer = (s) => { const c = cat.find((x) => x.id === s.id); return !!c && Number(c.version) > Number(s.version || 0); };
  const sets = [
    ...groups.map((g) => ({ id: `2d:${g.label}`, mode: '2d', name: g.label, count: g.count, icon: '🧸', note: `2D · 캐릭터 ${g.count}명`, preview: `/assets/chars/${encodeURIComponent(g.preview)}` })),
    { id: '2d:default', mode: '2d', name: '기본 오피스', icon: '🐣', note: '2D · 기본 캐릭터' },
    { id: '3d:office', mode: '3d', name: 'Office 3D', icon: '🏢', note: '3D · 기본 사무실', preview: art('office') },
    ...have.map((s) => ({ id: `3d:${s.id}`, mode: '3d', name: name(s.name) || s.id, names: typeof s.name === 'object' ? s.name : undefined, icon: s.icon || icon(s.id), note: '3D 테마', preview: art(s.id), update: newer(s) ? s.id : undefined })),
  ];
  const addable = cat.filter((s) => !have.some((h) => h.id === s.id))
    .map((s) => ({ scene: s.id, name: name(s.name), names: typeof s.name === 'object' ? s.name : undefined, icon: s.icon || '🗺️', size: s.size, preview: art(s.id) }));
  return { current: current(sets).id, sets, addable };
}

// The set in use: the saved choice if it still exists, else the default.
function current(sets) {
  const id = chosen();
  return sets.find((s) => s.id === id) || sets.find((s) => s.mode === '2d' && s.id !== '2d:default') || sets.find((s) => s.id === '2d:default');
}

// What the page needs at load time.
function forPage() {
  const all = list();
  const s = all.sets.find((x) => x.id === all.current) || {};
  if (s.mode === '3d') return { mode: '3d', scene: s.id.slice(3) };
  if (s.id === '2d:default') return { mode: '2d', chars: null };
  // No explicit choice: every registered character, as before.
  return { mode: '2d', chars: chosen() ? s.name : '*' };
}

function select(id) {
  const all = list();
  if (!all.sets.some((s) => s.id === id)) throw Object.assign(new Error('없는 디자인 세트예요'), { status: 404 });
  fs.mkdirSync(path.dirname(file()), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file(), JSON.stringify({ set: id }));
  return list();
}

module.exports = { list, forPage, select, MY_CHARS };
