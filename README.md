# MarkovDancing

A 3D Salsa On1 Markov Chain dance visualizer that learns moves and transition probabilities from **CoMPAS3D** motion capture (`Rosie-Lab/compas3d`) and uploaded dance videos.

See [PLAN.md](./PLAN.md) for the architecture, dataset schema, and roadmap.

## Setup & Run

### 1. Frontend (3D Stage + Markov UI + Metronome)
```bash
npm install
npm run dev
```
Then open **http://localhost:5173/**.

### 2. Import More Sequences from CoMPAS3D (Optional — `Pair1_song1_take1` is already bundled)
```bash
python3 ingest/import_compas3d.py \
  --hf-sequence Pair1/Pair1_song1_take2 \
  --out src/data/compas3dPack.json
```

### 3. Video Ingestion Service (Optional, for learning moves from your own videos)
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r ingest/requirements.txt
uvicorn ingest.extract_move:app --reload --port 8000
```
