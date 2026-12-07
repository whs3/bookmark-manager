# Bookmark Manager (browser extension)

A keyboard-driven manager for your **real** browser bookmarks: search, tag groups,
"last used" tracking, duplicate blocking, broken-link cleanup, and CSV/JSON import/export.

## Install (Chrome, Edge, Brave)

1. Download the extension to a permanent location, because the browser runs it from that folder:
   ```
   git clone git@github.com:whs3/bookmark-manager.git
   ```
   This needs an SSH key for GitHub. Without one, run `npm run package` on a machine that has the
   repo, copy `bookmark-manager.zip` over, and unzip it into its own folder.
2. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`).
3. Turn on **Developer mode**.
4. Click **Load unpacked** and select the `extension/` folder (or the unzipped folder).
5. Pin the extension and press **Alt+K** to open the search popup. If the shortcut doesn't work,
   set it at `chrome://extensions/shortcuts`.

**Firefox (121+):** open `about:debugging#/runtime/this-firefox` → *Load Temporary Add-on* →
pick `extension/manifest.json`. Favicons aren't shown in Firefox.

### Moving to another machine

1. **On the old machine,** check that the extension is up to date (see *Updating* below). Then open
   the manager (`Alt+Shift+M`), press `o`, and export all bookmarks as JSON.
2. **On the new machine,** turn on browser bookmark sync and let it finish. If you don't use sync,
   copy the JSON file over instead.
3. Install the extension as above, and check that its card shows the same version on both machines.
4. Check your tags and dates:
   - **With sync,** they should appear on their own within about 5 minutes.
   - **Without sync, or if any are missing,** open the manager, press `i`, and choose the JSON file.
     Bookmarks you already have are not duplicated.

### Updating

Export a JSON backup, run `git pull` (or replace the files in the same folder), then click
**reload** on the extension card. Update every machine that shares the same synced bookmarks.

Don't remove and re-add the extension: that wipes its local storage and leaves you relying on the
backup copy described in [Where data lives](#where-data-lives).

## Features

| Feature | How |
|---|---|
| Search by name, URL, or tag | Type in the popup or manager. `#work`, `tag:`, `title:`, `url:`, `folder:`, `-exclude`, `"phrases"` |
| Tag groups | Tags show in the manager sidebar with counts; click one (or `[` / `]`) to filter. Rename or delete tags from the sidebar |
| Saved / last used dates | Saved = browser's date added (or the imported date). Last used is recorded when you open the bookmark from the extension **or** visit its URL in any tab. Use **Fill from history** to backfill it |
| No duplicates | Adding, editing, importing and the browser's own ☆ button are all checked. URLs count as the same when they differ only by http/https, `www.`, a trailing slash, or `utm_*` tracking parameters. Duplicates that arrive through browser sync, or that you make in the browser's own bookmark manager, are left alone. You can turn this off in Help (`?`) |
| Edit / rename / delete | ✎ button on any row (manager or popup), double-click, or `e` / `F2`: edit name, URL, tags, folder, saved date and last-used date. `Del` deletes, with undo (`Ctrl+Z`). Bulk tag and delete for selections |
| Sort by last used | Default sort. `s` cycles through last used, date saved, name, and URL |
| Broken bookmarks | `b` checks the bookmarks currently shown. 404/410 and unreachable sites are pre-selected. 403s and timeouts are marked "Check". You can then delete them or tag them `#broken` |
| Import / export | `i` / `o`. JSON or CSV with columns `title,url,tags,folder,dateAdded,lastUsed` (tags separated by `;`). Imports create missing folders and merge tags and dates into existing bookmarks instead of making duplicates (the earliest saved date and latest last-used date win; dates you edited by hand are kept) |

## Keyboard shortcuts

**Anywhere in the browser** (change these at `chrome://extensions/shortcuts`):
`Alt+K` search popup · `Alt+Shift+M` manager · `Alt+Shift+D` bookmark the current page

**Popup:** type to search · `↑↓` move · `Enter` open in a new tab · `Shift+Enter` open in this tab ·
`Ctrl+Enter` open in a background tab · `Alt+A` bookmark this page · `Alt+E` edit · `Alt+M` manager

**Manager:** press `?` to see all of them. `/` search · `j/k` or arrows · `Enter` open · `n` new ·
`e` edit · `t` tag · `x` select · `Ctrl+A` select all · `Del` delete · `s` sort · `[ ]` tag groups ·
`c` copy URL · `i`/`o` import/export · `b` check links · `Esc` clear

## Where data lives

- Bookmarks themselves are normal browser bookmarks, so browser sync still works.
- Tags and last-used times are kept in extension storage for speed, and copied (within ~30 s,
  and every 5 minutes) into a bookmarks folder **Bookmark Manager data** under *Other bookmarks*.
  That copy survives removing/re-adding the extension (it's restored automatically) and travels
  to your other devices with browser bookmark sync. The manager hides the folder; don't edit or
  delete it. While developing, prefer the **reload** button over remove/re-add anyway.
- Optional permissions are requested only when needed: *all sites* for the link checker,
  and *history* for "Fill from history".

## Development

```
npm test          # unit tests (core logic + data layer against a fake chrome API)
npm run check     # syntax-check all scripts and validate the manifest
npm run package   # zip extension/ for the Chrome Web Store / AMO
```

Layout: `extension/lib/core.js` (pure logic) · `lib/store.js` (bookmarks and storage) ·
`lib/linkcheck.js` · `background.js` (last-used tracking, duplicate blocking, shortcuts) ·
`popup.*` · `manager.*`

## License

MIT — see [LICENSE](LICENSE).
