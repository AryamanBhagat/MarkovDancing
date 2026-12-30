# MarkovDancing

**Turning Salsa partner dancing into an interactive 3D Markov chain** — built with React Three Fiber, a Web Audio Salsa On1 metronome, and pure-Python SMPL-X motion capture ingestion trained on **35 dances** from [`Rosie-Lab/compas3d`](https://huggingface.co/datasets/Rosie-Lab/compas3d).

<p align="center">
  <img src="docs/media/endless-dance.gif" alt="MarkovDancing Endless Mode improvisation demo" width="880" />
</p>

> Partner dancing isn't random — every move transitions from one physical handhold & timing state (`Closed`, `Open L-to-R`, `Open Two-Hand`, `Crossed`, `Hammerlock`, `Shine`) to the next. **MarkovDancing** lets you step through those decisions bar-by-bar, improvise endlessly, inspect & trim clips in a 3D studio, and grow the graph from motion capture or video.

---

## Read the Story & Technical Docs

- **[Engineering Build Log (`blog.md`)](./blog.md)** — How a social dance-floor realization became a 13-iteration project: cutting scope to 15-joint mannequins, discovering CoMPAS3D, solving Basic-Step dominance, catching a byte-for-byte duplicate `.npz` file merging dancers together, separating solo shines (`Shine_B1`), fixing spiderweb handhold lines, and retiring handcoded moves.
- **[Engine & Data Pipeline Explainer (`doc.md`)](./doc.md)** — Deep dive into how raw `.npz` SMPL-X rotations and ELAN timestamps become normalized 3D moves, 2nd-order Markov weights, and smooth continuous floor movement.
- **[Human Video Capture Architecture (`VIDEO_PIPELINE_ARCHITECTURE.md`)](./VIDEO_PIPELINE_ARCHITECTURE.md)** — *(Future Task)* Architecture specification for the planned multi-person `.mp4` → 3D pose pipeline.

### Visual Evolution
| Early 5-State Visor Era | Early LED Faces + Clipping | Today (`8` States · True Handholds · Shines) |
| :---: | :---: | :---: |
| ![Early 5-State Prototype](docs/media/evolution-v1-visor-5state.gif) | ![Early LED Faces](docs/media/evolution-v2-led-faces.gif) | ![Current Endless Mode](docs/media/endless-dance.gif) |

---

## Three-Screen Architecture

The app is organized into three screens sharing the 3D stage and interactive **Markov Chain HUD**:

### 1. Choreo / Performance
Dance step-by-step from any state (`Closed_B1`, `Open_L2R_B1`, `Open_2H_B1`, `Crossed_R2R_B1`, `Crossed_2H_B1`, `Hammerlock_L_B1`, `Hammerlock_R_B1`, `Shine_B1`) to the `1 2 3 - 5 6 7 -` Web Audio metronome, improvise continuously in **Endless Mode** with **Variety** smoothing (`Balanced` / `High` / `Raw Dataset`), configure **Leader During Shines** and **Prevent Body Clipping**, and replay saved choreographies.

| Choreo / Performance (`Closed_B1`) | Markov Chain HUD Inspection |
| :---: | :---: |
| ![Choreo Performance View](docs/media/screen1-choreo-closed.png) | ![Markov Chain HUD Inspection](docs/media/markov-hud-inspect.png) |

### 2. Move Studio
Browse all `364` CoMPAS3D mocap moves (plus any user-learned moves), scrub frame-by-frame (`0.05`-beat precision), trim start/end handles with automatic Beat-0 couple re-normalization, rename moves, rewire `fromState` / `toState` endpoints, and toggle per-beat **Hand Links** (`L↔R`, `R↔L`, `L↔L`, `R↔R`) with non-destructive `localStorage` overrides.

![Move Studio Workbench](docs/media/screen2-move-studio.png)

### 3. Learn Moves
Ingest new CoMPAS3D dataset sequences (`_leader.npz`, `_follower.npz`, ELAN `.txt`) or experimental `.mp4` videos, preview transcribed candidates playing in 3D with guessed `Start → End` Markov nodes highlighted on the HUD, and choose whether to **Keep as New Move** (or create new states) or **Subsume Into Existing** to boost empirical edge weights.

![Learn Moves Workbench](docs/media/screen3-learn-moves.png)

---

## Dance Engine Highlights

- **Separate Solo Shines (`Shine_B1`):** Breaking apart into styling composes CoMPAS3D `Separate_Follower` styling and `Separate_Leader` solo clips (`Basic Step`, `8-Beat Spin`, or `Man Styling`) in parallel at **`1.0m`** spacing with smooth Beat-0 transitions.
- **True Interlinked Handholds (`heldLinks`):** Yellow hand lines render only on genuine 1-to-1 hand-to-hand grips (using forearm palm projection, co-movement dwell, finger curl, and state priors), suppressing false shoulder-wrap and crossing-arm spiderwebs.
- **Continuous Floor Travel & Collision Safety:** Tracks world `couplePos` / `coupleYaw` with a smooth centre-of-mass camera glide, `1.5`-beat residual seam decay, and optional torso/pelvis separation guards.

<p align="center">
  <img src="docs/media/shine-separation.gif" alt="Separate Shine_B1 styling with Leader 8-Beat Spin" width="840" />
</p>

---

## System Pipeline

```mermaid
flowchart LR
  A["CoMPAS3D Dataset<br/>(*_leader.npz, *_follower.npz, *.txt)"] --> B["ingest/import_compas3d.py<br/>Pure-Python SMPL-X FK + ELAN Split"]
  B -->|"Reject duplicate takes<br/>Compute heldLinks + soloLibrary"| C["public/compas3dPack.json<br/>364 Moves · 8 States · 1,726 Transitions"]
  C --> D["src/engine/markov.ts<br/>1st/2nd-Order Markov + Variety + Clipping Gate"]
  D --> E["src/engine/poseNormalize.ts + App.tsx<br/>Beat Clock · Shine Composer · Residual Decay"]
  E --> F["DanceStage.tsx + MarkovGraphHud.tsx<br/>15-Joint Robots · LED Expressions · Hand Links"]
```

---

## Quick Start

### 1. Run the Frontend
```bash
npm install
npm run dev
```
Open **http://localhost:5173/** in your browser. Wait a moment on first load while `public/compas3dPack.json` (`12.87 MB`) streams in.

### 2. Re-Ingest CoMPAS3D Sequences (Optional)
Pure Python stdlib (no PyTorch or Blender needed):
```bash
python3 ingest/import_compas3d.py \
  --hf-pairs Pair1 Pair2 Pair3 Pair4 Pair5 \
  --min-count 1 \
  --out public/compas3dPack.json
```

Audit the ELAN vocabulary mapping without downloading `.npz` files:
```bash
python3 ingest/audit_compas3d.py --check-mapping
```

### 3. Local Transcription Server (Optional, for Screen 3: Learn Moves)
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r ingest/requirements.txt
uvicorn ingest.extract_move:app --reload --port 8000
```

---

## Repository Layout

- `src/App.tsx` — Beat clock, 3-screen switcher, shine dual-track composer, world floor anchor accumulation
- `src/engine/markov.ts` — Markov transition graph, variety smoothing, collision filter, `localStorage` persistence
- `src/engine/poseNormalize.ts` — Smoothstep seam decay, torso/pelvis separation, palm-projected hand-link tracker
- `src/components/` — `DanceStage.tsx`, `MarkovGraphHud.tsx`, `ControlPanel.tsx`, `MoveStudio.tsx`, `LearnMoves.tsx`
- `ingest/` — `import_compas3d.py` (SMPL-X FK batch importer), `audit_compas3d.py`, `extract_move.py`
- `docs/media/` — Screenshots and animated GIFs captured from the live visualizer
