# MarkovDancing — Engine & Data Pipeline Explainer

This document explains how raw motion-capture files (`.npz` + ELAN `.txt`) are transformed into structured 3D Salsa moves, how those moves drive the Markov chain, and how the runtime engine turns them into continuous robot movement.

---

## 1. End-to-End Architecture

```text
CoMPAS3D (.npz SMPL-X + .txt annotations)
   │
   ▼  ingest/import_compas3d.py (offline batch or Screen 3 upload)
   │    • 22-joint Rodrigues FK (Z-up Vicon → Y-up Three.js)
   │    • Error filtering + 22-class Salsa taxonomy
   │    • Quarter-beat resampling (33 frames / 8-beat move)
   │    • Beat-0 couple-frame normalization + deltaPos/deltaYaw
   │    • State classification + medoid selection + pruning
   ▼
src/data/compas3dPack.json (41 moves, 6 states, 607 empirical transitions)
   │
   ▼  src/engine/markov.ts (DanceMarkovGraph)
   │    • 1st- & 2nd-order scoring + VarietyMode smoothing + recency cooldown
   │    • Optional torso-collision transition gate
   │    • localStorage persistence for Studio edits, uploads & transitions
   ▼
src/App.tsx + src/engine/poseNormalize.ts (Runtime Playback Engine)
   │    • Beat-clock scheduler + Web Audio 8-beat Salsa metronome
   │    • World (couplePos, coupleYaw) accumulation + 1.5-beat residual decay
   │    • Per-frame torso/head capsule push-out
   ▼
src/components/DanceStage.tsx + MarkovGraphHud.tsx (3D Visualizer)
        • 15-joint mannequins + RobotFace expressions (every 8 beats)
        • 2-stage slow exponential camera glide on live centre of mass
        • Live interactive Markov Chain SVG HUD
```

---

## 2. Converting `.npz` Motion Capture Into Useful Dance Data

### What Is Inside a CoMPAS3D `.npz` File
Each take in `Rosie-Lab/compas3d` has a `*_leader.npz`, `*_follower.npz`, and an ELAN `*.txt` annotation file. Reading `.npy` headers directly with Python's `zipfile` + `struct` (requiring zero external ML libraries) gives:
* `mocap_frame_rate.npy`: `30.0` fps.
* `trans.npy` `(N, 3)`: Root pelvis position in Vicon **Z-up** world coordinates (meters).
* `poses.npy` `(N, 165)`: Axis-angle rotations for 55 SMPL-X joints (`0:3` = `global_orient`, `3:66` = 21 `body_pose` joints).

### Step A: SMPL-X Forward Kinematics (`smplx_frame_to_three_joints`)
1. For each frame, `rodrigues()` converts the first 22 joints' axis-angle vectors `(rx, ry, rz)` into `3×3` rotation matrices.
2. Walking `SMPLX_PARENTS` from pelvis (`0`) outward using canonical T-pose bone offsets (`SMPLX_OFFSETS`) yields 3D positions for 15 body joints (`SMPLX_TO_JOINT_NAME`: `pelvis`, `chest` [spine3], `head`, L/R `Shoulder`, `Elbow`, `Wrist`, `Hip`, `Knee`, `Ankle`).
3. **Coordinate conversion:** Vicon Z-up `(vx, vy, vz)` is converted to Three.js Y-up `(vx, vz, -vy)` (preserving right-handedness).

> **How this affects robot movement:** Using fixed canonical `SMPLX_OFFSETS` instead of per-person `betas` shape parameters ensures both robots always have uniform, proportional limbs even when chaining clips originally performed by 18 different human dancers.

### Step B: Segmentation, Error Filtering & Quarter-Beat Resampling
1. `parse_annotations()` reads `Together` segments and `Errors` intervals from the ELAN `.txt` file.
2. Segments shorter than `1.5s`, longer than `4.0s`, or overlapping an `Errors` interval by `> 0.25s` are discarded.
3. `normalize_move_label()` maps 371 verbose ELAN descriptions into a **closed 22-class Salsa taxonomy** (dropping noise like `"markers swap"`, `"indescribable"`, and `"standing"`).
4. Each clean segment is sampled at **quarter-beat resolution** (`samples = duration_beats * 4`, i.e., 33 frames for an 8-beat bar, 17 frames for a 4-beat half-bar).

> **How this affects robot movement:** Sampling at `0.25`-beat intervals preserves curved arm arcs during fast spins, combs, and hammerlocks. Coarse sampling (`0.5`-beat or `1`-beat) would linearly interpolate straight chords right through the robots' bodies.

### Step C: Couple-Frame Normalization & `endTransform` (`normalize_clip_frames`)
Every extracted move must be playable from **any** position and heading on the dance floor:
1. At `beatOffset = 0`, the couple's floor midpoint `(lead.pelvis + follow.pelvis) / 2` is translated to `(0, _, 0)`.
2. Both dancers are rotated around `+Y` so the Beat-0 vector from Lead to Follow points along `+Z`.
3. Vertical coordinates are shifted so the lowest ankle across the clip rests at `y = 0.05` (no floating or sinking into the floor).
4. At the final frame (`beatOffset = durationBeats`), the importer computes:
   * `endTransform.deltaYaw`: net rotation of the Lead-to-Follow axis (e.g., `~±π` for a *Cross-Body Lead* or *Change of Directions*).
   * `endTransform.deltaPos`: net floor displacement `[x, 0, z]` of the couple's midpoint.

> **How this affects robot movement:** Every move begins cleanly centered at local `(0, 0, 0)` facing `+Z`, while `deltaPos` and `deltaYaw` carry the robots into their real new spot and orientation at the end of the move.

### Step D: State Classification, Medoid Selection & Pruning
1. **Boundary States (`classify_boundary_state`):** Uses 3D wrist distances (`lWrist ↔ rWrist`, `rWrist ↔ lWrist`, `rWrist ↔ rWrist`, `lWrist ↔ lWrist`), torso spacing, behind-torso wrist projection (`_is_wrist_behind_torso` checking `dot(wrist - chest, forward) < -0.06`), and ELAN cues to classify states (`Closed_B1`, `Open_L2R_B1`, `Open_2H_B1`, `Crossed_R2R_B1`, `Crossed_2H_B1`, `Hammerlock_L_B1`, `Hammerlock_R_B1`). Contiguous segments share exact boundary states.
2. **Medoid Selection (`select_medoid_candidate`):** Across all takes, moves with identical `(name, fromState, toState, durationBeats)` merge into one canonical edge. Preferring Intermediate/Pro takes (`Pair2`, `Pair4`, `Pair5`), the importer picks the **medoid** (the actual recorded execution closest to the cluster mean trajectory) rather than averaging coordinates.
3. **Pruning & Empirical Transitions:** Drops edges occurring fewer than `--min-count` times (default `10`), removes sink/unreachable states (`prune_dead_ends_and_unreachable`), and counts 2nd-order `transitions[prevMoveId][nextMoveId]` across contiguous moves.

---

## 3. How the Runtime Engine Drives Robot Movement

### 1. Beat Clock & Metronome (`src/App.tsx`, `src/engine/metronome.ts`)
* A ref-driven `requestAnimationFrame` loop advances `beatOffsetRef` by `dt * (bpm / 60)`, completely decoupled from frame rate and React `StrictMode` double-invocations.
* `SalsaMetronome` synthesizes Web Audio oscillator clicks on Salsa beats `1, 2, 3` and `5, 6, 7` (accenting `1` and `5`, resting on `4` and `8`).
* `interpolatePose()` linearly interpolates all 15 `(x, y, z)` joints between surrounding quarter-beat frames.

### 2. Markov Decision & Variety Engine (`src/engine/markov.ts`)
When picking or scoring outgoing moves from `currentState`:
* **1st + 2nd Order Scoring:** Combines base move frequency (`move.weight`) with empirical/learned pair counts (`transitions[prevMoveId][move.id] * 1.5`).
* **Variety Smoothing (`VarietyMode`):** Raw social-dance data is dominated by *Basic Step* (up to ~35% of moves).
  * `Balanced` *(default)* applies sublinear smoothing (`score^0.35`), sets **0 weight** on the immediate previous move's base name (when alternatives exist), and applies a `0.04x` cooldown over the last 4 moves.
  * `High` (`score^0.15`, `0.02x` over 5 moves) maximizes exploration; `Raw Dataset` (`1.0`, no cooldown) reproduces raw CoMPAS3D frequencies.

### 3. Seamless Transitions Without Position Jumps (`src/App.tsx`, `src/engine/poseNormalize.ts`)
When Move A finishes and Move B begins:
1. **World Anchor Advance:** Move A's `deltaPos` is rotated by `coupleYaw` and added to `couplePos`, and `deltaYaw` is added to `coupleYaw`.
2. **Frame Re-expression (`reexpressInNextFrame`):** Move A's final local pose is shifted by `-deltaPos` and rotated by `-deltaYaw` so it sits in Move B's exact local coordinate frame with **0.000m world displacement**.
3. **Residual Offset Decay (`computePoseResidual` + `applyResidualDecay`):** The posture gap `endPose_A - startPose_B` is added onto Move B and faded out via cubic smoothstep over `1.5` beats—so Move B's real footwork starts immediately with zero Beat-0 freeze or floor snap.

### 4. Body-Clipping Prevention (Toggleable in Settings)
When **Prevent Body Clipping** is enabled (`preventClipping = true`):
* **Transition Gate (`checkTransitionCollision`):** Before Endless/Random picks a move, it checks whether any wrist must teleport (`> 1.05m`) or flip **front ↔ back** across a dancer's own torso forward plane while passing `< 0.14m` from the `[pelvis → chest]` spine. Risky transitions get `0%` weight in Endless/Random (when clean paths exist) and show a `clip risk` badge.
* **Playback Capsule Push-Out (`resolveTorsoCollision`):** During every rendered frame, elbows and wrists closer than `0.15m–0.16m` to either dancer's torso spine or `0.13m–0.14m` to either head are pushed radially onto the capsule surface.

### 5. 3D Mannequins, Robot Faces & Camera Glide (`src/components/DanceStage.tsx`)
* **Body & Connections:** Each dancer renders 15 joint spheres, 14 cylinder bones, forward-pointing foot boxes, and gold wrist-connection lines whenever partner wrists are within `0.42m`.
* **Facing & Expressions (`RobotFace`):** Computes facing forward from `leftShoulder - rightShoulder` × `chest - pelvis`, orienting a dark LED faceplate head whose emissive eyes and mouth switch randomly among 6 expressions (`happy`, `wink`, `surprised`, `groovy`, `excited`, `determined`) once every 8-beat bar.
* **Centre-of-Mass Camera Glide (`FollowCameraControls`):** Computes the dancers' live world-space midpoint (`liveCom`) every frame and shifts both `OrbitControls.target` and `camera.position` through a 2-stage exponential filter (`1 - exp(-dt * 1.1)` into `1 - exp(-dt * 0.85)`), gliding smoothly across the floor without sudden beat-boundary jerks or overriding user orbit angles.

---

## 4. Editing & Learning Screens (`MoveStudio.tsx` & `LearnMoves.tsx`)
* **Move Studio (Screen 2):** Scrubs any move at `0.05`-beat resolution, loops trimmed `[trimStart, trimEnd]` windows, and calls `trimAndNormalizeFrames()` on save to re-center Beat 0, re-ground feet, and recompute `deltaPos`/`deltaYaw`. Edits persist as non-destructive `localStorage` overrides (reversible anytime via `Revert`).
* **Learn Moves (Screen 3):** Accepts either CoMPAS3D dataset files (`.npz` + `.txt`, via `/api/ingest-dataset`) or experimental `.mp4` videos (`/api/ingest-move`), previews the transcribed animation and guessed `fromState → toState` edge live on `MarkovGraphHud`, and lets you **Keep as New Move** (optionally creating new Markov nodes) or **Subsume Into Existing** (boosting an existing move's weight).
