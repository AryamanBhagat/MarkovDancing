import React, { useEffect, useMemo, useRef, useState } from "react";
import { STARTER_SALSA_MOVES, STARTER_SOLO_LIBRARY, makeStateIdlePose } from "./data/starterMoves";
import { DanceMarkovGraph } from "./engine/markov";
import { SalsaMetronome } from "./engine/metronome";
import { DanceStage, interpolatePose } from "./components/DanceStage";
import {
  applyResidualDecay,
  composeShineCouplePoses,
  computePoseResidual,
  enforcePelvisSeparation,
  interpolateHeldLinks,
  interpolateSoloPose,
  resolveTorsoCollision,
} from "./engine/poseNormalize";
import { ControlPanel } from "./components/ControlPanel";
import { LearnMoves } from "./components/LearnMoves";
import { MarkovGraphHud } from "./components/MarkovGraphHud";
import { MoveStudio } from "./components/MoveStudio";
import {
  AppMode,
  DanceMove,
  DancePack,
  HandLinkId,
  JointName,
  LeaderShineBehavior,
  MarkovStateId,
  SkeletonPose,
  SoloMoveClip,
  VarietyMode,
  Vec3,
} from "./types/dance";

type ActiveScreen = "performance" | "studio" | "learn";

const RESIDUAL_DECAY_BEATS = 1.5;

function rotatePoseYaw(pose: SkeletonPose, yaw: number): SkeletonPose {
  if (Math.abs(yaw) < 1e-5) return pose;
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const out = {} as SkeletonPose;
  for (const j of Object.keys(pose) as JointName[]) {
    const [x, y, z] = pose[j];
    out[j] = [x * cos + z * sin, y, -x * sin + z * cos] as Vec3;
  }
  return out;
}

function shiftPoseXZ(pose: SkeletonPose, dx: number, dz: number): SkeletonPose {
  if (Math.abs(dx) < 1e-5 && Math.abs(dz) < 1e-5) return pose;
  const out = {} as SkeletonPose;
  for (const j of Object.keys(pose) as JointName[]) {
    const [x, y, z] = pose[j];
    out[j] = [x + dx, y, z + dz] as Vec3;
  }
  return out;
}

function rotateXZ(v: Vec3, yaw: number): Vec3 {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  return [v[0] * cos + v[2] * sin, v[1], -v[0] * sin + v[2] * cos];
}

function reexpressInNextFrame(pose: SkeletonPose, deltaPos: Vec3, deltaYaw: number): SkeletonPose {
  const shifted = shiftPoseXZ(pose, -deltaPos[0], -deltaPos[2]);
  return rotatePoseYaw(shifted, -deltaYaw);
}

export const App: React.FC = () => {
  const [screen, setScreen] = useState<ActiveScreen>("performance");
  const [graphVersion, setGraphVersion] = useState(0);
  const graph = useMemo(() => {
    const g = new DanceMarkovGraph(STARTER_SALSA_MOVES);
    g.loadFromStorage();
    return g;
  }, []);
  const [packMoves, setPackMoves] = useState<DanceMove[]>([]);
  const metronome = useMemo(() => new SalsaMetronome(), []);

  useEffect(() => {
    let cancelled = false;
    fetch("/compas3dPack.json")
      .then((res) => (res.ok ? (res.json() as Promise<DancePack>) : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((pack) => {
        if (cancelled) return;
        graph.loadPack(pack);
        graph.loadFromStorage();
        setPackMoves(pack.moves);
        setGraphVersion((v) => v + 1);
      })
      .catch(() => {
        // Fallback cleanly to starter moves if pack isn't served
      });
    return () => {
      cancelled = true;
    };
  }, [graph]);

  // Screen 1: Performance state
  const [mode, setMode] = useState<AppMode>("deciding");
  const [currentState, setCurrentState] = useState<MarkovStateId>("Closed_B1");
  const [bpm, setBpm] = useState(160);
  const [muted, setMuted] = useState(false);
  const [sourceFilter, setSourceFilter] = useState<"all" | "compas3d" | "builtin">("all");
  const [variety, setVariety] = useState<VarietyMode>("balanced");
  const [preventClipping, setPreventClipping] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    const saved = window.localStorage.getItem("markovdancing_prevent_clipping_v1");
    return saved === null ? true : saved === "true";
  });
  const [leaderShineBehavior, setLeaderShineBehavior] = useState<LeaderShineBehavior>(() => {
    if (typeof window === "undefined") return "auto";
    const saved = window.localStorage.getItem("markovdancing_leader_shine_v1") as LeaderShineBehavior | null;
    return saved ?? "auto";
  });
  const leaderShineBehaviorRef = useRef<LeaderShineBehavior>(leaderShineBehavior);
  useEffect(() => {
    leaderShineBehaviorRef.current = leaderShineBehavior;
  }, [leaderShineBehavior]);

  const activeShineClipsRef = useRef<{ lead: SoloMoveClip | null; follow: SoloMoveClip | null }>({
    lead: null,
    follow: null,
  });
  const [studioHeldLinksPreview, setStudioHeldLinksPreview] = useState<HandLinkId[] | undefined>(undefined);
  const [activeMove, setActiveMove] = useState<DanceMove | null>(null);
  const [moveBeatOffset, setMoveBeatOffset] = useState(0);
  const [couplePos, setCouplePos] = useState<Vec3>([0, 0, 0]);
  const couplePosRef = useRef<Vec3>([0, 0, 0]);
  const [coupleYaw, setCoupleYaw] = useState(0);
  const coupleYawRef = useRef(0);
  const [history, setHistory] = useState<DanceMove[]>([]);

  const residualRef = useRef<{ lead: SkeletonPose; follow: SkeletonPose } | null>(null);
  const lastRenderedPoseRef = useRef<{ lead: SkeletonPose; follow: SkeletonPose }>(
    makeStateIdlePose("Closed_B1")
  );
  const replayIndexRef = useRef(0);
  const lastTriggeredBeatRef = useRef(-1);
  const beatOffsetRef = useRef(0);
  const totalBeatsElapsedRef = useRef(0);
  const [expressionBar, setExpressionBar] = useState(0);
  const [studioCycle, setStudioCycle] = useState(0);
  const [moveSeq, setMoveSeq] = useState(0);
  const [queuedMove, setQueuedMove] = useState<DanceMove | null>(null);
  const queuedMoveRef = useRef<DanceMove | null>(null);

  // Screen 2: Move Studio state
  const allMoves = useMemo(
    () => graph.getAllMoves("salsa_on1"),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [graph, graphVersion]
  );
  const [studioMoveId, setStudioMoveId] = useState<string>(STARTER_SALSA_MOVES[0].id);
  const [studioBeat, setStudioBeat] = useState(0);
  const [studioPlaying, setStudioPlaying] = useState(false);
  const [studioLoop, setStudioLoop] = useState(true);
  const [studioLoopTrimmed, setStudioLoopTrimmed] = useState(false);
  const [studioSpeed, setStudioSpeed] = useState<0.5 | 0.75 | 1>(0.75);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState<number>(STARTER_SALSA_MOVES[0].durationBeats);

  const selectedStudioMove = useMemo(
    () => allMoves.find((m) => m.id === studioMoveId) ?? allMoves[0],
    [allMoves, studioMoveId]
  );

  // Screen 3: Learn Moves state
  const [learnQueue, setLearnQueue] = useState<DanceMove[]>([]);
  const [learnBeat, setLearnBeat] = useState(0);
  const [learnPlaying, setLearnPlaying] = useState(false);
  const [learnCycle, setLearnCycle] = useState(0);
  const [learnDraftName, setLearnDraftName] = useState("");
  const [learnDraftFrom, setLearnDraftFrom] = useState("Closed_B1");
  const [learnDraftTo, setLearnDraftTo] = useState("Closed_B1");
  const sampleIdxRef = useRef(0);

  const activeLearnCandidate = learnQueue[0] ?? null;

  useEffect(() => {
    if (!activeLearnCandidate) {
      setLearnPlaying(false);
      setLearnBeat(0);
      return;
    }
    setLearnDraftName(activeLearnCandidate.name);
    setLearnDraftFrom(activeLearnCandidate.fromState);
    setLearnDraftTo(activeLearnCandidate.toState);
    setLearnBeat(0);
    setLearnPlaying(true);
  }, [activeLearnCandidate]);

  const allowedSources = useMemo(() => {
    if (sourceFilter === "all") return undefined;
    if (sourceFilter === "compas3d") return new Set<DanceMove["source"]>(["compas3d", "uploaded"]);
    return new Set<DanceMove["source"]>(["builtin", "uploaded"]);
  }, [sourceFilter]);

  const filteredPackMoves = useMemo(
    () =>
      allowedSources
        ? allMoves.filter((m) => allowedSources.has(m.source))
        : allMoves,
    [allMoves, allowedSources]
  );

  const prevMoveId = history.length > 0 ? history[history.length - 1].id : null;

  const scoredMoves = useMemo(
    () =>
      graph.getScoredMoves(
        currentState,
        "salsa_on1",
        prevMoveId,
        allowedSources,
        history,
        variety,
        lastRenderedPoseRef.current
      ? preventClipping
        ? lastRenderedPoseRef.current
        : null
      : null
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [graph, currentState, prevMoveId, allowedSources, history, variety, preventClipping, graphVersion]
  );

  const allStates = useMemo(
    () => graph.getAllStates("salsa_on1"),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [graph, graphVersion]
  );

  const prepareShineClips = (move: DanceMove): { lead: SoloMoveClip | null; follow: SoloMoveClip | null } => {
    const shineMove = Boolean(move.isShine || (move.fromState === "Shine_B1" && move.toState === "Shine_B1"));
    if (!shineMove) {
      activeShineClipsRef.current = { lead: null, follow: null };
      return activeShineClipsRef.current;
    }
    const modeChoice = leaderShineBehaviorRef.current;
    const cats: Array<Exclude<LeaderShineBehavior, "auto">> = ["basic_step", "spin_8b", "man_styling"];
    const cat: Exclude<LeaderShineBehavior, "auto"> =
      modeChoice === "auto" ? cats[Math.floor(Math.random() * cats.length)] : modeChoice;

    const mocapLeadPool = graph.getSoloClips("lead", cat);
    const leadPool = mocapLeadPool.length > 0 ? mocapLeadPool : STARTER_SOLO_LIBRARY.lead[cat];
    const leadClip = leadPool[Math.floor(Math.random() * leadPool.length)] ?? null;

    const mocapFollowPool = graph.getSoloClips("follow");
    const followPool = mocapFollowPool.length > 0 ? mocapFollowPool : STARTER_SOLO_LIBRARY.follow;
    const followClip = followPool[Math.floor(Math.random() * followPool.length)] ?? null;

    activeShineClipsRef.current = { lead: leadClip, follow: followClip };
    return activeShineClipsRef.current;
  };

  const evaluateMovePose = (
    move: DanceMove,
    beatOffset: number,
    shineClips: { lead: SoloMoveClip | null; follow: SoloMoveClip | null }
  ): { lead: SkeletonPose; follow: SkeletonPose } => {
    const shineMove = Boolean(move.isShine || (move.fromState === "Shine_B1" && move.toState === "Shine_B1"));
    if (shineMove && shineClips.lead && shineClips.follow) {
      const leadSolo = interpolateSoloPose(shineClips.lead.frames, beatOffset);
      const followSolo = interpolateSoloPose(shineClips.follow.frames, beatOffset);
      return composeShineCouplePoses(leadSolo, followSolo, 1.0);
    }
    return {
      lead: interpolatePose(move.frames, beatOffset, "lead"),
      follow: interpolatePose(move.frames, beatOffset, "follow"),
    };
  };

  // Keep ref in sync with queuedMove state
  useEffect(() => {
    queuedMoveRef.current = queuedMove;
  }, [queuedMove]);

  // Performance playback loop (clean ref-driven RAF; no state updates inside state updaters)
  useEffect(() => {
    if (screen !== "performance" || mode === "deciding" || !activeMove) return;

    let cancelled = false;
    let rafId = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      if (cancelled) return;
      const dtSec = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;
      const beatsPerSec = bpm / 60;

      const next = beatOffsetRef.current + dtSec * beatsPerSec;
      const wholeBeat = Math.floor(next);
      if (wholeBeat !== lastTriggeredBeatRef.current && wholeBeat < activeMove.durationBeats) {
        lastTriggeredBeatRef.current = wholeBeat;
        const barBeat = (((currentState.endsWith("B5") ? 4 : 0) + wholeBeat) % 8) + 1;
        metronome.triggerBeat(barBeat);

        const nextBar = Math.floor(totalBeatsElapsedRef.current / 8);
        totalBeatsElapsedRef.current += 1;
        setExpressionBar((b) => (b === nextBar ? b : nextBar));
      }

      if (next >= activeMove.durationBeats) {
        const nextState = activeMove.toState;
        const deltaYaw = activeMove.endTransform?.deltaYaw ?? 0;
        const deltaPos = activeMove.endTransform?.deltaPos ?? [0, 0, 0];

        // Advance world floor anchor so dancers stay where the move carried them
        const worldDelta = rotateXZ(deltaPos, coupleYawRef.current);
        const nextPos: Vec3 = [
          couplePosRef.current[0] + worldDelta[0],
          0,
          couplePosRef.current[2] + worldDelta[2],
        ];
        const nextYaw = coupleYawRef.current + deltaYaw;
        couplePosRef.current = nextPos;
        coupleYawRef.current = nextYaw;
        setCouplePos(nextPos);
        setCoupleYaw(nextYaw);

        // Compute final rendered pose (including any active decaying residual) before re-expressing
        const rawEnd = evaluateMovePose(activeMove, activeMove.durationBeats, activeShineClipsRef.current);
        const rawEndLead = rawEnd.lead;
        const rawEndFollow = rawEnd.follow;
        const decayedEndLead = residualRef.current
          ? applyResidualDecay(rawEndLead, residualRef.current.lead, activeMove.durationBeats / RESIDUAL_DECAY_BEATS)
          : rawEndLead;
        const decayedEndFollow = residualRef.current
          ? applyResidualDecay(rawEndFollow, residualRef.current.follow, activeMove.durationBeats / RESIDUAL_DECAY_BEATS)
          : rawEndFollow;

        const endLead = reexpressInNextFrame(decayedEndLead, deltaPos, deltaYaw);
        const endFollow = reexpressInNextFrame(decayedEndFollow, deltaPos, deltaYaw);
        lastRenderedPoseRef.current = { lead: endLead, follow: endFollow };
        beatOffsetRef.current = 0;
        setMoveBeatOffset(0);

        const setNextMoveWithResidual = (targetMove: DanceMove) => {
          const nextShineClips = prepareShineClips(targetMove);
          const targetStart = evaluateMovePose(targetMove, 0, nextShineClips);
          residualRef.current = {
            lead: computePoseResidual(endLead, targetStart.lead),
            follow: computePoseResidual(endFollow, targetStart.follow),
          };
          lastTriggeredBeatRef.current = -1;
          setCurrentState(nextState);
          setActiveMove(targetMove);
          setMoveSeq((s) => s + 1);
        };

        if (mode === "replaying") {
          const nextIdx = replayIndexRef.current + 1;
          if (nextIdx < history.length) {
            replayIndexRef.current = nextIdx;
            setNextMoveWithResidual(history[nextIdx]);
            return;
          }
        }

        if (mode === "endless") {
          const queued = queuedMoveRef.current;
          const recentWithActive = history.some((m) => m.id === activeMove.id)
            ? history
            : [...history, activeMove];
          const nextMove =
            queued && queued.fromState === nextState
              ? queued
              : graph.pickRandomMove(
                  nextState,
                  "salsa_on1",
                  activeMove.id,
                  allowedSources,
                  recentWithActive,
                  variety,
                  preventClipping ? { lead: endLead, follow: endFollow } : null
                );
          if (queued) setQueuedMove(null);

          if (nextMove) {
            setHistory((h) => [...h, nextMove]);
            setNextMoveWithResidual(nextMove);
            return;
          }
        }

        residualRef.current = null;
        setCurrentState(nextState);
        setActiveMove(null);
        setMode("deciding");
        return;
      }

      beatOffsetRef.current = next;
      setMoveBeatOffset(next);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [screen, mode, activeMove, moveSeq, bpm, currentState, history, metronome, graph, allowedSources, variety, preventClipping]);

  // Move Studio playback loop
  useEffect(() => {
    if (screen !== "studio" || !studioPlaying || !selectedStudioMove) return;

    let rafId = 0;
    let lastTime = performance.now();

    const rangeStart = studioLoopTrimmed ? trimStart : 0;
    const rangeEnd = studioLoopTrimmed ? trimEnd : selectedStudioMove.durationBeats;

    const tick = (now: number) => {
      const dtSec = (now - lastTime) / 1000;
      lastTime = now;
      const beatsPerSec = (bpm / 60) * studioSpeed;

      setStudioBeat((prev) => {
        let next = prev + dtSec * beatsPerSec;
        if (next < rangeStart) next = rangeStart;
        if (next >= rangeEnd) {
          if (studioLoop || studioLoopTrimmed) {
            setStudioCycle((c) => c + 1);
            return rangeStart;
          }
          setStudioPlaying(false);
          return rangeEnd;
        }
        return next;
      });

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [screen, studioPlaying, selectedStudioMove, bpm, studioSpeed, studioLoop, studioLoopTrimmed, trimStart, trimEnd]);

  // Screen 3: Learn Moves playback loop
  useEffect(() => {
    if (screen !== "learn" || !learnPlaying || !activeLearnCandidate) return;

    let rafId = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      const dtSec = (now - lastTime) / 1000;
      lastTime = now;
      const beatsPerSec = (bpm / 60) * 0.75;

      setLearnBeat((prev) => {
        const next = prev + dtSec * beatsPerSec;
        if (next >= activeLearnCandidate.durationBeats) {
          setLearnCycle((c) => c + 1);
          return 0;
        }
        return next;
      });

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [screen, learnPlaying, activeLearnCandidate, bpm]);

  const handleSwitchScreen = (next: ActiveScreen) => {
    if (next === screen) return;
    // Pause active playback cleanly when switching tabs
    if (screen === "performance" && mode !== "deciding") {
      setActiveMove(null);
      beatOffsetRef.current = 0;
      setMoveBeatOffset(0);
      setMode("deciding");
    }
    if (screen === "studio" && studioPlaying) {
      setStudioPlaying(false);
    }
    if (screen === "learn" && learnPlaying) {
      setLearnPlaying(false);
    }
    setScreen(next);
  };

  const startMove = (move: DanceMove, nextMode: AppMode = "dancing") => {
    if (mode === "endless") {
      setQueuedMove(move);
      return;
    }
    const previousMoveId = history.length > 0 ? history[history.length - 1].id : null;
    if (nextMode === "dancing") {
      graph.recordTransition(previousMoveId, move.id);
      setGraphVersion((v) => v + 1);
    }

    const nextShineClips = prepareShineClips(move);
    const startPose = evaluateMovePose(move, 0, nextShineClips);
    residualRef.current = {
      lead: computePoseResidual(lastRenderedPoseRef.current.lead, startPose.lead),
      follow: computePoseResidual(lastRenderedPoseRef.current.follow, startPose.follow),
    };
    lastTriggeredBeatRef.current = -1;
    beatOffsetRef.current = 0;
    setHistory((h) => [...h, move]);
    setActiveMove(move);
    setMoveBeatOffset(0);
    setMoveSeq((s) => s + 1);
    setMode(nextMode);
  };

  const handleToggleEndless = () => {
    if (mode === "endless") {
      setQueuedMove(null);
      setMode("dancing");
      return;
    }
    if (mode !== "deciding") return;
    const move = graph.pickRandomMove(
      currentState,
      "salsa_on1",
      prevMoveId,
      allowedSources,
      history,
      variety,
      preventClipping ? lastRenderedPoseRef.current : null
    );
    if (move) startMove(move, "endless");
  };

  const handlePickRandom = () => {
    const move = graph.pickRandomMove(
      currentState,
      "salsa_on1",
      prevMoveId,
      allowedSources,
      history,
      variety,
      preventClipping ? lastRenderedPoseRef.current : null
    );
    if (move) startMove(move, "dancing");
  };

  const handlePlayHistory = () => {
    if (history.length === 0) return;
    replayIndexRef.current = 0;
    lastTriggeredBeatRef.current = -1;
    const idle = makeStateIdlePose(history[0].fromState);
    const firstShineClips = prepareShineClips(history[0]);
    const firstStart = evaluateMovePose(history[0], 0, firstShineClips);
    residualRef.current = {
      lead: computePoseResidual(idle.lead, firstStart.lead),
      follow: computePoseResidual(idle.follow, firstStart.follow),
    };
    lastRenderedPoseRef.current = idle;
    couplePosRef.current = [0, 0, 0];
    coupleYawRef.current = 0;
    setCouplePos([0, 0, 0]);
    setCoupleYaw(0);
    setCurrentState(history[0].fromState);
    setActiveMove(history[0]);
    beatOffsetRef.current = 0;
    totalBeatsElapsedRef.current = 0;
    setExpressionBar(0);
    setMoveBeatOffset(0);
    setMoveSeq((s) => s + 1);
    setMode("replaying");
  };

  const handleReset = () => {
    const idle = makeStateIdlePose("Closed_B1");
    residualRef.current = null;
    lastRenderedPoseRef.current = idle;
    couplePosRef.current = [0, 0, 0];
    coupleYawRef.current = 0;
    setQueuedMove(null);
    setMode("deciding");
    setActiveMove(null);
    beatOffsetRef.current = 0;
    totalBeatsElapsedRef.current = 0;
    setExpressionBar(0);
    setMoveBeatOffset(0);
    setCouplePos([0, 0, 0]);
    setCoupleYaw(0);
    setCurrentState("Closed_B1");
    setHistory([]);
    lastTriggeredBeatRef.current = -1;
  };

  const handleClearLearned = () => {
    graph.clearLearned();
    setGraphVersion((v) => v + 1);
  };

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    metronome.setMuted(next);
  };

  const selectStudioMove = (move: DanceMove) => {
    setStudioMoveId(move.id);
    setStudioBeat(0);
    setTrimStart(0);
    setTrimEnd(move.durationBeats);
    setStudioPlaying(false);
  };

  const handleTranscribeDataset = async (params: {
    leaderNpz: File | null;
    followerNpz: File | null;
    annotationsTxt: File | null;
    videoMp4: File | null;
    hfSequence: string;
  }): Promise<void> => {
    const formData = new FormData();
    if (params.leaderNpz && params.followerNpz && params.annotationsTxt) {
      formData.append("leader_npz", params.leaderNpz);
      formData.append("follower_npz", params.followerNpz);
      formData.append("annotations_txt", params.annotationsTxt);
      if (params.videoMp4) formData.append("video_mp4", params.videoMp4);
    } else {
      formData.append("hf_sequence", params.hfSequence);
    }

    const res = await fetch("/api/ingest-dataset", { method: "POST", body: formData });
    if (!res.ok) {
      let detail = `Ingest server error (${res.status}). Start ingest/extract_move.py first.`;
      try {
        const body = (await res.json()) as { detail?: string };
        if (body.detail) detail = body.detail;
      } catch {
        // Keep fallback
      }
      throw new Error(detail);
    }
    const data = (await res.json()) as { candidates: DanceMove[] };
    setLearnQueue(data.candidates);
  };

  const handleTranscribeMp4 = async (params: {
    videoMp4: File;
    nameHint: string;
    durationBeats: 4 | 8;
    startSec: number;
  }): Promise<void> => {
    const formData = new FormData();
    formData.append("file", params.videoMp4);
    formData.append("name", params.nameHint);
    formData.append("from_state", "auto");
    formData.append("to_state", "auto");
    formData.append("duration_beats", String(params.durationBeats));
    formData.append("bpm", String(bpm));
    formData.append("start_sec", String(params.startSec));

    const res = await fetch("/api/ingest-move", { method: "POST", body: formData });
    if (!res.ok) {
      let detail = `Ingest server error (${res.status}). Start ingest/extract_move.py first.`;
      try {
        const body = (await res.json()) as { detail?: string };
        if (body.detail) detail = body.detail;
      } catch {
        // Keep fallback
      }
      throw new Error(detail);
    }
    const candidate = (await res.json()) as DanceMove;
    setLearnQueue([candidate]);
  };

  const handleLoadSampleTranscription = () => {
    const poolSource = packMoves.length > 0 ? packMoves : STARTER_SALSA_MOVES;
    const pool = poolSource.filter((m) => !m.name.startsWith("Basic Step"));
    const sourcePool = pool.length > 0 ? pool : poolSource;
    const picked = sourcePool[sampleIdxRef.current % sourcePool.length];
    sampleIdxRef.current += 1;
    const sampleCandidate: DanceMove = {
      ...picked,
      id: `sample_cand_${Date.now().toString(36)}`,
      source: "uploaded",
      sampleCount: 1,
      weight: 1,
    };
    setLearnQueue([sampleCandidate]);
  };

  const advanceLearnQueue = () => {
    setLearnQueue((q) => q.slice(1));
  };

  const handleKeepCandidateAsNew = () => {
    if (!activeLearnCandidate) return;
    const finalMove: DanceMove = {
      ...activeLearnCandidate,
      id: `uploaded_${Date.now().toString(36)}`,
      name: learnDraftName.trim() || activeLearnCandidate.name,
      fromState: learnDraftFrom.trim() || activeLearnCandidate.fromState,
      toState: learnDraftTo.trim() || activeLearnCandidate.toState,
      source: "uploaded",
    };
    graph.addMoveExact(finalMove);
    setGraphVersion((v) => v + 1);
    advanceLearnQueue();
  };

  const handleSubsumeCandidate = (targetMoveId: string) => {
    graph.subsumeIntoMove(targetMoveId);
    setGraphVersion((v) => v + 1);
    advanceLearnQueue();
  };

  let leadPose: SkeletonPose;
  let followPose: SkeletonPose;
  let stagePos: Vec3 = couplePos;
  let stageYaw = coupleYaw;
  let stageHeldLinks: HandLinkId[] | undefined;

  if (screen === "studio" && selectedStudioMove) {
    leadPose = interpolatePose(selectedStudioMove.frames, studioBeat, "lead");
    followPose = interpolatePose(selectedStudioMove.frames, studioBeat, "follow");
    stagePos = [0, 0, 0];
    stageYaw = 0;
    stageHeldLinks =
      studioHeldLinksPreview !== undefined
        ? studioHeldLinksPreview
        : interpolateHeldLinks(selectedStudioMove.frames, studioBeat);
  } else if (screen === "learn") {
    if (activeLearnCandidate) {
      leadPose = interpolatePose(activeLearnCandidate.frames, learnBeat, "lead");
      followPose = interpolatePose(activeLearnCandidate.frames, learnBeat, "follow");
      stageHeldLinks = interpolateHeldLinks(activeLearnCandidate.frames, learnBeat);
    } else {
      const idle = makeStateIdlePose("Closed_B1");
      leadPose = idle.lead;
      followPose = idle.follow;
      stageHeldLinks = ["L2R"];
    }
    stagePos = [0, 0, 0];
    stageYaw = 0;
  } else if (activeMove) {
    const isShineMove = Boolean(
      activeMove.isShine || (activeMove.fromState === "Shine_B1" && activeMove.toState === "Shine_B1")
    );
    const rawPose = evaluateMovePose(activeMove, moveBeatOffset, activeShineClipsRef.current);
    const decayedLead =
      residualRef.current && moveBeatOffset < RESIDUAL_DECAY_BEATS
        ? applyResidualDecay(rawPose.lead, residualRef.current.lead, moveBeatOffset / RESIDUAL_DECAY_BEATS)
        : rawPose.lead;
    const decayedFollow =
      residualRef.current && moveBeatOffset < RESIDUAL_DECAY_BEATS
        ? applyResidualDecay(rawPose.follow, residualRef.current.follow, moveBeatOffset / RESIDUAL_DECAY_BEATS)
        : rawPose.follow;

    const armResolvedLead = preventClipping ? resolveTorsoCollision(decayedLead, decayedFollow) : decayedLead;
    const armResolvedFollow = preventClipping ? resolveTorsoCollision(decayedFollow, decayedLead) : decayedFollow;
    const separated = enforcePelvisSeparation(
      armResolvedLead,
      armResolvedFollow,
      isShineMove ? 0.78 : preventClipping ? 0.42 : 0.30
    );
    leadPose = separated.lead;
    followPose = separated.follow;
    lastRenderedPoseRef.current = { lead: leadPose, follow: followPose };
    stageHeldLinks = isShineMove ? [] : interpolateHeldLinks(activeMove.frames, moveBeatOffset);
  } else {
    leadPose = lastRenderedPoseRef.current.lead;
    followPose = lastRenderedPoseRef.current.follow;
    if (currentState === "Shine_B1") stageHeldLinks = [];
    else if (currentState === "Closed_B1" || currentState === "Open_L2R_B1") stageHeldLinks = ["L2R"];
    else if (currentState === "Open_2H_B1") stageHeldLinks = ["L2R", "R2L"];
  }

  const displayBeat = activeMove
    ? (((currentState.endsWith("B5") ? 4 : 0) + Math.floor(moveBeatOffset)) % 8) + 1
    : currentState.endsWith("B5")
      ? 5
      : 1;

  return (
    <div style={{ display: "flex", flexDirection: "column", width: "100vw", height: "100vh", overflow: "hidden" }}>
      {/* Global Top Nav */}
      <header
        style={{
          height: 44,
          padding: "0 16px",
          background: "#0f1116",
          borderBottom: "1px solid #262b36",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexShrink: 0,
        }}
      >
        <div style={{ fontWeight: 700, fontSize: 15 }}>MarkovDancing · Salsa On1</div>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            onClick={() => handleSwitchScreen("performance")}
            style={{
              padding: "5px 12px",
              borderRadius: 6,
              border: "1px solid #2e3442",
              background: screen === "performance" ? "#0284c7" : "#1e222b",
              color: "#f9fafb",
              fontWeight: screen === "performance" ? 600 : 400,
              cursor: "pointer",
            }}
          >
            Choreo / Performance
          </button>
          <button
            type="button"
            onClick={() => handleSwitchScreen("studio")}
            style={{
              padding: "5px 12px",
              borderRadius: 6,
              border: "1px solid #2e3442",
              background: screen === "studio" ? "#0284c7" : "#1e222b",
              color: "#f9fafb",
              fontWeight: screen === "studio" ? 600 : 400,
              cursor: "pointer",
            }}
          >
            Move Studio ({allMoves.length})
          </button>
          <button
            type="button"
            onClick={() => handleSwitchScreen("learn")}
            style={{
              padding: "5px 12px",
              borderRadius: 6,
              border: "1px solid #2e3442",
              background: screen === "learn" ? "#0284c7" : "#1e222b",
              color: "#f9fafb",
              fontWeight: screen === "learn" ? 600 : 400,
              cursor: "pointer",
            }}
          >
            Learn Moves{learnQueue.length > 0 ? ` (${learnQueue.length})` : ""}
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div style={{ display: "flex", flex: 1, minHeight: 0, overflow: "hidden" }}>
        <main style={{ flex: 1, position: "relative" }}>
          <DanceStage
            leadPose={leadPose}
            followPose={followPose}
            couplePos={stagePos}
            coupleYaw={stageYaw}
            heldLinks={stageHeldLinks}
            beatKey={
              screen === "studio"
                ? studioPlaying
                  ? `studio-${selectedStudioMove?.id ?? ""}-${studioCycle}`
                  : undefined
                : screen === "learn"
                  ? learnPlaying
                    ? `learn-${activeLearnCandidate?.id ?? ""}-${learnCycle}`
                    : undefined
                  : activeMove
                    ? `perf-bar-${expressionBar}`
                    : undefined
            }
            hudTitle={
              screen === "studio"
                ? selectedStudioMove?.name ?? "Move Studio"
                : screen === "learn"
                  ? activeLearnCandidate
                    ? learnDraftName || activeLearnCandidate.name
                    : "Learn Moves"
                  : activeMove
                    ? activeMove.name
                    : `Ready (${currentState})`
            }
            hudSubtitle={
              screen === "studio"
                ? `Beat ${studioBeat.toFixed(2)} / ${selectedStudioMove?.durationBeats ?? 8}`
                : screen === "learn"
                  ? activeLearnCandidate
                    ? `Transcribed: ${learnDraftFrom} → ${learnDraftTo} · Beat ${learnBeat.toFixed(2)} / ${activeLearnCandidate.durationBeats}`
                    : "Upload dataset (.npz + .txt) or MP4 to transcribe & map nodes"
                  : activeMove
                    ? `${activeMove.fromState} → ${activeMove.toState} · Beat ${displayBeat}`
                    : "Pick a move, Random, or Endless"
            }
          />
          <MarkovGraphHud
            moves={screen === "performance" ? filteredPackMoves : allMoves}
            currentState={
              screen === "studio"
                ? selectedStudioMove?.fromState ?? currentState
                : screen === "learn"
                  ? (activeLearnCandidate ? learnDraftFrom : currentState)
                  : currentState
            }
            activeFromState={
              screen === "studio"
                ? selectedStudioMove?.fromState ?? null
                : screen === "learn"
                  ? (activeLearnCandidate ? learnDraftFrom : null)
                  : activeMove?.fromState ?? null
            }
            activeToState={
              screen === "studio"
                ? selectedStudioMove?.toState ?? null
                : screen === "learn"
                  ? (activeLearnCandidate ? learnDraftTo : null)
                  : activeMove?.toState ?? null
            }
            activeMoveName={
              screen === "studio"
                ? selectedStudioMove?.name ?? null
                : screen === "learn"
                  ? (activeLearnCandidate ? learnDraftName || activeLearnCandidate.name : null)
                  : activeMove?.name ?? null
            }
            queuedFromState={screen === "performance" ? queuedMove?.fromState ?? null : null}
            queuedToState={screen === "performance" ? queuedMove?.toState ?? null : null}
          />
        </main>

        {screen === "performance" ? (
          <ControlPanel
            mode={mode}
            currentState={activeMove && mode === "endless" ? activeMove.toState : currentState}
            currentBeat={displayBeat}
            bpm={bpm}
            muted={muted}
            scoredMoves={
              activeMove && mode === "endless"
                ? graph.getScoredMoves(
                    activeMove.toState,
                    "salsa_on1",
                    activeMove.id,
                    allowedSources,
                    history,
                    variety,
                    preventClipping
                      ? {
                          lead: reexpressInNextFrame(
                            interpolatePose(activeMove.frames, activeMove.durationBeats, "lead"),
                            activeMove.endTransform?.deltaPos ?? [0, 0, 0],
                            activeMove.endTransform?.deltaYaw ?? 0
                          ),
                          follow: reexpressInNextFrame(
                            interpolatePose(activeMove.frames, activeMove.durationBeats, "follow"),
                            activeMove.endTransform?.deltaPos ?? [0, 0, 0],
                            activeMove.endTransform?.deltaYaw ?? 0
                          ),
                        }
                      : null
                  )
                : scoredMoves
            }
            queuedMoveId={queuedMove?.id ?? null}
            history={history}
            sourceFilter={sourceFilter}
            variety={variety}
            preventClipping={preventClipping}
            leaderShineBehavior={leaderShineBehavior}
            onSourceFilterChange={setSourceFilter}
            onVarietyChange={setVariety}
            onTogglePreventClipping={(next) => {
              setPreventClipping(next);
              if (typeof window !== "undefined") {
                window.localStorage.setItem("markovdancing_prevent_clipping_v1", String(next));
              }
            }}
            onLeaderShineBehaviorChange={(next) => {
              setLeaderShineBehavior(next);
              if (typeof window !== "undefined") {
                window.localStorage.setItem("markovdancing_leader_shine_v1", next);
              }
            }}
            onBpmChange={setBpm}
            onToggleMute={handleToggleMute}
            onSelectMove={(m) => startMove(m, "dancing")}
            onPickRandom={handlePickRandom}
            onToggleEndless={handleToggleEndless}
            onPlayHistory={handlePlayHistory}
            onReset={handleReset}
            onClearLearned={handleClearLearned}
          />
        ) : screen === "studio" ? (
          <MoveStudio
            moves={allMoves}
            allStates={allStates}
            selectedMoveId={selectedStudioMove?.id ?? ""}
            studioBeat={studioBeat}
            playing={studioPlaying}
            loop={studioLoop}
            loopTrimmed={studioLoopTrimmed}
            speed={studioSpeed}
            trimStart={trimStart}
            trimEnd={trimEnd}
            bpm={bpm}
            isModified={(id) => graph.isModified(id)}
            canRevert={(id) => graph.canRevert(id)}
            hasOriginal={(id) => graph.hasOriginal(id)}
            onSelectMove={selectStudioMove}
            onScrubBeat={(b) => {
              setStudioPlaying(false);
              setStudioBeat(b);
            }}
            onTogglePlay={() => setStudioPlaying((p) => !p)}
            onToggleLoop={() => setStudioLoop((l) => !l)}
            onToggleLoopTrimmed={() =>
              setStudioLoopTrimmed((lt) => {
                const next = !lt;
                if (next) setStudioBeat(trimStart);
                return next;
              })
            }
            onSpeedChange={setStudioSpeed}
            onTrimStartChange={(b) => {
              const clamped = Math.max(0, Math.min(b, trimEnd - 0.5));
              setTrimStart(clamped);
              if (studioBeat < clamped) setStudioBeat(clamped);
            }}
            onTrimEndChange={(b) => {
              const maxB = selectedStudioMove?.durationBeats ?? 8;
              const clamped = Math.min(maxB, Math.max(b, trimStart + 0.5));
              setTrimEnd(clamped);
              if (studioBeat > clamped) setStudioBeat(clamped);
            }}
            onSaveEdit={(updated) => {
              graph.saveMoveEdit(updated);
              setGraphVersion((v) => v + 1);
              setTrimStart(0);
              setTrimEnd(updated.durationBeats);
              setStudioBeat(0);
            }}
            onSaveAsNew={(newMove) => {
              graph.saveMoveAsNew(newMove);
              setGraphVersion((v) => v + 1);
              selectStudioMove(newMove);
            }}
            onRevertOrDelete={(id) => {
              graph.revertOrDeleteMove(id);
              setGraphVersion((v) => v + 1);
              const remaining = graph.getAllMoves("salsa_on1");
              const nextMove = remaining.find((m) => m.id === id) ?? remaining[0];
              if (nextMove) selectStudioMove(nextMove);
            }}
            onClearAllEdits={() => {
              graph.clearStudioEdits();
              setGraphVersion((v) => v + 1);
              if (selectedStudioMove) {
                const refreshed = graph.getMoveById(selectedStudioMove.id);
                if (refreshed) selectStudioMove(refreshed);
              }
            }}
            onPreviewHeldLinks={setStudioHeldLinksPreview}
          />
        ) : (
          <LearnMoves
            allStates={allStates}
            existingMoves={allMoves}
            bpm={bpm}
            candidateQueue={learnQueue}
            activeCandidate={activeLearnCandidate}
            candidateBeat={learnBeat}
            playing={learnPlaying}
            draftName={learnDraftName}
            draftFrom={learnDraftFrom}
            draftTo={learnDraftTo}
            similarMatches={
              activeLearnCandidate
                ? graph.findSimilarMoves(activeLearnCandidate, learnDraftFrom, learnDraftTo)
                : []
            }
            onDraftNameChange={setLearnDraftName}
            onDraftFromChange={setLearnDraftFrom}
            onDraftToChange={setLearnDraftTo}
            onScrubBeat={(b) => {
              setLearnPlaying(false);
              setLearnBeat(b);
            }}
            onTogglePlay={() => setLearnPlaying((p) => !p)}
            onTranscribeDataset={handleTranscribeDataset}
            onTranscribeMp4={handleTranscribeMp4}
            onLoadSampleTranscription={handleLoadSampleTranscription}
            onKeepAsNew={handleKeepCandidateAsNew}
            onSubsumeInto={handleSubsumeCandidate}
            onSkipCandidate={advanceLearnQueue}
          />
        )}
      </div>
    </div>
  );
};
