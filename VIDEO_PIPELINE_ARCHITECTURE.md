# Human Video-to-Move Capture Pipeline Architecture

> [!NOTE]
> **Status: Future Task (Shelved)** — The multi-person `.mp4` → 3D pose capture pipeline specified here is deferred as a future milestone while we focus on hosting **MarkovDancing** as a clean CoMPAS3D-powered static website. All runtime `ingest/video_*.py` scripts, `yolov8s-pose.pt`, and `public/videoCapturedPack.json` were cleaned up from the active repo, leaving this architecture spec ready to resume later.

Architectural specification for replacing the experimental left/right crop stub in `ingest/extract_move.py` with a multi-person 3D human dance video pipeline that feeds normalized `DanceMove` candidates directly into **Screen 3 (`Learn Moves`)**.

---

## 1. Current State & Why the Stub Breaks

The current `/api/ingest-move` endpoint (`extract_frames_from_video()` in `ingest/extract_move.py`) runs two independent single-person MediaPipe Pose estimators over fixed left/right frame crops (`frame[:, :mid_x]` and `frame[:, mid_x:]`) with hardcoded depth offsets (`z_shift = -0.38` / `+0.38`).

That approach fails on real partner-dance video for three reasons:
1. **Left/right crop splitting breaks on partner swaps and turns:** Moves like `Cross-Body Lead`, `Enchufla`, and `Change of Directions` make partners swap sides, overlap, and occlude each other in camera space, causing track swaps and dropped joints.
2. **No shared 3D world space:** MediaPipe `pose_world_landmarks` are hip-centered per isolated crop, discarding true metric spacing (`~0.35–0.45m` closed hold vs. `~0.80–1.20m` in `Shine_B1`), facing direction, and floor travel (`endTransform.deltaPos`).
3. **No beat grid or multi-move slicing:** Real videos lack ELAN `.txt` timestamps, require manual `start_sec` entry, assume one fixed duration, and emit raw unsmoothed coordinates without `heldLinks` or `isShine` classification.

---

## 2. Design Goals & Reuse of Existing Engine

Any extracted video pipeline should emit the exact same `DancePack` / `DanceMove` schema consumed by CoMPAS3D (`src/types/dance.ts`):
- **15-joint `SkeletonPose`** (`pelvis`, `chest`, `head`, `lShoulder`, `lElbow`, `lWrist`, `rShoulder`, `rElbow`, `rWrist`, `lHip`, `lKnee`, `lAnkle`, `rHip`, `rKnee`, `rAnkle`) in Three.js Y-up meters.
- **`33` quarter-beat frames per 8-beat bar** (`17` per 4-beat phrase) normalized at Beat 0 via `normalize_clip_frames()` (`ingest/import_compas3d.py`).
- **End-transform & metadata:** `endTransform` (`deltaYaw`, `deltaPos`), `fromState`, `toState`, `heldLinks` per `PoseFrame`, and `isShine` for solo `Shine_B1` styling.
- **Zero duplicate normalization/state code:** Reuse `smplx_frame_to_three_joints()`, `normalize_clip_frames()`, `normalize_solo_frames()`, `classify_boundary_state()`, and `compute_held_links_sequence()` from `ingest/import_compas3d.py`.

---

## 3. End-to-End 8-Stage Pipeline (With Stage 0 Studio Lesson Gate)

Real instructional videos (`Adrian y Anita`, `Ataca y Alemana`, `Korke y Judith` — `2.5–25 min` long on `/Volumes/NO NAME`) mix intro logos, waist-up seated explanations, standing lectures with subtitles, and actual full-body dancing demos. **Stage 0** isolates only the active full-body dancing windows before expensive 3D lifting runs.

```mermaid
flowchart LR
  V["Human Dance Video (.mp4)"] --> S0["0. Studio Dance-Demo Gate<br/>(Ankles Visible + Motion Energy + Intro/Lecture Filter)"]
  S0 --> S1["1. Audio Beat & Bar Tracker<br/>(BPM + 8-Count Phase Grid)"]
  S0 --> S2["2. Multi-Person Tracker<br/>(ByteTrack: Persistent Lead/Follow IDs)"]
  S2 --> S3["3. Shared-World 3D Pose Recovery<br/>(Track A: Pose + 3D Lift / Track B: Multi-Person SMPL-X)"]
  S3 --> S4["4. Calibration & Filtering<br/>(Floor Alignment, Bone Lengths, One-Euro Filter)"]
  S1 --> S5["5. 4/8-Beat Window Slicer<br/>(Snap Clips to Beat 1..8 Phrases)"]
  S4 --> S5
  S5 --> S6["6. State, Hand-Link & Name Classifier<br/>(heldLinks, isShine, CoMPAS3D k-NN + Lesson Cues)"]
  S6 --> S7["7. Async Job Queue → Screen 3<br/>(LearnMoves.tsx Review, Swap, Keep vs Subsume)"]
```

---

## 4. Model Stack Options (Apple Silicon M4 `arm64` Compatible)

| Dimension | Track A — Lightweight Pose + 3D Lifting (Fast MVP) | Track B — Multi-Person SMPL / SMPL-X Recovery (Recommended) |
| :--- | :--- | :--- |
| **Detection & Tracking** | `YOLOv8-Pose` + `ByteTrack` / `BoT-SORT` | `ByteTrack` + `Multi-HMR` / `BEV` / `4D-Humans` (`PyTorch MPS`) |
| **3D Representation** | Shared-camera 2D→3D lifter (`MotionBERT` / `VideoPose3D`) + relative root depth | Native SMPL / SMPL-X `(poses, trans)` in shared world coordinates |
| **Integration with CoMPAS3D** | Maps 17 COCO/H36M joints → 15 `SkeletonPose` joints | Direct plug-in to `smplx_frame_to_three_joints()` in `ingest/import_compas3d.py` |
| **Closed-Hold Occlusion** | Prone to wrist/elbow flips when bodies overlap closely | Strong human mesh shape/kinematic prior preserves hidden limbs |
| **Environment Footprint** | Light (~200–400 MB weights, fast inference) | Heavier (~1–2 GB weights, SMPL/SMPL-X model setup, slower per-clip) |

---

## 5. Stage-by-Stage Technical Specification

### Stage 0 — Studio Lesson Dance-Demo Gate (`ingest/video_segments.py`)
- Coarsely sample at `2 fps` using fast 2D full-body pose detection (plus border/darkness check for title cards).
- **Drop non-demo intervals:**
  - Intro/outro logo screens (*World Mastery* / *World Team Mastery*).
  - Seated or waist-up shots where lower-body keypoints (`lKnee`, `lAnkle`, `rKnee`, `rAnkle`) are out of frame or low-confidence.
  - Standing lecture explanations where both dancers stay stationary (`ankle + pelvis velocity` below threshold over a sliding `2.0s` window without rhythmic stepping).
- Merge contiguous active full-body dancing spans (padding `±0.5s`) into demo intervals `[demo_start, demo_end]` for fine `30 fps` processing.
- **Stationary tripod studio bonus:** Because `/Volumes/NO NAME` lessons use a fixed white cyclorama wall and wooden floor, skip camera-panning subtraction and background bystander filtering when background variance is near zero.

### Stage 1 — Audio Beat & 8-Count Phase Detection (`ingest/video_beats.py`)
- Decode audio track (`ffmpeg` / `av` / `torchaudio` or fallback to user-provided `bpm`).
- Extract beat timestamps via onset/tempo tracking (`librosa` or `madmom`).
- Identify the **Beat-1 downbeat phase (`0..7`)** by scoring 8-beat hypotheses against musical downbeat strength and visual ankle-velocity pauses on Beats `4` and `8`.
- Slice the continuous timeline into candidate `8`-beat (full bar) or `4`-beat (half bar) `[t_start, t_end]` windows, plus allow manual beat-phase offset nudging in the UI.

### Stage 2 — Persistent Two-Dancer Tracking (`Lead` vs `Follow`)
- Replace fixed left/right image slicing with frame-wide detection + ID association (`ByteTrack` / `BoT-SORT`).
- Select the two highest-persistence foreground person tracks (filtering background social-floor bystanders by track duration and bounding-box area).
- Interpolate short occlusion gaps (`<= 6` frames).
- Assign provisional `Lead` vs `Follow` labels (propagated through Screen 3 with a **Swap Lead / Follow** toggle in `LearnMoves.tsx`).

### Stage 3 — Shared-World 3D Pose Recovery & Floor Alignment
- Recover both dancers in a single metric coordinate frame so relative pelvis distance (`0.35m` closed vs. `1.0m` shine) and floor displacement (`deltaPos`) are preserved.
- **Gravity & floor plane calibration:** Fit a ground plane via lowest ankle height percentiles across the sequence, rotate coordinates so the floor is `XZ` (`y_min = 0.05`) and median spine vectors align with `+Y` (removing tilted handheld phone pitch/roll).
- If camera panning occurs on social-floor footage, estimate relative floor velocity from stationary background tracks / optical flow when subtracting camera motion from world `deltaPos`.

### Stage 4 — Biomechanical Filtering & Quality Gating
- **Per-dancer bone-length normalization:** Enforce each dancer's median segment lengths across all frames to suppress depth-scale pulsing.
- **Temporal smoothing:** Apply a `One-Euro` or `Savitzky-Golay` filter at `30 fps` before quarter-beat resampling (`33` frames) so sharp hits on Beats `1, 2, 3, 5, 6, 7` remain crisp while high-frequency jitter disappears.
- **Segment rejection:** Flag or drop candidate windows with low keypoint confidence, unrecovered multi-frame occlusion, or collapsed partner pelvis distance (`min_pelvis_xz < 0.28m`).

### Stage 5 & 6 — Boundary State, `heldLinks`, `Shine_B1` & Move-Name Guessing
Each extracted window flows through the existing CoMPAS3D normalization pipeline:
1. Run `normalize_clip_frames(raw_frames)` (`ingest/import_compas3d.py`) for Beat-0 couple-frame centering and `endTransform` computation.
2. Run `classify_boundary_state()` on Beat `0` and Beat `N` to infer `fromState` and `toState` (`Closed_B1`, `Open_L2R_B1`, `Open_2H_B1`, `Crossed_R2R_B1`, `Crossed_2H_B1`, `Hammerlock_L_B1`, `Hammerlock_R_B1`, or `Shine_B1`).
   - Trigger `Shine_B1` / `isShine = true` when minimum pelvis distance `>= 0.65m` and no wrist pair dwells `< 0.30m`.
3. Run `compute_held_links_sequence()` using palm projection (`+8cm` along forearm), 1-to-1 matching, and co-movement dwell (without relying on SMPL-X finger curl when capturing monocular video).
4. **CoMPAS3D k-NN Move Guesser:** Compare the normalized 33-frame trajectory (filtered by matching duration and `deltaYaw` quadrant) against representative moves in `public/compas3dPack.json` to suggest:
   - Predicted move name (e.g., `"Cross-Body Lead"`, `"Enchufla"`, `"Follow Right Turn"`, `"Shine / Styling"`)
   - Guessed `fromState` → `toState`
   - Per-candidate tracking confidence score (`0..1`) and top **Subsume** targets in `LearnMoves.tsx`.

### Stage 7 — Async Job API & Screen 3 (`LearnMoves.tsx`) Integration

Because multi-frame 3D inference on `.mp4` video takes `10–60s` (unlike `.npz` parsing), `/api/ingest-move` should transition from synchronous single-request POST to an async job workflow:

```text
POST /api/ingest-move   ──▶  { jobId, status: "queued" }
GET  /api/jobs/{jobId}  ──▶  { status: "running", stage: "tracking_3d", progress: 0.62 }
                        ──▶  { status: "complete", candidates: DanceMove[], metadata: {...} }
```

Screen 3 (`src/components/LearnMoves.tsx`) additions:
- **Live pipeline progress bar** showing active stage (`Beats → Tracking → 3D Lifting → Slicing → Matching`).
- **Multi-candidate queue** populated cleanly into existing `candidateQueue` (just like `/api/ingest-dataset`).
- **Swap Lead / Follow** button on candidates (flips `lead` and `follow` tracks and re-normalizes Beat 0).
- **Synced `<video>` side-by-side preview** scrubbing the source `.mp4` window alongside the 3D mannequin playback (`candidateBeat`), plus confidence warnings before clicking **Keep as New** or **Subsume Into Existing**.

---

## 6. Planned File Layout

- `ingest/video_segments.py` — Stage 0 coarse `2 fps` studio dance-demo vs. lecture/intro segment finder
- `ingest/video_beats.py` — Audio BPM/downbeat phase detection + visual Beat-4/8 pause refinement
- `ingest/video_tracker.py` — Multi-person detection, ByteTrack association, Lead/Follow track pairing, interpolation
- `ingest/video_lift3d.py` — Shared-world 3D pose recovery + floor plane calibration + smoothing
- `ingest/move_matcher.py` — Normalized trajectory k-NN matcher against `public/compas3dPack.json`
- `ingest/video_to_pack.py` — Standalone CLI (`python3 ingest/video_to_pack.py --video dance.mp4 --out pack.json`, plus `--dir` batch mode)
- `ingest/extract_move.py` — Async job runner (`/api/ingest-move`, `/api/jobs/{jobId}`) reusing the CLI pipeline
- `src/components/LearnMoves.tsx` — Progress status polling, **Swap Lead/Follow**, synced source video preview, confidence indicator

---

## 7. Implementation Milestones & Open Decisions

### Milestones
1. **Milestone 1 — Offline CLI Prototype (`ingest/video_to_pack.py`):** Run beat slicing + 2-person tracking + 3D lifting end-to-end on real Salsa `.mp4` clips and emit a verified `DancePack` JSON file.
2. **Milestone 2 — Calibration, Smoothing & CoMPAS3D Matcher:** Add floor-plane alignment, bone-length locking, `One-Euro` filtering, `Shine_B1` / `heldLinks` inference, and trajectory k-NN move-name guessing.
3. **Milestone 3 — Async FastAPI Job Queue & Screen 3 UX:** Replace the stub in `ingest/extract_move.py`, add job polling + **Swap Lead/Follow** + synced source video preview in `src/components/LearnMoves.tsx`, and verify end-to-end into `Choreo / Performance`.

### Decisions to Confirm Before Building
1. **Model Stack:** **Track B** (Multi-HMR / 4D-Humans SMPL recovery on PyTorch MPS for higher occlusion accuracy and direct CoMPAS3D reuse) vs. **Track A** (lightweight YOLOv8-Pose + 3D pose lifter for simpler installation).
2. **Target Footage Scope for Milestone 1:** Stationary single-camera studio/practice clips vs. handheld social-floor / YouTube footage with panning camera and background bystanders.
