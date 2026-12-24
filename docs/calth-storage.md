# Calth storage, export, and import

This note records the approaches used by `calth.js`. Section comments in that file stay short and point here.

Source tracker: the on-device Battle of Calth app stores campaign JSON separately from photograph bytes. JSON export has no picture files. Zip export is `state.json` plus `photos/<id>.jpg|webp`. This server keeps the same split under `DATA_DIR/calth/`.

## Export and import consistency

Zip import requires every photo id listed in state to be present in the archive, and every archive photo to be listed in state. Export therefore never writes a zip that omits a referenced file.

If a referenced photograph is missing on disk, `GET /api/calth/export` returns 409 with `missing_photos` instead of a partial zip or a JSON fallback. JSON export is used only when state lists no photographs. `DELETE /api/calth/photos/:id` returns 409 while state still references a photograph whose file is present, so a normal delete cannot create a dangling reference. If the file is already missing, DELETE removes that dangling reference from state.

`PUT /api/calth/state` rejects a save that introduces a photo id with no file on disk, and returns 409 with `missing_photos`. A save may keep dangling references that the previous state already had, so a JSON import of an on-device export does not lock later edits. JSON import still accepts that export, because the file never contained the images. The JSON import preview lists those missing ids in `missing_photos`. Export stays blocked until the files exist or the references are removed.

## Atomic zip import

A confirmed zip import stages the new photographs and `state.json` beside the live Calth directory, then swaps both into place. If any step fails, the previous state file and photos directory are restored. A failed import leaves the previous Calth campaign intact.

JSON import replaces state only. It does not add photograph files. After the write, orphan cleanup uses the same rules as a state save.

Confirming an import writes the snapshot captured at preview time.

## Combined admin archive

`GET /api/admin/backup/archive` always includes the Sunset JSON backup. If `calth/state.json` is missing, the archive writes a clean empty Calth state. If the file is present but unreadable or invalid, the archive includes the raw bytes and `calth/STATE_UNREADABLE.txt`. Photograph files still on disk are added under `calth/photos/`. Missing referenced photographs are listed in `calth/MISSING_PHOTOS.txt`. The archive download does not 500 because Calth data is damaged.

## Photograph quota and orphans

Uploads write files immediately. State references are saved separately, so a file can exist before it is attached to a game. Quota counts every photograph file on disk, including files not yet referenced, so unused uploads cannot fill the disk without limit.

A state save or JSON import does not delete every unreferenced photograph. A file is removed only when the previous state referenced it, or when its modification time is older than 7 days. Fresh uploads therefore survive a stale save from another tab, including a slow notes-only edit. Abandoned uploads are cleaned up after the grace period. If the previous state cannot be read, cleanup deletes nothing.

`DELETE /api/calth/photos/:id` returns 500 and leaves the file in place when `state.json` cannot be read, so a damaged campaign file cannot cause a referenced photograph to be removed.

## Zip directory entries

`zip -r` adds directory entries such as `photos/`. Import skips a directory entry when the path is otherwise safe. Zip-slip, absolute paths, backslashes, drive letters, and unexpected file paths are still rejected.

## Interrupted zip imports

`createCalthApi` runs once when `server.js` loads, and cleans up folders left by a zip import that was interrupted, for example by a crash or restart. It removes leftover `photos-import-<token>` staging folders.

A leftover `photos.prev-<token>` folder is the previous photos directory. It is deleted only while the live `photos` directory exists. If `photos` is missing, the import stopped after moving the live photos aside and before moving the new ones into place, so `photos.prev-<token>` is the only copy. In that case it is renamed back to `photos` instead of being deleted. If several such folders exist, the one whose `state.json.import-<token>` file is still present is preferred, then the most recently modified. The live `photos` directory is never removed. Leftover `state.json.import-*` and `state.json.prev-*` files are not touched.

## HEAD requests

An admin `HEAD` request to a Calth route is answered like the matching `GET`, with the same status and headers and no body. Routes that do not accept `GET`, such as `POST /api/calth/import`, still return 405. Authentication is checked first, so signed-out visitors and players get the same 401 or 403 as for `GET`.

## Environment variables

| Variable | Default | Accepted range | Meaning |
| --- | --- | --- | --- |
| `CALTH_PHOTO_MAX_BYTES` | 5 MiB | 1 KiB to 16 MiB | Maximum size of one uploaded or imported photograph. |
| `CALTH_PHOTOS_MAX_BYTES` | 80 MiB | 4 KiB to 256 MiB | Maximum total size of all Calth photograph files. |
| `CALTH_PHOTOS_MAX_COUNT` | 192 | 1 to 512 | Maximum number of Calth photograph files on disk, including uploads not yet attached to a game. |
| `CALTH_IMPORT_MAX_BYTES` | 32 MiB | 1 KiB to 64 MiB | Maximum size of an import upload. |
| `CALTH_ZIP_MAX_BYTES` | 64 MiB | 4 KiB to 128 MiB | Maximum total uncompressed size of a zip backup being read. |

A value that is missing, not a number, or below the minimum falls back to the default. A value above the maximum is capped at the maximum.

## Admin archive is download-only

The zip from `GET /api/admin/backup/archive` is a download for safekeeping. It cannot be imported through `POST /api/calth/import`. It stores Calth files under `calth/` (`calth/state.json` and `calth/photos/...`) next to `sunset-heresy-backup.json`, while Calth zip import expects `state.json` at the top level and photographs under `photos/`, and rejects any other path. To restore Calth, use the zip from `GET /api/calth/export`.
