import React, { useEffect, useMemo, useState } from "react";
import { interpolateHeldLinks, trimAndNormalizeFrames } from "../engine/poseNormalize";
import { DanceMove, HandLinkId, MarkovStateId, MoveSource } from "../types/dance";

const ALL_HAND_LINKS: Array<{ id: HandLinkId; label: string }> = [
  { id: "L2R", label: "Lead L ↔ Follow R" },
  { id: "R2L", label: "Lead R ↔ Follow L" },
  { id: "L2L", label: "Lead L ↔ Follow L" },
  { id: "R2R", label: "Lead R ↔ Follow R" },
];

interface MoveStudioProps {
  moves: DanceMove[];
  allStates: MarkovStateId[];
  selectedMoveId: string;
  studioBeat: number;
  playing: boolean;
  loop: boolean;
  loopTrimmed: boolean;
  speed: 0.5 | 0.75 | 1;
  trimStart: number;
  trimEnd: number;
  bpm: number;
  isModified: (id: string) => boolean;
  canRevert: (id: string) => boolean;
  hasOriginal: (id: string) => boolean;
  onSelectMove: (move: DanceMove) => void;
  onScrubBeat: (beat: number) => void;
  onTogglePlay: () => void;
  onToggleLoop: () => void;
  onToggleLoopTrimmed: () => void;
  onSpeedChange: (speed: 0.5 | 0.75 | 1) => void;
  onTrimStartChange: (beat: number) => void;
  onTrimEndChange: (beat: number) => void;
  onSaveEdit: (updated: DanceMove) => void;
  onSaveAsNew: (newMove: DanceMove) => void;
  onRevertOrDelete: (id: string) => void;
  onClearAllEdits: () => void;
  onPreviewHeldLinks?: (links: HandLinkId[] | undefined) => void;
}

const SOURCE_BADGE: Record<MoveSource, { label: string; bg: string }> = {
  compas3d: { label: "mocap", bg: "#0f766e" },
  builtin: { label: "starter", bg: "#374151" },
  uploaded: { label: "learned", bg: "#7c3aed" },
};

const StateField: React.FC<{
  label: string;
  value: string;
  allStates: MarkovStateId[];
  onChange: (next: string) => void;
}> = ({ label, value, allStates, onChange }) => {
  const isKnown = allStates.includes(value);
  const [customMode, setCustomMode] = useState(!isKnown);

  useEffect(() => {
    setCustomMode(!allStates.includes(value));
  }, [value, allStates]);

  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 4 }}>
      <label style={{ fontSize: 11, color: "#9ca3af" }}>{label}</label>
      <select
        value={customMode ? "__custom__" : value}
        onChange={(e) => {
          if (e.target.value === "__custom__") {
            setCustomMode(true);
          } else {
            setCustomMode(false);
            onChange(e.target.value);
          }
        }}
      >
        {allStates.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
        <option value="__custom__">Custom state...</option>
      </select>
      {customMode && (
        <input
          type="text"
          value={value}
          placeholder="e.g. Shadow_B1"
          onChange={(e) => onChange(e.target.value)}
          style={{ fontSize: 12 }}
        />
      )}
    </div>
  );
};

export const MoveStudio: React.FC<MoveStudioProps> = ({
  moves,
  allStates,
  selectedMoveId,
  studioBeat,
  playing,
  loop,
  loopTrimmed,
  speed,
  trimStart,
  trimEnd,
  bpm,
  isModified,
  canRevert,
  hasOriginal,
  onSelectMove,
  onScrubBeat,
  onTogglePlay,
  onToggleLoop,
  onToggleLoopTrimmed,
  onSpeedChange,
  onTrimStartChange,
  onTrimEndChange,
  onSaveEdit,
  onSaveAsNew,
  onRevertOrDelete,
  onClearAllEdits,
  onPreviewHeldLinks,
}) => {
  const selectedMove = useMemo(
    () => moves.find((m) => m.id === selectedMoveId) ?? moves[0],
    [moves, selectedMoveId]
  );

  const [search, setSearch] = useState("");
  const [sourceFilter, setSourceFilter] = useState<"all" | MoveSource>("all");

  // Draft metadata fields for selected move
  const [draftName, setDraftName] = useState(selectedMove?.name ?? "");
  const [draftFrom, setDraftFrom] = useState<string>(selectedMove?.fromState ?? "Closed_B1");
  const [draftTo, setDraftTo] = useState<string>(selectedMove?.toState ?? "Closed_B1");
  const [draftDuration, setDraftDuration] = useState<4 | 8>(selectedMove?.durationBeats ?? 8);
  const [draftWeight, setDraftWeight] = useState<number>(selectedMove?.weight ?? 1);
  const [draftFrameLinks, setDraftFrameLinks] = useState<Array<HandLinkId[] | undefined>>([]);
  const [linksModified, setLinksModified] = useState(false);
  const [studioStatus, setStudioStatus] = useState<string>("");

  useEffect(() => {
    if (!selectedMove) return;
    setDraftName(selectedMove.name);
    setDraftFrom(selectedMove.fromState);
    setDraftTo(selectedMove.toState);
    setDraftDuration(selectedMove.durationBeats);
    setDraftWeight(selectedMove.weight);
    setDraftFrameLinks(selectedMove.frames.map((f) => (f.heldLinks ? [...f.heldLinks] : undefined)));
    setLinksModified(false);
    setStudioStatus("");
  }, [selectedMove]);

  const nearestFrameIdx = useMemo(() => {
    if (!selectedMove || selectedMove.frames.length === 0) return 0;
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < selectedMove.frames.length; i++) {
      const d = Math.abs(studioBeat - selectedMove.frames[i].beatOffset);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return best;
  }, [selectedMove, studioBeat]);

  const currentFrameLinks = draftFrameLinks[nearestFrameIdx];

  useEffect(() => {
    if (!onPreviewHeldLinks) return;
    onPreviewHeldLinks(currentFrameLinks);
  }, [currentFrameLinks, onPreviewHeldLinks]);

  const toggleLinkAtCurrentBeat = (id: HandLinkId) => {
    setLinksModified(true);
    setDraftFrameLinks((prev) => {
      const next = [...prev];
      const existing = next[nearestFrameIdx] ?? [];
      next[nearestFrameIdx] = existing.includes(id)
        ? existing.filter((x) => x !== id)
        : [...existing, id];
      return next;
    });
  };

  const applyCurrentLinksToWholeMove = () => {
    if (!selectedMove) return;
    const links = [...(currentFrameLinks ?? [])];
    setLinksModified(true);
    setDraftFrameLinks(selectedMove.frames.map(() => [...links]));
    setStudioStatus(`Applied [${links.join(", ") || "none"}] to all frames.`);
  };

  const clearAllLinks = () => {
    if (!selectedMove) return;
    setLinksModified(true);
    setDraftFrameLinks(selectedMove.frames.map(() => []));
    setStudioStatus("Cleared all hand links (Shine / no-contact). Click Save Changes to persist.");
  };

  const resetLinksToAuto = () => {
    if (!selectedMove) return;
    setLinksModified(true);
    setDraftFrameLinks(selectedMove.frames.map(() => undefined));
    setStudioStatus("Reset hand links to runtime auto-detection. Click Save Changes to persist.");
  };

  const filteredMoves = useMemo(() => {
    const q = search.trim().toLowerCase();
    return moves.filter((m) => {
      if (sourceFilter !== "all" && m.source !== sourceFilter) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.fromState.toLowerCase().includes(q) ||
        m.toState.toLowerCase().includes(q)
      );
    });
  }, [moves, search, sourceFilter]);

  const buildUpdatedMove = (asNew: boolean): DanceMove | null => {
    if (!selectedMove) return null;
    const trimmed =
      trimStart > 0.001 ||
      trimEnd < selectedMove.durationBeats - 0.001 ||
      draftDuration !== selectedMove.durationBeats;

    const { frames, endTransform } = trimmed
      ? trimAndNormalizeFrames(selectedMove.frames, trimStart, trimEnd, draftDuration)
      : {
          frames: selectedMove.frames,
          endTransform: selectedMove.endTransform,
        };

    const framesWithLinks = frames.map((fr, idx) => {
      if (!linksModified) return fr;
      if (trimmed) {
        const srcBeat = trimStart + (fr.beatOffset / draftDuration) * Math.max(0.25, trimEnd - trimStart);
        const mappedFrames = selectedMove.frames.map((sf, sIdx) => ({
          ...sf,
          heldLinks: draftFrameLinks[sIdx],
        }));
        const heldLinks = interpolateHeldLinks(mappedFrames, srcBeat);
        const { heldLinks: _prev, ...rest } = fr;
        return heldLinks !== undefined ? { ...rest, heldLinks } : rest;
      }
      const heldLinks = draftFrameLinks[idx];
      const { heldLinks: _prev, ...rest } = fr;
      return heldLinks !== undefined ? { ...rest, heldLinks } : rest;
    });

    const cleanName = draftName.trim() || selectedMove.name;
    const cleanFrom = draftFrom.trim() || selectedMove.fromState;
    const cleanTo = draftTo.trim() || selectedMove.toState;

    return {
      ...selectedMove,
      id: asNew ? `uploaded_copy_${Date.now().toString(36)}` : selectedMove.id,
      name: asNew && cleanName === selectedMove.name ? `${cleanName} (Trim)` : cleanName,
      fromState: cleanFrom,
      toState: cleanTo,
      durationBeats: draftDuration,
      weight: Math.max(0.1, Number(draftWeight) || 1),
      source: asNew ? "uploaded" : selectedMove.source,
      isShine: cleanFrom === "Shine_B1" && cleanTo === "Shine_B1" ? true : selectedMove.isShine,
      frames: framesWithLinks,
      endTransform,
    };
  };

  const handleSave = () => {
    const updated = buildUpdatedMove(false);
    if (!updated) return;
    onSaveEdit(updated);
    setStudioStatus(`Saved "${updated.name}" (${updated.fromState} → ${updated.toState}).`);
  };

  const handleSaveAsNew = () => {
    const copy = buildUpdatedMove(true);
    if (!copy) return;
    onSaveAsNew(copy);
    setStudioStatus(`Created new move "${copy.name}".`);
  };

  const yawDeg = Math.round(((selectedMove?.endTransform?.deltaYaw ?? 0) * 180) / Math.PI);

  return (
    <aside
      style={{
        width: 420,
        padding: 16,
        borderLeft: "1px solid #262b36",
        background: "#161920",
        display: "flex",
        flexDirection: "column",
        gap: 12,
        overflowY: "auto",
      }}
    >
      {/* Library Browser */}
      <section style={{ padding: 12, background: "#1e222b", borderRadius: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>Move Library ({filteredMoves.length})</span>
          <button type="button" onClick={onClearAllEdits} style={{ fontSize: 11 }}>
            Reset Edits
          </button>
        </div>
        <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
          <input
            type="text"
            placeholder="Search name or state..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ flex: 1 }}
          />
          <select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value as "all" | MoveSource)}>
            <option value="all">All</option>
            <option value="compas3d">Mocap</option>
            <option value="builtin">Starter</option>
            <option value="uploaded">Learned</option>
          </select>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 5, maxHeight: 165, overflowY: "auto" }}>
          {filteredMoves.map((move) => {
            const active = selectedMove?.id === move.id;
            const badge = SOURCE_BADGE[move.source];
            const modified = isModified(move.id);
            return (
              <button
                key={move.id}
                onClick={() => onSelectMove(move)}
                style={{
                  textAlign: "left",
                  padding: "6px 8px",
                  borderRadius: 6,
                  border: active ? "1px solid #38bdf8" : "1px solid #2e3442",
                  background: active ? "#1e3a4c" : "#262b36",
                  color: "#f3f4f6",
                  cursor: "pointer",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                  <span style={{ fontWeight: 600, fontSize: 12 }}>
                    {move.name} {modified ? "*" : ""}
                  </span>
                  <span
                    style={{
                      fontSize: 10,
                      padding: "1px 6px",
                      borderRadius: 999,
                      background: badge.bg,
                      color: "#f9fafb",
                    }}
                  >
                    {badge.label} · {move.durationBeats}b
                  </span>
                </div>
                <div style={{ fontSize: 11, color: "#9ca3af" }}>
                  {move.fromState} → {move.toState}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Beginning-to-End Preview & Scrubber */}
      {selectedMove && (
        <section style={{ padding: 12, background: "#1e222b", borderRadius: 8 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>
              Preview: Beat {studioBeat.toFixed(2)} / {selectedMove.durationBeats}
            </span>
            <span style={{ fontSize: 11, color: "#9ca3af" }}>
              End yaw: {yawDeg}° · {Math.round(bpm * speed)} BPM
            </span>
          </div>

          <input
            type="range"
            min={0}
            max={selectedMove.durationBeats}
            step={0.05}
            value={studioBeat}
            onChange={(e) => onScrubBeat(Number(e.target.value))}
            style={{ width: "100%", marginTop: 8 }}
          />

          <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
            <button type="button" onClick={onTogglePlay}>
              {playing ? "Pause" : "Play"}
            </button>
            <button
              type="button"
              onClick={onToggleLoop}
              style={{ background: loop ? "#0284c7" : undefined, color: loop ? "#fff" : undefined }}
            >
              Loop: {loop ? "On" : "Off"}
            </button>
            <button
              type="button"
              onClick={onToggleLoopTrimmed}
              style={{
                background: loopTrimmed ? "#0f766e" : undefined,
                color: loopTrimmed ? "#fff" : undefined,
              }}
            >
              Loop Trim
            </button>
            <select
              value={speed}
              onChange={(e) => onSpeedChange(Number(e.target.value) as 0.5 | 0.75 | 1)}
              style={{ marginLeft: "auto" }}
            >
              <option value={0.5}>0.5x</option>
              <option value={0.75}>0.75x</option>
              <option value={1}>1.0x</option>
            </select>
          </div>
        </section>
      )}

      {/* Trim & Rewire Break Points */}
      {selectedMove && (
        <section style={{ padding: 12, background: "#1e222b", borderRadius: 8, display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ fontSize: 13, fontWeight: 600 }}>Trim & Markov Break Points</div>

          {/* Trim Start / End */}
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <div style={{ flex: 1 }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "#9ca3af" }}>
                <span>Start: {trimStart.toFixed(2)}b</span>
                <button
                  type="button"
                  style={{ fontSize: 10, padding: "1px 5px" }}
                  onClick={() => onTrimStartChange(Math.min(studioBeat, trimEnd - 0.5))}
                >
                  Set = Here
                </button>
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(0, trimEnd - 0.5)}
                step={0.25}
                value={trimStart}
                onChange={(e) => onTrimStartChange(Number(e.target.value))}
                style={{ width: "100%" }}
              />
            </div>

            <div style={{ flex: 1 }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "#9ca3af" }}>
                <span>End: {trimEnd.toFixed(2)}b</span>
                <button
                  type="button"
                  style={{ fontSize: 10, padding: "1px 5px" }}
                  onClick={() => onTrimEndChange(Math.max(studioBeat, trimStart + 0.5))}
                >
                  Set = Here
                </button>
              </div>
              <input
                type="range"
                min={Math.min(selectedMove.durationBeats, trimStart + 0.5)}
                max={selectedMove.durationBeats}
                step={0.25}
                value={trimEnd}
                onChange={(e) => onTrimEndChange(Number(e.target.value))}
                style={{ width: "100%" }}
              />
            </div>
          </div>

          {/* Rename */}
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 11, color: "#9ca3af" }}>Move Name</label>
            <input
              type="text"
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
            />
          </div>

          {/* From / To States */}
          <div style={{ display: "flex", gap: 8 }}>
            <StateField label="From State" value={draftFrom} allStates={allStates} onChange={setDraftFrom} />
            <StateField label="To State" value={draftTo} allStates={allStates} onChange={setDraftTo} />
          </div>

          {/* Duration & Weight */}
          <div style={{ display: "flex", gap: 8 }}>
            <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 4 }}>
              <label style={{ fontSize: 11, color: "#9ca3af" }}>Target Beats</label>
              <select
                value={draftDuration}
                onChange={(e) => setDraftDuration(Number(e.target.value) as 4 | 8)}
              >
                <option value={8}>8 beats (full bar)</option>
                <option value={4}>4 beats (half bar)</option>
              </select>
            </div>
            <div style={{ width: 90, display: "flex", flexDirection: "column", gap: 4 }}>
              <label style={{ fontSize: 11, color: "#9ca3af" }}>Weight</label>
              <input
                type="number"
                min={0.1}
                step={0.1}
                value={draftWeight}
                onChange={(e) => setDraftWeight(Number(e.target.value))}
              />
            </div>
          </div>

          {/* Hand-Holding Links (Yellow Lines) */}
          <div style={{ padding: 8, background: "#14171f", borderRadius: 6, border: "1px solid #262b36" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
              <span style={{ fontSize: 11, fontWeight: 600, color: "#facc15" }}>
                Hand Links @ {studioBeat.toFixed(2)}b{" "}
                {currentFrameLinks === undefined ? "(Auto)" : ""}
              </span>
              <div style={{ display: "flex", gap: 4 }}>
                <button type="button" style={{ fontSize: 10, padding: "1px 5px" }} onClick={applyCurrentLinksToWholeMove}>
                  Apply All
                </button>
                <button type="button" style={{ fontSize: 10, padding: "1px 5px" }} onClick={clearAllLinks}>
                  Clear
                </button>
                <button type="button" style={{ fontSize: 10, padding: "1px 5px" }} onClick={resetLinksToAuto}>
                  Auto
                </button>
              </div>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4 }}>
              {ALL_HAND_LINKS.map(({ id, label }) => {
                const checked = (currentFrameLinks ?? []).includes(id);
                return (
                  <label
                    key={id}
                    style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 11, color: "#d1d5db", cursor: "pointer" }}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleLinkAtCurrentBeat(id)}
                    />
                    {label}
                  </label>
                );
              })}
            </div>
          </div>

          {/* Save / Copy / Revert */}
          <div style={{ display: "flex", gap: 6, marginTop: 4, flexWrap: "wrap" }}>
            <button type="button" onClick={handleSave} style={{ flex: 1, fontWeight: 600 }}>
              Save Changes
            </button>
            <button type="button" onClick={handleSaveAsNew}>
              Save as New
            </button>
            {(canRevert(selectedMove.id) || !hasOriginal(selectedMove.id)) && (
              <button
                type="button"
                onClick={() => {
                  onRevertOrDelete(selectedMove.id);
                  setStudioStatus(
                    hasOriginal(selectedMove.id) ? "Reverted to original." : "Deleted custom move."
                  );
                }}
              >
                {hasOriginal(selectedMove.id) ? "Revert" : "Delete"}
              </button>
            )}
          </div>
          {studioStatus && <div style={{ fontSize: 11, color: "#38bdf8" }}>{studioStatus}</div>}
        </section>
      )}
    </aside>
  );
};
