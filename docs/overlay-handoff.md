# Overlay build: handoff after Phase 2

Branch `feat/overlay-guardian`, December 26, 2026. Phase 2 was committed and installed on December 26, 2026. Steve's hands-on checks are still open.

## Built

- **Lessons** (`backend/tutor.py`): goal, diagnose, hook, teach, try, respond, transfer, close. The backend decides the step, so the model can't skip ahead. All seven modes work, with Derive as the default for math and physics.
- **Learner records** (`backend/learner.py`): evidence, review dates and unfinished lessons in `~/.next/learner.db`. You can view and delete records on the tutor's start screen.
- **Calculator** (`backend/calc.py`): `calculate` for every model call, and the points for plots. It never uses `eval()`.
- **Tutor window** (`chat/electron/tutor/`, `chat/src/tutor/`): draggable, resizable, pinnable, with KaTeX math, plots, force diagrams, step diagrams, real code output, sources and uncertain claims. Answers can be typed, spoken, photographed or drawn.
- **Ways to open it**: `Control + Option + B`, "Next, open the tutor", the menu bar, "Deeper" on a level 3 bubble, "Full lesson" on the third bubble about the same thing in a day, and "Open in tutor" after "teach me ..." in the island, the main window and the phone.
- **Reviews**: at most three, once a day, as a line in the opened island.
- **Notes**: each lesson with a graded or taught step saves to `AI/lessons/YYYY-MM-DD-topic.md`.

## Files changed

New: `backend/` (`calc`, `learner`, `tutor`, `prompts/tutor.md`, `prompts/tutor_rules.md`, `prompts/tutor_plan.md`, `tests/test_tutor.py`), `chat/electron/tutor/`, `chat/src/tutor/`, `chat/tutor.html`.

Changed: `backend/` (`tools`, `main`, `explain`, `commands/__init__`, `tests/test_explain`), `chat/electron.cjs`, `chat/preload.cjs`, `chat/electron/overlay/index.cjs`, `chat/electron/stealth/` (`index`, `settings`, `tray`), `chat/src/notch/`, `chat/src/overlay/`, `chat/src/components/MessageBubble.jsx`, `chat/src/index.css`, `chat/public/sw.js`, `chat/vite.config.js`, `chat/package.json` (`katex`, the one allowed dependency), `frontend/src/Next.jsx`, `frontend/src/components/WhiteboardPanel.jsx`.

## Tests passed, with evidence

- Backend 143 of 143 (96 before). Node 72 of 72 (56 before).
- **Adapts after a wrong answer** (real model, real window): after "I drop the inside and only use the power rule", NEXT named the misconception, then taught the chain rule again as two amplifiers in series instead of repeating the balloon example.
- **Survives a restart**: the app was closed at "Your turn" and reopened on the same step, with the half-written answer still in the box.
- **A whole real lesson** on the product rule reached "learned", set a review for the next day and wrote its note. A second model played Steve.
- **Whole app** (scratch copy, test backend): hotkey opens and closes it, "Deeper" opens it beside the target with a tail, whiteboard, pin, drawing, microphone hand-over between windows, emergency stop hides it at once, and it recovers when the backend goes down and comes back.
- **Idle memory**: 102 MB for the bubble window and 113 MB for the tutor (limit 350 MB). Idle CPU read 0.0%.

### Grading 20 solved problems, 10 with one planted mistake

| Setting | Mistakes found (need 9) | Correct work rejected (limit 1) |
| --- | --- | --- |
| High effort, first version | 9 of 10 | 0 of 10 |
| Medium effort, first version | 10 of 10 | 0 of 10 |
| Medium effort, second version, run 1 | 9 of 10 | 0 of 10 |
| Medium effort, second version, run 2 | 10 of 10 | 0 of 10 |

The first miss had the right feedback but no grade. The second was a broken reply. NEXT now asks again in both cases. The missing-grade fix is in the second version; the broken-reply fix came after these runs and is covered by a unit test only. I wrote the problems and the mistakes myself, so real homework may be harder.

### Speed

With `claude-opus-5`, feedback on an answer starts after about 4 s and finishes in about 9 s (median). A new explanation takes 15 to 25 s, and a lesson's first question 8 to 19 s. The spec sets no targets for these.

## Tests failed or not run

None failed. Not run, because they need Steve's hands or hardware:

- Speaking an answer into the tutor, and saying "Next, open the tutor". Only the hand-over of the microphone was tested.
- Dragging and resizing with a real mouse, including the tail going away.
- A photo of real handwriting. A drawing was attached but not sent for grading.
- The tutor on the real iPhone (tested in a phone-sized window).
- "Open in tutor" in the main window (built, not clicked).
- A real live test on screen (tested with simulated replies).
- A second display, a full-screen app, and VoiceOver.

## Decisions made

- Hook and teach wait for **Continue**, so Steve sets the pace.
- A concept moves one box per lesson, based on how the lesson ended, not once per answer.
- "Learned" needs a correct answer to a new problem on the first try with no hints.
- Practice and Socratic need three right answers in a row before the new situation.
- For homework, the full solution stays locked until Steve has tried once.
- A source is shown only if NEXT really opened that page in the lesson. Otherwise the claim is marked uncertain.
- Programming lessons run code in Anthropic's sandbox, not on this Mac.
- Photos and drawings are never saved. After a backend restart, a photo has to be sent again.
- Three extra actions beyond the spec: `next`, `mode` and `resume`.

## Known limits

- NEXT can still make a slip in its own text: in the product rule lesson it wrote 2 x 4 as 4 in a side question, and corrected itself a step later. Use **I disagree** when a number looks wrong.
- After three misses NEXT tests a prerequisite, but doesn't start a separate lesson on it.
- One lesson shows at a time. The others are under "Unfinished".

## Next phase

Before Phase 3: do the checks under "not run", plus the open ones from Phase 1. Phase 3 is the Guardian.

---

# Phase 1 (earlier, installed)

Branch `feat/overlay-guardian`, December 26, 2026. Phase 1 was committed and installed on December 26, 2026. Steve's hands-on checks are still open.

### Built

- **Finding the target** (`backend/ax.py`): what is under the pointer, or the selected text. It also follows the target, and never reads password fields, excluded apps or private browser windows.
- **Bubbles** (`backend/explain.py`, `backend/prompts/bubble.md`, `chat/src/overlay/Teach.jsx`): outline, tail, three levels, Simpler, Deeper, Show me, Close, and a 10-minute cache.
- **Uncertainty**: below 0.8 the text starts with "This looks like". Below 0.5 NEXT shows two choices when it can find a second target.
- **Ways to start**: `Control + Option + E`, twice quickly to draw a box, "Next, what is this", the menu bar, and hold-Option hover (off by default).
- **Tours** (`backend/prompts/tour.md`): 3 to 7 stops, then one small task with a hint before the answer.
- **Commands** in `parser.py`: explain, tour, tutor, hover on/off, clear.
- **Privacy** (section 9): an eye beside the notch while a picture is on its way to the model, and private windows are blacked out in every screenshot.

### Files changed

New: `backend/ax.py`, `backend/explain.py`, `backend/prompts/bubble.md`, `backend/prompts/tour.md`, `backend/tests/test_explain.py`, `chat/src/overlay/Teach.jsx`.

Changed: `backend/` (`agent`, `approvals`, `computer`, `config`, `main`, `overlay`, `commands/__init__`, `commands/parser`, `tests/test_commands`), `chat/electron.cjs`, `chat/preload.cjs`, `chat/electron/overlay/` (`index`, `emergency`), `chat/electron/stealth/` (`index`, `settings`, `tray`), `chat/src/notch/` (`Notch.jsx`, `engine.js` and its test, `notch.css`), `chat/src/overlay/` (`Overlay.jsx`, `logic.js` and its test, `overlay.css`).

### Tests passed, with evidence

- Backend 96 of 96 (67 before). Node 56 of 56 (49 before).
- **Finding elements: 76 of 80** (the spec asks for 45 of 50): Finder 20, Preview 19, Chrome 19, VS Code 18, of 20 each. "Right" means the control found at the element's centre matched the one macOS lists there. In the four misses NEXT named a control inside or around the listed one.
- **Real bubbles** with the real model in Finder, Preview, Chrome and VS Code. An unlabeled gear got "This looks like a settings icon". A password field got "I don't look at password fields."
- **Selected text, a drawn box and a six-stop tour** worked with the real model.
- **Corners**: the bubble stayed inside the display at all four corners of the main display.
- **Whole app** (scratch copy, test backend): the hotkey registers, double press opens the box tool, Escape closes it, the eye appears and goes away, and the emergency stop hides the bubble at once.

#### Speed, 8 level 1 bubbles with `claude-opus-5`

| Step | Target | Median | Slowest |
| --- | --- | --- | --- |
| Outline | 0.2 s | 0.13 s | 0.23 s |
| First words | 1.5 s | 1.21 s | 1.91 s (2 of 8 were over) |
| Full text | 4 s | 3.27 s | 3.71 s |

These start when the backend gets the request, so the time from the key press to the backend isn't included. Planning a tour took 10.3 and 10.5 s. The spec sets no target for that, but it feels long. `bubble_model` in `backend/config.json` can name a faster model.

### Tests failed or not run

None failed. Not run, because they need Steve's hands or hardware:

- Saying the commands aloud, including "next" during a tour.
- Holding Option for hover teaching, and its switch in the menu bar.
- Doing a tour's last task with a real mouse (tested with simulated clicks).
- A second display, and a full-screen app.
- A bubble following a window while it is dragged or scrolled.
- A real private browser window or password manager (tested with simulated ones).
- `bubble_speak` with real sound, VoiceOver, and Reduce Motion.

### Decisions made

- `confidence` comes first in the model's JSON, so NEXT knows it is unsure before any text shows.
- NEXT doesn't switch on extra accessibility detail in Chrome or VS Code: VS Code then asks whether you use a screen reader. Code in VS Code is therefore explained from a small picture around the pointer.
- From the phone, or with a photo attached, "what is this" stays ordinary chat.
- Extra keys work only while a bubble is open: `Control + Option + Up` (Deeper), `Down` (Simpler), `Escape` (Close). In a tour: the arrow keys and Escape.
- Code checks the tour's task and drops anything like Send, Delete, Buy or Sign in.
- "Clear the bubbles" never closes an approval.
- `excluded_apps` starts with common password managers. **Steve needs to add his banking apps and sites** in `backend/config.json`.

### Known limits

- One bubble or tour at a time.
- The first question to VS Code or Chrome can find little by name, so NEXT uses a picture that time.
- The picture is 500 by 350 points, so labels further away, such as a graph's axes, can be missing. Drawing a box fixes that.
- The code that reads `CONFIRM:` is still there. Remove it once Steve's checks of Phase 1 pass.

---

# Phase 0 (earlier, installed)

Branch `feat/overlay-guardian`, December 25, 2026.

### Built

- **Policy gate** (`backend/policy.py`): every tool call gets a tier in `tools.execute()` before it runs. If the gate itself fails, the tool doesn't run.
- **Approvals** (`backend/approvals.py`): tier 2 and 3 actions wait up to 2 minutes for "Allow once" or "Don't". The stored action runs, not one the model sends again. A click is checked again after approval and cancelled if the control changed.
- **Action log**: `~/.next/actions.db`, kept for 30 days, with the table from section 4. Typed text is logged as a length only.
- **Overlay** (`backend/overlay.py`, `chat/electron/overlay/`, `chat/src/overlay/`): one click-through window per display, which never takes focus.
- **Emergency stop**: `Control + Option + Command + Escape`, or "Stop Everything" in the menu bar. It hides everything first, then asks the backend to stop, then ends the process if there is no answer. It checks that the process really is NEXT's backend before ending it.
- **Remote rules**: `is_remote()` in `main.py`. The phone chat shows approvals while a reply is running (`Approvals.jsx`).
- **Fixes from section 2**: vault paths, secret files, agent count for shell and AppleScript, clicks read the control under the pointer.
- **From section 9**: screenshots are deleted from `/tmp` once read, and `stopsleep.sh` prints only the last 4 characters of the token.

### Files changed

New: `backend/policy.py`, `backend/approvals.py`, `backend/overlay.py`, `backend/tests/test_policy.py`, `backend/tests/test_approvals.py`, `chat/overlay.html`, `chat/electron/overlay/`, `chat/src/overlay/`, `chat/src/components/Approvals.jsx`.

Changed: `backend/agent.py`, `backend/computer.py`, `backend/main.py`, `backend/tools.py`, `backend/system_prompt.md`, `backend/prompts/computer_control.md`, `chat/electron.cjs`, `chat/preload.cjs`, `chat/vite.config.js`, `chat/electron/cursors/index.cjs`, `chat/electron/stealth/` (`index`, `settings`, `tray`), `chat/src/App.jsx`, `chat/src/api.js`, `chat/src/index.css`, `chat/src/notch/engine.js` and its test, `stopsleep.sh`.

### Tests passed, with evidence

- Backend: 67 of 67 (32 before this phase). Node: 44 of 44 (37 before).
- **Gate and exact approval**: `test_approvals.py`, and in a real bubble: "Allow once" wrote the file, "Don't" left it alone.
- **No answer**: with nobody answering, the action doesn't run (tested with a shortened wait).
- **Emergency stop, backend frozen with `kill -STOP`**: bubbles hidden in 1 ms (time for the hide call to return), process ended after 2.3 s.
- **Whole app** (scratch copy, test backend): the stop hotkey registers, its handler hides the bubble in the same tick, and the island says "Everything stopped."
- **Remote**: `/screenshot` is refused and a missing token gets 401, using simulated phone requests.
- **Vault**: `obsidian_write("../../x.md")` is refused, also through a symlink.

### Tests failed or not run

None failed. Phase 0 was installed on December 25, 2026, and Steve then tried it on his Mac. He reports that approving, declining, the emergency stop and typing in Notes during a bubble all work.

Still not run:

- A real phone over Tailscale.
- A second display and a full-screen app.

Steve also found that Always Listening stopped hearing him. That was an older problem in the island, not part of Phase 0: it never reopened a lost microphone, and it ignored speech without "Next" silently. Fixed in `chat/src/notch/engine.js` and `audio.js`, with tests.

### Decisions made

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

### Known limits

- **Stealth mode hides approval bubbles**, as section 5 says, so the action times out unless stealth is turned off or the phone approves it.
- Approving needs the app or the phone. The HUD in a normal browser can't approve.
- A program already running on the Mac could imitate the app and approve something. The gate catches the model's mistakes, not malware.
- Watch mode on the phone gets no pictures now, because `/screenshot` is refused remotely, but its banner still shows.
- From the phone, tier 1 actions such as `remember` ask, and tier 2 actions become tier 3 and need the Mac.
- Not built from section 9: Export and Delete All for the action log.
- The code that reads `CONFIRM:` is still in the HUD, island and phone chat, as planned until Phase 1 passes.
