import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createUpdater } = require('../services/updater');
const { createUpdatePrompter } = require('../services/updatePrompt');
const { release, parseLatestYml } = require('../scripts/release');

const fakeAutoUpdater = () => {
  const h = {};
  return {
    on: (e, fn) => (h[e] = fn),
    emit: (e, p) => h[e] && h[e](p),
    setFeedURL: vi.fn(),
    checkForUpdates: vi.fn(async () => {}),
    downloadUpdate: vi.fn(async () => {}),
    quitAndInstall: vi.fn(),
  };
};
const mk = (au) => createUpdater({ autoUpdater: au, feedUrl: 'https://u.example.com/feed/', isPackaged: true });

describe('automatic update checks', () => {
  it('checks after the first delay, then repeats on the interval, and can be stopped', async () => {
    const au = fakeAutoUpdater();
    const u = mk(au);
    const timers = [];
    const setTimer = vi.fn((fn, ms) => { const t = { fn, ms }; timers.push(t); return t; });
    const stop = u.startAutoCheck({ firstDelayMs: 111, intervalMs: 222, setTimer, clearTimer: vi.fn() });
    expect(timers[0].ms).toBe(111);
    await timers[0].fn();
    expect(au.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(timers[1].ms).toBe(222);
    stop();
    await timers[1].fn();
    expect(au.checkForUpdates).toHaveBeenCalledTimes(1);
  });

  it('does nothing when updates are disabled', () => {
    const au = fakeAutoUpdater();
    const u = createUpdater({ autoUpdater: au, feedUrl: '', isPackaged: true });
    const setTimer = vi.fn();
    u.startAutoCheck({ setTimer });
    expect(setTimer).not.toHaveBeenCalled();
  });

  it('does not re-check while an update is downloading or waiting to install', async () => {
    const au = fakeAutoUpdater();
    const u = mk(au);
    au.emit('update-available', { version: '1.2.0' });
    await u.download();
    au.emit('update-downloaded', { version: '1.2.0' });
    const timers = [];
    u.startAutoCheck({ setTimer: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; }, clearTimer() {} });
    await timers[0].fn();
    expect(au.checkForUpdates).not.toHaveBeenCalled();
  });

  it('a failed background check is recorded but never throws', async () => {
    const au = fakeAutoUpdater();
    au.checkForUpdates = async () => { throw new Error('offline'); };
    const u = mk(au);
    const timers = [];
    u.startAutoCheck({ setTimer: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; }, clearTimer() {} });
    await expect(timers[0].fn()).resolves.toBeUndefined();
    expect(u.getStatus().state).toBe('error');
    expect(timers).toHaveLength(2); // keeps trying on the next interval
  });

  it('install-on-quit is only allowed once an update is downloaded', () => {
    const au = fakeAutoUpdater();
    const u = mk(au);
    expect(u.installOnQuit().ok).toBe(false);
    expect(au.autoInstallOnAppQuit).toBe(false);
    au.emit('update-available', { version: '1.2.0' });
    au.emit('update-downloaded', { version: '1.2.0' });
    expect(u.installOnQuit()).toEqual({ ok: true });
    expect(au.autoInstallOnAppQuit).toBe(true);
  });
});

describe('update prompts', () => {
  const setup = (responses) => {
    const queue = [...responses];
    const dialog = { showMessageBox: vi.fn(async () => ({ response: queue.shift() })) };
    const updater = { download: vi.fn(async () => ({ ok: true })), install: vi.fn(), installOnQuit: vi.fn() };
    return { dialog, updater, p: createUpdatePrompter({ dialog, updater }) };
  };

  it('downloads only after the user agrees', async () => {
    const { p, updater } = setup([0]);
    await p.handle({ state: 'available', version: '1.2.0' });
    expect(updater.download).toHaveBeenCalled();
    const s2 = setup([1]);
    await s2.p.handle({ state: 'available', version: '1.2.0' });
    expect(s2.updater.download).not.toHaveBeenCalled();
  });

  it('asks only once per version and stage', async () => {
    const { p, dialog } = setup([1, 1]);
    await p.handle({ state: 'available', version: '1.2.0' });
    await p.handle({ state: 'available', version: '1.2.0' });
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(1);
    await p.handle({ state: 'available', version: '1.3.0' });
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(2);
  });

  it('restart-now installs; the other choice defers to the next close', async () => {
    const a = setup([0]);
    await a.p.handle({ state: 'downloaded', version: '1.2.0' });
    expect(a.updater.install).toHaveBeenCalled();
    expect(a.updater.installOnQuit).not.toHaveBeenCalled();
    const b = setup([1]);
    await b.p.handle({ state: 'downloaded', version: '1.2.0' });
    expect(b.updater.install).not.toHaveBeenCalled();
    expect(b.updater.installOnQuit).toHaveBeenCalled();
  });

  it('ignores every other state (checking, error, downloading, idle)', async () => {
    const { p, dialog } = setup([]);
    for (const state of ['checking', 'error', 'downloading', 'idle', 'disabled']) await p.handle({ state });
    await p.handle(null);
    expect(dialog.showMessageBox).not.toHaveBeenCalled();
  });

  it('forget() lets a person who asks be offered a known update again, e.g. after "Later"', async () => {
    const { p, dialog, updater } = setup([1, 0]);
    await p.handle({ state: 'available', version: '1.2.0' }); // chose Later
    await p.handle({ state: 'available', version: '1.2.0' }); // periodic check: stays quiet
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(1);
    p.forget(); // Help > Check for updates
    await p.handle({ state: 'available', version: '1.2.0' });
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(2);
    expect(updater.download).toHaveBeenCalled();
  });

  it('forget() also lets the install prompt come back after "Install when I close the app"', async () => {
    const { p, dialog, updater } = setup([1, 0]);
    await p.handle({ state: 'downloaded', version: '1.2.0' });
    p.forget();
    await p.handle({ state: 'downloaded', version: '1.2.0' });
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(2);
    expect(updater.install).toHaveBeenCalled();
  });

  it('never stacks a second dialog on top of one that is still open', async () => {
    let answer;
    const dialog = { showMessageBox: vi.fn(() => new Promise((resolve) => { answer = resolve; })) };
    const updater = { download: vi.fn(async () => ({ ok: true })), install: vi.fn(), installOnQuit: vi.fn() };
    const p = createUpdatePrompter({ dialog, updater });
    const first = p.handle({ state: 'available', version: '1.2.0' });
    p.forget();
    await p.handle({ state: 'available', version: '1.2.0' }); // asked again while the first is open
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(1);
    answer({ response: 1 });
    await first;
    // once it is closed, a person who asks is answered again
    p.forget();
    const second = p.handle({ state: 'available', version: '1.2.0' });
    answer({ response: 1 });
    await second;
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(2);
  });
});

describe('release script', () => {
  let tmp, src, dest;
  const yml = (version, sha512, file = 'NUMZ-POS-Setup.exe') =>
    `version: ${version}\nfiles:\n  - url: ${file}\n    sha512: ${sha512}\n    size: 4\npath: ${file}\nsha512: ${sha512}\nreleaseDate: '2026-11-21T00:00:00.000Z'\n`;
  const sha512 = (buf) => crypto.createHash('sha512').update(buf).digest('base64');

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rel-'));
    src = path.join(tmp, 'release');
    dest = path.join(tmp, 'downloads');
    fs.mkdirSync(src);
    fs.mkdirSync(dest);
    fs.writeFileSync(path.join(dest, 'download.html'), '<p class="sub">Desktop app, version 1.0.0 &middot; x &middot; 108M</p>SHA-256: <code>' + 'a'.repeat(64) + '</code>');
  });
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const build = (version, body = Buffer.from('exe!'), y) => {
    fs.writeFileSync(path.join(src, 'NUMZ-POS-Setup.exe'), body);
    fs.writeFileSync(path.join(src, 'NUMZ-POS-Setup.exe.blockmap'), 'map');
    fs.writeFileSync(path.join(src, 'latest.yml'), y ?? yml(version, sha512(body)));
  };

  it('parses the manifest fields it relies on', () => {
    expect(parseLatestYml(yml('1.2.0', 'abc='))).toEqual({ version: '1.2.0', sha512: 'abc=', file: 'NUMZ-POS-Setup.exe' });
  });

  it('publishes a consistent build and updates the download page and checksum', () => {
    build('1.1.0');
    const r = release({ src, dest, pkgVersion: '1.1.0' });
    expect(fs.readFileSync(path.join(dest, 'NUMZ-POS-Setup.exe'), 'utf8')).toBe('exe!');
    expect(fs.existsSync(path.join(dest, 'latest.yml'))).toBe(true);
    expect(fs.readFileSync(path.join(dest, 'SHA256SUMS.txt'), 'utf8')).toBe(`${r.sha256}  NUMZ-POS-Setup.exe\n`);
    const page = fs.readFileSync(path.join(dest, 'download.html'), 'utf8');
    expect(page).toContain('version 1.1.0');
    expect(page).toContain(r.sha256);
  });

  it('refuses a manifest whose hash does not match the installer, and copies nothing', () => {
    build('1.1.0', Buffer.from('exe!'), yml('1.1.0', 'WRONGHASH='));
    expect(() => release({ src, dest, pkgVersion: '1.1.0' })).toThrow(/sha512/);
    expect(fs.readdirSync(dest)).toEqual(['download.html']);
  });

  it('refuses a stale build whose version differs from package.json', () => {
    build('1.0.0');
    expect(() => release({ src, dest, pkgVersion: '1.1.0' })).toThrow(/1\.0\.0.*1\.1\.0/);
  });

  it('refuses when the build output is incomplete', () => {
    fs.writeFileSync(path.join(src, 'NUMZ-POS-Setup.exe'), 'x');
    expect(() => release({ src, dest, pkgVersion: '1.1.0' })).toThrow(/Missing build output/);
  });
  describe('keeping the previous release, and copying atomically', () => {
    const archiveDir = () => path.join(tmp, 'downloads-archive');
    const publishOld = (version, body = 'old!') => {
      fs.writeFileSync(path.join(dest, 'NUMZ-POS-Setup.exe'), body);
      fs.writeFileSync(path.join(dest, 'NUMZ-POS-Setup.exe.blockmap'), 'oldmap');
      fs.writeFileSync(path.join(dest, 'latest.yml'), yml(version, sha512(Buffer.from(body))));
      fs.writeFileSync(path.join(dest, 'SHA256SUMS.txt'), 'oldsum  NUMZ-POS-Setup.exe\n');
    };

    it('copies the release being replaced into an archive outside the served folder, then publishes', () => {
      publishOld('1.0.5');
      build('1.1.0');
      const r = release({ src, dest, pkgVersion: '1.1.0' });
      expect(r.archived).toBeTruthy();
      expect(path.dirname(r.archived)).toBe(archiveDir());
      expect(path.basename(r.archived)).toMatch(/^1\.0\.5-\d{12}$/);
      expect(fs.readFileSync(path.join(r.archived, 'NUMZ-POS-Setup.exe'), 'utf8')).toBe('old!');
      expect(fs.readFileSync(path.join(r.archived, 'latest.yml'), 'utf8')).toContain('version: 1.0.5');
      expect(fs.existsSync(path.join(r.archived, 'NUMZ-POS-Setup.exe.blockmap'))).toBe(true);
      expect(fs.existsSync(path.join(r.archived, 'SHA256SUMS.txt'))).toBe(true);
      expect(fs.existsSync(path.join(r.archived, 'download.html'))).toBe(true);
      // the served folder now holds the new release and no archive
      expect(fs.readFileSync(path.join(dest, 'NUMZ-POS-Setup.exe'), 'utf8')).toBe('exe!');
      expect(fs.readdirSync(dest).some((n) => n.includes('archive'))).toBe(false);
    });

    it('keeps nothing on a first release, or when the same installer is published again', () => {
      build('1.1.0');
      expect(release({ src, dest, pkgVersion: '1.1.0' }).archived).toBeNull();
      expect(release({ src, dest, pkgVersion: '1.1.0' }).archived).toBeNull();
      expect(fs.existsSync(archiveDir())).toBe(false);
    });

    it('gives each archive its own folder, even within the same minute', () => {
      publishOld('1.0.5');
      build('1.1.0');
      const a = release({ src, dest, pkgVersion: '1.1.0' }).archived;
      build('1.1.1', Buffer.from('exe-two'));
      const b = release({ src, dest, pkgVersion: '1.1.1' }).archived;
      expect(a).not.toBe(b);
      expect(fs.readFileSync(path.join(b, 'NUMZ-POS-Setup.exe'), 'utf8')).toBe('exe!');
    });

    it('cannot be tricked into writing outside the archive by a hostile version string', () => {
      publishOld('../../evil');
      build('1.1.0');
      const { archived } = release({ src, dest, pkgVersion: '1.1.0' });
      expect(path.dirname(archived)).toBe(archiveDir());
      expect(path.basename(archived)).not.toContain('/');
    });

    it('publishes nothing if the archive cannot be written', () => {
      publishOld('1.0.5');
      build('1.1.0');
      const blocked = path.join(tmp, 'not-a-folder');
      fs.writeFileSync(blocked, 'a file where the archive folder should be');
      expect(() => release({ src, dest, pkgVersion: '1.1.0', archive: blocked })).toThrow();
      expect(fs.readFileSync(path.join(dest, 'NUMZ-POS-Setup.exe'), 'utf8')).toBe('old!');
      expect(fs.readFileSync(path.join(dest, 'latest.yml'), 'utf8')).toContain('version: 1.0.5');
    });

    it('leaves no half-written or temporary files behind', () => {
      publishOld('1.0.5');
      build('1.1.0');
      release({ src, dest, pkgVersion: '1.1.0' });
      expect(fs.readdirSync(dest).filter((n) => n.includes('.part-'))).toEqual([]);
      expect(fs.readdirSync(dest).sort()).toEqual(
        ['NUMZ-POS-Setup.exe', 'NUMZ-POS-Setup.exe.blockmap', 'SHA256SUMS.txt', 'download.html', 'latest.yml'].sort()
      );
    });
  });
});
