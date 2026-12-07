// The durable copy of tags/dates kept in the bookmarks tree (lib/mirror.js).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fakeChrome } from './fake-chrome.js';
import { encodeMirror, decodeMirror, mergeMeta, DATA_FOLDER_TITLE } from '../extension/lib/core.js';

let store;
let syncMirror;
beforeEach(async () => {
  globalThis.chrome = fakeChrome();
  store = await import('../extension/lib/store.js');
  ({ syncMirror } = await import('../extension/lib/mirror.js'));
});

const tagsOf = async (url) => (await store.loadAll()).bookmarks.find((b) => b.url === url)?.tags;
const reinstall = () => chrome._setLocal({});

test('encode/decode round trip, including unicode and multiple chunks', () => {
  const entries = {};
  for (let i = 0; i < 3000; i++) entries[`//site${i}.test/päge`] = { g: ['日本', 'work'], ga: i + 1, u: 5 };
  const chunks = encodeMirror(entries, 'w1');
  assert.ok(chunks.length > 1);
  const { entries: back, complete } = decodeMirror(chunks.map((c) => c.url));
  assert.ok(complete);
  assert.deepEqual(back, entries);
  assert.equal(decodeMirror(chunks.slice(1).map((c) => c.url)).complete, false, 'missing chunk detected');
});

test('mergeMeta: newest tag edit wins, last used takes the latest, cleared tags propagate', () => {
  const local = new Map([
    ['a', { id: '1', tags: ['old'], tagsAt: 10, lastUsed: 500, savedAt: null }],
    ['b', { id: '2', tags: [], tagsAt: 30, lastUsed: null, savedAt: null }],
    ['c', { id: '3', tags: [], tagsAt: 0, lastUsed: null, savedAt: null }],
  ]);
  const mirror = { a: { g: ['new'], ga: 20, u: 100 }, b: { g: ['stale'], ga: 25 }, c: { g: ['restored'], ga: 5, s: 42 } };
  const { localWrites, mirror: next } = mergeMeta(local, mirror);
  assert.deepEqual(localWrites['1'], { tags: ['new'], tagsAt: 20, lastUsed: 500, savedAt: null });
  assert.equal(localWrites['2'], undefined, 'local clear is newer; nothing to change locally');
  assert.deepEqual(next.b, { ga: 30 }, 'tag removal is recorded so other devices drop it too');
  assert.deepEqual(localWrites['3'], { tags: ['restored'], tagsAt: 5, lastUsed: null, savedAt: 42 });
});

test('tags survive removing and re-adding the extension', async () => {
  await store.addBookmark({ title: 'A', url: 'https://a.test/', tags: ['work', 'read'] });
  await store.addBookmark({ title: 'B', url: 'https://b.test/' });
  await store.markUsed((await store.loadAll()).bookmarks[1].id, 1234);
  await syncMirror();

  const tree = (await chrome.bookmarks.getTree())[0];
  const other = tree.children.find((c) => c.id === '2');
  assert.ok(other.children.some((c) => c.title === DATA_FOLDER_TITLE), 'data folder created under Other bookmarks');
  const visible = await store.loadAll();
  assert.equal(visible.bookmarks.length, 2, 'data folder is hidden from the extension');
  assert.ok(!visible.folders.some((f) => f.path.includes(DATA_FOLDER_TITLE)));

  reinstall();
  assert.deepEqual(await tagsOf('https://a.test/'), []);
  await syncMirror();
  assert.deepEqual(await tagsOf('https://a.test/'), ['work', 'read']);
  assert.equal((await store.loadAll()).bookmarks.find((b) => b.url === 'https://b.test/').lastUsed, 1234);
});

test('edits on two devices: newest wins; deletions and cleared tags propagate', async () => {
  const a = await store.addBookmark({ url: 'https://a.test/', tags: ['x'] });
  const b = await store.addBookmark({ url: 'https://b.test/', tags: ['keep'] });
  await syncMirror();
  const deviceA = chrome._getLocal();

  // "Device B": same synced bookmarks, its own extension storage.
  chrome._setLocal({});
  await syncMirror();
  await new Promise((r) => setTimeout(r, 5));
  await store.updateBookmark(a.id, { tags: ['y'] });
  await store.updateBookmark(b.id, { tags: [] });
  await syncMirror();

  chrome._setLocal(deviceA);
  await syncMirror();
  assert.deepEqual(await tagsOf('https://a.test/'), ['y']);
  assert.deepEqual(await tagsOf('https://b.test/'), []);

  // Deleting a bookmark removes its entry from the durable copy (background queues the removal).
  await store.deleteBookmarks([a.id]);
  await chrome.storage.local.set({ mirrorRemovals: ['//a.test'] });
  await syncMirror();
  chrome._setLocal({});
  await store.addBookmark({ url: 'https://a.test/' });
  await syncMirror();
  assert.deepEqual(await tagsOf('https://a.test/'), [], 'old tags not resurrected after delete');
});

const dataFolders = async () => (await chrome.bookmarks.getTree())[0].children[1].children.filter((c) => c.title === DATA_FOLDER_TITLE);
const dataUrls = async () => (await dataFolders()).flatMap((f) => f.children.map((c) => c.url));

test('an incomplete (still syncing) copy is kept, does not block backups, and is merged once it arrives', async () => {
  const a = await store.addBookmark({ url: 'https://a.test/', tags: ['x'] });
  const b = await store.addBookmark({ url: 'https://b.test/' });
  await syncMirror();
  const [folder] = await dataFolders();
  // Another device's write, of which only the first chunk has arrived.
  const entries = { '//b.test': { g: ['remote'], ga: Date.now() } };
  for (let i = 0; i < 1000; i++) entries[`//elsewhere${i}.test`] = { g: ['t'], ga: 1 };
  const [first, ...rest] = encodeMirror(entries, 'remote');
  assert.ok(rest.length);
  await chrome.bookmarks.create({ parentId: folder.id, ...first });

  await store.updateBookmark(a.id, { tags: ['changed'] });
  await syncMirror();
  assert.ok((await dataUrls()).includes(first.url), 'partial copy untouched');
  reinstall();
  await syncMirror();
  assert.deepEqual(await tagsOf('https://a.test/'), ['changed'], 'our edit was still backed up');

  const settled = await dataUrls();
  await syncMirror();
  assert.deepEqual(await dataUrls(), settled, 'no rewriting while waiting');

  for (const c of rest) await chrome.bookmarks.create({ parentId: folder.id, ...c });
  await syncMirror();
  assert.deepEqual(await tagsOf(b.url), ['remote']);
  assert.equal(decodeMirror(await dataUrls()).completeIds.length, 1, 'folded into one copy');
});

test('a backup interrupted at any step loses nothing and recovers', async (t) => {
  t.mock.method(console, 'error', () => {}); // the simulated failures are logged
  let finished = false;
  let steps = 0;
  for (; !finished; steps++) {
    globalThis.chrome = fakeChrome();
    for (let i = 0; i < 400; i++) await store.addBookmark({ url: `https://site${i}.test/some/typical/path`, tags: ['work'] });
    await syncMirror();
    assert.ok((await dataUrls()).length > 1, 'needs several chunks');
    const { id, url } = (await store.loadAll()).bookmarks[0];
    await store.modifyTags([id], () => ['edited']);

    // The browser "closes" after `steps` bookmark changes.
    const real = { ...chrome.bookmarks };
    let left = steps;
    finished = true;
    for (const m of ['create', 'update', 'remove', 'removeTree']) {
      chrome.bookmarks[m] = async (...args) => {
        if (left-- > 0) return real[m](...args);
        finished = false;
        throw new Error('simulated shutdown');
      };
    }
    await syncMirror();
    Object.assign(chrome.bookmarks, real);

    const afterCrash = structuredClone(chrome._getLocal());
    assert.equal(Object.keys(decodeMirror(await dataUrls()).entries).length, 400, `readable copy after ${steps} steps`);

    chrome._setLocal(afterCrash);
    await syncMirror();
    const { complete, completeIds } = decodeMirror(await dataUrls());
    assert.ok(complete && completeIds.length === 1, `leftovers cleaned up after ${steps} steps`);
    assert.equal(chrome._getLocal().mirrorPending, undefined);
    reinstall();
    await syncMirror();
    assert.deepEqual(await tagsOf(url), ['edited']);
    assert.ok((await store.loadAll()).bookmarks.every((b) => b.tags.length));
  }
  assert.ok(steps > 4, 'covered both adding the new copy and deleting the old one');
});

test('a backup already damaged by an older version starts working again', async () => {
  const a = await store.addBookmark({ url: 'https://a.test/', tags: ['x'] });
  const folder = await chrome.bookmarks.create({ parentId: '2', title: DATA_FOLDER_TITLE });
  for (const [id, i] of [['new', 0], ['old', 1]]) await chrome.bookmarks.create({ parentId: folder.id, title: '', url: `https://bookmark-manager-data.invalid/${id}/${i}/2#abc` });
  await syncMirror();
  reinstall();
  await syncMirror();
  assert.deepEqual(await tagsOf(a.url), ['x']);
});

test('data folders created separately on two devices are folded into one', async () => {
  const a = await store.addBookmark({ url: 'https://a.test/', tags: ['x'] });
  const b = await store.addBookmark({ url: 'https://b.test/' });
  await syncMirror();
  const second = await chrome.bookmarks.create({ parentId: '2', title: DATA_FOLDER_TITLE });
  for (const c of encodeMirror({ '//b.test': { g: ['y'], ga: 5 } })) await chrome.bookmarks.create({ parentId: second.id, ...c });
  await syncMirror();
  assert.equal((await dataFolders()).length, 1);
  assert.deepEqual([await tagsOf(a.url), await tagsOf(b.url)], [['x'], ['y']]);
});

test('mergeMeta: a manual date edit beats an older visit, but a later visit still counts', () => {
  const local = new Map([
    ['a', { id: '1', tags: [], tagsAt: 0, lastUsed: null, savedAt: 1000, datesAt: 50 }], // cleared "last used" at t=50
    ['b', { id: '2', tags: [], tagsAt: 0, lastUsed: 40, savedAt: null, datesAt: 0 }],
  ]);
  const mirror = {
    a: { u: 30, s: 5 }, // older visit from another device
    b: { u: 20, s: 7, da: 60 }, // another device set dates by hand at t=60...
  };
  const { localWrites, mirror: next } = mergeMeta(local, mirror);
  assert.equal(localWrites['1'], undefined, 'cleared last-used and edited saved date stick');
  assert.deepEqual(next.a, { s: 1000, da: 50 });
  assert.deepEqual(localWrites['2'], { tags: [], tagsAt: 0, lastUsed: 20, savedAt: 7, datesAt: 60 }, '...and wins over our older visit');

  const later = mergeMeta(new Map([['a', { id: '1', tags: [], tagsAt: 0, lastUsed: null, datesAt: 50 }]]), { a: { u: 70 } });
  assert.equal(later.localWrites['1'].lastUsed, 70, 'a visit after the manual edit wins');
});

test('edited dates survive a reinstall', async () => {
  const node = await store.addBookmark({ url: 'https://a.test/' });
  await store.markUsed(node.id, 5000);
  await syncMirror();
  await store.updateBookmark(node.id, { savedAt: 1234, lastUsed: null });
  await syncMirror();
  reinstall();
  await syncMirror();
  const b = (await store.loadAll()).bookmarks[0];
  assert.equal(b.savedAt, 1234);
  assert.equal(b.lastUsed, null);
});

test('editing a URL moves its backup entry instead of leaving the old one behind', async () => {
  const keys = async () => Object.keys(decodeMirror(await dataUrls()).entries).sort();
  const a = await store.addBookmark({ url: 'https://old.test/', tags: ['x'] });
  const b = await store.addBookmark({ url: 'https://native.test/', tags: ['y'] });
  await syncMirror();
  await store.updateBookmark(a.id, { url: 'https://new.test/' });
  await chrome.bookmarks.update(b.id, { url: 'https://native2.test/' }); // edited in the browser's own UI
  await syncMirror();
  assert.deepEqual(await keys(), ['//native2.test', '//new.test']);

  reinstall();
  await store.addBookmark({ url: 'https://old.test/' });
  await syncMirror();
  assert.deepEqual(await tagsOf('https://new.test/'), ['x']);
  assert.deepEqual(await tagsOf('https://old.test/'), [], 'old tags do not come back');
});

test('editing one of two bookmarks with the same URL keeps the entry for the other', async () => {
  const a = await store.addBookmark({ url: 'https://a.test/', tags: ['x'] });
  const copy = await chrome.bookmarks.create({ title: 'copy', url: 'https://a.test/' });
  await syncMirror();
  await store.updateBookmark(copy.id, { url: 'https://b.test/' });
  await syncMirror();
  reinstall();
  await syncMirror();
  assert.deepEqual(await tagsOf(a.url), ['x']);
});

test('devices with different imported saved dates settle on the earliest', () => {
  const side = (savedAt) => new Map([['a', { id: '1', tags: [], tagsAt: 0, lastUsed: null, savedAt, datesAt: 0 }]]);
  assert.equal(mergeMeta(side(500), { a: { s: 300 } }).localWrites['1'].savedAt, 300);
  assert.deepEqual(mergeMeta(side(300), { a: { s: 500 } }).mirror.a, { s: 300 });
});
