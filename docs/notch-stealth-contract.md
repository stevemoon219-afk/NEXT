# Notch + Stealth: build contract

Branch `feat/notch-stealth`. If code and this file disagree, this file wins; report the conflict, don't improvise.

## 0. Hard rules

- Stealth is visual discretion for onlookers ONLY. Forbidden: `setContentProtection`, any screen-capture/screen-share exclusion or window-capture trick, process/window-name disguising, network hiding or tunnelling, evading monitoring software. If a step seems to need one, stop and report.
- Don't break the HUD, Live Workspace Panel or Teach Mode Whiteboard.
- No secrets in code. No new dependencies (npm or pip).
- Agents do not commit, build the app, kill processes, or edit files they don't own.

## 1. What exists today

| Thing | Where |
|---|---|
| Electron main / preload | `chat/electron.cjs`, `chat/preload.cjs` (CommonJS; package is `type: module`, so use `.cjs`) |
| HUD window ("panel") | `createPanel/showPanel/hidePanel/togglePanel` in `electron.cjs`, loads `/hud/?widget=1` |
| HUD state | `frontend/src/Next.jsx`, `status`: STANDBY, LISTENING, PROCESSING, SPEAKING, ERROR |
| Speech in | Electron: `recordUntilSilence()` → `POST /stt` (multipart field `audio`) → `{transcript, error?}`. No wake word; the HUD listens continuously once activated. `wake_daemon.py` is a separate double-clap launcher |
| Chat | `POST /chat/stream` `{message, intent, screens[], images[]}` → SSE `data: {json}\n\n`, types `start, thinking, text, tool, media, done, error`. `POST /chat` returns `{reply, tools, media}` |
| Routing to LLM | `backend/main.py` `chat()` / `chat_stream()` → `agent.complete()` / `agent.run()`, then `db.save()` |
| Speech out | `POST /tts` `{text}` → audio bytes |
| History | `GET /memory` → `{messages:[{role, content}]}`, oldest first, last 20 |
| Screens | `GET /screenshot` → `{images:[base64 jpeg], image}` (slow, seconds) |

## 2. File ownership

| Agent | May create/edit |
|---|---|
| Notch (step 2) | `chat/electron/notch/**`, `chat/src/notch/**`, `chat/notch.html` |
| Triggers (step 3) | `chat/electron/stealth/**`, `chat/build/iconStealthTemplate.png`, `chat/build/iconStealthTemplate@2x.png` |
| Commands (step 4) | `backend/commands/**`, `backend/tests/**`, minimal hook in `backend/main.py` |
| Orchestrator only | `chat/electron.cjs`, `chat/preload.cjs`, `chat/package.json`, `chat/vite.config.js`, `frontend/src/Next.jsx`, everything else |

`chat/notch.html` is a second Vite entry (the orchestrator adds it), served at `http://localhost:8000/notch.html`.

## 3. State machine

`state`: `idle | listening | thinking | speaking`. `stealth`: boolean, independent of `state`.

| From | To | When |
|---|---|---|
| idle | listening | mic opened (button, or hands-free heard speech) |
| idle | thinking | text submitted |
| listening | thinking | recording finished with speech |
| listening | idle | silence, cancel, quick hide |
| thinking | speaking | reply ready, stealth off, non-empty text |
| thinking | idle | stealth on, empty reply, command with no reply, error, quick hide |
| speaking | idle | audio ended or failed, quick hide, stealth turned on |
| speaking | listening | user interrupts |

Anything else is ignored. Errors and successes are one-off visual beats (about 1–2.5 s), not states. HUD mapping: STANDBY/ERROR→idle, LISTENING→listening, PROCESSING→thinking, SPEAKING→speaking.

An empty LLM reply must show a short visible notice ("No reply came back."), never silence.

Expanded/collapsed is separate from `state`, local to the island: `collapsed | active | expanded`.

## 4. Mode: single source of truth

Electron main owns `stealth`. Persisted in `<userData>/notch-settings.json`:

```json
{ "stealth": false, "handsFree": false,
  "hotkeyStealth": "Control+Option+N",
  "hotkeySummon": "Control+Option+T", "hotkeyListen": "Control+Option+L",
  "hotkeyQuickHide": "Control+Option+H" }
```

Missing or corrupt file or key → default. Write atomically (temp file + rename). Plain Escape is never registered globally; it collapses the island only while the island has keyboard focus.

### `/api/mode` (command agent)

In-memory mirror `{stealth: bool, rev: int, boot: str}`; `boot` is random per process, `rev` starts at 0, `stealth` at false.

- `GET /api/mode` → mirror.
- `GET /api/mode?wait=<rev>&boot=<boot>` → returns at once if either differs, else on the next change or after 25 s. Must be async (no blocked worker thread) and must stop cleanly when the client disconnects.
- `POST /api/mode` `{"stealth": true|false|"toggle", "source": "electron|command|..."}` → mirror. Same value = no-op: `rev` unchanged, no waiter woken. Invalid body → 400.
- Add `"/api"` to `_AUTH_PATHS`. Register routes above the static mount at the bottom of `main.py`.

### Sync loop (triggers agent)

1. On connect, or when `boot` differs from the last seen: POST the persisted value, store `rev`/`boot` from the response. Main wins.
2. Long-poll. Different `stealth` → apply in main with source `backend`; persist and broadcast, do NOT POST back. Always store the new `rev`.
3. Local change → apply and broadcast immediately, then POST. While a local POST is in flight, ignore poll results; the POST response is the new baseline.
4. Backend down → local triggers keep working; retry with backoff 1 s → 10 s, then step 1.

## 5. Commands (command agent)

`match(text)` returns `None` or `{"command": "stealth", "value": bool}` / `{"command": "hud", "value": bool}`.

- Normalise: lowercase, strip punctuation, collapse whitespace, drop an optional leading "hey/ok/okay", the name (`next`, plus the configured `assistant_name`/`callsign`), and leading/trailing politeness ("please", "now", "can you").
- WHOLE-utterance match only, against an explicit phrase grammar.
  - On: stealth on, stealth mode, stealth mode on, go stealth, turn on stealth (mode), turn stealth (mode) on, enable/activate/enter stealth (mode).
  - Off: the mirror set, plus exit/leave/disable/deactivate/stop stealth (mode).
  - HUD open: open/show/bring up + (me)(the/your) menu, dashboard, hud, panel, full window, and "open next". HUD close: hide/close + same nouns.
- "close next" is already a HUD shutdown phrase: do NOT claim it.
- Must reach the LLM: "how does stealth mode work", "write a story about stealth", "open the menu for that restaurant", "turn stealth on in the game settings".
- "Next. Stealth on." must match.

Hook: first thing in both `/chat` and `/chat/stream`, before history, LLM and `db.save`. Nothing is written to SQLite.

SSE order: `{"type":"command","command":"stealth","value":true}` then `{"type":"done","reply":"","tools":[],"media":null,"command":{"command":"stealth","value":true}}`. `/chat` returns `{reply, tools, media, command}`.
`reply`: `""` for stealth on and both HUD commands; `"Stealth off."` for stealth off.

Stealth commands update the mirror through the same function POST uses. HUD commands change nothing in the backend; the desktop client receiving the event acts on it (phones ignore it).

Client duty on a command: remove the user's message from the visible log, add no assistant message, speak `reply` only if non-empty.

## 6. IPC

| Channel | Direction | Payload |
|---|---|---|
| `mode:changed` | main → all renderers | `{stealth, source}`; source: `hotkey, tray, backend, renderer, startup` |
| `mode:get` | invoke | → `{stealth, handsFree}` |
| `mode:set` | invoke | `{stealth: bool\|"toggle"}` → `{stealth}` |
| `settings:changed` | main → notch | `{handsFree}` |
| `notch:geometry` | main → notch | Geometry (§8) |
| `notch:geometry-get` | invoke | → Geometry |
| `notch:summon` | main → notch | `{focusInput: true}` |
| `notch:quick-hide` | main → notch | none |
| `notch:interactive` | notch → main | `{interactive: bool}`: pointer is over the island |
| `notch:focusable` | notch → main | `{focus: bool}`: take or release keyboard focus |
| `notch:activity` | notch → main | `{state, active: bool}`: an exchange is in progress |
| `hud:open` / `hud:close` | any renderer → main | none |
| `hud:state` | HUD → main | `{state, transcript, response, level}` (level 0–1, at most 20/s) |
| `hud:mirror` | main → notch | same as `hud:state`, or `null` when the HUD no longer owns voice |
| `hud:visibility` | main → HUD | `{visible: bool}` |
| `voice:owner` | main → all renderers | `{owner: "hud"\|"notch"}` |
| `voice:owner-get` | invoke | → `{owner}` |

Existing `panel:*` channels stay unchanged.

### Bridges (orchestrator writes `preload.cjs`)

`onX(cb)` returns an unsubscribe function.

`window.nextNotch` (notch window): `getMode()`, `setStealth(v)`, `onMode(cb)`, `onSettings(cb)`, `getGeometry()`, `onGeometry(cb)`, `onSummon(cb)`, `onQuickHide(cb)`, `setInteractive(bool)`, `setFocus(bool)`, `reportActivity({state, active})`, `onHudMirror(cb)`, `getVoiceOwner()`, `onVoiceOwner(cb)`, `openHud()`, `closeHud()`.

`window.nextDesktop` (HUD): everything it has today, plus `getMode()`, `setStealth(v)`, `onMode(cb)`, `publishState(s)`, `onVisibility(cb)`, `getVoiceOwner()`, `onVoiceOwner(cb)`, `openHud()`, `closeHud()`.

The notch renderer must also load in a plain browser with no `window.nextNotch`: stub it so the UI can be developed and tested. `?demo=1` cycles the states.

## 7. Module exports

```js
// chat/electron/notch/index.cjs
createNotch({ backendUrl, preloadPath, getMode }) => {
  start(),            // call after app ready
  destroy(),
  send(channel, payload),
  summon(),           // show, expand, focus the input
  quickHide(),        // sends notch:quick-hide and releases focus
  setStealth(bool),   // updates window-level click-through
  isActive(),         // last reported notch:activity.active
  onActivity(cb),     // cb({state, active})
  window(),           // BrowserWindow | null
}
// registers its own ipcMain handlers: notch:geometry-get, notch:interactive,
// notch:focusable, notch:activity

// chat/electron/notch/geometry.cjs
readGeometry(display) => Promise<Geometry>

// chat/electron/stealth/index.cjs
createStealth({ userDataPath, backendUrl, iconDir, broadcast,
                onSummon, onQuickHide, onOpenHud, getExtraMenuItems }) => {
  start(),            // call after app ready: tray, shortcuts, sync loop
  destroy(),          // unregisters only its own shortcuts
  get(),              // { stealth, handsFree }
  set(value, source), // bool | "toggle"; returns { stealth }
  onChange(cb),       // cb({stealth, source})
  onSettings(cb),     // cb({handsFree})
  refreshMenu(),
  tray(),
}
// registers ipcMain: mode:get, mode:set.  broadcast(channel, payload) reaches every window.
```

`getExtraMenuItems()` returns the existing items (Keep on Top, Open at Login, Open Full Window) for the tray menu.

The stealth module owns the tray, replacing `createTray`. Menu: Stealth (checkbox, shows accelerator), Quick hide, Open NEXT, Ask NEXT (summon), Always Listening (checkbox, shows accelerator), extras, Quit NEXT. Clicking the icon ONLY shows the menu: use `setContextMenu` and no `click` handler. Icons: `iconTemplate` when off, `iconStealthTemplate` when on; same silhouette size, clearly distinct, template images (22 px and 44 px). Tooltip states the mode. A failed `globalShortcut.register` is logged and shown as a disabled menu line.

## 8. Notch window and geometry

`Geometry = { displayId, hasNotch, screen: {width, height}, notch: {x, y, width, height}, window: {x, y, width, height}, menuBarHeight }`, in points, top-left origin; `notch` is relative to the window.

- Read `NSScreen` through `osascript -l JavaScript` (`execFile`, short timeout): `safeAreaInsets.top`, `auxiliaryTopLeftArea`, `auxiliaryTopRightArea`, matched to Electron's `display.id` by `NSScreenNumber`. Notch width = right.x − (left.x + left.width). Checked on this Mac: screen 1728×1117, notch 185×32 at x 771.5.
- No notch, or the call fails: `hasNotch: false`, centred, height derived from `workArea.y − bounds.y`.
- Use the primary display. Refresh on `display-added`, `display-removed`, `display-metrics-changed` (debounced).

Window: fixed size, transparent, frameless, no shadow, non-resizable, `type: 'panel'`, always on top at a level above full-screen apps and the menu bar, visible on all workspaces including full screen, `skipTaskbar`, `focusable` only while the input is summoned, `backgroundThrottling: false`. Shown with `showInactive()`. Click-through with `setIgnoreMouseEvents(true, {forward: true})`, interactive only while the pointer is over the island. Title stays "NEXT". If the page fails to load, retry every 3 s.

## 9. Island behaviour

- Normal idle: small pill hugging the notch. Listening: waveform from mic level. Thinking: pulse. Speaking: its own animation driven by real audio amplitude (AnalyserNode, or `level` when mirroring the HUD), with the spoken text. Active states float just below the notch. Then an answer card that collapses by itself.
- Click or summon expands it to a widget: previous conversations on top (`GET /memory` plus live turns, scrollable, newest at the bottom), text box with mic and send at the bottom. Escape or clicking away collapses it.
- Stealth idle: black on black in the notch footprint, no glow or motion, fully click-through (no hover either). On a display without a notch it shows nothing except the dot. Stealth cue: one faint dot, visible up close. Summoned in stealth: same widget, muted, no glow. Background activity never expands the island.
- Honour `prefers-reduced-motion`. Animate transform, opacity and size only; no idle animation loop while stealth is idle.

Pipeline (own code in `chat/src/notch/`, reusing the request shapes in §1):

- Always send `intent: "normal"`. Send `screens` only if the message refers to the screen ("my screen", "look at this", "what am I looking at"); otherwise don't call `/screenshot`.
- `CONFIRM:` replies: show the question and wait for a yes/no. Never auto-confirm.
- Strip markdown before TTS. Render replies as text, never raw HTML.
- Always Listening / hands-free (default off, Control+Option+L): switching it on takes one request straight away. After that, local Whisper segments; act only on utterances starting with "Next", or said within 20 s of a spoken exchange. Drop everything else unsent and unlogged.
- Own-voice echo: ignore a transcript that mostly repeats, in order, what NEXT just said. No listening until about 600 ms after speech ends.
- Backend unreachable: say so in the island; don't fail silently.

## 10. HUD visibility and voice owner (orchestrator wires)

- The HUD window is created lazily. It opens only through tray "Open NEXT", `Command+Shift+N`, or the typed/spoken command. Never at launch, never on a plain tray click. Reopening the app from Finder summons the island.
- Turning stealth on, and quick hide, also hide the HUD.
- `owner = "hud"` while the HUD is visible and the notch is not active; otherwise `"notch"`. Only the owner may open the mic. Losing ownership cancels a recording in progress.
- While stealth is on, no reply is spoken by either window; turning it on stops current speech. "Stealth off." is spoken after it turns off by command. Hotkey and tray changes are silent.

## 11. Ideas taken from OpenUltron

Concepts only, reimplemented; no code copied (it is a Windows app, Apache-2.0): eased per-state parameter table, short success/error beats, own-voice echo rejection, instant commands that skip the model.

## 12. QA checklist

1. Typed and spoken "NEXT, stealth on" / "stealth off" work; the §5 counter-examples reach the LLM.
2. Commands never appear in `memory.db` or the visible log, and no LLM request is made.
3. The hotkey toggles in one press with nothing visible.
4. Tray icon and checkbox follow every trigger; all three triggers stay in sync, both directions.
5. Mode survives an app restart and a backend restart; toggling with the backend down works and wins at reconnect.
6. Launch and tray click never open the HUD; the menu item, hotkey and command do.
7. The notch matches real geometry; check with and without an external display, and over a full-screen app.
8. The island never takes focus unless summoned; clicks outside it pass through; stealth idle passes everything.
9. Stealth on: nothing spoken, HUD hidden, idle unnoticeable, dot faint. Quick hide clears at once.
10. Only one window holds the mic; the island animates while the HUD speaks.
11. HUD, Workspace Panel, Teach Whiteboard and the mobile chat still work.
12. The diff contains nothing from §0 and no new dependencies.

Report what could not be tested (real key presses, tray clicks, microphone, external monitor) as untested, not as passed.
