# Calth frontend

This note records how the Battle of Calth tracker is served from Sunset Heresy. Section comments in the code stay short and point here.

Source: the on-device tracker in `orangespacegeek/calth-campaign-tracker` on `main`, including the Prime advantage work from that repo's PR #5. Campaign rules, photographs, and battle reports are the same. Persistence moved from `localStorage` and IndexedDB to the admin-only `/api/calth/*` routes added in PR #41.

## Access

`/calth` is unlisted. Sunset pages and navigation do not link to it. The page and its assets send `X-Robots-Tag: noindex, nofollow`, and the HTML includes `<meta name="robots" content="noindex,nofollow">`. This repository has no `robots.txt`.

A signed-out visitor is redirected to `/login.html?next=/calth`. After a campaign admin signs in, login returns to `/calth`. A signed-in player receives the not-authorized page. Calth state, photographs, and counts stay off public pages, `/api/public/*`, and Discord.

## Saving

The page loads `GET /api/calth/state` and writes edits with `PUT /api/calth/state`. Saves are queued. Each save sends a cloned snapshot, and the response replaces the on-screen campaign only when no newer edit happened while that save was in flight. Photograph bytes go to `POST /api/calth/photos` only after the page has loaded and the game is under the 24-photo limit. If the new photograph cannot be added to the campaign, the uploaded file is deleted. The page reads photographs from `GET /api/calth/photos/:id`. A failed save leaves the edit on screen and shows the server message. Photograph adds change the campaign inside the save queue, against the current state. A reset clears photograph previews only when that reset is still the latest edit; otherwise the page reloads the previews that are still listed. If the campaign save drops a photograph and the later file delete fails, the photograph stays unlisted and the page shows a warning. 401 returns to login. 403 opens `/calth/denied.html`. 409 shows `missing_photos` when the server sends that list.

`/calth` accepts GET and HEAD. Other methods return 405. A malformed percent-encoded path returns 400.

## Import and export

Export uses `GET /api/calth/export`. Import accepts a JSON or zip file, calls `POST /api/calth/import?preview=1`, shows the preview including `missing_photos`, and writes only after `POST /api/calth/import` with `{ confirm: "IMPORT", import_token }`.

If this origin still has the old key `calth-campaign.v1` in `localStorage`, the page offers a one-time import of that JSON. A successful import, or dismissing the banner, removes that key so the offer does not return. After an import the page drops the previous photograph URLs and loads the new ones. The old tracker ran on a different site, so that key is usually absent here. In that case, export JSON or zip from the old app and import the file on `/calth`. JSON does not include photograph files. Use a zip when the pictures must come across.

Photographs are re-encoded in the browser so EXIF, including GPS, is dropped. Decoding uses plain `createImageBitmap`. Chrome already applies EXIF orientation, including for `imageOrientation: "none"`, so the page rotates the canvas only when the decoded pixels still match the stored JPEG size for orientations 5 to 8. A square photograph keeps the same width and height either way, so the page trusts the browser orientation for those files. Orientation 7 uses a vertical flip. The tracker uses the local upright EB Garamond faces, including weight 500, for body text and the report card.
