# MarkovDancing

**Turning Salsa partner dancing into an interactive 3D Markov chain** — built with React Three Fiber, a Web Audio Salsa On1 metronome, and pure-Python SMPL-X motion capture ingestion trained on **35 dances** from [`Rosie-Lab/compas3d`](https://huggingface.co/datasets/Rosie-Lab/compas3d).

<p align="center">
  <img src="docs/media/endless-dance.gif" alt="MarkovDancing Endless Mode improvisation demo" width="880" />
</p>

> Partner dancing isn't random — every move transitions from one physical handhold & timing state (`Closed`, `Open L-to-R`, `Open Two-Hand`, `Crossed`, `Hammerlock`, `Shine`) to the next. **MarkovDancing** lets you step through those decisions bar-by-bar, improvise endlessly, inspect & trim clips in a 3D studio, and grow the graph from motion capture or video.

---

## Read the Story & Technical Docs

- **[Engineering Build Log (`blog.md`)](./blog.md)** — How a social dance-floor realization became a 12-iteration project: cutting scope to 15-joint mannequins, discovering CoMPAS3D, solving Basic-Step dominance, catching a byte-for-byte duplicate `.npz` file merging dancers together, separating solo shines (`Shine_B1`), and fixing spiderweb handhold lines.
- **[Engine & Data Pipeline Explainer (`doc.md`)](./doc.md)** — Deep dive into how raw `.npz` SMPL-X rotations and ELAN timestamps become normalized 3D moves, 2nd-order Markov weights, and smooth continuous floor movement.

### Visual Evolution
| Early 5-State Visor Era | Early LED Faces + Clipping | Today (`9` States · True Handholds · Shines) |
| :---: | :---: | :---: |
| ![Early 5-State Prototype](docs/media/evolution-v1-visor-5state.gif) | ![Early LED Faces](docs/media/evolution-v2-led-faces.gif) | ![Current Endless Mode](docs/media/endless-dance.gif) |

---

## Three-Screen Architecture

### 1. Choreo / Performance + Live Markov HUD
Pick the next legal move at each bar, toggle **Endless Mode** with **Variety** smoothing (`Balanced` / `High` / `Raw Dataset`), build a sequence, and inspect outgoing move probabilities directly on the interactive **Markov Chain HUD** (`378` total moves: `364` mocap + `14` starter across `9` graph states).

| Choreo Performance (`Closed_B1`) | Markov Edge Inspection |
| :---: | :---: |
| ![Choreo Performance View](docs/media/screen1-choreo-closed.png) | ![Markov Chain HUD Inspection](docs/media/markov-hud-inspect.png) |

### 2. Separate Solo Shines (`Shine_B1`) & Interlinked Handholds
When dancers break apart into `Shine_B1` styling, Follower styling and Leader solo moves (`Basic Step`, `8-Beat Spin`, or `Man Styling` from CoMPAS3D `Separate_Leader` / `Separate_Follower` tracks) compose in parallel at **`1.0m`** spacing. Yellow hand lines only render on genuinely interlinked hand-to-hand grips (`L↔R`, `R↔L`, `L↔L`, `R↔R`) — suppressing false shoulder-wrap and arm-crossing spiderwebs.

<p align="center">
  <img src="docs/media/shine-separation.gif" alt="Separate Shine_B1 styling with Leader 8-Beat Spin" width="840" />
</p>

### 3. Move Studio & Learn Moves
Trim moves to exact Markov break points (`0.25`-beat precision with automatic Beat-0 couple re-normalization), toggle per-beat **Hand Links**, or ingest new CoMPAS3D / MP4 sequences with live guessed-state preview and **Keep vs. Subsume** controls.

| Move Studio (Trim & Hand Links) | Learn Moves (Node Guessing & Subsume) |
| :---: | :---: |
| ![Move Studio](docs/media/screen2-move-studio.png) | ![Learn Moves](docs/media/screen3-learn-moves.png) |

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
