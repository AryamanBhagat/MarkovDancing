import React from "react";
import { ScoredMove } from "../engine/markov";
import {
  AppMode,
  DanceMove,
  LeaderShineBehavior,
  MarkovStateId,
  MoveSource,
  VarietyMode,
} from "../types/dance";

interface ControlPanelProps {
  mode: AppMode;
  currentState: MarkovStateId;
  currentBeat: number; // 1..8
  bpm: number;
  muted: boolean;
  scoredMoves: ScoredMove[];
  queuedMoveId?: string | null;
  history: DanceMove[];
  sourceFilter: "all" | "compas3d" | "uploaded";
  variety: VarietyMode;
  preventClipping: boolean;
  leaderShineBehavior: LeaderShineBehavior;
  packLoading?: boolean;
  onSourceFilterChange: (filter: "all" | "compas3d" | "uploaded") => void;
  onVarietyChange: (variety: VarietyMode) => void;
  onTogglePreventClipping: (enabled: boolean) => void;
  onLeaderShineBehaviorChange: (behavior: LeaderShineBehavior) => void;
  onBpmChange: (bpm: number) => void;
  onToggleMute: () => void;
  onSelectMove: (move: DanceMove) => void;
  onPickRandom: () => void;
  onToggleEndless: () => void;
  onPlayHistory: () => void;
  onReset: () => void;
  onClearLearned: () => void;
}

const SOURCE_BADGE: Record<MoveSource, { label: string; bg: string }> = {
  compas3d: { label: "mocap", bg: "#0f766e" },
  uploaded: { label: "learned", bg: "#7c3aed" },
};

export const ControlPanel: React.FC<ControlPanelProps> = ({
  mode,
  currentState,
  currentBeat,
  bpm,
  muted,
  scoredMoves,
  queuedMoveId,
  history,
  sourceFilter,
  variety,
  preventClipping,
  leaderShineBehavior,
  packLoading,
  onSourceFilterChange,
  onVarietyChange,
  onTogglePreventClipping,
  onLeaderShineBehaviorChange,
  onBpmChange,
  onToggleMute,
  onSelectMove,
  onPickRandom,
  onToggleEndless,
  onPlayHistory,
  onReset,
  onClearLearned,
}) => {
  return (
    <aside
      style={{
        width: 370,
        padding: 16,
        borderLeft: "1px solid #262b36",
        background: "#161920",
        display: "flex",
        flexDirection: "column",
        gap: 14,
        overflowY: "auto",
      }}
    >
      <div>
        <div style={{ fontSize: 12, color: "#9ca3af" }}>
          State: <strong>{currentState}</strong> · Mode: <strong>{mode}</strong>
        </div>
      </div>

      {/* Metronome & 8-Beat Counter */}
      <section style={{ padding: 12, background: "#1e222b", borderRadius: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>Metronome: {bpm} BPM</span>
          <button onClick={onToggleMute}>{muted ? "Unmute" : "Mute"}</button>
        </div>
        <input
          type="range"
          min={120}
          max={210}
          value={bpm}
          onChange={(e) => onBpmChange(Number(e.target.value))}
          style={{ width: "100%", marginTop: 8 }}
        />
        <div style={{ display: "flex", gap: 4, marginTop: 8 }}>
          {[1, 2, 3, 4, 5, 6, 7, 8].map((b) => {
            const active = currentBeat === b;
            const pauseBeat = b === 4 || b === 8;
            return (
              <div
                key={b}
                style={{
                  flex: 1,
                  textAlign: "center",
                  padding: "4px 0",
                  borderRadius: 4,
                  fontSize: 12,
                  fontWeight: active ? 700 : 400,
                  background: active ? "#38bdf8" : "#111318",
                  color: active ? "#090b0f" : pauseBeat ? "#6b7280" : "#e5e7eb",
                }}
              >
                {pauseBeat ? "-" : b}
              </div>
            );
          })}
        </div>
      </section>

      {/* Decision Prompt */}
      <section style={{ padding: 12, background: "#1e222b", borderRadius: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, gap: 6, flexWrap: "wrap" }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>
            {mode === "endless" ? "Queue Next" : "Next Move"} ({scoredMoves.length})
          </span>
          <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
            <select
              value={sourceFilter}
              onChange={(e) => onSourceFilterChange(e.target.value as "all" | "compas3d" | "uploaded")}
              style={{ fontSize: 11 }}
            >
              <option value="all">All Moves</option>
              <option value="compas3d">CoMPAS3D Mocap</option>
              <option value="uploaded">Learned Only</option>
            </select>
            <select
              value={variety}
              onChange={(e) => onVarietyChange(e.target.value as VarietyMode)}
              title="Controls how strongly Basic Step dominates vs exploring turns & patterns"
              style={{ fontSize: 11 }}
            >
              <option value="balanced">Variety: Balanced</option>
              <option value="creative">Variety: High</option>
              <option value="realistic">Variety: Raw Dataset</option>
            </select>
            <button disabled={mode !== "deciding" || scoredMoves.length === 0} onClick={onPickRandom}>
              Random
            </button>
            <button
              disabled={mode !== "endless" && (mode !== "deciding" || scoredMoves.length === 0)}
              onClick={onToggleEndless}
              style={{
                background: mode === "endless" ? "#0f766e" : undefined,
                color: mode === "endless" ? "#fff" : undefined,
                fontWeight: mode === "endless" ? 600 : 400,
              }}
            >
              {mode === "endless" ? "Stop Endless" : "Endless"}
            </button>
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 320, overflowY: "auto" }}>
          {scoredMoves.length === 0 && (
            <div style={{ fontSize: 12, color: "#9ca3af" }}>
              {packLoading
                ? "Loading CoMPAS3D motion-capture pack..."
                : `No moves from ${currentState} in this filter. Switch to "All Moves", edit edges in Move Studio, or Reset.`}
            </div>
          )}
          {scoredMoves.map(({ move, probability, collision }) => {
            const badge = SOURCE_BADGE[move.source];
            const canClick = mode === "deciding" || mode === "endless";
            const isQueued = queuedMoveId === move.id;
            return (
              <button
                key={move.id}
                disabled={!canClick}
                onClick={() => onSelectMove(move)}
                style={{
                  textAlign: "left",
                  padding: "8px 10px",
                  borderRadius: 6,
                  border: isQueued ? "1px solid #38bdf8" : collision ? "1px solid #7f1d1d" : "1px solid #2e3442",
                  background: isQueued ? "#1e3a4c" : canClick ? "#262b36" : "#1a1d24",
                  color: "#f3f4f6",
                  opacity: collision ? 0.65 : 1,
                  cursor: canClick ? "pointer" : "not-allowed",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                  <span style={{ fontWeight: 600, fontSize: 13 }}>
                    {move.name} {isQueued ? "(Queued)" : ""}
                  </span>
                  <span
                    style={{
                      fontSize: 10,
                      padding: "2px 6px",
                      borderRadius: 999,
                      background: collision ? "#991b1b" : badge.bg,
                      color: "#f9fafb",
                    }}
                  >
                    {collision ? "clip risk" : `${badge.label} · ${Math.round(probability * 100)}%`}
                  </span>
                </div>
                <div style={{ fontSize: 11, color: "#9ca3af", marginTop: 2 }}>
                  → {move.toState} ({move.durationBeats} beats
                  {move.sampleCount && move.sampleCount > 1 ? ` · seen ${move.sampleCount}x` : ""})
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Choreography History + Play / Reset */}
      <section style={{ padding: 12, background: "#1e222b", borderRadius: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>Choreography ({history.length})</span>
          <div style={{ display: "flex", gap: 6 }}>
            <button disabled={history.length === 0 || mode !== "deciding"} onClick={onPlayHistory}>
              Play
            </button>
            <button onClick={onReset}>Reset</button>
          </div>
        </div>
        {history.length === 0 ? (
          <div style={{ fontSize: 12, color: "#6b7280" }}>Pick moves above to build a sequence.</div>
        ) : (
          <ol style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: "#d1d5db", maxHeight: 160, overflowY: "auto" }}>
            {history.map((m, idx) => (
              <li key={`${m.id}-${idx}`}>{m.name}</li>
            ))}
          </ol>
        )}
      </section>

      {/* Settings */}
      <section style={{ padding: 12, background: "#1e222b", borderRadius: 8, display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ fontSize: 13, fontWeight: 600 }}>Settings</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <label style={{ fontSize: 12, fontWeight: 600, color: "#f3f4f6" }}>
            Leader During Shines / Styling
          </label>
          <select
            value={leaderShineBehavior}
            onChange={(e) => onLeaderShineBehaviorChange(e.target.value as LeaderShineBehavior)}
            style={{ fontSize: 12 }}
          >
            <option value="auto">Auto (Random Basic / Spin / Styling)</option>
            <option value="basic_step">Basic Step (8 beats)</option>
            <option value="spin_8b">8-Beat Spin / Turn</option>
            <option value="man_styling">Man Styling / Solo Footwork</option>
          </select>
          <span style={{ fontSize: 11, color: "#9ca3af" }}>
            Keeps Leader & Follower separated (~1.0m) in Shine_B1 / Styling moves.
          </span>
        </div>
        <label style={{ display: "flex", alignItems: "flex-start", gap: 8, cursor: "pointer", fontSize: 12 }}>
          <input
            type="checkbox"
            checked={preventClipping}
            onChange={(e) => onTogglePreventClipping(e.target.checked)}
            style={{ marginTop: 2 }}
          />
          <div>
            <div style={{ fontWeight: 600, color: "#f3f4f6" }}>Prevent Body Clipping</div>
            <div style={{ fontSize: 11, color: "#9ca3af" }}>
              {preventClipping
                ? "Active: filters arm-through-torso jumps in Endless/Random & keeps limbs outside torsos."
                : "Off: all transitions allowed in Endless/Random with raw unfiltered arms."}
            </div>
          </div>
        </label>
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 2 }}>
          <button type="button" onClick={onClearLearned} style={{ fontSize: 11 }}>
            Clear Learned Transitions & Uploads
          </button>
        </div>
      </section>
    </aside>
  );
};
