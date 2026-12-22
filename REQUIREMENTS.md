# MarkovDancing — Screen & Feature Requirements

This document defines the requirements for the two primary screens of **MarkovDancing**: **Choreo / Performance** and **Move Studio**.

---

## 0. Global Navigation & Shared Stage
* **Top Navigation Bar:** Allows switching between **Choreo / Performance** and **Move Studio** at any time.
  * Switching screens pauses any active playback cleanly without losing choreography history or saved move edits.
* **Shared 3D Viewport (`DanceStage`):**
  * Left pane displays the two 15-joint low-poly capsule mannequins (Lead in blue, Follow in rose) on an infinite dance-floor grid with OrbitControls.
  * Always reflects whichever move/frame is active in the selected screen.

---

## 1. Screen 1: Choreo / Performance

**Purpose:** Dance to the metronome, choose next legal moves at Markov break points, improvise, and replay built choreographies.

### Functional Requirements
1. **Metronome & Beat Clock:**
   * Adjustable **BPM slider** (`120–210 BPM`).
   * **Mute / Unmute** toggle for Web Audio 8-beat Salsa On1 clicks (accented on Beats 1 & 5, soft on 2, 3, 6, 7, rest on 4 & 8).
   * Visual 8-beat bar (`1 2 3 - 5 6 7 -`) highlighting the active beat.
2. **Markov Decision Prompt:**
   * Displays the current boundary state (`currentState`, e.g., `Closed_B1`, `Open_L2R_B1`, `Open_L2R_B5`, etc.) and mode (`deciding`, `dancing`, `replaying`).
   * Lists all outgoing moves from `currentState` matching the active source filter (`All Packs` / `CoMPAS3D Mocap` / `Starter Only`).
   * Each move button shows **Move Name**, **Source Badge** (`mocap`, `starter`, `learned`), **Learned Probability %**, **Target State** (`→ toState`), and **Duration** (`4` or `8` beats).
   * **Random** button samples a weighted move from the current state using learned 1st- and 2nd-order transition probabilities.
   * **0.5-beat Seam Blending:** Transitions smoothly over the first 0.5 beats from the previous move's final pose (accounting for `endTransform.deltaYaw`) into the next move.
3. **Choreography Builder:**
   * Records every selected move into an ordered `Choreography` list.
   * **Play:** Replays the full `Choreography` list from start to finish without pausing at decision points.
   * **Reset:** Clears choreography history, resets `coupleYaw` to `0`, and returns dancers to `Closed_B1`.
4. **Implicit Transition Learning:**
   * Every move selected in Performance increments 2nd-order transition counts (`prevMoveId → nextMoveId`) and persists to `localStorage`.

---

## 2. Screen 2: Move Studio

**Purpose:** Inspect all moves from beginning to end, trim clips to accurate Markov break points, rename moves, wire `fromState` / `toState` connections, and ingest new video moves.

### Functional Requirements
1. **Move Library Browser:**
   * Displays all moves (`builtin`, `compas3d`, `uploaded`, and user-created copies) with **Search by name** and **Filter by source / state**.
   * Selecting a move loads it into the Studio previewer and 3D stage.
2. **Beginning-to-End Preview & Scrubber:**
   * **Timeline Scrubber:** Drag from `0.0` to `durationBeats` (e.g., `0.25`-beat resolution) to inspect any moment of the move in 3D.
   * **Transport Controls:** **Play / Pause**, **Loop**, and **Speed Toggle** (`0.5x`, `0.75x`, `1.0x`) for slow-motion footwork/turn inspection.
   * Displays live readouts: current beat, `fromState → toState`, and end rotation (`deltaYaw` in degrees).
3. **Trimming & Break-Point Alignment:**
   * **Trim Start** (`trimStartBeat`) and **Trim End** (`trimEndBeat`) inputs/sliders, plus quick **"Set Start = Here"** and **"Set End = Here"** buttons at the scrubber head.
   * **Loop Trimmed Range** toggle to preview only `[trimStartBeat, trimEndBeat]` continuously before saving.
   * **Couple-Frame Re-normalization on Save:**
     * Samples frames within `[trimStartBeat, trimEndBeat]` and maps them onto the chosen target beat duration (`4` or `8` beats).
     * Re-centers the new Beat-0 couple midpoint to `(0, _, 0)`, rotates Lead-to-Follow to face `+Z`, grounds lowest ankle to `y = 0.05`, and recomputes `endTransform.deltaYaw`.
4. **Rename & Rewire Markov Edges:**
   * Editable **Move Name**.
   * Editable **`fromState`** and **`toState`** (dropdown of existing states + option to type a new custom state name).
   * Editable **Target Duration** (`4` or `8` beats) and **Weight**.
5. **Save, Split, Revert & Persistence:**
   * **Save Changes:** Updates the move in `DanceMarkovGraph` and persists the edited move in `localStorage` (survives page reload).
   * **Save as New Move:** Saves the trimmed/renamed clip as a separate edge with a new ID (e.g., to split an 8-beat CoMPAS3D move into two 4-beat moves).
   * **Revert / Delete:** Restores a modified `builtin`/`compas3d` move to its original definition, or deletes a user-created/`uploaded` copy.
6. **Learn Move from Video (Ingestion):**
   * Upload a video clip via `/api/ingest-move`; newly extracted moves are added to the graph and **selected automatically in Move Studio** so you can immediately scrub, trim, rename, and verify break points.

---

## 3. Open Questions to Verify Before Implementation

1. **Trimmed Duration Mapping:** Should trimmed slices always snap/map onto **`4` or `8` beats** (recommended so every Markov break point aligns cleanly with Salsa Beat 1 / Beat 5), or should Studio also allow arbitrary durations (e.g., `2` or `6` beats)? I think 4 and 8 right is reasonable, most moves start and end there, but there maybe advanced moves in the future.
2. **Video Upload Placement:** Should **Learn Move from Video** live exclusively inside **Move Studio** (recommended, keeping Performance clean), or remain accessible on both screens? in move studio only
3. **Export / Backup:** Is `localStorage` persistence sufficient for Studio edits right now, or do you also want a **"Download Edited Pack (.json)"** button in Move Studio? local storage is enough.
