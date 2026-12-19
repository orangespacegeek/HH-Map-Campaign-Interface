# Sunset Heresy Campaign Tracker

Horus Heresy-style map campaign. The sector name is the campaign's `subsector` field. Players open it from Discord, mostly on phones. A campaign admin runs the turn. Everyone else can look at the map, and signed-in players move forces, log battles, and confirm results.

## Features

- Invite sign-up. The admin issues a code. The player chooses their own username and password.
- Campaign turns: Logistics, Movement, Battles. Two actions per turn. The dashboard shows the live turn, scores, recent battles, and phase log. Turn controls are on the dashboard for the campaign admin.
- Map actions: move, hold, reinforce, fortify, and generate force, checked against the rules.
- Battle log with named players and forces. A result applies when the opponent confirms it. The admin can apply, void, or resolve a dispute. Actions waiting shows what still needs a person.
- My account: a player edits their display name, contact, and notes, and changes their password.
- Feedback: signed-in players send a note the admin can read. Optional Discord webhook, off unless configured.
- Admin backup download, and a reset that starts turn 1 / Logistics with two forces per player without deleting accounts.

## Local quick start

```bash
npm start
# open http://localhost:3847
```

Node 18 or newer. The server is `server.js` (static files plus a JSON API). There is no separate build step.

The campaign admin login defaults to `admin`. There is no published password.

The site is laid out for a phone first. People usually open a Discord link on a handset. The header (logo, Actions, sign-in) and the page menu are shared from `css/site-nav.css` on every page. Signed in, that header name opens My account, and Feedback is added to the menu. Discord unfurls use the Open Graph tags and the Sunset Heresy logo (`Sunset Heresy-ff-02.png`, about 65KB). That logo is the only image; the map is drawn as SVG from the systems list, so the first load is the HTML, one stylesheet, the scripts, and that logo.

On Render, a service that has gone to sleep can take half a minute or so to answer the first request. A Discord unfurl or a player opening the link during that wake-up may time out once and succeed on the next try. This app does not keep the service awake.

- Set `CAMPAIGN_ADMIN_PASSWORD` before the first boot to choose it.
- If that variable is missing when the admin account is created, the server generates a random password and prints it once (`CAMPAIGN_ADMIN_INITIAL_PASSWORD` in the log). It is not written down anywhere else.
- The old prototype password is rejected in production (`NODE_ENV=production` or Render).

To rotate the admin password and sign everyone out, set both of these on the host and restart:

```bash
CAMPAIGN_ADMIN_PASSWORD=the-new-password
CAMPAIGN_ADMIN_FORCE_PASSWORD=1
```

The restart re-hashes the admin account and deletes `data/sessions.json`. Sign in with the new password, then remove `CAMPAIGN_ADMIN_FORCE_PASSWORD` so a later password change is not overwritten on the next deploy.

## Environment variables

| Variable | Required | What it does |
| --- | --- | --- |
| `PORT` | No | HTTP port. Default `3847`. Render sets this. |
| `HOST` | No | Bind address. Default `0.0.0.0`. |
| `DATA_DIR` | No | Directory for campaign JSON. Default `./data`. On Render, point this at the persistent disk (the blueprint uses `/var/data`). Calth files, when used, live under `DATA_DIR/calth/` and stay separate from Sunset campaign JSON. |
| `CAMPAIGN_ADMIN_LOGIN` | No | Admin username. Default `admin`. |
| `CAMPAIGN_ADMIN_PASSWORD` | Production | Password used when the admin account is created, and when a force-reset runs. |
| `CAMPAIGN_ADMIN_FORCE_PASSWORD` | No | Set to `1` with `CAMPAIGN_ADMIN_PASSWORD` to re-hash the admin and delete every session on boot. Remove it after that restart. |
| `NODE_ENV` | No | `production` rejects the old published admin password. |
| `CORS_ORIGINS` | No | Comma-separated extra browser origins allowed to call the API with cookies. Same-origin is always allowed. Leave unset for a normal single-site deploy. |
| `DISCORD_FEEDBACK_WEBHOOK` | No | Discord webhook URL. When set, new feedback is also posted to that channel. Unset means feedback is stored only. |
| `DISCORD_CAMPAIGN_WEBHOOK` | No | Separate Discord webhook for phase starts, battles the admin adds, a 48-hour and a 24-hour deadline reminder, a daily Battles nudge, and one Movement-concluded summary per turn. Unset means those posts are skipped. See `DEPLOY_RENDER.md` for how to create the webhook. |
| `DISCORD_DAILY_NUDGE_TIME` | No | Local time of day for the Battles nudge, `HH:MM` on a 24-hour clock. Default `18:00`. The nudge posts once that local day, at or after this time. |
| `DISCORD_DAILY_NUDGE_TZ` | No | IANA time zone for `DISCORD_DAILY_NUDGE_TIME`. Default `America/Los_Angeles`, so Pacific daylight saving is included. |
| `PUBLIC_BASE_URL` | No | Public http(s) origin of this site, with no path or a path prefix. When set, the Movement summary links to `{PUBLIC_BASE_URL}/campaign_map.html`. Unset omits the link. |
| `MAX_BODY_BYTES` | No | Request body limit. Default `1048576` (1 MB). |
| `TRUST_PROXY` | No | Leave unset when Node sees the client directly. The rate limiter then ignores `X-Forwarded-For`. Render's proxy is one hop and appends the real client IP, so set this to `1` there. A number is how many proxy hops to trust, counting from the right. |

`data/accounts.json`, `data/sessions.json`, `data/invites.json`, `data/notifications.json`, and `data/feedback.json` are created on first use and are gitignored. Do not commit them. The sample players, forces, systems, games, and meta in `data/` are the demo campaign and are tracked. `data/baseline/systems.json` is the starting map a reset restores. That sample is the Ajale Sector: `data/meta.json` sets `subsector` to Ajale Sector, and the capital system on the sample map uses the same display name. A fresh `DATA_DIR` with no `systems.json` is seeded from the baseline on first boot, so sign-up can offer a starting system before anyone resets. Meta on a fresh disk is empty. Headers then say “Campaign sector”, the map title stays “Sunset Heresy – Campaign Map”, and the shared description names Sunset Heresy without a place. Set `subsector` and those spots use that name as written. An existing data directory that already has a different name keeps showing that name.

On boot, two labels are renamed when they are still exactly `Port Maw`: `meta.subsector`, and a system `sys_name`. The new label is Ajale Sector. Ids, links, positions, control, scores, accounts, notes, and every other name stay. A different capitalisation, an extra word, or a name someone chose is not treated as that legacy label; those need a manual edit of `subsector` or `sys_name`. When a label does change, the previous meta and systems are copied to `DATA_DIR/backups/pre-ajale-sector-<timestamp>.json` first. The next boot does not write another backup. Reset without **Keep current map** restores the baseline, whose capital system is named Ajale Sector. Reset keeps the current `subsector`.

The static server only serves HTML pages, `js/`, `css/`, and images. `data/`, `schema/`, server source, and dotfiles are not on the web.

## Inviting players

The campaign admin only issues a code. The player creates their own login and player record. Codes are permanent campaign invites, not a test-only pass.

1. Sign in as the campaign admin and open **Players**.
2. Under **Player invites**, optionally add a note, an expiry in days, and a use limit (default is one use), then choose **Generate code**.
3. Copy the code and send it to the player with the site URL.
4. The player opens **Log in → Sign up** (`login.html?tab=signup`), enters the code, and fills in their own username, password, player name, display name, contact, and allegiance (Loyalist or Traitor). Blackshields is a force type a player can field on that side, not a third allegiance.
5. The server checks the code, rejects it if it is missing, used up, revoked, or expired, and stores the password with the same scrypt hash as other accounts. The username they choose is how they sign in after the code is consumed.
6. Sign-up signs them in. Later they use **Sign in** with that username and password.

Codes are 16 characters (about 78 bits). Login and sign-up are limited per IP (30 login attempts and 15 sign-ups per 15 minutes). A fresh code for someone who already has an account does not clear their password.

The invite table shows whether each code is active, used, revoked, or expired, who used it, and when. Each player card and the player editor show only the code that player used. A player sees only their own code on **My account**. Public pages and other players do not receive codes. **Revoke** stops an unused or still-open code immediately. On Render, keep the persistent disk mounted at `DATA_DIR` so invites, accounts, and players survive restarts. See [DEPLOY_RENDER.md](DEPLOY_RENDER.md).

## Starting a fresh campaign

The files in `data/` are a sample already in progress (turn 3, Battles, one force). A fresh campaign is turn 1, Logistics, with two strength-3 forces per player. Each force is placed in that player's starting system. If they never chose one, reset spreads that side across the systems their allegiance already controls (Loyalist forces in Loyalist systems, Traitor forces in Traitor systems). Accounts are kept. Reset keeps the current `subsector`, so the sector name stays whatever the campaign already had.

From the dashboard, as campaign admin, choose **Reset campaign** and type `RESET`. Two checkboxes sit in that dialog. **Keep current map** comes first. **Keep current system control** stays disabled until the map is kept.

| Keep current map | Keep current system control | Result |
| --- | --- | --- |
| Unchecked (default) | Disabled | Restore `data/baseline/systems.json`: systems, links, positions, power, durability, and control. |
| Checked | Unchecked | Keep the current systems, links, positions, power, and durability. Loyal and traitor control returns to the starting values for those systems. |
| Checked | Checked | Keep the current map and the current loyal/traitor control on each system. |

Starting control, when the map is kept but control is not: a system that exists in the baseline gets that file's `sys_loyal`, `sys_traitor`, and `sys_neut`. A system added later, with no baseline row, starts at 0 / 0, which is Contested. The controller label is recalculated from those numbers. The campaign totals (`loyal_score` and `traitor_score`) always return to 0, because the new campaign has not scored a turn yet.

Or from a shell, with `DATA_DIR` set if the live data is not `./data`:

```bash
npm run reset-campaign
npm run reset-campaign -- --keep-map
npm run reset-campaign -- --keep-map --keep-control
npm run reset-campaign -- --purge-accounts
```

`--keep-control` without `--keep-map` is rejected and changes nothing. Sending `keep_control` without `keep_map` to the API does the same.

`--purge-accounts` is the only switch that deletes logins. It removes player accounts and sessions and leaves the campaign admin. The player roster stays. Do not use it for a normal fresh start.

Reset clears battles, notifications, the campaign score, the victor, and private action notes. It does not remove the admin account.

Ending the Battles phase scores the turn only when every battle on this turn (and any older battle still open, pending, or disputed) has been applied. Otherwise advance returns 409 and lists those battles. Send `{ "force": true }` — the same flag that advances past a victor — to void them and continue. Voiding discards the unconfirmed result. It does not change strength or influence, and it does not carry the battle into the next turn. A confirmed battle is left as it is. Players cannot edit a confirmed battle; only the campaign admin can, and that edit reverses the old result before applying the new one. A player can record a battle only when those two forces are auto-paired this turn, including the extra fights from an outnumbered system. Any other matchup is rejected. The campaign admin can still record any battle. A second battle for a pairing that is already filled is rejected. If a force is destroyed, its other open or pending battles in that phase are voided: no winner is invented, and nothing unapplied is reversed. Both players are told, and the notice includes the battle number.

Deleting a player marks that player's forces **removed**. The rows stay, so old battles can still name them, and they are not given to the next signup. Open and pending battles for those forces are voided. Applied battles are kept. Player ids come from `meta.next_player_id` and are never reused. The counter starts past the highest id stored on players, forces, games, accounts, or invites.

Before a reset on a live game, use **Download backup** on the dashboard. The file includes players, forces, systems, games, meta (including private action notes), invites, notifications, and feedback. Password hashes and sessions are left out. Invite codes are included, so treat the file as secret. **Restore from backup** takes that same file: it shows a summary first, and replaces the campaign only after you type `RESTORE`. The server keeps a pre-restore copy under `DATA_DIR/backups/`. The file has no password hashes. On a new server the summary counts how many accounts will need a new password. Those players cannot sign in until the admin generates a one-time code on **Players** and they open **Log in → Set password**. The admin account already on that server keeps its password. The same Players page can reset a player who already has a password: **Reset password** on their row, then send the code. That code lasts 24 hours. When they use it, every existing session for that account ends and the old password stops working. A campaign admin account is not reset this way.

The dashboard Download backup and Restore from backup flow stays Sunset JSON only, so existing backup files keep restoring. Calth state and photographs are stored separately under `DATA_DIR/calth/` and are not part of that JSON file. A campaign admin can download a combined zip from `GET /api/admin/backup/archive` (`sunset-heresy-backup.json` plus `calth/state.json` and `calth/photos/`). Restoring the Sunset JSON backup does not change Calth data. Calth itself is exported and imported through the admin-only `/api/calth/export` and `/api/calth/import` routes.

## Project structure

- `server.js` — API and static server
- `calth.js` — admin-only Battle of Calth storage and API
- `index.html` — dashboard
- `campaign_map.html`, `js/map.js` — sector map
- `actions.html` — results waiting on a player
- `forces.html`, `systems.html`, `games.html`, `rules.html`
- `player_admin.html` — roster and invites
- `login.html`, `account.html`, `feedback.html`
- `js/api.js` — browser client
- `data/` — campaign JSON; `data/baseline/systems.json` is the reset map
- `schema/` — field templates, not served
- `render.yaml` — Render blueprint
- [DEPLOY_RENDER.md](DEPLOY_RENDER.md) — deploy someone else's copy

## Deploy

[DEPLOY_RENDER.md](DEPLOY_RENDER.md) is the step-by-step for a new Render service. The short version: Node, build `npm install`, start `npm start`, persistent disk mounted at `DATA_DIR`, and `CAMPAIGN_ADMIN_PASSWORD` set in the host environment. Free Render instances have no disk and sleep when idle, so a campaign that must keep its data needs a paid instance.

Git history still contains the old admin hash, invite code, and session tokens from before they were untracked. Treat them as public. Rotating the password and wiping sessions is required.

The previous TypeScript/Prisma/Vite build is on branch `archive/previous-build`.
