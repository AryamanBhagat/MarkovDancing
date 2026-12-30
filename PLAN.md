# MarkovDancing — Salsa 3D Visualizer & Learning Plan

## 1. Goal
Build a **3D Salsa Markov Chain Dance Visualizer** where two low-poly dancers step to an 8-beat metronome, pause at decision points so you can choose the next legal move (or let a learned Markov chain improvise), replay your choreography, and **continuously learn** both from **CoMPAS3D** motion-capture data and from **uploaded videos / user choices**.

---

## 2. Scope: What Is IN vs. What Is CUT

| Area | IN (Current & Next Steps) | CUT / Deferred |
| :--- | :--- | :--- |
| **Dance Style** | **Salsa On1 / LA-style** (`1 2 3 - 5 6 7 -`, 8-beat bar), structured via `style` so Bachata can be added later. | Bachata moves, Salsa On2, solo shines. |
| **3D Characters** | **15-joint low-poly capsule mannequins** (`pelvis`, `chest`, `head`, L/R shoulders, elbows, wrists, hips, knees, ankles) with 0.5-beat seam blending. | Skinned GLTF meshes, fingers/toes, cloth physics, full multi-body IK solver. |
| **Metronome** | **Web Audio API** synthesized 8-beat clicks (accented 1 & 5) + visual beat bar + BPM slider. | Uploading MP3 tracks & automatic audio beat-tracking. |
| **Dataset Seeding (CoMPAS3D)** | **`Rosie-Lab/compas3d`** (`CC BY-NC 4.0`): Vicon 30fps SMPL-X mocap + ELAN 8-beat segment annotations -> converted via pure-Python SMPL-X FK into canonical `DancePack` JSON + empirical transition counts. | Commercial distribution of CoMPAS3D assets, SMPL-X mesh skin rendering in browser. |
| **Markov Learning** | **1st & 2nd-order transition weights** learned from CoMPAS3D sequences + your choreography picks; **localStorage persistence**; trajectory similarity merge on upload. | Deep neural follower synthesis / diffusion models. |
| **Video Move Learning** | **Single-move short clip upload** (`.mp4` / `.mov`) -> `ingest/extract_move.py` (OpenCV + MediaPipe + geometric state auto-inference) -> returns `.move.json` and updates the Markov graph. | Multi-minute YouTube auto-slicing, multi-camera calibration, VLM auto-naming. |

---

## 3. Easiest 3D Character & Pose Design

Each dancer at any moment `t` is represented by **15 3D joint positions** in couple-local space (meters, `Y` up):

- **Torso:** `pelvis`, `chest`, `head`
- **Left Arm:** `lShoulder`, `lElbow`, `lWrist`
- **Right Arm:** `rShoulder`, `rElbow`, `rWrist`
- **Left Leg:** `lHip`, `lKnee`, `lAnkle`
- **Right Leg:** `rHip`, `rKnee`, `rAnkle`

**Why this works for both CoMPAS3D and Video:**
1. CoMPAS3D SMPL-X `.npz` files (`poses` `(N, 165)`, `trans` `(N, 3)`) map directly to these 15 joints via 22-joint forward kinematics (converted from Vicon Z-up to Three.js Y-up).
2. MediaPipe Pose landmarks also map 1:1 to these 15 joints.
3. A **0.5-beat pose seam blender** smoothly interpolates from the previous move's ending frame into the next move's starting frame so mocap, starter, and video moves chain cleanly.

---

## 4. Core Data Model & Learning Mechanics

### Dynamic Markov States (Nodes)
States represent boundary configurations at Beat 1 or Beat 5 (extensible as new holds are discovered):
- `Closed_B1` — Closed embrace, facing, Beat 1
- `Open_L2R_B1` / `Open_L2R_B5` — Normal open hold (Lead L to Follow R)
- `Open_2H_B1` — Two-hand open hold
- `Crossed_R2R_B1` / `Crossed_B1` — Crossed handhold
- `Hammerlock_B1` — Hammerlock wrap

### Moves & Learned Transitions (Edges)
- Each `DanceMove` stores `fromState`, `toState`, `durationBeats`, `weight`, `sampleCount`, `source` (`"builtin" | "compas3d" | "uploaded"`), `frames`, and optional `endTransform` (`deltaYaw`, `deltaPos`).
- **How the system learns as you feed it:**
  1. **From CoMPAS3D sequences:** Clean `Together` segments (excluding overlapping `Errors` annotations) are normalized to couple-local Beat-0 coordinates, grouped by `(canonicalMove, fromState, toState)` to set `weight` / `sampleCount`, and consecutive moves populate a 2nd-order transition table `transitions[prevMoveId][nextMoveId]`.
  2. **From UI choreography choices:** Every move selected in the UI increments `transitions[prevMoveId][nextMoveId]` and persists to `localStorage`, so **Random** adapts to your phrasing.
  3. **From uploaded videos:** Geometric state inference auto-suggests `fromState` / `toState` from wrist proximity & facing vectors; duplicate patterns merge and boost weights rather than cluttering the prompt.

---

## 5. Scaffolding Layout

```text
MarkovDancing/
├── PLAN.md                      # This plan document
├── README.md                    # Setup & run commands
├── package.json                 # React, Vite, TypeScript, Three.js / R3F
├── src/
│   ├── main.tsx
│   ├── App.tsx                  # Beat clock, 0.5-beat seam blending, Markov loop
│   ├── types/dance.ts           # Canonical PoseFrame, DanceMove, DancePack types
│   ├── data/
│   │   ├── starterMoves.ts      # Built-in procedural Salsa On1 starter moves
│   │   └── compas3dPack.json    # Real 3D mocap moves + learned transitions from CoMPAS3D
│   ├── engine/
│   │   ├── markov.ts            # 1st/2nd-order Markov graph, merge, localStorage persistence
│   │   └── metronome.ts         # Web Audio 8-beat Salsa click
│   └── components/
│       ├── DanceStage.tsx       # Three.js floor + 15-joint rigs + pose blending
│       └── ControlPanel.tsx     # Decision prompt (with learned % / source), Play/Reset, Upload
└── ingest/
    ├── requirements.txt         # FastAPI, OpenCV, MediaPipe, NumPy
    ├── import_compas3d.py       # CoMPAS3D SMPL-X (.npz + .txt) -> DancePack JSON converter
    └── extract_move.py          # Video -> canonical DanceMove extractor + geometric state classifier
```

---

## 6. Milestone Checklist

1. **Milestone 1 — Metronome & 3D Couple Basic (Done):** 15-joint mannequins + Web Audio 8-beat metronome + 11 starter Salsa On1 moves.
2. **Milestone 2 — CoMPAS3D Importer & Mocap Seed (Current):** `ingest/import_compas3d.py` extracts real SMPL-X mocap moves & transition counts into `src/data/compas3dPack.json`.
3. **Milestone 3 — Learning Markov Engine & Seam Blending (Current):** `DanceMarkovGraph` supports `DancePack` loading, 2nd-order learned probabilities, `localStorage` persistence, similarity merging, and 0.5-beat pose blending in `App.tsx`.
4. **Milestone 4 — Video Pose Extractor (`ingest/extract_move.py`) (Done - awaiting deps for live video):** OpenCV + MediaPipe two-person pose extraction with automatic `fromState`/`toState` geometric classification.
5. **Milestone 5 — Two-Screen Split & Move Studio (Done — see [REQUIREMENTS.md](./REQUIREMENTS.md)):**
   - Top-level tab switcher between **Choreo / Performance** and **Move Studio**.
   - Move Studio browser, beginning-to-end scrubber, start/end beat trimming with Beat-0 couple re-normalization (`src/engine/poseNormalize.ts`), move renaming, `fromState`/`toState` rewiring, Save/Copy/Revert, and persistent overrides in `localStorage`.
6. **Milestone 6 (Future Task) — Multi-Person Human Video Capture Pipeline (Shelved — see [VIDEO_PIPELINE_ARCHITECTURE.md](./VIDEO_PIPELINE_ARCHITECTURE.md)):**
   - Audio beat/downbeat alignment (`librosa`), persistent Lead/Follow tracking (`ByteTrack`), shared-world 3D pose lifting (`RTMW3D`), floor/bone calibration, and CoMPAS3D *k*-NN move-name guessing into Screen 3 (`Learn Moves`). Deferred while prioritizing public web hosting of the CoMPAS3D visualizer.
