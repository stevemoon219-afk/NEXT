# Overlay build: handoff after Phase 0

Branch `feat/overlay-guardian`, December 25, 2026.

## Built

- **Policy gate** (`backend/policy.py`): every tool call gets a tier in `tools.execute()` before it runs. If the gate itself fails, the tool doesn't run.
- **Approvals** (`backend/approvals.py`): tier 2 and 3 actions wait up to 2 minutes for "Allow once" or "Don't". The stored action runs, not one the model sends again. A click is checked again after approval and cancelled if the control changed.
- **Action log**: `~/.next/actions.db`, kept for 30 days, with the table from section 4. Typed text is logged as a length only.
- **Overlay** (`backend/overlay.py`, `chat/electron/overlay/`, `chat/src/overlay/`): one click-through window per display, which never takes focus.
- **Emergency stop**: `Control + Option + Command + Escape`, or "Stop Everything" in the menu bar. It hides everything first, then asks the backend to stop, then ends the process if there is no answer. It checks that the process really is NEXT's backend before ending it.
- **Remote rules**: `is_remote()` in `main.py`. The phone chat shows approvals while a reply is running (`Approvals.jsx`).
- **Fixes from section 2**: vault paths, secret files, agent count for shell and AppleScript, clicks read the control under the pointer.
- **From section 9**: screenshots are deleted from `/tmp` once read, and `stopsleep.sh` prints only the last 4 characters of the token.

## Files changed

New: `backend/policy.py`, `backend/approvals.py`, `backend/overlay.py`, `backend/tests/test_policy.py`, `backend/tests/test_approvals.py`, `chat/overlay.html`, `chat/electron/overlay/`, `chat/src/overlay/`, `chat/src/components/Approvals.jsx`.

Changed: `backend/agent.py`, `backend/computer.py`, `backend/main.py`, `backend/tools.py`, `backend/system_prompt.md`, `backend/prompts/computer_control.md`, `chat/electron.cjs`, `chat/preload.cjs`, `chat/vite.config.js`, `chat/electron/cursors/index.cjs`, `chat/electron/stealth/` (`index`, `settings`, `tray`), `chat/src/App.jsx`, `chat/src/api.js`, `chat/src/index.css`, `chat/src/notch/engine.js` and its test, `stopsleep.sh`.

## Tests passed, with evidence

- Backend: 67 of 67 (32 before this phase). Node: 44 of 44 (37 before).
- **Gate and exact approval**: `test_approvals.py`, and in a real bubble: "Allow once" wrote the file, "Don't" left it alone.
- **No answer**: with nobody answering, the action doesn't run (tested with a shortened wait).
- **Emergency stop, backend frozen with `kill -STOP`**: bubbles hidden in 1 ms (time for the hide call to return), process ended after 2.3 s.
- **Whole app** (scratch copy, test backend): the stop hotkey registers, its handler hides the bubble in the same tick, and the island says "Everything stopped."
- **Remote**: `/screenshot` is refused and a missing token gets 401, using simulated phone requests.
- **Vault**: `obsidian_write("../../x.md")` is refused, also through a symlink.

## Tests failed or not run

None failed. These need Steve's hands or permissions this session didn't have:

- Pressing the real hotkey. The handler was called directly.
- Clicking a bubble with the real mouse. Clicks were sent to the page by the test.
- **Reading the control under the pointer in real apps.** The test process had no Accessibility permission, so only the rules around it were tested, with made-up controls.
- **Focus**: typing 200 characters in Notes while bubbles appear. The window reports that it can't take focus.
- A second display, a full-screen app, and a real phone over Tailscale.
- A conversation with the real model using the new prompts.

## Decisions made

- **Stricter than the spec's classifier**: wildcards, `sort -o`, setting the date, `ps e` and programs outside the system folders ask first. More secret locations are refused (`.aws`, shell history, `~/.next/*.db` and others).
- `grep -r` stays tier 0, as the spec's table requires, so values from `backend/.env` are replaced with `[hidden]` in every tool result.
- No tool may write to the gate or call its routes, even with approval.
- An unnamed button, or a point NEXT can't read, asks first.
- `drag`, `fetch_url` and `clipboard_read` aren't in the spec's table, so they ask. `obsidian_list` and `search_image` only read, so they don't.
- While an approval is open, no agent may click, because the click could land on "Allow once".
- "Allow once" works only after 0.7 s, so a click already on its way can't hit it.
- After a stop, old runs never come back. A new request at the Mac lifts the stop; one from the phone doesn't.
- Approval and stop routes refuse remote requests if `NEXT_AUTH_TOKEN` isn't set.
- Only the stop hotkey was added. The other two would do nothing until Phases 1 and 2.

## Known limits

- **Stealth mode hides approval bubbles**, as section 5 says, so the action times out unless stealth is turned off or the phone approves it.
- Approving needs the app or the phone. The HUD in a normal browser can't approve.
- A program already running on the Mac could imitate the app and approve something. The gate catches the model's mistakes, not malware.
- Watch mode on the phone gets no pictures now, because `/screenshot` is refused remotely, but its banner still shows.
- From the phone, tier 1 actions such as `remember` ask, and tier 2 actions become tier 3 and need the Mac.
- Not built from section 9: Export and Delete All for the action log, the eye icon, and the browser and excluded-app privacy rules.
- The code that reads `CONFIRM:` is still in the HUD, island and phone chat, as planned until Phase 1 passes.

## Next phase

Before Phase 1: run `./build.sh`, restart the backend and rebuild NEXT.app, then do the checks under "not run". Phase 1 is small bubbles: `ax.py`, `explain.py`, new commands, hover and tours (sections 5 and 9). `Probe` in `computer.py` is the start of `ax.py`.
