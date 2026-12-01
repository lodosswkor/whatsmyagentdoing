// Settings → 캐릭터: uploading sheets and keeping chars.json in step.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wmad-chars-'));
process.env.WMAD_CHARS_DIR = dir;
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const chars = require('../src/chars');
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);

test('only real raster images are stored, under names we choose', () => {
  const name = chars.saveImage(PNG);
  assert.match(name, /^u-[0-9a-f]{12}\.png$/);
  assert.ok(fs.existsSync(path.join(dir, name)));
  assert.throws(() => chars.saveImage(Buffer.from('<svg onload="alert(1)"></svg>')), /PNG, JPG, WebP/);
  assert.throws(() => chars.saveImage(Buffer.from('#!/bin/sh\nrm -rf /')), /PNG, JPG, WebP/);
  assert.throws(() => chars.saveImage(Buffer.alloc(0)), /15MB/);
});

test('sets are added to chars.json and removed with their pictures', () => {
  const d = chars.saveImage(PNG), w = chars.saveImage(PNG);
  chars.addSet({ dir: d, walk: w, rows: 3, label: '치이카와' });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'chars.json'), 'utf8')), { sheets: [{ dir: d, walk: w, rows: 3, label: '치이카와' }] });
  assert.throws(() => chars.addSet({ dir: '../../package.json', walk: w, rows: 1 }), /시트 이미지/);
  assert.throws(() => chars.addSet({ dir: d, walk: w, rows: 0 }), /1~20/);
  assert.throws(() => chars.removeSet('abc'), /없는 캐릭터 세트/, 'a bad index never removes the first set');
  chars.setEnabled(false);
  assert.equal(chars.read().enabled, false);
  chars.setEnabled(true);
  chars.removeSet(0);
  assert.deepEqual(chars.read().sheets, []);
  assert.equal(fs.existsSync(path.join(dir, d)), false);
});
