// Novelty Editor - update logic (no Electron imports, so it can be unit-tested).
// main.js hands in the real electron-updater; tests hand in a fake one.
const CHECK_DELAY = 4000; // first check shortly after launch
const CHECK_EVERY = 6 * 60 * 60 * 1000; // then every 6 hours

function parseRepo(yml) {
  // app-update.yml written by electron-builder: "owner: x\nrepo: y"
  const o = /^owner:\s*(\S+)/m.exec(yml || '');
  const r = /^repo:\s*(\S+)/m.exec(yml || '');
  return o && r ? { owner: o[1], repo: r[1] } : null;
}

function friendlyError(err) {
  const m = String((err && err.message) || err || '');
  if (/ENOTFOUND|ENETUNREACH|ECONNREFUSED|ETIMEDOUT|ECONNRESET|net::|EAI_AGAIN|getaddrinfo/i.test(m))
    return "Couldn't reach the update server. Check your internet connection and try again.";
  if (/404|Not Found|latest.*yml|Cannot find/i.test(m)) return 'No published versions were found yet.';
  if (/403|rate limit/i.test(m)) return 'GitHub is busy right now. Please try again in a little while.';
  return "Couldn't check for updates right now. Please try again later.";
}

function createUpdater(deps) {
  const {
    isPackaged,
    platform,
    env = {},
    getAutoUpdater,
    send = () => {},
    openExternal = () => {},
    readUpdateConfig = () => null,
    version = '0.0.0',
    setTimeoutFn = setTimeout,
    setIntervalFn = setInterval,
    checkTimeout = 30000,
  } = deps;

  // Windows installers and Linux AppImages can update themselves. Mac needs a signed app,
  // and other Linux packages have no self-update, so those get a "download from GitHub" button.
  const supported = !!isPackaged;
  const manualOnly = platform === 'darwin' || (platform === 'linux' && !env.APPIMAGE);
  let auto = true;
  let au = null;
  let timers = false;
  let state = { status: supported ? 'idle' : 'unsupported', version, manualOnly, auto, newVersion: null, percent: 0, message: '' };

  function set(patch) {
    state = { ...state, ...patch, version, manualOnly, auto };
    send(state);
    return state;
  }
  function releasesUrl() {
    const r = parseRepo(readUpdateConfig());
    return r ? `https://github.com/${r.owner}/${r.repo}/releases/latest` : null;
  }
  function engine() {
    if (au) return au;
    au = getAutoUpdater();
    au.autoDownload = false;
    au.autoInstallOnAppQuit = true;
    au.on('checking-for-update', () => set({ status: 'checking', message: '' }));
    au.on('update-available', (info) => {
      set({ status: 'available', newVersion: info && info.version, message: '' });
      if (auto && !manualOnly) download();
    });
    au.on('update-not-available', () => set({ status: 'none', message: '' }));
    au.on('download-progress', (p) => set({ status: 'downloading', percent: Math.round((p && p.percent) || 0) }));
    au.on('update-downloaded', (info) => set({ status: 'ready', newVersion: (info && info.version) || state.newVersion, percent: 100 }));
    au.on('error', (err) => set({ status: 'error', message: friendlyError(err) }));
    return au;
  }
  function download() {
    if (!supported || manualOnly) return;
    return Promise.resolve(engine().downloadUpdate()).catch((e) => set({ status: 'error', message: friendlyError(e) }));
  }
  async function check() {
    if (!supported) return set({ status: 'unsupported' });
    if (['checking', 'downloading', 'ready'].includes(state.status)) return state;
    set({ status: 'checking', message: '' });
    let timer;
    const timeout = new Promise((_, rej) => {
      timer = setTimeout(() => rej(new Error('ETIMEDOUT checking for updates')), checkTimeout);
    });
    try {
      await Promise.race([engine().checkForUpdates(), timeout]);
      // The check finished but no event arrived: this build has no update source configured.
      if (state.status === 'checking') set({ status: 'error', message: "Updates aren't set up for this copy of the app." });
    } catch (e) {
      if (state.status !== 'error') set({ status: 'error', message: friendlyError(e) });
    } finally {
      clearTimeout(timer);
    }
    return state;
  }
  function startTimers() {
    if (timers || !supported) return;
    timers = true;
    const t1 = setTimeoutFn(() => auto && check(), CHECK_DELAY);
    const t2 = setIntervalFn(() => auto && check(), CHECK_EVERY);
    [t1, t2].forEach((t) => t && t.unref && t.unref());
  }
  return {
    getState: () => state,
    configure(opts) {
      auto = !!(opts && opts.autoUpdate);
      set({});
      if (auto) startTimers();
      return state;
    },
    check,
    download,
    install() {
      if (state.status === 'ready') engine().quitAndInstall(false, true);
    },
    openReleases() {
      const url = releasesUrl();
      if (url) openExternal(url);
      return !!url;
    },
  };
}

module.exports = { createUpdater, parseRepo, friendlyError };
