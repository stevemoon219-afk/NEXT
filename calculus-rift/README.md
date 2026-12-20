# Calculus Rift

An interactive browser game that teaches **Calculus I, II, and III** through hands-on puzzles and live simulations — *not* a points-only quiz. You stabilize broken limits, slide tangent lines, fill tanks with Riemann sums, ride gradients downhill, and pay "flux tolls" across vector fields.

Built with **pure HTML + CSS + JavaScript**. No build step, no frameworks, no external assets, no network calls. All graphics are drawn with inline `<canvas>` and SVG-free vector rendering. Progress saves to `localStorage`.

---

## ▶ How to run

1. Download/keep the four files together in one folder:
   - `index.html`
   - `style.css`
   - `script.js`
   - `README.md`
2. **Double-click `index.html`** (or drag it into any modern browser).

That's it. Works offline on **macOS (Safari/Chrome/Firefox)** and **iPad Safari**. The layout is responsive and touch-friendly — sliders, taps, and on-screen buttons all work without a keyboard.

> No server required. If your browser blocks `localStorage` on `file://` (rare), serve the folder with any static server, e.g. `python3 -m http.server` then open `http://localhost:8000`.

---

## 🌍 The nine regions

The world map is a constellation of nine regions, color-coded by course (Calc I = cyan, II = purple, III = gold). Each region has a **visual explanation + intuition**, a **"why this matters"** real-world tie-in, and **three challenges** (beginner → intermediate → advanced) with **step-by-step hints** and a **full reveal-able solution**.

| # | Region | Topic | Signature mechanic |
|---|--------|-------|--------------------|
| 1 | Limit Marshes | Limits & continuity | Slide a marker to the limit value; classify holes vs. jumps via one-sided limits |
| 2 | Tangent Heights | Derivatives | Rotate a tangent line to match `f′`; product/chain-rule forge; velocity from position |
| 3 | Linkage Gorge | Related rates | Animated ripple / sliding ladder / draining cone — solve for the missing rate |
| 4 | Summit Foundry | Optimization | Find critical points; max-area pen; min-cost can with 2nd-derivative test |
| 5 | Accumulation Basin | Integrals | Add Riemann rectangles to fill a tank; FTC evaluation; signed displacement |
| 6 | Taylor Causeway | Series (Calc II) | Add Maclaurin terms to bridge a gap; geometric sum; ratio test |
| 7 | Spiral Reaches | Polar & parametric | Steer a parametric probe; polar→Cartesian; parametric slope `dy/dx` |
| 8 | Gradient Highlands | Multivariable (Calc III) | Pick the steepest-descent direction; partial derivatives; double integral as volume |
| 9 | Flux Gates | Vector fields | Read divergence (source/sink); compute curl; conservative line-integral "toll" |

---

## 🎮 Controls

- **Mouse / touch:** click or tap a region to enter; drag sliders; tap multiple-choice options; press **Check / Verify**.
- **Keyboard:**
  - World map: **← → ↑ ↓** move the selection, **Enter / Space** open the highlighted region.
  - Anywhere: **Esc** steps back (challenge → region → map → title).
  - Answer fields: **Enter** submits.
- **Hints:** every challenge has expandable step-by-step hints and a separately reveal-able full solution, so you can get *exactly* as much help as you want.

## 📚 Extra screens

- **Formula Library** (📚): a searchable reference of ~28 formulas across all topics. Type to filter by name, expression, section, or note.
- **Progress** (📊): challenges solved, stars earned, per-region mastery bars, and a "Rift Stabilized" percentage. A **Reset** button clears your save.
- **Tutorial:** shown automatically on first launch (re-readable any time from the first "Begin Mission" if progress is reset).

---

## ⭐ Scoring & saving

- Solve a challenge to earn up to **3 stars**. Solving via the interactive simulation (not just revealing the answer) is the intended path.
- Everything persists in `localStorage` under the key `calculus_rift_save_v1`, including which regions you've visited, stars per challenge, and whether you've seen the tutorial.

---

## 🧪 Internal test suite

`script.js` includes a self-contained test routine that runs automatically on load and validates the core math the game depends on. **Open your browser's developer console** (Cmd-Option-J in Chrome, Cmd-Option-C in Safari) to see the report. You can also re-run it manually:

```js
runTests()
```

It checks, among other things:

- **Derivative verification** — central-difference `d/dx[x²]=2x`, `d/dx[sin]=cos`, and a product-rule case numerically matched to the analytic answer.
- **Integral estimation** — Simpson's-rule values for `∫₀⁴ x dx = 8`, `∫₀² 3x² dx = 8`, `∫₀³ (t²−2t) dt = 0`, plus an **FTC self-consistency** check that `d/dx ∫₀ˣ cos = cos x`.
- **Gradient direction** — confirms `∇(x²+y²)=(2x,2y)` and that stepping along `−∇f` actually *decreases* `f`.
- **Limits / series** — `sin(3x)/x → 3`, Maclaurin `eˣ(1) → e`, geometric `Σ 3(1/3)ⁿ = 4.5`.
- **Vector calculus** — `div(x,y)=2`, `curl(−y,x)=2`.
- **Answer parser** — fractions, `pi`, and `sqrt` are parsed correctly.

A green `N/N tests passed — all systems nominal 🚀` banner means the engine math is sound.

---

## 🛠 Architecture (for the curious)

- **`REGIONS`** — a data-driven array; each region declares its intuition, visual, "why", and challenges. Each challenge has a `build(host, ch)` that renders its own interactive canvas/controls and calls `ch._win(stars)` on success, plus `hints` and `solution` arrays.
- **`makePlot()`** — a tiny reusable canvas plotting helper (world→pixel transforms, grid/axes, function plotting with discontinuity breaks, dots, arrows, shaded regions). Everything visual is built on it.
- **`M`** — math utilities: numerical derivative (central difference), definite integral (Simpson's rule), factorial, a safe expression parser for answers (`3/2`, `2*pi`, `sqrt(9)`), and tolerant comparison.
- **`Game`** — screen router, world-map renderer, region/challenge views, progress screen, celebration, and keyboard navigation.
- **`Progress`** — localStorage persistence.
- **`Library`** — searchable formula reference.

No dependencies. Total footprint is just the four files.

Enjoy stabilizing the Rift. 🌀
