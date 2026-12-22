import React, { useEffect, useMemo, useState } from "react";
import { DanceMove, MarkovStateId } from "../types/dance";

type UploadKind = "dataset" | "mp4";

export interface SimilarCandidateMatch {
  move: DanceMove;
  sameEndpoints: boolean;
  distance: number;
}

interface LearnMovesProps {
  allStates: MarkovStateId[];
  existingMoves: DanceMove[];
  bpm: number;
  candidateQueue: DanceMove[];
  activeCandidate: DanceMove | null;
  candidateBeat: number;
  playing: boolean;
  draftName: string;
  draftFrom: string;
  draftTo: string;
  similarMatches: SimilarCandidateMatch[];
  onDraftNameChange: (name: string) => void;
  onDraftFromChange: (state: string) => void;
  onDraftToChange: (state: string) => void;
  onScrubBeat: (beat: number) => void;
  onTogglePlay: () => void;
  onTranscribeDataset: (params: {
    leaderNpz: File | null;
    followerNpz: File | null;
    annotationsTxt: File | null;
    videoMp4: File | null;
    hfSequence: string;
  }) => Promise<void>;
  onTranscribeMp4: (params: {
    videoMp4: File;
    nameHint: string;
    durationBeats: 4 | 8;
    startSec: number;
  }) => Promise<void>;
  onLoadSampleTranscription: () => void;
  onKeepAsNew: () => void;
  onSubsumeInto: (targetMoveId: string) => void;
  onSkipCandidate: () => void;
}

const NodeEndpointPicker: React.FC<{
  label: string;
  guessedValue: string;
  value: string;
  allStates: MarkovStateId[];
  onChange: (next: string) => void;
}> = ({ label, guessedValue, value, allStates, onChange }) => {
  const [createNew, setCreateNew] = useState(!allStates.includes(value));

  useEffect(() => {
    if (!allStates.includes(value) && value.trim()) {
      setCreateNew(true);
    }
  }, [allStates, value]);

  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 4 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <label style={{ fontSize: 11, color: "#9ca3af" }}>{label}</label>
        <button
          type="button"
          onClick={() => {
            const nextCreate = !createNew;
            setCreateNew(nextCreate);
            if (!nextCreate && allStates.length > 0 && !allStates.includes(value)) {
              onChange(allStates[0]);
            }
          }}
          style={{ fontSize: 10, padding: "1px 6px" }}
        >
          {createNew ? "Pick Existing" : "+ New Node"}
        </button>
      </div>
      {createNew ? (
        <input
          type="text"
          value={value}
          placeholder="e.g. Shadow_B1"
          onChange={(e) => onChange(e.target.value)}
          style={{ fontSize: 12 }}
        />
      ) : (
        <select value={value} onChange={(e) => onChange(e.target.value)} style={{ fontSize: 12 }}>
          {allStates.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      )}
      <div style={{ fontSize: 10, color: "#6b7280" }}>Guessed: {guessedValue}</div>
    </div>
  );
};

export const LearnMoves: React.FC<LearnMovesProps> = ({
  allStates,
  existingMoves,
  bpm,
  candidateQueue,
  activeCandidate,
  candidateBeat,
  playing,
  draftName,
  draftFrom,
  draftTo,
  similarMatches,
  onDraftNameChange,
  onDraftFromChange,
  onDraftToChange,
  onScrubBeat,
  onTogglePlay,
  onTranscribeDataset,
  onTranscribeMp4,
  onLoadSampleTranscription,
  onKeepAsNew,
  onSubsumeInto,
  onSkipCandidate,
}) => {
  const [uploadKind, setUploadKind] = useState<UploadKind>("dataset");
  const [transcribing, setTranscribing] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");

  // Option A: Dataset (.npz + ELAN .txt + optional .mp4) or HF path
  const [leaderNpz, setLeaderNpz] = useState<File | null>(null);
  const [followerNpz, setFollowerNpz] = useState<File | null>(null);
  const [annotationsTxt, setAnnotationsTxt] = useState<File | null>(null);
  const [datasetMp4, setDatasetMp4] = useState<File | null>(null);
  const [hfSequence, setHfSequence] = useState("Pair5/Pair5_song1_take1");

  // Option B: Simple MP4 video (future capability)
  const [simpleMp4, setSimpleMp4] = useState<File | null>(null);
  const [mp4NameHint, setMp4NameHint] = useState("");
  const [mp4Duration, setMp4Duration] = useState<4 | 8>(8);
  const [mp4StartSec, setMp4StartSec] = useState(0);

  // Subsume selection
  const [subsumeTargetId, setSubsumeTargetId] = useState<string>("");

  const orderedSubsumeOptions = useMemo(() => {
    const matchedIds = new Set(similarMatches.map((m) => m.move.id));
    const rest = existingMoves
      .filter((m) => !matchedIds.has(m.id))
      .map((move) => ({
        move,
        sameEndpoints: move.fromState === draftFrom && move.toState === draftTo,
        distance: Infinity,
      }));
    return [...similarMatches, ...rest];
  }, [similarMatches, existingMoves, draftFrom, draftTo]);

  useEffect(() => {
    if (orderedSubsumeOptions.length > 0) {
      setSubsumeTargetId(orderedSubsumeOptions[0].move.id);
    }
  }, [activeCandidate?.id, draftFrom, draftTo, orderedSubsumeOptions]);

  const handleDatasetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTranscribing(true);
    setStatusMessage("Transcribing SMPL-X .npz + ELAN annotations & guessing nodes...");
    try {
      await onTranscribeDataset({
        leaderNpz,
        followerNpz,
        annotationsTxt,
        videoMp4: datasetMp4,
        hfSequence,
      });
      setStatusMessage("Transcription complete. Review guessed nodes & decide below.");
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : "Dataset transcription failed.");
    } finally {
      setTranscribing(false);
    }
  };

  const handleMp4Submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!simpleMp4) return;
    setTranscribing(true);
    setStatusMessage("Transcribing MP4 video & guessing start/end nodes...");
    try {
      await onTranscribeMp4({
        videoMp4: simpleMp4,
        nameHint: mp4NameHint,
        durationBeats: mp4Duration,
        startSec: mp4StartSec,
      });
      setStatusMessage("MP4 transcribed. Review guessed nodes & decide below.");
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : "MP4 transcription failed.");
    } finally {
      setTranscribing(false);
    }
  };

  const isCreatingNewNode =
    (draftFrom.trim() !== "" && !allStates.includes(draftFrom.trim())) ||
    (draftTo.trim() !== "" && !allStates.includes(draftTo.trim()));

  return (
    <aside
      style={{
        width: 430,
        padding: 16,
        borderLeft: "1px solid #262b36",
        background: "#161920",
        display: "flex",
        flexDirection: "column",
        gap: 12,
        overflowY: "auto",
      }}
    >
      <div>
        <h2 style={{ margin: 0, fontSize: 17 }}>Learn New Move</h2>
        <div style={{ fontSize: 12, color: "#9ca3af", marginTop: 3 }}>
          Upload data, inspect guessed start/end nodes on the Markov graph, then keep as new or subsume.
        </div>
      </div>

      {/* 1. Choose Upload Type */}
      <section style={{ padding: 12, background: "#1e222b", borderRadius: 8 }}>
        <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>1. Choose Upload Format</div>
        <div style={{ display: "flex", gap: 6, marginBottom: 10 }}>
          <button
            type="button"
            onClick={() => setUploadKind("dataset")}
            style={{
              flex: 1,
              padding: "6px 8px",
              borderRadius: 6,
              border: "1px solid #2e3442",
              background: uploadKind === "dataset" ? "#0f766e" : "#262b36",
              color: "#f9fafb",
              fontSize: 12,
              fontWeight: uploadKind === "dataset" ? 600 : 400,
              cursor: "pointer",
            }}
          >
            HF Dataset (.npz + ELAN + .mp4)
          </button>
          <button
            type="button"
            onClick={() => setUploadKind("mp4")}
            style={{
              flex: 1,
              padding: "6px 8px",
              borderRadius: 6,
              border: "1px solid #2e3442",
              background: uploadKind === "mp4" ? "#7c3aed" : "#262b36",
              color: "#f9fafb",
              fontSize: 12,
              fontWeight: uploadKind === "mp4" ? 600 : 400,
              cursor: "pointer",
            }}
          >
            Simple MP4 (Future)
          </button>
        </div>

        {uploadKind === "dataset" ? (
          <form onSubmit={handleDatasetSubmit} style={{ display: "flex", flexDirection: "column", gap: 7 }}>
            <div style={{ fontSize: 11, color: "#9ca3af" }}>
              Upload local CoMPAS3D files or fetch a Hugging Face sequence path:
            </div>
            <label style={{ fontSize: 11, color: "#d1d5db" }}>
              Leader (.npz):{" "}
              <input type="file" accept=".npz" onChange={(e) => setLeaderNpz(e.target.files?.[0] ?? null)} />
            </label>
            <label style={{ fontSize: 11, color: "#d1d5db" }}>
              Follower (.npz):{" "}
              <input type="file" accept=".npz" onChange={(e) => setFollowerNpz(e.target.files?.[0] ?? null)} />
            </label>
            <label style={{ fontSize: 11, color: "#d1d5db" }}>
              ELAN (.txt):{" "}
              <input type="file" accept=".txt" onChange={(e) => setAnnotationsTxt(e.target.files?.[0] ?? null)} />
            </label>
            <label style={{ fontSize: 11, color: "#9ca3af" }}>
              Optional Video (.mp4):{" "}
              <input type="file" accept="video/mp4,video/*" onChange={(e) => setDatasetMp4(e.target.files?.[0] ?? null)} />
            </label>
            <input
              type="text"
              value={hfSequence}
              onChange={(e) => setHfSequence(e.target.value)}
              placeholder="Or HF sequence, e.g. Pair5/Pair5_song1_take1"
              style={{ fontSize: 12 }}
            />
            <div style={{ display: "flex", gap: 6, marginTop: 2 }}>
              <button
                type="submit"
                disabled={
                  transcribing ||
                  (!(leaderNpz && followerNpz && annotationsTxt) && !hfSequence.trim())
                }
                style={{ flex: 1, fontWeight: 600 }}
              >
                {transcribing ? "Transcribing..." : "Transcribe Dataset"}
              </button>
              <button
                type="button"
                onClick={() => {
                  onLoadSampleTranscription();
                  setStatusMessage("Loaded a sample transcribed move for review.");
                }}
              >
                Try Sample
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleMp4Submit} style={{ display: "flex", flexDirection: "column", gap: 7 }}>
            <div
              style={{
                fontSize: 11,
                padding: "6px 8px",
                borderRadius: 6,
                background: "#231936",
                border: "1px solid #5b21b6",
                color: "#ddd6fe",
              }}
            >
              Future / Experimental: requires Python backend with <code>opencv-python</code> &amp;{" "}
              <code>mediapipe</code> running on port 8000.
            </div>
            <input
              type="file"
              accept="video/mp4,video/*"
              onChange={(e) => setSimpleMp4(e.target.files?.[0] ?? null)}
            />
            <input
              type="text"
              placeholder="Optional move name hint (auto-guessed if blank)"
              value={mp4NameHint}
              onChange={(e) => setMp4NameHint(e.target.value)}
            />
            <div style={{ display: "flex", gap: 6 }}>
              <select
                value={mp4Duration}
                onChange={(e) => setMp4Duration(Number(e.target.value) as 4 | 8)}
                style={{ flex: 1 }}
              >
                <option value={8}>8 beats (full bar)</option>
                <option value={4}>4 beats (half bar)</option>
              </select>
              <input
                type="number"
                min={0}
                step={0.1}
                value={mp4StartSec}
                onChange={(e) => setMp4StartSec(Number(e.target.value))}
                placeholder="Start (s)"
                title="Beat 1 timestamp (seconds)"
                style={{ width: 90 }}
              />
            </div>
            <button type="submit" disabled={transcribing || !simpleMp4} style={{ fontWeight: 600 }}>
              {transcribing ? "Transcribing..." : `Transcribe MP4 (${bpm} BPM)`}
            </button>
          </form>
        )}

        {statusMessage && (
          <div style={{ fontSize: 11, color: "#38bdf8", marginTop: 8 }}>{statusMessage}</div>
        )}
      </section>

      {/* 2. Transcription & Guessed Nodes */}
      <section style={{ padding: 12, background: "#1e222b", borderRadius: 8, display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>
            2. Transcribed Move {activeCandidate ? `(1 of ${candidateQueue.length})` : ""}
          </span>
          {activeCandidate && (
            <button type="button" onClick={onTogglePlay} style={{ fontSize: 11 }}>
              {playing ? "Pause" : "Play"}
            </button>
          )}
        </div>

        {!activeCandidate ? (
          <div style={{ fontSize: 12, color: "#6b7280" }}>
            Upload a dataset take / MP4 above (or click <strong>Try Sample</strong>) to transcribe a move and inspect its guessed nodes on the Markov Chain HUD.
          </div>
        ) : (
          <>
            <input
              type="range"
              min={0}
              max={activeCandidate.durationBeats}
              step={0.05}
              value={candidateBeat}
              onChange={(e) => onScrubBeat(Number(e.target.value))}
            />
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "#9ca3af" }}>
              <span>Beat {candidateBeat.toFixed(2)} / {activeCandidate.durationBeats}</span>
              <span>
                Guessed: <strong>{activeCandidate.fromState}</strong> → <strong>{activeCandidate.toState}</strong>
              </span>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <label style={{ fontSize: 11, color: "#9ca3af" }}>
                Move Name (Guessed: {activeCandidate.name})
              </label>
              <input
                type="text"
                value={draftName}
                onChange={(e) => onDraftNameChange(e.target.value)}
              />
            </div>

            <div style={{ display: "flex", gap: 8 }}>
              <NodeEndpointPicker
                label="Beginning Node"
                guessedValue={activeCandidate.fromState}
                value={draftFrom}
                allStates={allStates}
                onChange={onDraftFromChange}
              />
              <NodeEndpointPicker
                label="End Node"
                guessedValue={activeCandidate.toState}
                value={draftTo}
                allStates={allStates}
                onChange={onDraftToChange}
              />
            </div>
          </>
        )}
      </section>

      {/* 3. Keep New vs Subsume */}
      {activeCandidate && (
        <section style={{ padding: 12, background: "#1e222b", borderRadius: 8, display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ fontSize: 13, fontWeight: 600 }}>3. Decide: Keep New or Subsume</div>

          <button
            type="button"
            onClick={() => {
              onKeepAsNew();
              setStatusMessage(`Added "${draftName || activeCandidate.name}" (${draftFrom} → ${draftTo}) as a new move.`);
            }}
            style={{
              padding: "8px 10px",
              borderRadius: 6,
              border: "1px solid #0284c7",
              background: "#0c4a6e",
              color: "#f9fafb",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            {isCreatingNewNode
              ? `Keep as New Move (Create Node & Add Edge)`
              : `Keep as New Move (${draftFrom} → ${draftTo})`}
          </button>

          <div style={{ borderTop: "1px solid #2e3442", paddingTop: 8, display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ fontSize: 11, color: "#9ca3af" }}>
              Or subsume into an existing move (boosts its Markov probability):
            </div>
            <select
              value={subsumeTargetId}
              onChange={(e) => setSubsumeTargetId(e.target.value)}
              style={{ fontSize: 12 }}
            >
              {orderedSubsumeOptions.map(({ move, sameEndpoints, distance }) => (
                <option key={move.id} value={move.id}>
                  {sameEndpoints ? "★ [Same Endpoints] " : ""}
                  {move.name} ({move.fromState} → {move.toState}
                  {Number.isFinite(distance) ? `, diff ${distance.toFixed(2)}m` : ""})
                </option>
              ))}
            </select>
            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                disabled={!subsumeTargetId}
                onClick={() => {
                  const target = existingMoves.find((m) => m.id === subsumeTargetId);
                  onSubsumeInto(subsumeTargetId);
                  setStatusMessage(
                    target
                      ? `Subsumed into "${target.name}" (weight boosted).`
                      : "Subsumed into existing move."
                  );
                }}
                style={{ flex: 1 }}
              >
                Subsume Into Existing
              </button>
              <button type="button" onClick={onSkipCandidate}>
                Skip
              </button>
            </div>
          </div>
        </section>
      )}
    </aside>
  );
};
