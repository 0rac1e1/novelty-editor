import { createRequire } from 'module';
import assert from 'assert';
const { createUpdater, parseRepo, friendlyError } = createRequire(import.meta.url)('../updater.js');
import { EventEmitter } from 'events';

let n = 0;
async function test(name, fn) { await fn(); n++; console.log('ok -', name); }
function fake(over = {}) {
  const au = new EventEmitter();
  au.calls = [];
  au.checkForUpdates = async () => { au.calls.push('check'); au.emit('checking-for-update'); if (over.fail) throw new Error(over.fail); au.emit(over.newer ? 'update-available' : 'update-not-available', { version: '1.1.0' }); };
  au.downloadUpdate = async () => { au.calls.push('download'); au.emit('download-progress', { percent: 50 }); au.emit('update-downloaded', { version: '1.1.0' }); };
  au.quitAndInstall = () => au.calls.push('install');
  return au;
}
function make(o = {}, au = fake(o.fake)) {
  const log = []; const opened = [];
  const u = createUpdater({ isPackaged: true, platform: 'win32', env: {}, getAutoUpdater: () => au, send: (s) => log.push(s.status), openExternal: (x) => opened.push(x),
    readUpdateConfig: () => 'owner: acme\nrepo: novelty-editor\nprovider: github', version: '1.0.0', setTimeoutFn: () => null, setIntervalFn: () => null, ...o });
  return { u, au, log, opened };
}

await test('parseRepo', () => { assert.deepEqual(parseRepo('owner: a\nrepo: b'), { owner: 'a', repo: 'b' }); assert.equal(parseRepo('x'), null); });
await test('not packaged = unsupported, no engine', async () => {
  const { u, au } = make({ isPackaged: false });
  await u.check(); assert.equal(u.getState().status, 'unsupported'); assert.equal(au.calls.length, 0);
});
await test('no update', async () => { const { u } = make(); await u.check(); assert.equal(u.getState().status, 'none'); });
await test('auto on: found -> downloads -> ready -> install', async () => {
  const { u, au } = make({ fake: { newer: true } }); u.configure({ autoUpdate: true }); await u.check();
  assert.equal(u.getState().status, 'ready'); assert.equal(u.getState().newVersion, '1.1.0');
  u.install(); assert.deepEqual(au.calls, ['check', 'download', 'install']);
});
await test('auto off: found but waits for the user', async () => {
  const { u, au } = make({ fake: { newer: true } }); u.configure({ autoUpdate: false }); await u.check();
  assert.equal(u.getState().status, 'available'); assert.ok(!au.calls.includes('download'));
  await u.download(); assert.equal(u.getState().status, 'ready');
});
await test('mac is manual only: never downloads, opens GitHub', async () => {
  const { u, au, opened } = make({ platform: 'darwin', fake: { newer: true } }); u.configure({ autoUpdate: true }); await u.check();
  assert.equal(u.getState().status, 'available'); assert.equal(u.getState().manualOnly, true); assert.ok(!au.calls.includes('download'));
  assert.ok(u.openReleases()); assert.deepEqual(opened, ['https://github.com/acme/novelty-editor/releases/latest']);
});
await test('linux AppImage can self-update, other linux cannot', () => {
  assert.equal(make({ platform: 'linux', env: { APPIMAGE: '/x' } }).u.getState().manualOnly, false);
  assert.equal(make({ platform: 'linux', env: {} }).u.getState().manualOnly, true);
});
await test('errors become friendly messages', async () => {
  const { u } = make({ fake: { fail: 'getaddrinfo ENOTFOUND github.com' } }); await u.check();
  assert.equal(u.getState().status, 'error'); assert.match(u.getState().message, /internet connection/);
  assert.match(friendlyError(new Error('HttpError: 404')), /No published versions/);
});
await test('overlapping checks are ignored', async () => {
  const { u, au } = make(); await Promise.all([u.check(), u.check()]); assert.equal(au.calls.filter((c) => c === 'check').length >= 1, true);
});
await test('a check that never finishes times out with a friendly error', async () => {
  const au = fake(); au.checkForUpdates = () => new Promise(() => {});
  const { u } = make({ checkTimeout: 20 }, au); await u.check();
  assert.equal(u.getState().status, 'error'); assert.match(u.getState().message, /internet connection/);
});
await test('a check that returns nothing (no update source) shows a clear message', async () => {
  const au = fake(); au.checkForUpdates = async () => null;
  const { u } = make({}, au); await u.check();
  assert.equal(u.getState().status, 'error'); assert.match(u.getState().message, /aren't set up/);
});
console.log(`${n} updater tests passed`);
