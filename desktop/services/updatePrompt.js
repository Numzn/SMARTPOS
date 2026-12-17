'use strict';

/**
 * Native prompts for the update flow. Pure with respect to Electron: the dialog,
 * window and updater are injected, so it is unit-tested without Electron.
 *
 * Rules:
 *  - ask once per version per stage, never repeatedly on every periodic check;
 *    forget() lets a person who asks (Help > Check for updates) be answered again,
 *    for example after choosing "Later";
 *  - never stack a second dialog on top of one that is still open;
 *  - nothing is downloaded until the user says yes;
 *  - nothing is installed until the user chooses restart-now, or chooses
 *    "install when I close the app" (so an open sale is never interrupted);
 *  - errors from background checks stay silent (shown only on Devices/menu).
 */
function createUpdatePrompter({ dialog, updater, getWindow = () => null, log = { warn() {} } }) {
  const asked = new Set();
  let open = false;

  const box = async (options) => {
    open = true; // set before the first await so a concurrent call sees it
    try {
      const win = getWindow();
      const result = win && !win.isDestroyed() ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
      return result.response;
    } finally {
      open = false;
    }
  };

  async function onAvailable(version) {
    const key = `available:${version}`;
    if (open || asked.has(key)) return;
    asked.add(key);
    const choice = await box({
      type: 'info',
      title: 'Update available',
      message: `NUMZ POS ${version} is available`,
      detail: 'Download it now? You can keep working while it downloads. It will not install until you choose.',
      buttons: ['Download now', 'Later'],
      defaultId: 0,
      cancelId: 1,
    });
    if (choice === 0) {
      const r = await updater.download();
      if (!r.ok) log.warn(`Update download failed: ${r.error}`);
    }
  }

  async function onDownloaded(version) {
    const key = `downloaded:${version}`;
    if (open || asked.has(key)) return;
    asked.add(key);
    const choice = await box({
      type: 'question',
      title: 'Update ready',
      message: `NUMZ POS ${version} is ready to install`,
      detail: 'Finish any sale in progress first. Restarting closes the app for a moment and reopens it updated.',
      buttons: ['Restart and install now', 'Install when I close the app'],
      defaultId: 1,
      cancelId: 1,
    });
    if (choice === 0) updater.install();
    else updater.installOnQuit();
  }

  return {
    /** A person asked for an update check: the next answer may ask about a known update again. */
    forget() {
      asked.clear();
    },
    handle(status) {
      if (!status) return Promise.resolve();
      if (status.state === 'available') return onAvailable(status.version);
      if (status.state === 'downloaded') return onDownloaded(status.version);
      return Promise.resolve();
    },
  };
}

module.exports = { createUpdatePrompter };
