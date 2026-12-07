// Keeps a durable copy of tags / dates inside the bookmarks tree, so they
// survive removing the extension and travel with browser bookmark sync.
// Runs in the background worker; the encoding and merge rules are in core.js.

import { DATA_FOLDER_TITLE, encodeMirror, decodeMirror, mergeMeta, newWriteId, writeIdOf } from './core.js';
import { getTree, flattenTree, defaultRoot, META_PREFIX } from './store.js';

function findDataFolders(root) {
  const found = [];
  const walk = (node) => {
    for (const c of node.children || []) {
      if (c.url) continue;
      if (c.title === DATA_FOLDER_TITLE) found.push(c);
      else walk(c);
    }
  };
  walk(root);
  return found;
}

// Every write adds a full new copy before the old one is deleted, so there is
// a readable copy at all times, even if the browser closes halfway through.
// `mirrorPending` lists the writes involved: if we are interrupted, the next
// sync knows that partial copies with those ids are our own leftovers.
async function writeMirror(root, folders, entries, oldIds) {
  const writeId = newWriteId();
  const { mirrorPending = [] } = await chrome.storage.local.get('mirrorPending');
  await chrome.storage.local.set({ mirrorPending: [...new Set([...mirrorPending, ...oldIds, writeId])] });
  const folder = folders[0] ?? (await chrome.bookmarks.create({ parentId: defaultRoot(root.children).id, title: DATA_FOLDER_TITLE }));
  for (const c of encodeMirror(entries, writeId)) await chrome.bookmarks.create({ parentId: folder.id, ...c });
}

/** Delete the chunks of the given writes, then any extra data folders left empty. */
async function removeWrites(folders, ids) {
  for (const [i, folder] of folders.entries()) {
    const children = folder.children || [];
    const doomed = children.filter((c) => ids.has(writeIdOf(c.url)));
    for (const c of doomed) await chrome.bookmarks.remove(c.id);
    // Two devices may each have created the folder before syncing: fold into one.
    if (i > 0 && doomed.length === children.length) await chrome.bookmarks.remove(folder.id);
  }
}

async function doSync() {
  const [root, stored] = await Promise.all([getTree(), chrome.storage.local.get(null)]);
  const folders = findDataFolders(root);
  const urls = folders.flatMap((f) => (f.children || []).map((c) => c.url).filter(Boolean));
  const { entries, completeIds } = decodeMirror(urls);

  const local = new Map();
  const urlKeys = {}; // bookmark id → normalized URL, remembered until the next sync
  for (const b of flattenTree(root, stored).bookmarks) {
    urlKeys[b.id] = b.key;
    if (local.has(b.key)) continue;
    const m = stored[META_PREFIX + b.id] || {};
    local.set(b.key, { id: b.id, tags: m.tags || [], tagsAt: m.tagsAt || 0, lastUsed: m.lastUsed || null, savedAt: m.savedAt || null, datesAt: m.datesAt || 0 });
  }
  const removals = stored.mirrorRemovals || [];
  // A bookmark whose URL was edited (here, in the browser's own UI or on another
  // device) is now stored under its new URL, so drop the entry for the old one.
  const oldKeys = stored.mirrorUrlKeys || {};
  const renamed = Object.keys(urlKeys).filter((id) => oldKeys[id] && oldKeys[id] !== urlKeys[id]).map((id) => oldKeys[id]);
  const { localWrites, mirror, changed } = mergeMeta(local, entries, [...removals, ...renamed]);

  // Re-read right before writing and skip anything edited while we were merging.
  const keys = Object.keys(localWrites).map((id) => META_PREFIX + id);
  const fresh = keys.length ? await chrome.storage.local.get(keys) : {};
  const out = {};
  for (const [id, meta] of Object.entries(localWrites)) {
    const k = META_PREFIX + id;
    if (JSON.stringify(fresh[k]) !== JSON.stringify(stored[k])) continue;
    out[k] = { ...stored[k], ...meta };
  }
  if (Object.keys(out).length) await chrome.storage.local.set(out);

  // Copies we can't fully read may still be arriving through browser sync, so
  // they are left alone (and merged once complete) unless they are our own
  // leftovers. They never stop us from writing a good copy next to them.
  const obsolete = new Set((stored.mirrorPending || []).filter((id) => !completeIds.includes(id)));
  const wrote = changed || completeIds.length > 1;
  if (wrote) {
    await writeMirror(root, folders, mirror, completeIds);
    completeIds.forEach((id) => obsolete.add(id));
  }
  await removeWrites(folders, obsolete);
  if (wrote || stored.mirrorPending) await chrome.storage.local.remove(['mirrorPending']);
  if (JSON.stringify(oldKeys) !== JSON.stringify(urlKeys)) await chrome.storage.local.set({ mirrorUrlKeys: urlKeys });
  if (removals.length) {
    const { mirrorRemovals = [] } = await chrome.storage.local.get('mirrorRemovals');
    await chrome.storage.local.set({ mirrorRemovals: mirrorRemovals.filter((k) => !removals.includes(k)) });
  }
  return { restored: Object.keys(out).length, wrote };
}

let running = null;
let again = false;

/** Merge local metadata with the bookmarks-folder copy (both directions). Serialized. */
export function syncMirror() {
  if (running) {
    again = true;
    return running;
  }
  running = doSync()
    .catch((e) => console.error('Bookmark Manager: metadata sync failed', e))
    .finally(() => {
      running = null;
      if (again) {
        again = false;
        syncMirror();
      }
    });
  return running;
}
