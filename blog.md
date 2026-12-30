# Building MarkovDancing: Turning Salsa Partner Dancing Into a 3D Markov Chain

*A build log of how a dance-floor observation turned into a 3D visualizer, a motion-capture importer, and a move-editing studio.*

<p align="center">
  <img src="docs/media/endless-dance.gif" alt="MarkovDancing Endless Mode improvisation demo" width="840" />
</p>

---

## The Spark

Anyone who dances Salsa or Bachata long enough notices something structural: partner dancing is a **Markov chain**.

You don't transition from any arbitrary move into any other move. What you can lead next depends entirely on your current physical boundary state—which handhold you're in (`Closed`, `Open L-to-R`, `Two-Hand`, `Crossed R-to-R`, `Hammerlock`, or separated `Shine`), which way the dancers are facing, and whether you're on Beat 1 or Beat 5 of the 8-count bar.

```mermaid
flowchart LR
  Closed["Closed Hold (Closed_B1)"] <-->|"Dile Que No / Return"| Open1["Open L↔R (Open_L2R_B1)"]
  Open1 <-->|"Catch 2H / Release"| Open2["Open 2H (Open_2H_B1)"]
  Open1 <-->|"Crossed Throw / Check"| CrossR["Crossed R↔R (Crossed_R2R_B1)"]
  Open2 <-->|"Crossed Wrap"| Cross2["Crossed 2H (Crossed_2H_B1)"]
  Open1 -->|"Hammerlock Prep"| HL["Hammerlock L/R"]
  HL -->|"Enchufla / Turn Out"| Open1
  Open1 <-->|"Break Apart / Reconnect"| Shine["Solo Shine (Shine_B1)"]
  Shine -->|"Lady/Man Styling"| Shine
```

The idea for **MarkovDancing** was simple:
1. Put **two 3D dancers** on a virtual floor moving to a metronome.
2. At every Markov decision point, prompt the user with the **legal next moves** from the current state (or let a weighted random walk improvise).
3. Record choices into a choreography that can be replayed—and let the system **learn more moves** over time instead of hand-animating everything forever.

---

## Iteration 1 (Dec 14, 2026): Cutting Scope & Solving the Two-Body Problem

The very first realization during planning was that **two-person 3D animation is the real bottleneck**, not the Markov math.

Animating realistic rigged GLTF humanoids holding hands requires complex inverse kinematics, mesh skinning, and matching skeletons. For a one-shot MVP, that would stall progress before a single step ever played.

### Key Decisions Taken
* **Salsa On1 first:** Focused exclusively on Salsa On1 (`1 2 3 - 5 6 7 -`), while keeping `"bachata"` in `DanceStyle` (`src/types/dance.ts`) for later.
* **15-joint low-poly capsule mannequins:** Instead of animating fingers, toes, and skinned meshes, each dancer is represented by 15 3D joint positions (`pelvis`, `chest`, `head`, plus L/R shoulders, elbows, wrists, hips, knees, ankles) rendered with spheres and cylinders in `src/components/DanceStage.tsx`. Zero Blender rigging required, and the joints map 1:1 to standard pose estimators.
* **Web Audio metronome over MP3 beat-syncing:** `SalsaMetronome` (`src/engine/metronome.ts`) synthesizes accented clicks on Beats 1 and 5, soft clicks on 2, 3, 6, 7, and rests on 4 and 8.
* **Single-move video upload scope:** Scoped `ingest/extract_move.py` down from slicing multi-minute YouTube videos to accepting short single-move clips.

### Result
We scaffolded the React + TypeScript + React Three Fiber project (`PLAN.md`, `package.json`, `DanceMarkovGraph`, `DanceStage`, `ControlPanel`), resolved a React types version mismatch (`@types/react` / `@types/react-dom` set to `^18.3.0`), and launched the first live dev server on `http://localhost:5173/`.

Later that same day, we replaced the initial placeholder neutral poses in `src/data/starterMoves.ts` with **11 parametric Salsa On1 moves** sampled at half-beat resolution—covering *Basic Step*, *Side Basic (Cucaracha)*, *Open Break*, *Follow Right Turn*, *Follow Left (Inside) Turn*, *Open Basic*, *Lead Right Turn*, *Return to Closed*, *Cross-Body Lead* (with `deltaYaw: Math.PI` slot rotation), *Catch Two Hands*, and *Two-Hand Check & Close*.

![Choreo Performance Screen](docs/media/screen1-choreo-closed.png)
*The main Choreo / Performance view (`Closed_B1`) showing the 15-joint mannequins, 8-beat Salsa On1 metronome, next-move probabilities, and live Markov HUD.*

---

## Iteration 2 (Dec 16, 2026): The CoMPAS3D Breakthrough & Empirical Learning

The biggest question after getting the starter moves working was: **how do we feed the system real moves without hand-keyframing every pattern or fighting noisy monocular video?**

The turning point came from finding **`Rosie-Lab/compas3d`** (**CoMPAS3D**: *Complex Multi-Level Person-Interaction Annotated Salsa Dataset*) on Hugging Face (`CC BY-NC 4.0`). Inspecting `Pair1/Pair1_song1_take1` revealed:
* 30 fps Vicon motion capture stored as SMPL-X `.npz` files (`poses` `(4525, 165)` and `trans` `(4525, 3)` in Vicon Z-up coordinates).
* Expert ELAN `.txt` annotations containing consecutive ~8-beat `Together` move segments and an `Errors` track.

### Key Decisions Taken
* **Zero-dependency pure-Python SMPL-X Forward Kinematics (`ingest/import_compas3d.py`):** Rather than requiring PyTorch and large external SMPL-X model files just to read joint positions, we wrote a pure-Python Rodrigues kinematics solver over the 22 SMPL-X body joints, converting Vicon Z-up `(x, y, z)` to Three.js Y-up `(x, z, -y)` and normalizing every clip to Beat-0 couple-local space.
* **Filtering out error segments & preserving continuity:** Segments overlapping the `Errors` track are skipped, and adjacent contiguous segments share their boundary state so the resulting graph stays connected.
* **1st- and 2nd-order empirical learning (`src/engine/markov.ts`):** `DanceMarkovGraph` now loads `DancePack` JSONs, tracks `sampleCount` and `transitions[prevMoveId][nextMoveId]` (from both CoMPAS3D sequences and the user's UI choreography picks), persists learned moves and counts to `localStorage`, and merges duplicate uploaded moves via trajectory distance.
* **0.5-beat pose seam blending (`src/App.tsx`):** Because real mocap clips never end at the exact millimeter a procedural move begins, `App.tsx` blends across the first `0.5` beats from the previous rendered pose (rotated by `-deltaYaw` when slot orientation flips).
* **MediaPipe video extractor (`ingest/extract_move.py`):** Replaced the stub frame generator with OpenCV + MediaPipe Pose extraction across left/right frame halves plus automatic geometric `fromState` / `toState` classification.

### Result
Running `ingest/import_compas3d.py` on `Pair1/Pair1_song1_take1` produced `src/data/compas3dPack.json` (`446 KB`) containing **23 real Salsa mocap moves** (including *Cross-Body Lead*, *Change of Directions*, *Hand Throws*, *Double Right Turns*, and *XBL Inside Turn*) and **21 empirical transition rows**, all compiling cleanly into the frontend.

```mermaid
flowchart LR
  Raw["SMPL-X .npz + ELAN .txt"] --> FK["Rodrigues 22-Joint FK<br/>(Vicon Z-up → Three.js Y-up)"]
  FK --> Norm["Beat-0 Couple Frame<br/>(+ deltaPos / deltaYaw)"]
  Norm --> States["Geometric + ELAN Classifier<br/>(Closed, Open, Crossed, HL, Shine)"]
  States --> Pack["DancePack JSON<br/>(+ 2nd-Order Transitions & soloLibrary)"]
```

---

## Iteration 3 (Dec 18, 2026): Break-Point Drift & Building Move Studio

Once real mocap clips entered the Markov graph, a new practical problem surfaced: **raw segments don't always start and end on clean Markov break points.** You might want to trim off a half-beat prep, isolate a 4-beat turn out of an 8-beat sequence, or rename and rewire a move's `fromState` and `toState` so the chain connects properly.

### Key Decisions Taken
* **Two-Screen Split (`src/App.tsx`):** Separated the app via a top navigation bar into:
  1. **Choreo / Performance** (`src/components/ControlPanel.tsx`) — clean metronome, decision prompt, and choreography replay.
  2. **Move Studio** (`src/components/MoveStudio.tsx`) — dedicated move library browser, timeline scrubber (`0.05`-beat precision), transport controls (`Play/Pause`, `Loop`, `Loop Trim`, `0.5x/0.75x/1.0x`), trim handles, rename & state rewiring, and **Learn Move from Video** (moved exclusively into Move Studio per `REQUIREMENTS.md`).
* **Client-side Beat-0 Re-normalization (`src/engine/poseNormalize.ts`):** When a move is trimmed in Move Studio and mapped onto `4` or `8` beats, `trimAndNormalizeFrames` resamples the trimmed window, re-centers the new Beat-0 couple midpoint to `(0, _, 0)` facing `+Z`, grounds the lowest ankle to `y = 0.05`, and recomputes `endTransform.deltaYaw`.
* **Non-destructive `localStorage` overrides:** Edits to built-in or CoMPAS3D moves persist in `localStorage` while preserving originals in memory so any move can be reverted (`Revert`), split (`Save as New`), or deleted (`Delete`).

![Move Studio Workbench](docs/media/screen2-move-studio.png)
*Move Studio: frame-accurate scrubbing, Beat-0 re-normalized trimming, state rewiring, and interactive Hand Links overrides.*

---

## Iteration 4 (Dec 18, 2026): Endless Dancing Mode

Once **Move Studio** was in place, we added an `"endless"` mode to `AppMode` (`src/types/dance.ts`) so the dancers can improvise continuously without pausing at every bar.

### Key Decisions Taken
* **Musical stop behavior:** Toggling **Stop Endless** switches `mode` to `"dancing"` rather than halting mid-move, so the couple finishes the current 4- or 8-beat phrase and lands cleanly on Beat 1/5.
* **Steerable & non-skewing:** Clicking a move while in Endless Mode queues it (`queuedMoveRef`) for the next transition instead of interrupting, and autonomous random picks do not increment human-preference transition counts.
* **`StrictMode` single-completion guard:** Added `moveCompletedRef` in `src/App.tsx` so React 18 development double-invocation of state updaters never appends duplicate moves to `history`.

---

## Iteration 5 (Dec 21, 2026): Scaling Audit & Locking the Canonical Move Whitelist (Steps 1–2)

Before downloading gigabytes of SMPL-X `.npz` files to scale training across the full annotated CoMPAS3D subset (`Pair1`–`Pair5`), we audited the lightweight ELAN `.txt` annotation files first (`ingest/audit_compas3d.py`) to avoid exploding the Markov vocabulary.

### What the Audit Revealed
* Across **35 annotated takes** (`Pair1`: 7, `Pair2`: 8, `Pair3`: 8, `Pair4`: 8, `Pair5`: 4), there were **2,015 `Together` segments**.
* Filtering out **52** out-of-range durations (`< 1.5s` or `> 4.0s`) and **137** segments overlapping the `Errors` track left **1,826 clean segments** (`1.52s .. 3.24s`).
* Those 1,826 clean segments contained **371 unique raw ELAN strings** because the annotations pack styling and hand-detail suffixes into the move name (e.g., `"XBL with a right (outside) turn for the follower, facing the same direction on the right side of the leader, ends with comb for the follower"`). Naive label-per-string ingestion would have flooded the UI with hundreds of near-duplicate moves.

### Key Decisions Taken
* **Text-only audit before mocap download (`ingest/audit_compas3d.py`):** Crawled only `.txt` files first (with an `--offline` cache mode) so vocabulary rules could be tested against all 35 takes in under a second.
* **Closed 22-class canonical whitelist + explicit drop list (`ingest/import_compas3d.py`):** Replaced the open-ended fallback in `normalize_move_label()` with an ordered precedence taxonomy mapping all 371 raw descriptions into **22 bounded Salsa move classes** (checking specific variants like `360 XBL`, `XBL Inside Turn`, `XBL Outside Turn`, and `Double Turn` before generic `Cross-Body Lead` or single turns), while dropping noise (`""`, `"standing"`, `"markers swap"`, `"indescribable"`) via `None` return values.
* **Zero unmapped leaks:** Re-running `audit_compas3d.py --offline --check-mapping` verified **1,817 mapped segments** across 22 canonical classes (led by *Basic Step* 389, *Cross-Body Lead* 300, *XBL Inside Turn* 235, *Follow Right Turn* 190, *XBL Outside Turn* 128, *Enchufla* 126, *Change of Directions* 108, *Dile Que No* 62, *Double Turn* 50) plus **9 dropped noise segments** and **0 unmapped segments**.

---

## Iteration 6 (Dec 21, 2026): Full `Pair1–Pair5` Batch Ingestion, Medoid Selection & Pruning (Steps 3–4)

With the 22-class canonical vocabulary locked in, we upgraded `ingest/import_compas3d.py` to ingest all **35 annotated CoMPAS3D takes** across `Pair1–Pair5` and control the resulting Markov graph size.

### Key Decisions Taken
* **Global canonical edge IDs:** Dropped per-take `sequence_tag` prefixes (`compas3d_{name}_{fromState}_{toState}_{beats}b`), merging identical move transitions across all 35 dances while accumulating `sampleCount` and 2nd-order `transitions`.
* **Proficiency-aware medoid selection:** Rather than averaging joint positions (which can distort limb lengths), `select_medoid_candidate()` prefers Intermediate/Professional takes (`Pair2`, `Pair4`, `Pair5` when ≥ 2 candidates exist) and picks the actual recorded execution closest to the cluster mean trajectory.
* **Dead-end & reachability pruning:** `prune_dead_ends_and_unreachable()` iteratively removes sink edges (`out_degree == 0`) and keeps only the component reachable from `Closed_B1`, ensuring **Endless Dancing Mode** never traps the dancers.
* **Tuning `--min-count` to keep step count controlled:**
  * `--min-count 3` produced **150 moves** (`2.9 MB` JSON, 148 transition rows, 1,424 transitions)—still too noisy for the UI (`Open_L2R_B1` had 40 edges).
  * `--min-count 8` produced **67 moves** (`1.3 MB` JSON, 65 transition rows, 940 transitions).
  * `--min-count 10` hit the sweet spot: **51 moves** (`997 KB` JSON, **49 transition rows**, **771 empirical transitions**) balanced cleanly across all 5 states (`Open_L2R_B1`: 17, `Open_2H_B1`: 12, `Closed_B1`: 11, `Crossed_R2R_B1`: 9, `Hammerlock_B1`: 2). We set `--min-count 10` as the batch default.

---

## Iteration 7 (Dec 21, 2026): Fixing "Basic Step" Repetition in Endless Mode

Testing **Endless Dancing Mode** on the 51-move CoMPAS3D pack immediately revealed a classic real-world data bias: dancers kept falling back into *Basic Step* every 2–3 bars (`Basic Step → Cross-Body Lead → Basic Step → Side Basic → Dile Que No → Basic Step`).

Inspecting the empirical weights in `src/data/compas3dPack.json` explained why: in real improvised Salsa, *Basic Step* acts as a frequent reset (`Open_2H_B1`: 118 + 20 out of 409 total weight; `Open_L2R_B1`: 53 + 51 out of 370; `Closed_B1`: 46 + 17 out of 237). With raw linear counts, `Basic Step` outweighed turns and patterns by up to 12:1.

### Key Decisions Taken
* **Sublinear temperature smoothing (`src/engine/markov.ts`):** Added `VarietyMode` (`"balanced"` default, `"creative"`, `"realistic"`). In `"balanced"` mode, raw scores are raised to `0.45` (`score^0.45`), compressing a 12:1 count ratio down to ~3:1 while still preserving dataset preferences.
* **Base-name recency cooldown:** Added a recent-move penalty (`0.08x` over the last 3 moves in `"balanced"`, `0.02x` over the last 4 in `"creative"`) keyed on `baseMoveName()` (stripping `" (Mocap)"` so `Basic Step (Mocap)` and starter `Basic Step` share the same cooldown).
* **UI Variety selector (`src/components/ControlPanel.tsx`):** Exposed `Variety: Balanced / High / Raw Dataset` so you can switch between varied improvisation and raw dataset frequencies anytime.
* **No immediate back-to-back repeats & ref-driven beat clock (`src/App.tsx`, `src/engine/markov.ts`):** Refactored the `requestAnimationFrame` loop to track beat progress in `beatOffsetRef` instead of triggering state updates inside a React state updater, enforced zero weight on the immediately preceding move's base name (when alternatives exist) in `"balanced"`/`"creative"` modes, and added head facing visors, forward foot boxes, glowing hand-connection lines, and a live `Now Dancing` HUD overlay in `src/components/DanceStage.tsx` so spins, pivots, and cross-body swaps are unmistakably readable in 3D.

* **Live Markov Chain HUD (`src/components/MarkovGraphHud.tsx`):** Added a collapsible SVG state-machine overlay in the bottom-left corner of the 3D viewport. Nodes sit on a deterministic ring layout showing each state's outgoing move count (`N moves`), while directed curved edges and radial self-loops display per-edge move count pills, the active move name pill directly on the glowing gold transition edge, and hover/click edge inspection listing all available moves along any `fromState → toState` edge.

| Early 5-State Visor Prototype (Endless Mode) | Inspecting `Open L2R → Closed` (`15 moves`) | Inspecting `HL Right → Open L2R` (`3 moves`) |
| :---: | :---: | :---: |
| ![Early 5-State Visor Prototype](docs/media/evolution-v1-visor-5state.gif) | ![Markov HUD Edge Inspection](docs/media/markov-hud-inspect.png) | ![Markov HUD Hammerlock Edge](docs/media/markov-hud-hl.png) |

---

## Iteration 8 (Dec 21, 2026): Continuous Floor Travel & Torso-Collision Prevention

Testing cross-body patterns, crossed holds, and hammerlocks exposed two physical-realism bugs: (1) dancers snapped back toward `(0, 0, 0)` after moves that traveled across the floor, and (2) mismatched arm topologies caused wrists to slice straight through torsos during transitions.

### Key Decisions Taken
* **Accumulate `deltaPos` + `couplePos` (`ingest/import_compas3d.py`, `src/engine/poseNormalize.ts`, `src/App.tsx`):** Replaced hardcoded `[0, 0, 0]` floor offsets with actual Beat-N couple midpoints (`deltaPos`), rotated into world space and accumulated in `couplePos` alongside `coupleYaw`. `reexpressInNextFrame()` maps the previous move's ending pose into the new couple anchor, and `FollowCameraControls` (`src/components/DanceStage.tsx`) uses a 2-stage slow exponential glide centered on the dancers' live world-space centre of mass (`liveCom`) so the camera never jerks at beat boundaries.
* **Smoothstep residual offset decay (`applyResidualDecay`):** Instead of freezing Beat 0 with a `0.5`-beat lerp, transitions compute the initial pose difference once and decay it via cubic smoothstep over `1.5` beats while the next move's footwork runs immediately.
* **Split asymmetric Hammerlock/Crossed states + quarter-beat mocap sampling (`ingest/import_compas3d.py`):** Added geometric behind-torso wrist detection (`_is_wrist_behind_torso`), split `Hammerlock_L_B1` / `Hammerlock_R_B1` and `Crossed_R2R_B1` / `Crossed_2H_B1`, and increased CoMPAS3D sampling from half-beat (`17` frames) to quarter-beat (`33` frames), producing **41 moves across 6 states** (`1.4 MB`, 607 empirical transitions).
* **Torso-collision gate & capsule push-out (`src/engine/poseNormalize.ts`, `src/engine/markov.ts`, `src/components/ControlPanel.tsx`):** `checkTransitionCollision()` originally blocked `72/99` `Closed_B1` pairs and `95/195` `Open_L2R_B1` pairs because normal closed-frame back wraps sit within `0.14m` of the partner's spine. Switching the gate to test **front-to-back sign flips** across a dancer's own torso plane (plus extreme `> 1.05m` wrist jumps) cut false positives to `0` on `Closed_B1` / `Open_2H_B1` / `Crossed_2H_B1` / `Crossed_R2R_B1` while still blocking genuine torso pass-throughs (`14/195` on `Open_L2R_B1`, `2/6` on `Hammerlock_L_B1`) in Endless/Random. `resolveTorsoCollision()` pushes elbows/wrists radially outside torso/head capsules during playback, and a **Prevent Body Clipping** toggle in **Settings** (`localStorage`-persisted) lets the user enable or disable both clipping checks anytime.
* **Expressive robot faces (`src/components/DanceStage.tsx`):** Replaced plain sphere heads and visors with boxy LED-screen robot heads (`RobotFace`) featuring 6 emissive expressions (`happy`, `wink`, `surprised`, `groovy`, `excited`, `determined`) that randomly switch for both dancers once every 8-beat bar (`expressionBar`).

<p align="center">
  <img src="docs/media/evolution-v2-led-faces.gif" alt="First LED RobotFace expressions with early close-range yellow hand-link artifacts" width="460" />
</p>

*Iteration 8 build recording: the new boxy LED `RobotFace` expressions arrive alongside the early false yellow hand-link spiderwebs (`< 0.42m`) that motivated Iteration 12.*

---

## Iteration 9 (Dec 21, 2026): Three-Screen Architecture — Adding "Learn Moves"

To cleanly separate dancing, editing, and ingestion, the app was split into three dedicated screens sharing the 3D stage and live Markov Chain HUD (`src/App.tsx`):
1. **Choreo / Performance** (`src/components/ControlPanel.tsx`) — metronome, Endless Mode, decision prompt, choreography replay, and Settings.
2. **Move Studio** (`src/components/MoveStudio.tsx`) — scrubbing, trimming, renaming, and rewiring existing moves (with the upload widget removed).
3. **Learn Moves** (`src/components/LearnMoves.tsx`) — dedicated move ingestion and Markov-node mapping workbench.

### Key Decisions Taken
* **Dual upload pathways (`ingest/extract_move.py`):** Added `/api/ingest-dataset` alongside `/api/ingest-move`, supporting (a) Hugging Face / CoMPAS3D dataset format (`_leader.npz`, `_follower.npz`, ELAN `.txt`, optional `.mp4`, or a Hugging Face sequence path using pure-Python SMPL-X FK) and (b) simple `.mp4` uploads (marked future/experimental pending OpenCV + MediaPipe installation), plus a **Try Sample** fallback for offline browser testing.
* **Live transcription + guessed-node preview (`src/components/MarkovGraphHud.tsx`):** Transcribed candidates loop in 3D while displaying their guessed move name, beginning node, and end node directly on the Markov Chain HUD (even rendering synthetic preview nodes/edges before saving).
* **Keep New vs. Subsume decision workflow (`src/engine/markov.ts`):** Added `findSimilarMoves()`, `subsumeIntoMove()`, and `addMoveExact()` so users can choose to keep a transcribed move as a new edge (or create new Start/End nodes inline) or subsume it into an existing move with matching endpoints to boost its empirical Markov weight.

![Learn Moves Workbench](docs/media/screen3-learn-moves.png)
*Learn Moves: transcribing a sequence, previewing guessed Start → End nodes on the Markov HUD, and choosing Keep vs. Subsume.*

---

## Iteration 10 (Dec 22, 2026): Full `--min-count 1` Retrain & Async Pack Serving

After sweeping `--min-count` across all 35 annotated CoMPAS3D takes (`1..20`), we retrained the model with `--min-count 1` so every clean observed pattern—including rarer moves and the 7th Markov state (`Hammerlock_R_B1`)—is represented with its exact empirical count (`1,662` transitions across `339` rows, `360` moves, `7` states).

### Key Decisions Taken
* **Static public serving (`public/compas3dPack.json`):** At quarter-beat (`33`-frame) resolution, the `360`-move pack is `12 MB`. Importing it statically caused `tsc` to spend ~11 seconds parsing the JSON AST. Moving the generated pack to `public/compas3dPack.json` and loading it via `fetch("/compas3dPack.json")` in `src/App.tsx` (with idempotent `localStorage` override re-application in `DanceMarkovGraph.loadFromStorage()`) keeps `tsc` and the JS bundle lightweight while loading all 360 mocap moves cleanly at runtime.
* **Engine & pipeline documentation (`doc.md`):** Authored a full technical explainer documenting how CoMPAS3D `.npz` SMPL-X poses and ELAN timestamps flow through Rodrigues forward kinematics, Beat-0 couple normalization, Markov scoring, and runtime residual decay/camera smoothing.

---

## Iteration 11 (Dec 22, 2026): Auditing Solo Tracks & Diagnosing Why Styling Moves Merged Both Dancers

Reviewing all `360` moves from the `--min-count 1` retrain surfaced two major findings:
1. Why did the two robots literally merge into a single overlapping figure during certain `Styling / Footwork (Mocap)` and crossed/hammerlock moves?
2. How can we keep the Leader and Follower physically separate during styling, letting the Follower style while the Leader performs an independent 8-beat basic step, spin, or solo styling?

### What Inspection Uncovered
* **Byte-for-byte duplicate CoMPAS3D file (`Pair5_song1_take2`):** Inspecting pelvis distances in `public/compas3dPack.json` revealed **21 moves out of 360** where `lead` and `follow` had `0.000m` identical coordinates on every frame—including two `Styling / Footwork (Mocap)` edges (`Closed_B1 → Crossed_2H_B1` and `Hammerlock_L_B1 → Open_L2R_B1`). Checking the raw `/tmp/compas3d_cache` dataset files proved that `Pair5_song1_take2_leader.npz` and `Pair5_song1_take2_follower.npz` share the exact same MD5 hash (`a4258043b3b1d11cc4e9878faed61da0`) across all 4,518 frames. Because `PAIR_PROFICIENCY` prioritizes `"pair5"` (`("pro", 2)`), `Pair5_song1_take2` won medoid selection wherever it appeared, and `import_compas3d.py` had no minimum partner-separation guard to reject it.
* **Torso collision only protected arms (`src/engine/poseNormalize.ts`):** `resolveTorsoCollision()` pushed `lElbow`, `lWrist`, `rElbow`, and `rWrist` outside torso/head capsules, leaving overlapping pelvises untouched.
* **Rich solo ELAN tracks were still untapped:** Across the 35 cached ELAN files, `ingest/import_compas3d.py` previously parsed only the `Together` track (`2,015` segments) and `Errors` (`145`), ignoring `Separate_Leader` (**257** segments: `Man styling` 111×, `Basic step, facing the line of dance` 29×, `Right turn` 5×, `Left turn` 4×, etc.) and `Separate_Follower` (**535** segments: `Lady styling` 386×, `Basic step, facing the line of dance` 32×, `Right turn` 15×, `Regular Suzy Q` 5×, etc.). Sampling paired `Separate_Follower` + `Separate_Leader` moments confirmed natural shine spacing of **~0.70m–1.17m**.

### Why the Yellow Hand-Holding Line Fired Falsely
A parallel audit of `DanceStage.tsx` explained why the yellow handhold indicator kept drawing spiderwebs during turns and closed holds:
* **Unbounded `0.42m` wrist check:** Checking all four wrist combinations (`L2R`, `R2L`, `L2L`, `R2R`) independently at `< 0.42m` caused **2,411 out of 10,995** non-collapsed mocap frames to draw **3 or 4 yellow lines at once**. In `Crossed_2H_B1`, crossing hands brought non-held diagonal pairs (`R2L = 0.282m`, `L2R = 0.360m`) inside `0.42m` alongside the real `L2L` (`0.238m`) and `R2R` (`0.201m`) holds.
* **Closed hold vs. hand grip:** In `Closed_B1`, only `L2R` (`0.233m` median) is an actual hand-to-hand clasp, while Lead's right hand rests on Follow's back (`R2L = 0.471m` median) — yet any drift inside `0.42m` drew a misleading second yellow line.

---

## Iteration 12 (Dec 22, 2026): Separate `Shine_B1` Shines & True Interlinked Handholds

After resolving the key design questions—giving solo shines a dedicated `Shine_B1` state, separating `Comb`/`Lasso` turns out of styling, adding a global **Leader During Shines** behavior selector, combining import-time + runtime + Studio hand-link control, and rendering hand-to-hand grips only—we implemented both fixes end-to-end across `ingest/import_compas3d.py`, `src/types/dance.ts`, `src/engine/poseNormalize.ts`, `src/engine/markov.ts`, `src/data/starterMoves.ts`, `src/App.tsx`, `DanceStage.tsx`, `MarkovGraphHud.tsx`, `ControlPanel.tsx`, and `MoveStudio.tsx`.

### Key Decisions Taken
* **Corrupted duplicate take exclusion & body clearance:** `ingest/import_compas3d.py` now computes median partner separation across each take (`_has_corrupted_overlap`) and rejects duplicate/collapsed files (skipping `Pair5_song1_take2` cleanly), plus enforces a `>= 0.30m` minimum pelvis XZ distance per segment. At runtime, `enforcePelvisSeparation()` in `src/engine/poseNormalize.ts` keeps partners separated (`>= 0.42m` in partner holds, `>= 0.78m` in `Shine_B1` moves).
* **Dedicated `Shine_B1` state & splitting Comb/Lasso turns from solo shines:** `normalize_move_label()` routes `Comb` and `Lasso` partner patterns back into partner turns (`Follow Right Turn`, `Hand Throw`, `Walk / Circle`) and leaves pure solo footwork (`Suzy Q`, `Hip movement`, `Lady/Man styling`, `Steps on beats`) in `"Shine / Styling (Mocap)"`. `parse_all_annotations()` also parses `Separate_Leader` and `Separate_Follower` tracks to build chronological `Open/Closed → Shine_B1 → Shine_B1 → Open/Closed` chains plus a normalized 1-person `soloLibrary` (`basic_step`: 8 clips, `spin_8b`: 8 clips, `man_styling`: 10 clips, `follow`: 12 clips).
* **Independent Leader behavior during shines (`LeaderShineBehavior`):** Added a **Leader During Shines / Styling** selector in Settings (`ControlPanel.tsx`) letting you set the Leader to `Auto (Random)`, `Basic Step`, `8-Beat Spin`, or `Man Styling` while Follower styles separately at `1.0m` spacing (`composeShineCouplePoses()`).
* **Hybrid interlinked hand-holding detection (`heldLinks`):** Replaced the single-threshold `< 0.42m` check with precomputed state-seeded `heldLinks` using `+8cm` palm projection along each forearm, 1-to-1 exclusive matching (`L2R`/`R2L` vs. `L2L`/`R2R`), multi-frame co-movement dwell + hysteresis, SMPL-X finger curl (`poses[:, 75:165]`, max `0.851 rad`), and `Closed_B1` back/shoulder-wrap suppression (`L2R` only). Added a runtime fallback (`resolveRuntimeHandLinks`) for unannotated clips and live **Hand Links** checkboxes (`L2R`, `R2L`, `L2L`, `R2R`) in **Move Studio**.

### Result
* Re-ingesting all takes into `public/compas3dPack.json` (`12.87 MB`) produced **364 moves across 8 states** (including `Shine_B1` with 15 incoming, 1 loop, and 4 outgoing edges) and **1,726 empirical transitions**.
* Verification checks confirmed **0 frames** below `0.25m` pelvis separation (min `0.310m`), **0 frames** with 3+ yellow hand links, **0** false `R2L` shoulder-wrap links in `Closed_B1 → Closed_B1`, and a clean production build (`tsc && vite build` in `1.58s`).

| Before: Old `< 0.42m` Wrist Check (False Yellow Links) | After: Interlinked `heldLinks` (`Closed_B1` L↔R Only) |
| :---: | :---: |
| ![Before false hand links](docs/media/evolution-v2-led-faces.png) | ![After true hand links](docs/media/screen1-choreo-closed.png) |

| `Shine_B1` Separate Styling (`1.0m` spacing) | Animated Shine + 8-Beat Spin |
| :---: | :---: |
| ![Shine Separated View](docs/media/shine-separated.png) | ![Shine Separation GIF](docs/media/shine-separation.gif) |

---

## Iteration 13 (Dec 28, 2026): Retiring Handcoded Starter Moves & Planning the Video Pipeline

With 364 CoMPAS3D mocap moves and a full `soloLibrary` (`Separate_Leader` / `Separate_Follower`) powering all 8 Markov states (`Closed_B1`, `Open_L2R_B1`, `Open_2H_B1`, `Crossed_R2R_B1`, `Crossed_2H_B1`, `Hammerlock_L_B1`, `Hammerlock_R_B1`, `Shine_B1`), the original 14 procedural starter moves from Iteration 1 were redundant and introduced an unused 9th state (`Open_L2R_B5`).

### Key Decisions Taken
* **Removed `src/data/starterMoves.ts` (`source: "builtin"`):** Moved only the minimal standing resting stance (`makeStateIdlePose`) into `src/engine/poseNormalize.ts` so the stage stands cleanly while `public/compas3dPack.json` streams in, deleted `STARTER_SALSA_MOVES` and `STARTER_SOLO_LIBRARY`, and simplified UI source filters to **All Moves**, **CoMPAS3D Mocap**, and **Learned Only** (with `MarkovGraph.loadFromStorage()` skipping any legacy `"builtin"` overrides).
* **Video pipeline architecture (`VIDEO_PIPELINE_ARCHITECTURE.md`):** Documented the multi-stage `.mp4` → `DanceMove` capture design (Stage 0 demo filtering, audio beat/downbeat alignment, ByteTrack Lead/Follow tracking, shared-world 3D pose recovery, floor/bone calibration, and CoMPAS3D k-NN move-name guessing).

### Result
* After validating early multi-person 3D pose lifting prototypes on instructional dance clips, we **shelved and cleaned up the runtime video pipeline as a future task** (preserving the full architecture spec in `VIDEO_PIPELINE_ARCHITECTURE.md` and `PLAN.md`) so the active codebase stays lightweight, 100% CoMPAS3D mocap-driven, and ready for safe static web hosting.

---

## Where It Stands Today

* **Working now:** A complete three-screen 3D Salsa On1 Markov visualizer (`Choreo / Performance`, `Move Studio`, `Learn Moves`) powered purely by **364 CoMPAS3D mocap moves across 8 states** (`1,726` empirical transitions), independent dual-track `Shine_B1` styling (`1.0m` separation with selectable Leader `Basic Step` / `8-Beat Spin` / `Man Styling`), true interlinked yellow hand-holding lines with Move Studio toggles, continuous floor travel with smooth centre-of-mass camera glide, optional torso-collision gating, expressive 8-beat robot faces, an interactive Markov HUD, and architecture docs (`doc.md`, plus `VIDEO_PIPELINE_ARCHITECTURE.md` as a future roadmap).
