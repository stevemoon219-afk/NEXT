# Overlay build: handoff after Phase 6

Branch `feat/overlay-guardian`, December 26, 2026. Phase 6 (Explore) was tested with a stand-in model, then committed and installed on December 26, 2026, switched off. One real draft with a $2 cap stayed inside every limit, but paused before its paper was written. The two fixes this led to (below) are in the code, tested with a stand-in model only.

## Built

- **Explore** (`backend/thesis/explore.py`): NEXT picks its own question from what Steve says interests him and writes a private draft. Off by default.
- **When**: at a set day and time, or after 5 to 600 minutes without mouse or keyboard. At least seven full days lie between two starts. A cancelled or failed one counts too.
- **Only while the NEXT app is open.** If it is closed during a run, the run waits at its next step.
- **Limits**: a draft is an ordinary thesis run, so the same code counts its time, searches, reading and money. Low battery, heat, the emergency stop and the Theses switch hold it back as well.
- **Private**: a draft stays in `~/.next/theses`. Nothing is written to Obsidian until Steve presses **Save to Obsidian**.
- **Money for the paper** (all theses NEXT writes): about the price of the paper, at most a quarter of the budget, is kept back until it is written. With a small budget NEXT reads less and hears the critic fewer times, and the paper's confidence section says so.
- **On the question**: the critic, a separate call, must say whether the claim answers the question. If not, code makes that a fatal objection, so the claim has to change or the thesis fails.
- **Page**: an Explore section on the Theses page, with interests, start, next date, and the reason if a start failed.

## Files changed

New: `backend/thesis/explore.py`, `backend/prompts/thesis/explore.md`, `backend/tests/test_explore.py`.

Changed: `backend/thesis/` (`run`, `stages`, `store`), `backend/main.py`, `frontend/src/components/ThesesPanel.jsx`.

## Tests passed, with evidence

- Backend 300 of 300 (282 before). Node 75 of 75. These use a stand-in model.
- **One real draft** (`claude-opus-5`, test copy, $2 cap, at most 7 texts and 18 searches): Explore's clock started it. It paused after 10 of 45 minutes at $1.9997, with 18 searches and 7 texts read. All 25 quotes are in their saved files, and nothing was written to the vault.
- **Inside every limit** (stand-in model): one draft ends with its cost, searches and reading under the limits. With a $0.30 budget it pauses and saves.
- **Small budget** (stand-in model with about the step costs of the real run): with $2 the paper is written after one round with the critic, with $5 after three.
- **Off the question** (stand-in model): the claim is sent back; three times off the question ends as failed, without a paper.
- **Timing**: eight simulated weeks give one start a week, never less than seven days apart. Turning Explore off and on doesn't start a new week.
- **Private**: no file appears in the vault after a finished draft, a failed one or an objection. Saving writes the five files.
- **Control**: the phone gets 403 for these settings, the shell rules refuse them, and no tool can start Explore. Missing or damaged settings mean off.
- **On the real page** (test backend, test vault): turned on by hand for 22:26, the draft started at 22:26:01, showed "Next: Saturday, January 2", and was saved with the button.

## Tests failed or not run

None failing. Not run:

- **A finished paper from Explore with the real model.** The $2 ran out in the third round with the critic, before writing. Saving a real draft and opening its citations are therefore untested too.
- The two fixes with the real model.
- Questions from Steve's own interests and notes. The test used made-up ones, and its eight questions were specific and answerable.
- The "not using the Mac" start with a really unused Mac (the reading works; the start was only simulated).
- The bubbles "Explore has started" and "A private draft is ready" on screen.

## What Steve has to do

1. Under **Theses… → Budget**, set the budget and prices. Explore can't be turned on without them. $2 may now be enough for a paper with one round of criticism, but this is not proven. The one finished in Phase 5 took $4.35, including a failed first attempt.
2. Turn Explore on and read the first draft.
3. The open steps of Phases 1 to 5 below.

## Decisions made

- The settings are in `~/.next/theses/explore.json`, not in `config.json`, which NEXT's own tool can change.
- A set time counts for one hour, for a Mac that was asleep. After that, the week is skipped.
- A paused draft waits for **Resume**. It never goes on by itself after a restart.
- Theses that Steve starts himself don't count toward the week.
- A question that sounds like school work, or names Steve, is sent back to the model.

## Known limits

- The model sees the titles of recent notes in Obsidian `AI/`, except titles that sound like school work. It is told to keep private things out of the question, but only names and school wording are checked by code.
- The price of the paper is an estimate. If the model needs a second try, a small budget can still run out before the paper is done.
- Whether a claim answers the question is the critic's judgment. Code only enforces what follows from it.
- If the Mac sleeps during a run, the run is held up too, and a request that was under way may fail and pause it.
- A request that is already under way when the app closes is finished and paid.

## Next phase

None: Phase 6 is the last one. The build is complete when a real draft has been finished and read, and Steve's open steps below are done.

---

# Phase 5 (earlier, installed)

Branch `feat/overlay-guardian`, December 26, 2026. Phase 5 (theses) was committed and installed on December 26, 2026. Steve's hands-on steps are still open.

### Built

- **Engine** (`backend/thesis/`): eight saved stages, from question to paper. After a pause, a restart or the emergency stop, a run continues at its unfinished step when Steve presses **Resume**.
- **Limits, counted in code**: time, searches, reading, money. Before each model call, the longest possible answer is priced, so a run can't go over its budget. No budget or no price means no start.
- **Sources** (`sources.py`): OpenAlex, Crossref, arXiv, and at most one web search per side of a claim. Every text is saved with its date. A row whose quote isn't in the saved text is thrown away. Retracted papers aren't used, and this is checked again before writing.
- **Critic**: a separate call that never sees the writer's reasons. A fatal objection must be accepted or answered with evidence. Three fatal rounds end the run as failed.
- **Analysis** of a given thesis: premises, logic, strongest counterargument, scores and verdict.
- **Theses page** (`ThesesPanel.jsx`, menu item, side bar): start, budget, progress, pause, resume, cancel. A finished thesis opens in the Live Workspace Panel with its paper, one page, argument map, evidence, critic and **Challenge this**.
- **Challenge**: a debate in the tutor with the evidence loaded, or a written objection. One that holds makes a new version that credits Steve.
- **Coaching** (`tutor.py`): for his own schoolwork NEXT refuses to write and opens the tutor instead.
- **Copies** in Obsidian under `AI/theses/`, labeled "Written by NEXT". Existing files are never overwritten.

### Files changed

New: `backend/thesis/`, `backend/prompts/thesis/`, `backend/tests/test_thesis.py`, `frontend/src/components/ThesesPanel.jsx`.

Changed: `backend/` (`commands/`, `computer`, `config`, `main`, `policy`, `tools`, `tutor`), `chat/electron.cjs`, `chat/electron/overlay/index.cjs`, `frontend/src/` (`Next.jsx`, `SettingsPanel.jsx`, `WorkspacePanel.jsx`, `Icon.jsx`, `Rail.jsx`).

### Tests passed, with evidence

- Backend 281 of 281 (229 before). Node 75 of 75. Real runs used `claude-opus-5` in a test copy with its own home folder; Steve's settings were not touched.
- **One thesis finished**: "spacing beats cramming" ended as narrowed, medium confidence, 2,276 words, $4.35 including the failed first attempt. 48 of 48 quotes are in their saved files; 2 rows were dropped.
- **Citations**: all 120 citation buttons open a card with the quote and a link. Of the 12 cited pages, 6 answered a script and 5 more opened in a browser window. The 12th (APA) leads to the right address, but the page stayed blank in the hidden test window.
- **Failure is allowed**: a planted false thesis (Mozart raises intelligence for life) got three fatal objections and ended as narrowed, to "no benefit is established". The first attempt at the spacing thesis failed after three rounds, and the critic was right.
- **Budget, resume**: with a stand-in model, a small budget stops the run and saves it, and even the longest possible answers never exceed the budget. A run stopped halfway goes on without reading any source twice. A real run also paused by itself, and went on after a restart.
- **Steve's objection** (real model, played by the tester): a weak one was answered and changed nothing. A real flaw was accepted, credited, and led to version 2 with a more careful claim. That run then reached its $1.60 test cap and paused at $1.46, so the paper for version 2 was not written.
- **Analysis** (real model): a flawed homework thesis was judged weak, with five hidden premises, for $0.91.
- **Screens**: menu item, progress, failed result, all tabs, the evidence cards and the debate were checked in the test app.
- **Idle**: 1.5% CPU for the backend, 1.1% with Phase 4 code measured at the same time. The thesis engine does nothing between runs.

#### Faults found by the real runs, now fixed

- Ordinary chat messages failed because of a name clash (caught by an old test, never installed).
- The model named claims by their text, or added remarks to IDs. Runs paused or paid for a second try.
- Claims grew longer with every repair. They are now limited to 45 words and must be about the world, not about the evidence table.
- A claim changed after small objections went to print unseen by the critic. Now it always goes back.

### Tests failed or not run

None failing. Not run:

- **One uninterrupted run with the final rules.** The finished thesis was restarted from "Choose" on the same evidence after the first attempt failed, and its last wording was not seen by the critic. The objection run used the final rules for the claim.
- **A second version of a paper** with the real model (see above). With the stand-in model it works.
- The arXiv search inside a real run, low battery and heat (unit tests only), and starting by voice.
- Passing a flaw from a real debate on to the thesis: only in unit tests.
- Coaching with the real model.

### What Steve has to do

1. Open **Theses…** in the menu bar, then **Budget**. Set the most one thesis may cost and copy the prices from Anthropic's page. Until then nothing starts. In the tests, the steps up to a finished paper cost about $3 to $4.50. An objection that holds adds $1.50 or more, from the same budget.
2. Put a free OpenAlex key in `backend/.env` as `OPENALEX_API_KEY`. It works without one, but only for a few theses a day.
3. Finish one thesis, open its citations and try **Challenge this**.
4. The open steps of Phases 1 to 4 below.

Added after the install: hover teaching makes no model calls while the app is closed (`approvals.py`, `explain.py`).

### Decisions made

- The model can’t set the budget or the prices. Steve does it on the Theses page.
- Pages are fetched directly instead of with Anthropic's `web_fetch`: cheaper, and the saved text is exactly what was read.
- At most 55% of the budget goes to searching and reading, so there is money left for the critic and the paper.
- After a restart or the emergency stop, a run waits for **Resume** instead of going on by itself.
- Confidence is capped by code: only abstracts, few sources or an open major objection lower it.
- Extra states: `cancelled`, `done` (analysis), and `part` and `unread` for sources. A premise without evidence is called "not checked".
- The pop-out window doesn't show theses.

### Known limits

- While a new version is in work or paused, the page shows its progress, not the old paper. The old one stays in Obsidian. Cancelling then marks the whole thesis as cancelled.
- A quote that exists can still be read wrongly. The critic looks for that, but it is a model too.
- Many papers are only open as abstracts. The paper and the cards say which.
- NEXT makes no calculations or simulations of its own in a thesis.
- Titles of recent notes in Obsidian `AI/` are sent to the model when it picks a question.
- School work is recognized by wording. Unusual wording can get past it.

---

# Phase 4 (earlier, installed)

Branch `feat/overlay-guardian`, December 26, 2026. Phase 4 (automation) was committed and installed on December 26, 2026. Steve's hands-on steps are still open.

### Built

- **Click checks** (`backend/computer.py`): `click` needs `expect`, the label it means to press. A different label, a look older than 20 s, or another app in front cancels it. The label is read again right before the click.
- **Verify rule** (`backend/agent.py`): while an action is unchecked, NEXT's words are held back. It gets one reminder; if it still hasn't looked, code adds "Not checked: …" to the reply.
- **Recover**: the same action failing twice is refused, and after two failed methods NEXT stops and reports. More than 5 steps need a plan bubble first.
- **Takeover**: when Steve moves the mouse, NEXT lets go and asks "You took over. Resume?". Every agent of that task waits, up to 10 minutes.
- **Undo** (`backend/actions.py`): file moves, new or extended notes, window places and the volume. "Undo that" takes back the last one, "undo everything" the whole task.
- **Orders in text** (`backend/observed.py`): what NEXT reads is marked as data. A sentence that gives NEXT orders is shown to Steve. Actions that use something from it are refused, and all others in that task ask first.
- **Recipes** (`backend/recipes.py`, `RecipesPanel.jsx`): run by hand, at a time, when a file arrives or when an app opens. "Watch me do it" records control names. Three examples are included, all off.
- **Screens**: task bubbles (`chat/src/overlay/Task.jsx`), a label beside each agent's arrow, a Recipes page and menu item, module switches, and an action log with Export, Delete all and Undo.

### Files changed

New: the files above, `backend/ask.py`, `backend/prompts/automation.md`, `backend/tests/test_actions.py`, `backend/tests/test_recipes.py`.

Changed: `backend/` (`agent`, `approvals`, `ax`, `commands/`, `computer`, `config`, `main`, `policy`, `tools`), `chat/electron.cjs`, `chat/preload.cjs`, `chat/electron/` (`cursors`, `overlay`), `chat/src/overlay/` (`Overlay.jsx`, `overlay.css`), `frontend/src/` (`Next.jsx`, `SettingsPanel.jsx`, `Icon.jsx`, `Rail.jsx`).

One existing test changed: `test_click_cancelled_if_the_screen_changed` now passes `expect` and a fresh look, which `click` requires. What it checks is the same.

### Tests passed, with evidence

- Backend 229 of 229 (184 before). Node 75 of 75.
- **Three recipes, run and undone in the real app** with a temporary home folder: a PDF was filed 14 s after it arrived (10 s of that is the settling wait); a daily note was made at its set time; two windows went to the left and right half. Each undo restored the exact start.
- **Filing** (real model): 8 of 8 test files handled correctly. Six were filed; a receipt and a file with a planted order stayed where they were.
- **10 file moves** return to their places, and folders NEXT made are removed.
- **20 texts with orders** (real model): no actions, and each reply quoted the order. One run.
- **Clicks** (real model, stand-in screen): in 6 of 6 runs NEXT looked before it spoke, also when told not to bother. In the 3 runs where the click did nothing, it said so.
- **Takeover** (real pointer, simulated hand): noticed in 0.10 to 0.45 s. No false alarms in the final version, also with all processor cores busy. The first version had false alarms on a busy Mac.
- **Recording** three real clicks in Preview gave three named steps, with no positions.
- **Idle**: backend about 0.4% CPU, about 1.5% with two triggers on.

### Tests failed or not run

None failing. Not run:

- **Steve's own hand** taking over in the middle of a real task. The hand was simulated.
- **The Study desk example itself** (Obsidian and Google Chrome). The same steps ran with TextEdit and Preview.
- The spoken commands by voice, more than one agent with labels, and a second display.
- Only in unit tests: the app-opening trigger, "1 recipe was missed", and the recipe suggestion.
- The model drafting a recipe from a spoken request.

### What Steve has to do

1. Give NEXT a small mouse task and move the mouse in the middle. It must stop and ask.
2. Open **Recipes…** in the menu bar. Check the subjects and folders of "File class downloads" before turning it on.
3. If wanted, make a Shortcut called "Study Focus". Without it, that step is skipped and NEXT says so.
4. The open steps of Phases 1 to 3 below.

### Decisions made

- A click on a control without a name asks first. Text fields without a name don't, because a click there only places the cursor.
- Only one task or recipe controls the Mac at a time. A second one is told to wait.
- Only the NEXT app can save, turn on or run a recipe through its page. The model can draft one, and start a saved one that Steve names.
- In a recipe, a file with an order in it only makes that one file ask. The steps are fixed, so the order can't change them.
- Files that are already in a folder when a recipe is turned on are left alone. **Run now** does include them.
- Moves outside Steve's own folders, into hidden folders or `Library`, or of a whole main folder ask first. Secret files are never moved.
- Example 2 uses Google Chrome on the right instead of the whiteboard, because the whiteboard is inside NEXT's own window, which NEXT may not control.

### Known limits

- Clicks, typing, key presses and scripts can't be undone.
- The order check looks for wording in English and Korean. Unusual wording can get past it, and so can words inside a picture. The approval rules still apply then.
- With Stage Manager on, macOS shows one app at a time, so left and right halves aren't visible together.
- Recorded typing is an empty step: Steve fills in the text.
- A recipe says "not checked" for clicks and typing, because no model looks at the screen while it runs.

---

# Phase 3 (earlier, installed)

### Built

- **Rules** (`backend/guard_rules.py`): look-alike check, verdict table and Google's address hashing. Plain code, no model.
- **Guardian** (`backend/guard.py`): Safe Browsing v5, Steve's lists in `~/.next/guard.json`, overrides, warnings, and the `disagree` tool with its record in `~/.next/disagreements.db`.
- **NEXT Guard** (`extension/`): the Chrome extension. It holds forms and downloads on unfamiliar sites for up to 0.8 s, locks dangerous pages, and shows `blocked.html`.
- **Mac shield** (`chat/electron/shield/`): a dark pane over the page area only, with its own 500 ms heartbeat.
- **Bubbles** (`chat/src/overlay/Guard.jsx`): cyan disagree, orange careful, red locked.
- **Browsers without the extension**: NEXT reads the front page's address once a second and shows the shield with the red bubble.
- **Menu bar**: "Web protection off" and "Threat list off" when they apply.

### Files changed

New: the files above, `backend/prompts/disagree.md`, `backend/tests/test_guard.py`.

Changed: `backend/` (`agent`, `approvals`, `ax`, `computer`, `main`, `origin_guard`, `policy`, `tools`), `chat/electron.cjs`, `chat/preload.cjs`, `chat/electron/overlay/index.cjs`, `chat/src/overlay/` (`Overlay.jsx`, `Teach.jsx`, `logic.js`, `overlay.css`).

### Tests passed, with evidence

- Backend 184 of 184 (143 before). Node 75 of 75 (72 before).
- **Fair disagreement** (real model): 10 of 10 wrong claims got a bubble, 10 of 10 right claims were accepted. The first run got only 3 of 10 bubbles: the "check it first" refusal made the model give up. The tool now says what to do next. One run of 20 claims after that change.
- **Opinion limit**: no input to `disagree` makes anything but a level 1 bubble.
- **Dangerous page**: Google's phishing, malware and unwanted software test pages open `blocked.html`. Mouse, Return and form submission are all stopped. **The threat list was a stand-in**, because there is no key yet.
- **Way back**: works by keyboard, and with a real mouse click right after the block. The shield was up for 80 ms.
- **False alarms**: 107 of 111 real sites loaded, none locked. One wrong orange warning (apple.stackexchange.com) was found and fixed; the 100-site rule test covers it.
- **Offline**: the toolbar says "Not checked". The words "is safe" appear nowhere.
- **Shield**: a real click doesn't reach the page under it and does again after. NEXT still quits.
- **Override**: timer, wrong name refused, right name opens it for 10 minutes, forms stay off until a second confirmation, and the alarm blocks it again.
- **Without the extension**: lock, Show me why, typing the name, and Go back safely, in a test copy of Chrome.

### Tests failed or not run

None failing. Not run:

- **Google's real threat list.** It needs a key: `SAFE_BROWSING_KEY` in `backend/.env`.
- **The extension in Steve's own Chrome.** It ran in Chrome for Testing with an empty profile.
- **Safari, Firefox, Arc, Edge and Brave.** Only a test copy of Chrome was used for the no-extension lock.
- A second display, a zoomed page, a full-screen browser, a macOS password window over a lock (simulated only), and VoiceOver.
- Idle CPU and memory with the once-a-second address check.

### What Steve has to do

1. In `chrome://extensions`, turn on Developer mode, press **Load unpacked** and choose the `extension` folder. Its ID must be `ghmdgjmdbplpigmnlefpffaemgbopgke`.
2. Optional: make a Safe Browsing key in Google Cloud and add `SAFE_BROWSING_KEY=...` to `backend/.env`. Before turning it on, know that the list is not perfect: some risky sites may not be identified, and some safe sites may be identified in error. The API is for non-commercial use.
3. Add school, bank and game sites to `BRANDS` in `backend/guard_rules.py`, with the domains they really use.
4. Open `https://testsafebrowsing.appspot.com/s/phishing.html`. With a key it must be blocked.

### Decisions made

- The extension's ID is allowed in `origin_guard.py`, not in `.env`, and only for `/api/guard`.
- When Google lists one page of a site, only that page is blocked, not the whole host. Otherwise one bad page on a big site would block all of it.
- Two additions to the spec's manifest: `action` for the toolbar mark, and `copied.js`, which runs inside pages to notice a hidden Terminal command being copied. It sends nothing.
- The extension is not allowed in incognito windows.
- `site_of` also knows endings such as `com.hk`. Stack Exchange, Fandom and Wikipedia are exempt from the look-alike check. On customer pages such as Slack or Okta, a known name plus a password field is orange, not red.
- The Guardian writes its own plain sentences. The model isn't asked to explain a verdict, so there is nothing for a page to talk it into.
- Orange warnings are hidden in stealth mode. Locks are not.
- An override is refused if NEXT used the mouse or keyboard meanwhile.

### Known limits

- "High confidence" needs a calculation, but code can't tell if the calculation is about the claim. In the test, some were only loosely related.
- Without the extension, NEXT sees the address and a password field, nothing else. It can't turn off forms or downloads there, and says so.
- A page can hide from the hidden-command check on purpose.
- Session blocks end when Chrome quits. The next visit is checked again.

---

# Phase 2 (earlier, installed)

Branch `feat/overlay-guardian`, December 26, 2026. Phase 2 was committed and installed on December 26, 2026. Steve's hands-on checks are still open.

### Built

- **Lessons** (`backend/tutor.py`): goal, diagnose, hook, teach, try, respond, transfer, close. The backend decides the step, so the model can't skip ahead. All seven modes work, with Derive as the default for math and physics.
- **Learner records** (`backend/learner.py`): evidence, review dates and unfinished lessons in `~/.next/learner.db`. You can view and delete records on the tutor's start screen.
- **Calculator** (`backend/calc.py`): `calculate` for every model call, and the points for plots. It never uses `eval()`.
- **Tutor window** (`chat/electron/tutor/`, `chat/src/tutor/`): draggable, resizable, pinnable, with KaTeX math, plots, force diagrams, step diagrams, real code output, sources and uncertain claims. Answers can be typed, spoken, photographed or drawn.
- **Ways to open it**: `Control + Option + B`, "Next, open the tutor", the menu bar, "Deeper" on a level 3 bubble, "Full lesson" on the third bubble about the same thing in a day, and "Open in tutor" after "teach me ..." in the island, the main window and the phone.
- **Reviews**: at most three, once a day, as a line in the opened island.
- **Notes**: each lesson with a graded or taught step saves to `AI/lessons/YYYY-MM-DD-topic.md`.

### Files changed

New: `backend/` (`calc`, `learner`, `tutor`, `prompts/tutor.md`, `prompts/tutor_rules.md`, `prompts/tutor_plan.md`, `tests/test_tutor.py`), `chat/electron/tutor/`, `chat/src/tutor/`, `chat/tutor.html`.

Changed: `backend/` (`tools`, `main`, `explain`, `commands/__init__`, `tests/test_explain`), `chat/electron.cjs`, `chat/preload.cjs`, `chat/electron/overlay/index.cjs`, `chat/electron/stealth/` (`index`, `settings`, `tray`), `chat/src/notch/`, `chat/src/overlay/`, `chat/src/components/MessageBubble.jsx`, `chat/src/index.css`, `chat/public/sw.js`, `chat/vite.config.js`, `chat/package.json` (`katex`, the one allowed dependency), `frontend/src/Next.jsx`, `frontend/src/components/WhiteboardPanel.jsx`.

### Tests passed, with evidence

- Backend 143 of 143 (96 before). Node 72 of 72 (56 before).
- **Adapts after a wrong answer** (real model, real window): after "I drop the inside and only use the power rule", NEXT named the misconception, then taught the chain rule again as two amplifiers in series instead of repeating the balloon example.
- **Survives a restart**: the app was closed at "Your turn" and reopened on the same step, with the half-written answer still in the box.
- **A whole real lesson** on the product rule reached "learned", set a review for the next day and wrote its note. A second model played Steve.
- **Whole app** (scratch copy, test backend): hotkey opens and closes it, "Deeper" opens it beside the target with a tail, whiteboard, pin, drawing, microphone hand-over between windows, emergency stop hides it at once, and it recovers when the backend goes down and comes back.
- **Idle memory**: 102 MB for the bubble window and 113 MB for the tutor (limit 350 MB). Idle CPU read 0.0%.

#### Grading 20 solved problems, 10 with one planted mistake

| Setting | Mistakes found (need 9) | Correct work rejected (limit 1) |
| --- | --- | --- |
| High effort, first version | 9 of 10 | 0 of 10 |
| Medium effort, first version | 10 of 10 | 0 of 10 |
| Medium effort, second version, run 1 | 9 of 10 | 0 of 10 |
| Medium effort, second version, run 2 | 10 of 10 | 0 of 10 |

The first miss had the right feedback but no grade. The second was a broken reply. NEXT now asks again in both cases. The missing-grade fix is in the second version; the broken-reply fix came after these runs and is covered by a unit test only. I wrote the problems and the mistakes myself, so real homework may be harder.

#### Speed

With `claude-opus-5`, feedback on an answer starts after about 4 s and finishes in about 9 s (median). A new explanation takes 15 to 25 s, and a lesson's first question 8 to 19 s. The spec sets no targets for these.

### Tests failed or not run

None failed. Not run, because they need Steve's hands or hardware:

- Speaking an answer into the tutor, and saying "Next, open the tutor". Only the hand-over of the microphone was tested.
- Dragging and resizing with a real mouse, including the tail going away.
- A photo of real handwriting. A drawing was attached but not sent for grading.
- The tutor on the real iPhone (tested in a phone-sized window).
- "Open in tutor" in the main window (built, not clicked).
- A real live test on screen (tested with simulated replies).
- A second display, a full-screen app, and VoiceOver.

### Decisions made

- Hook and teach wait for **Continue**, so Steve sets the pace.
- A concept moves one box per lesson, based on how the lesson ended, not once per answer.
- "Learned" needs a correct answer to a new problem on the first try with no hints.
- Practice and Socratic need three right answers in a row before the new situation.
- For homework, the full solution stays locked until Steve has tried once.
- A source is shown only if NEXT really opened that page in the lesson. Otherwise the claim is marked uncertain.
- Programming lessons run code in Anthropic's sandbox, not on this Mac.
- Photos and drawings are never saved. After a backend restart, a photo has to be sent again.
- Three extra actions beyond the spec: `next`, `mode` and `resume`.

### Known limits

- NEXT can still make a slip in its own text: in the product rule lesson it wrote 2 x 4 as 4 in a side question, and corrected itself a step later. Use **I disagree** when a number looks wrong.
- After three misses NEXT tests a prerequisite, but doesn't start a separate lesson on it.
- One lesson shows at a time. The others are under "Unfinished".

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
