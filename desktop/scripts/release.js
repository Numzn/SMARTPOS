'use strict';

/**
 * Publishes a finished build (desktop/release/) into the downloads folder that
 * the web server serves at /downloads/, which is also the auto-update feed.
 *
 *   node scripts/release.js [--dest ../downloads] [--src release] [--archive ../downloads-archive]
 *
 * Safety checks before anything is copied:
 *   - latest.yml, the installer and its .blockmap all exist;
 *   - latest.yml's version equals package.json's version;
 *   - latest.yml's sha512 equals the installer's real SHA-512 (so a stale or
 *     mismatched manifest can never be published and make clients reject it).
 * Copy order is installer, blockmap, then latest.yml LAST: running apps poll
 * latest.yml, so it must never point at a file that is not there yet.
 *
 * Every file is written to a temporary name and then renamed into place, so
 * someone downloading while a release runs gets the whole old file or the whole
 * new one, never half of each.
 *
 * Before anything in the served folder is replaced, the release being replaced
 * (installer, blockmap, manifest, checksum, page) is copied to
 * <archive>/<oldVersion>-<timestamp>/. The archive is outside the served folder.
 * If it cannot be written, nothing is published. A rollback is only for NEW
 * downloads: apps that already updated never downgrade (allowDowngrade is off).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const EXE = 'NUMZ-POS-Setup.exe';

function hashFile(file, algo, enc) {
  const h = crypto.createHash(algo);
  h.update(fs.readFileSync(file));
  return h.digest(enc);
}

// A name taken from a file must never be able to leave the archive folder.
const safeName = (value) => String(value || 'unknown').replace(/[^\w.-]/g, '_').slice(0, 40);

function atomicCopy(from, to) {
  const tmp = `${to}.part-${process.pid}`;
  try {
    fs.copyFileSync(from, tmp);
    fs.renameSync(tmp, to);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

function atomicWrite(to, data) {
  const tmp = `${to}.part-${process.pid}`;
  try {
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, to);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

/**
 * Copies the release now in the served folder to a new archive folder. Returns the
 * folder, or null when there is nothing to keep (no previous installer, or the very
 * same installer is being published again).
 */
function archivePrevious(dest, archiveRoot, newSha256) {
  const oldExe = path.join(dest, EXE);
  if (!fs.existsSync(oldExe)) return null;
  if (hashFile(oldExe, 'sha256', 'hex') === newSha256) return null;

  let oldVersion;
  const oldYml = path.join(dest, 'latest.yml');
  const oldPage = path.join(dest, 'download.html');
  if (fs.existsSync(oldYml)) oldVersion = parseLatestYml(fs.readFileSync(oldYml, 'utf8')).version;
  if (!oldVersion && fs.existsSync(oldPage)) oldVersion = (fs.readFileSync(oldPage, 'utf8').match(/Desktop app, version ([\d.]+)/) || [])[1];

  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
  const base = path.join(archiveRoot, `${safeName(oldVersion)}-${stamp}`);
  let dir = base;
  for (let n = 2; fs.existsSync(dir); n += 1) dir = `${base}-${n}`;
  fs.mkdirSync(dir, { recursive: true });
  for (const name of [EXE, `${EXE}.blockmap`, 'latest.yml', 'SHA256SUMS.txt', 'download.html']) {
    const from = path.join(dest, name);
    if (fs.existsSync(from)) fs.copyFileSync(from, path.join(dir, name));
  }
  return dir;
}

function parseLatestYml(text) {
  const version = (text.match(/^version:\s*(\S+)/m) || [])[1];
  const sha512 = (text.match(/^sha512:\s*(\S+)/m) || [])[1];
  const file = (text.match(/^\s*-?\s*url:\s*(\S+)/m) || [])[1];
  return { version, sha512, file };
}

function humanSize(bytes) {
  return `${Math.round(bytes / 1024 / 1024)}M`;
}

function release({ src, dest, pkgVersion, archive }) {
  const exe = path.join(src, EXE);
  const map = `${exe}.blockmap`;
  const yml = path.join(src, 'latest.yml');
  for (const f of [exe, map, yml]) {
    if (!fs.existsSync(f)) throw new Error(`Missing build output: ${f}. Run "npm run dist" first.`);
  }
  const meta = parseLatestYml(fs.readFileSync(yml, 'utf8'));
  if (meta.version !== pkgVersion) {
    throw new Error(`latest.yml is version ${meta.version} but package.json is ${pkgVersion}. Rebuild.`);
  }
  if (meta.file !== EXE) throw new Error(`latest.yml points at "${meta.file}", expected "${EXE}".`);
  if (meta.sha512 !== hashFile(exe, 'sha512', 'base64')) {
    throw new Error('latest.yml sha512 does not match the installer. Rebuild; do not publish.');
  }

  fs.mkdirSync(dest, { recursive: true });
  const sha256 = hashFile(exe, 'sha256', 'hex');
  const size = fs.statSync(exe).size;

  // Keep what is being replaced. If this fails, nothing has been touched yet.
  const archiveRoot = archive || path.join(path.dirname(dest), `${path.basename(dest)}-archive`);
  const archived = archivePrevious(dest, archiveRoot, sha256);

  atomicCopy(exe, path.join(dest, EXE));
  atomicCopy(map, path.join(dest, `${EXE}.blockmap`));
  atomicWrite(path.join(dest, 'SHA256SUMS.txt'), `${sha256}  ${EXE}\n`);

  const page = path.join(dest, 'download.html');
  if (fs.existsSync(page)) {
    let html = fs.readFileSync(page, 'utf8');
    html = html
      .replace(/Desktop app, version [\d.]+/, `Desktop app, version ${pkgVersion}`)
      .replace(/(\d+M)(?=<\/p>)/, humanSize(size))
      .replace(/(SHA-256: <code>)[0-9a-f]{64}(<\/code>)/, `$1${sha256}$2`);
    atomicWrite(page, html);
  }

  atomicCopy(yml, path.join(dest, 'latest.yml')); // last: this is what clients poll
  return { version: pkgVersion, sha256, size, archived };
}

module.exports = { release, parseLatestYml, humanSize };

if (require.main === module) {
  const arg = (name, fallback) => {
    const i = process.argv.indexOf(name);
    return i > -1 ? process.argv[i + 1] : fallback;
  };
  const root = path.resolve(__dirname, '..');
  try {
    const r = release({
      src: path.resolve(root, arg('--src', 'release')),
      dest: path.resolve(root, arg('--dest', '../downloads')),
      archive: path.resolve(root, arg('--archive', '../downloads-archive')),
      pkgVersion: require('../package.json').version,
    });
    console.log(`Published NUMZ POS ${r.version} (${r.size} bytes, sha256 ${r.sha256}).`);
    console.log(r.archived ? `Previous release kept in ${r.archived}` : 'No previous release to keep.');
    console.log('Running apps will offer this update within about 4 hours, or at once via Help > Check for updates.');
  } catch (e) {
    console.error(`Release refused: ${e.message}`);
    process.exit(1);
  }
}
