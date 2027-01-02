# WebBoard

WebBoard is a project planner for macOS, Linux, Windows, iPhone/iPad and Android, with a timeline, a board and a list over the same plan. You lay out tasks, milestones and groups on a working-day calendar, link them, and the app moves dependent work when something slips. It is built for one person, or a small trusted group, who plans on several devices and wants the same plans on all of them, offline included.

## What works

- Plans with tasks, milestones and nested groups; FS, SS, FF and SF links with lag; loop detection; a conflict list when a stored start no longer fits its links.
- Working calendars, edited in Settings > Working time: choose the working weekdays, add closures, and pull public holidays from OpenHolidays (every country it lists), GOV.UK (United Kingdom), OPM (United States) or any ICS/webcal feed. Changes stay a draft until you review their impact and apply them.
- Baselines, undo and redo, a history of every change, and a trash for deleted items and plans.
- Plans are kept on the device as an append-only log and open without a network.
- Sync between devices: set up a space with a server secret, add devices with a short pairing code, remove them again. When two devices change the same thing while apart, the app shows both versions and asks which to keep rather than silently picking one.
- Three tabs per plan, picked from the toolbar or with keys 1, 2 and 3. The app reopens on the last plan, tab and zoom.
- Timeline: drag a bar to move it, its edges to change start or length, and its nub to another item to link them; a ghost bar shows where it lands and how many items move. Undated items wait in a tray under the chart and get a start date when dragged onto it. Zoom in seven steps from a year to single days, or fit the whole plan, from the toolbar, with Cmd/Ctrl =, − and 0, or with Cmd/Ctrl and the scroll wheel or a pinch.
- Board: one column per step of the plan's own workflow, with colours, optional WIP limits (shown, never enforced) and one step that marks items done. Move cards by drag, by the card menu, or with Option-Cmd 1 to 9 on a selected card (Ctrl-Alt 1 to 9 on Linux and Windows). Until a plan has steps of its own, the columns follow dates (Now, Next, Later, Done).
- List: a table with columns you add, reorder and resize, sort on up to three keys and group by outline, step or assignee.
- Filter: one bar above the Timeline, the Board and the List narrows all three by person, step, dates (Running this week, Starts in the next 30 days, Late) and, under More, by Open, Due soon, Blocked, Unscheduled, Done or Mine, by kind and by group. It says how many tasks fit, Clear shows all again, and a new task that does not fit stays in view while it is selected. On the Board each column counts the tasks that fit; its limit still counts every card. In the Timeline the other tasks are hidden at first and can be shown dimmed instead; the scale stays that of the whole plan. The filter is kept per plan on the device. "Save as view…" keeps a filter and its tab under a name, up to 20 per plan on the device; a view can be changed, deleted and brought back with Undo, and deleting one changes no task.
- Selecting several: a box on every task in the List, on the Board and in the Timeline's outline, Cmd/Ctrl click, Shift click for a range, Shift with the up and down arrows, or Cmd/Ctrl A for all shown. A bar then sets the step, assigns people, moves dates by working days, moves to a group or deletes; dragging one of the selected tasks takes the others along, and the command palette offers the same edits. Every such edit is one step of Undo, and its message names tasks that had to be left out. A new filter or search drops the tasks it hides from the selection. In the Timeline a group joins by Cmd/Ctrl click, but not while a filter is on. The Select button turns plain clicks and taps into ticks, which is how it works on phones.
- Right-click menus on tasks, milestones and groups in the List and the Timeline, and on Board cards: open, move to a step, assign, move up or down where that is possible, duplicate, delete; a group offers a new task in it instead. In the List and the Timeline, the menu of a selected task changes the whole selection. Touch and hold opens the same menus, and so do Shift F10 and the menu key. Escape or a press outside closes them.
- People per plan, with colours and initials; an item can have up to eight assignees. The filter's Mine needs "This is me", chosen per device in Settings > General; until then Mine shows nothing.
- One search field filters all three tabs by name, notes, step, assignee and group. A command palette (Cmd/Ctrl K) and keys cover selecting, creating, moving and undoing. `?` lists the shortcuts, as does the command palette and, on the Mac, the Help menu. The selected item's detail sits in the inspector, with previous and next in the current tab's order; a double-click or Space opens it as a modal.
- Settings has app pages (General, Theme, Sync, Import & export) and, while a plan is open, plan pages (Overview, People, Workflow, Working time, Defaults, Baselines, Danger zone). Plan pages edit the plan, so they sync; language, default tab, week start, date format, theme and display choices stay on the device.
- Language: English or German, chosen in Settings > General. The app saves everything, then reloads in the new language. Names typed into a plan stay as they are; the Theme page is in English.
- Plan defaults for new items: duration, dated or undated, assignee, the group the Board adds to and the step for undated items. A default whose person, group or step is gone is dropped and the page says why.
- Files: export a plan as `.webboard`, the List as CSV (its current columns and sort, and the tasks its filter shows), dated milestones as an ICS calendar, and all plans outside the Trash as one `.zip` of `.webboard` files. "Import plan…" takes `.webboard` and `.gantt` files and always creates a new plan; to restore a backup, unzip it and import each file. "Import CSV…" reads a CSV file or rows pasted from a spreadsheet, guesses which column holds what, shows the first rows and what to check, and asks each time whether the tasks go into a new plan or this plan; Undo takes the import back.
- Duplicate a plan: a copy with its own name and a start date you choose. Every task moves by working days, so lengths, order and links stay the same. People, notes and progress come along where ticked; history, baselines, Trash and sharing are not copied. Undo puts the new plan in the Trash.
- Templates: "Save as template…" keeps a plan's groups, tasks, lengths, order, links and notes, without people, progress or real dates. A new plan from a template asks for a name and a start date. Templates are listed under the plans, where they can be renamed, deleted and brought back with Undo. On desktop and tablets, "New plan…" offers an empty plan, each template and a copy of the open plan; on the phone, templates are in the Plans sheet and duplicating is in the Plan sheet. Templates stay on the device: they do not sync and are not in "Back up…".
- A plan holding changes from a newer build opens read-only instead of being damaged: it shows what this build understands, lists the changes it cannot read and refuses edits until the app is updated. Import refuses a file from a newer format.
- Fifteen built-in themes, your own themes from five seed colours with a readability check, and following the system's light or dark mode.
- Printing on macOS, Linux and Windows. A dialog comes first, with a preview of the first page: landscape or portrait, which columns to print (assignees, start and end, status, step, what a task waits for), Timeline bars, long names in full, and whether to leave out what is folded. The choices are kept on the device. While a filter is on, print holds the tasks it shows and names the filter under the title.
- Desktop and tablets: the plan list, the timeline's outline and the inspector are resizable panes in a wide window (1024 px on desktop, 1180 px on iPad and Android tablets); a narrower tablet shows the plan list and inspector as drawers or sheets.
- Phones: their own layout with one view at a time. On the iPhone the tab bar for Timeline, Board and List is native; if it cannot be installed, the app says so and shows its own view switch. The Board pages through steps and moves a card through a touch-and-hold menu; the Timeline is read-only (tap to open, pinch to zoom); the List has search and one sort and group menu. A Filter button over every view opens the saved views and every part of the filter in a sheet. Settings is a sheet of pushed pages. There is no command palette on the phone, and no printing on iPhone, iPad or Android.
- In-app updates for the macOS, Linux and Windows builds that are downloaded directly, each checked against the updater's signature before it installs; the iOS and Android builds have no updater, and neither has a macOS build made with the `store` feature or a Linux or Windows build made with the `packaged` feature.
- `npm run gantt:wbx -- <in.gantt> [<out.webboard>] [--name "<plan name>"]` converts a `.gantt` JSON file into a `.webboard` plan file.

## Not yet

- The Android app, a download from rokass.org for Android 10 or later, has no sync yet; plans move between devices as `.webboard` files, and Android's own backup and phone-to-phone transfer include them where they are switched on.
- No browser version; the interface runs only inside the native shell.
- The Windows installer is built and started on a GitHub runner only (`.github/workflows/windows-installer.yml`, run by hand). It carries no Windows code signature, so Windows warns about an unknown publisher.
- The sync host `webboard.rokass.org` is hard-coded across the app, the server and the release script, and the app refuses every other host. Self-hosting means changing every occurrence (`git grep webboard.rokass.org`): `HOST` and `OTHER_HOST` in `crates/webboard-core/src/sync.rs`, the German message in `src/text/de/errors.ts`, the user agent in `crates/webboard-core/src/net.rs`, the CSP and updater endpoint in `src-tauri/tauri.conf.json`, `DEFAULT_SERVER` in `src/ui/sync/SetupPane.tsx`, the route in `server/wrangler.jsonc` and `BASE_URL` in `scripts/release.mjs`; putting your own updater public key in `plugins.updater.pubkey`; updating the tests, `scripts/snap-smoke.sh` and `.github/workflows/windows-store.yml`, which pin the host; then rebuilding.
- Every device in a space sees every plan in it. The server secret opens one space per deployment; a subscription bought in a store build opens a separate one. The owner can share a single plan with other people, who may view or edit that plan and see no other; sharing is offered on macOS and Linux only.
- Plan data is encrypted in transit only, not end to end.
- The direct desktop downloads cover Apple silicon Macs, amd64 Linux (`.deb`) and x64 Windows (installer) only. The macOS download is ad-hoc signed and not notarised. The repository also holds the set-up for Mac App Store, snap and Microsoft Store packages. The iOS build goes to testers through TestFlight; there is no App Store release.

## Architecture

- `src/`: React and TypeScript interface. Each plan is a Yjs document holding a log of actions; the schedule, conflicts and the keep-which-version choices are derived from that log.
- `src-tauri/`: Tauri 2 shell for macOS, Linux, Windows, iOS and Android. Files, the local store, the app menu and native printing (macOS only; Linux and Windows print from the web view), and the device key (macOS/iOS Keychain, Linux Secret Service, in the snap a file whose key comes from the desktop's secret portal, Windows Credential Manager); on iOS also native alerts, pull-down menus, haptics, the light/dark appearance and the tab bar. The Android build draws its menus, alerts and view switch in the page; haptics and the light/dark appearance are native there.
- `crates/webboard-core/`: Rust library for the local store, holiday sources with an on-disk cache, and the sync client's HTTP calls.
- `crates/suite-store/`: Rust bridge to the App Store's purchases, used by iOS and macOS builds with the `store-sync` feature.
- `server/`: Cloudflare Worker. A `Space` Durable Object handles setup, pairing, device tickets and removal over HTTPS; one `Room` Durable Object per plan relays and stores Yjs updates over WebSockets (partyserver); one `Directory` Durable Object records which account a purchase or link code belongs to and which share an invite code opens. A `Space` also handles sharing and subscriptions. All three use Durable Object SQLite storage.

Stack: TypeScript, React 19, Vite, Yjs, Rust, Tauri 2, Cloudflare Workers and Durable Objects, Vitest.

## Running it locally

Needs Node.js 22.22.2 or a later 22, 24.15 or a later 24, or 26 and newer, with npm (the server's wrangler needs 22 or newer), the Rust toolchain pinned in `rust-toolchain.toml`, and the system packages Tauri lists for your platform (https://tauri.app/start/prerequisites/; on Linux that includes WebKitGTK 4.1, and the Secret Service keyring needs libdbus). iOS also needs Xcode. Android needs a JDK, the Android SDK and the NDK (`ANDROID_HOME` and `NDK_HOME`).

```sh
npm ci
npm run tauri dev            # desktop app with hot reload
npm run tauri ios dev        # iOS, see below
npm run tauri android dev    # Android, on a device or an emulator
```

The iOS build is set up for the author's Apple team. To run it on your own device, set your own team id in `src-tauri/tauri.ios.conf.json` and in `src-tauri/gen/apple/project.yml` (then regenerate the Xcode project), and your own bundle identifier in `identifier` of `src-tauri/tauri.conf.json` and in `project.yml`. The bundle identifier is also the keychain service name in `src-tauri/src/keychain.rs`, which its test pins; the Mac App Store build adds `.store` to it, so that it and the direct app on one Mac keep separate keys.

The server runs with `npm ci --prefix server`, then `cp server/.dev.vars.example server/.dev.vars`, set `SETUP_SECRET` (at least 32 bytes), and `cd server && npx wrangler dev`. A stock app build will not connect to a local server; see the sync host note above.

## Tests

```sh
npm test                               # interface and domain (Vitest, jsdom)
npm run lint
npx tsc -b                             # type check
npm run build                          # the script tests and the layout probe read dist/
npx playwright install chromium-headless-shell  # once: the browser the layout probe and its test drive (found in the ms-playwright cache; Playwright is not a project dependency)
npm run test:scripts                   # Node tests for scripts/ and the Linux installer test
npm run layout:probe                   # layout measurements over dist/; about half an hour
node scripts/texts.mjs <from> [<to>]   # words a commit took away or added, over src/; without <to>, the working tree
npm ci --prefix server                 # once, before the server tests
npm test --prefix server               # Worker and Durable Objects in workerd
cargo test --workspace --no-fail-fast  # store, holidays, sync client, Tauri commands
```

CI (`.github/workflows/ci.yml`) runs on every push to `main` and on pull requests: lint, the type check and the Vitest suite on Linux; the script tests; the server tests; clippy and the Rust tests on Linux, macOS and Windows, with clippy for the iOS simulator target on macOS. The layout probe is not part of CI and is run by hand.

`src/log/budget.test.ts` holds timing budgets measured on an Apple silicon Mac; its replay budgets run on macOS only, its size budget everywhere. On a slower or busy machine it can fail with nothing wrong: run it again on its own (`npx vitest run src/log/budget.test.ts`) before reading it as a regression.

Holiday tests that call the real services are marked `#[ignore]` and run only on request (`cargo test -p webboard-core --test holidays -- --ignored`). One of them appends a report to the file named by `WEBBOARD_PROBES_OUT`, which must be an absolute path; it fails if that variable is unset or relative.

## Licence

All rights reserved. The source is published to be read; see LICENSE.
