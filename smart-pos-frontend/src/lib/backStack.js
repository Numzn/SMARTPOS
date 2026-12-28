/**
 * On a phone the back button (or swipe) should close the sheet in front, not
 * leave the screen. Each open sheet holds one browser history entry of its own.
 */
const MARK = 'smartposSheet';
const open = []; // back handlers, oldest first
let held = 0; // history entries held for them
let ownPops = 0; // pops this file caused itself
let queued = false;

export const isOnSheetEntry = () => Boolean(window.history.state?.[MARK]);

function sync() {
  queued = false;
  while (held < open.length) {
    window.history.pushState({ ...window.history.state, [MARK]: true }, '');
    held += 1;
  }
  if (held > open.length) {
    const extra = held - open.length;
    held = open.length;
    // After a navigation the top entry is the new screen: stepping back would undo it.
    if (isOnSheetEntry()) {
      ownPops += 1;
      window.history.go(-extra);
    }
  }
}

// Deferred, so a sheet closing as another opens reuses the entry instead of racing the browser.
function queueSync() {
  if (queued) return;
  queued = true;
  setTimeout(sync, 0);
}

function onPop() {
  if (ownPops > 0) {
    ownPops -= 1;
    return;
  }
  if (!held) return;
  held -= 1;
  open[open.length - 1]?.();
  // Takes the entry again if the sheet stayed open (a step back inside it, or a payment in progress).
  queueSync();
}

if (typeof window !== 'undefined') window.addEventListener('popstate', onPop);

/** Holds the back button for `onBack` until the returned release function is called. */
export function holdBack(onBack) {
  open.push(onBack);
  queueSync();
  return () => {
    const at = open.lastIndexOf(onBack);
    if (at >= 0) open.splice(at, 1);
    queueSync();
  };
}
