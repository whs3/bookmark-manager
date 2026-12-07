// Duplicate blocking in the background worker, driven through its real event listener.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fakeChrome } from './fake-chrome.js';

const URL_A = 'https://a.test/page';
const listeners = {};
const event = (name) => ({ addListener: (fn) => (listeners[name] = fn) });
let tabs = [];
let notes = [];

function install() {
  const c = fakeChrome();
  for (const e of ['onCreated', 'onRemoved', 'onChanged', 'onMoved', 'onImportBegan', 'onImportEnded']) c.bookmarks[e] = event(e);
  c.storage.onChanged = event('storageChanged');
  c.tabs = { onUpdated: event('tabUpdated'), query: async () => tabs };
  c.commands = { onCommand: event('command') };
  c.runtime = { onInstalled: event('installed'), onStartup: event('startup'), getURL: (p) => p };
  c.alarms = { onAlarm: event('alarm'), create() {} };
  c.notifications = { create: (n) => notes.push(n) };
  globalThis.chrome = c;
}
install();
await import('../extension/background.js');

beforeEach(async () => {
  install();
  tabs = [];
  notes = [];
  listeners.onChanged(); // drop the worker's cached index of the previous test's bookmarks
  await chrome.bookmarks.create({ parentId: '1', title: 'Original', url: URL_A });
});

/** A second bookmark for the page appears; returns how many are left afterwards. */
async function duplicateAppears({ age = 0, url = URL_A } = {}) {
  const node = await chrome.bookmarks.create({ parentId: '2', title: 'Copy', url });
  await listeners.onCreated(node.id, { ...node, dateAdded: Date.now() - age });
  const root = (await chrome.bookmarks.getTree())[0];
  return root.children.flatMap((f) => f.children).length;
}

test('starring an open page that is already bookmarked is blocked', async () => {
  tabs = [{ url: 'https://other.test/' }, { url: URL_A }];
  assert.equal(await duplicateAppears(), 1);
  assert.equal(notes.length, 1);
});

test('URL variants are still blocked', async () => {
  const url = 'http://www.a.test/page/?utm_source=x';
  tabs = [{ url }];
  assert.equal(await duplicateAppears({ url }), 1);
});

test('an older bookmark arriving through sync is kept, even if its page is open', async () => {
  tabs = [{ url: URL_A }];
  assert.equal(await duplicateAppears({ age: 3600e3 }), 2);
  assert.equal(notes.length, 0);
});

test('a bookmark just made on another device is kept', async () => {
  tabs = [{ url: 'https://other.test/' }, {}];
  assert.equal(await duplicateAppears({ age: 2000 }), 2);
  assert.equal(notes.length, 0);
});

test('duplicates are kept when blocking is off', async () => {
  tabs = [{ url: URL_A }];
  await chrome.storage.local.set({ settings: { blockDuplicates: false } });
  assert.equal(await duplicateAppears(), 2);
});
