import {
  DanceMove,
  DancePack,
  DanceStyle,
  LeaderShineBehavior,
  MarkovStateId,
  PoseFrame,
  SkeletonPose,
  SoloMoveClip,
  VarietyMode,
} from "../types/dance";
import { checkTransitionCollision } from "./poseNormalize";

function baseMoveName(name: string): string {
  return name.replace(/\s*\(mocap\)\s*$/i, "").trim().toLowerCase();
}

const STORAGE_MOVES_KEY = "markovdancing_learned_moves_v1";
const STORAGE_TRANSITIONS_KEY = "markovdancing_learned_transitions_v1";
const STORAGE_OVERRIDES_KEY = "markovdancing_studio_overrides_v1";

function cloneMove(move: DanceMove): DanceMove {
  return JSON.parse(JSON.stringify(move)) as DanceMove;
}

/** Mean per-joint L2 distance between two moves with identical beat duration */
function moveTrajectoryDistance(a: DanceMove, b: DanceMove): number {
  if (a.frames.length === 0 || b.frames.length === 0 || a.durationBeats !== b.durationBeats) {
    return Infinity;
  }
  const n = Math.min(a.frames.length, b.frames.length);
  const joints = Object.keys(a.frames[0].lead) as Array<keyof SkeletonPose>;
  let total = 0;
  let count = 0;
  for (let i = 0; i < n; i++) {
    const fa: PoseFrame = a.frames[i];
    const fb: PoseFrame = b.frames[i];
    for (const role of ["lead", "follow"] as const) {
      for (const j of joints) {
        const pa = fa[role][j];
        const pb = fb[role][j];
        const dx = pa[0] - pb[0];
        const dy = pa[1] - pb[1];
        const dz = pa[2] - pb[2];
        total += Math.sqrt(dx * dx + dy * dy + dz * dz);
        count++;
      }
    }
  }
  return count > 0 ? total / count : Infinity;
}

export interface ScoredMove {
  move: DanceMove;
  probability: number;
  collision?: boolean;
  maxWristGap?: number;
}

export class DanceMarkovGraph {
  private moves: DanceMove[] = [];
  private originals: Map<string, DanceMove> = new Map();
  private overrides: Map<string, DanceMove> = new Map();
  private transitions: Record<string, Record<string, number>> = {};
  private soloLibrary: DancePack["soloLibrary"] | null = null;
  private storageTransitionsLoaded = false;

  constructor(initialMoves: DanceMove[] = []) {
    for (const m of initialMoves) {
      this.originals.set(m.id, cloneMove(m));
      this.moves.push(cloneMove(m));
    }
  }

  loadPack(pack: DancePack): void {
    for (const move of pack.moves) {
      this.originals.set(move.id, cloneMove(move));
      this.addMove(cloneMove(move), false);
    }
    if (pack.transitions) {
      for (const [prevId, targets] of Object.entries(pack.transitions)) {
        if (!this.transitions[prevId]) this.transitions[prevId] = {};
        for (const [nextId, count] of Object.entries(targets)) {
          this.transitions[prevId][nextId] = (this.transitions[prevId][nextId] ?? 0) + count;
        }
      }
    }
    if (pack.soloLibrary) {
      this.soloLibrary = pack.soloLibrary;
    }
  }

  getSoloClips(
    role: "lead" | "follow",
    leaderCategory: Exclude<LeaderShineBehavior, "auto"> = "basic_step"
  ): SoloMoveClip[] {
    if (!this.soloLibrary) return [];
    if (role === "follow") return this.soloLibrary.follow ?? [];
    return this.soloLibrary.lead?.[leaderCategory] ?? [];
  }

  loadFromStorage(): void {
    if (typeof window === "undefined") return;
    try {
      const rawMoves = window.localStorage.getItem(STORAGE_MOVES_KEY);
      if (rawMoves) {
        const parsed = JSON.parse(rawMoves) as DanceMove[];
        for (const m of parsed) {
          const idx = this.moves.findIndex((existing) => existing.id === m.id);
          if (idx >= 0) {
            this.moves[idx] = m;
          } else {
            this.moves.push(m);
          }
        }
      }

      const rawOverrides = window.localStorage.getItem(STORAGE_OVERRIDES_KEY);
      if (rawOverrides) {
        const parsedOverrides = JSON.parse(rawOverrides) as Array<DanceMove & { source: string }>;
        for (const m of parsedOverrides) {
          if ((m.source as string) === "builtin") continue;
          this.overrides.set(m.id, m);
          const idx = this.moves.findIndex((existing) => existing.id === m.id);
          if (idx >= 0) {
            this.moves[idx] = m;
          } else {
            this.moves.push(m);
          }
        }
      }

      if (!this.storageTransitionsLoaded) {
        const rawTrans = window.localStorage.getItem(STORAGE_TRANSITIONS_KEY);
        if (rawTrans) {
          const parsedT = JSON.parse(rawTrans) as Record<string, Record<string, number>>;
          for (const [prevId, targets] of Object.entries(parsedT)) {
            if (!this.transitions[prevId]) this.transitions[prevId] = {};
            for (const [nextId, count] of Object.entries(targets)) {
              this.transitions[prevId][nextId] = (this.transitions[prevId][nextId] ?? 0) + count;
            }
          }
        }
        this.storageTransitionsLoaded = true;
      }
    } catch {
      // Ignore malformed storage entries
    }
  }

  saveToStorage(): void {
    if (typeof window === "undefined") return;
    try {
      const uploaded = this.moves.filter((m) => m.source === "uploaded");
      window.localStorage.setItem(STORAGE_MOVES_KEY, JSON.stringify(uploaded));
      window.localStorage.setItem(
        STORAGE_OVERRIDES_KEY,
        JSON.stringify(Array.from(this.overrides.values()))
      );
      window.localStorage.setItem(STORAGE_TRANSITIONS_KEY, JSON.stringify(this.transitions));
    } catch {
      // Ignore storage quota errors
    }
  }

  clearLearned(): void {
    this.moves = this.moves.filter((m) => m.source !== "uploaded");
    this.transitions = {};
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(STORAGE_MOVES_KEY);
      window.localStorage.removeItem(STORAGE_TRANSITIONS_KEY);
    }
  }

  clearStudioEdits(): void {
    for (const [id, orig] of this.originals.entries()) {
      const idx = this.moves.findIndex((m) => m.id === id);
      if (idx >= 0) this.moves[idx] = cloneMove(orig);
    }
    this.overrides.clear();
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(STORAGE_OVERRIDES_KEY);
    }
  }

  isModified(id: string): boolean {
    return this.overrides.has(id);
  }

  canRevert(id: string): boolean {
    return this.originals.has(id) && this.overrides.has(id);
  }

  hasOriginal(id: string): boolean {
    return this.originals.has(id);
  }

  getAllStates(style: DanceStyle = "salsa_on1"): MarkovStateId[] {
    const states = new Set<MarkovStateId>([
      "Closed_B1",
      "Open_L2R_B1",
      "Open_2H_B1",
      "Crossed_R2R_B1",
      "Crossed_2H_B1",
      "Hammerlock_L_B1",
      "Hammerlock_R_B1",
      "Shine_B1",
    ]);
    for (const m of this.moves) {
      if (m.style === style) {
        states.add(m.fromState);
        states.add(m.toState);
      }
    }
    return Array.from(states);
  }

  getAllMoves(style?: DanceStyle): DanceMove[] {
    if (!style) return [...this.moves];
    return this.moves.filter((m) => m.style === style);
  }

  getMoveById(id: string): DanceMove | undefined {
    return this.moves.find((m) => m.id === id);
  }

  saveMoveEdit(updated: DanceMove): void {
    const idx = this.moves.findIndex((m) => m.id === updated.id);
    if (idx >= 0) {
      this.moves[idx] = updated;
    } else {
      this.moves.push(updated);
    }
    if (this.originals.has(updated.id)) {
      this.overrides.set(updated.id, updated);
    }
    this.saveToStorage();
  }

  saveMoveAsNew(newMove: DanceMove): void {
    this.moves.push(newMove);
    this.saveToStorage();
  }

  revertOrDeleteMove(id: string): "reverted" | "deleted" | "noop" {
    const orig = this.originals.get(id);
    if (orig) {
      this.overrides.delete(id);
      const idx = this.moves.findIndex((m) => m.id === id);
      if (idx >= 0) {
        this.moves[idx] = cloneMove(orig);
      }
      this.saveToStorage();
      return "reverted";
    }
    const before = this.moves.length;
    this.moves = this.moves.filter((m) => m.id !== id);
    if (this.moves.length < before) {
      this.saveToStorage();
      return "deleted";
    }
    return "noop";
  }

  /**
   * Returns outgoing moves sorted by learned transition probability given
   * `prevMoveId` (2nd-order) + base `weight` (1st-order), modulated by
   * `variety` (temperature smoothing + recent-move repetition penalty)
   * and gated by physical torso-collision / wrist-jump feasibility.
   */
  getScoredMoves(
    state: MarkovStateId,
    style: DanceStyle = "salsa_on1",
    prevMoveId?: string | null,
    allowedSources?: Set<DanceMove["source"]>,
    recentMoves: DanceMove[] = [],
    variety: VarietyMode = "balanced",
    currentEndPose?: { lead: SkeletonPose; follow: SkeletonPose } | null
  ): ScoredMove[] {
    const candidates = this.moves.filter(
      (m) =>
        m.style === style &&
        m.fromState === state &&
        (!allowedSources || allowedSources.has(m.source))
    );
    if (candidates.length === 0) return [];

    const temp = variety === "realistic" ? 1.0 : variety === "balanced" ? 0.35 : 0.15;
    const windowSize = variety === "realistic" ? 0 : variety === "balanced" ? 4 : 5;
    const cooldownFactor = variety === "realistic" ? 1.0 : variety === "balanced" ? 0.04 : 0.02;

    const checks = candidates.map((move) => {
      if (!currentEndPose || move.frames.length === 0) {
        return { collides: false, maxWristGap: 0 };
      }
      return checkTransitionCollision(
        currentEndPose.lead,
        currentEndPose.follow,
        move.frames[0].lead,
        move.frames[0].follow
      );
    });

    const hasCollisionFree = checks.some((c) => !c.collides);
    const lastBaseName =
      recentMoves.length > 0 ? baseMoveName(recentMoves[recentMoves.length - 1].name) : null;
    const hasDifferentFromLast =
      lastBaseName !== null &&
      candidates.some(
        (m, idx) => (!hasCollisionFree || !checks[idx].collides) && baseMoveName(m.name) !== lastBaseName
      );

    const recentNames = new Set(
      recentMoves.slice(-windowSize).map((m) => baseMoveName(m.name))
    );
    const prevMap = prevMoveId ? this.transitions[prevMoveId] ?? {} : {};

    const rawScores = candidates.map((move, idx) => {
      if (hasCollisionFree && checks[idx].collides) {
        return 0;
      }
      const mBase = baseMoveName(move.name);
      if (variety !== "realistic" && hasDifferentFromLast && mBase === lastBaseName) {
        return 0;
      }
      const pairBoost = prevMap[move.id] ?? 0;
      const base = Math.max(0.05, move.weight) + pairBoost * 1.5;
      const tempered = Math.pow(base, temp);
      const isRecent = windowSize > 0 && recentNames.has(mBase);
      return isRecent ? tempered * cooldownFactor : tempered;
    });
    const total = rawScores.reduce((a, b) => a + b, 0);

    return candidates
      .map((move, i) => ({
        move,
        probability: total > 0 ? rawScores[i] / total : 1 / candidates.length,
        collision: checks[i].collides,
        maxWristGap: checks[i].maxWristGap,
      }))
      .sort((a, b) => {
        if (Boolean(a.collision) !== Boolean(b.collision)) {
          return a.collision ? 1 : -1;
        }
        return b.probability - a.probability;
      });
  }

  getAvailableMoves(state: MarkovStateId, style: DanceStyle = "salsa_on1"): DanceMove[] {
    return this.getScoredMoves(state, style).map((s) => s.move);
  }

  pickRandomMove(
    state: MarkovStateId,
    style: DanceStyle = "salsa_on1",
    prevMoveId?: string | null,
    allowedSources?: Set<DanceMove["source"]>,
    recentMoves: DanceMove[] = [],
    variety: VarietyMode = "balanced",
    currentEndPose?: { lead: SkeletonPose; follow: SkeletonPose } | null
  ): DanceMove | null {
    const scored = this.getScoredMoves(
      state,
      style,
      prevMoveId,
      allowedSources,
      recentMoves,
      variety,
      currentEndPose
    );
    if (scored.length === 0) return null;

    let r = Math.random();
    for (const item of scored) {
      r -= item.probability;
      if (r <= 0) return item.move;
    }
    return scored[scored.length - 1].move;
  }

  recordTransition(prevMoveId: string | null | undefined, nextMoveId: string, persist = true): void {
    if (!prevMoveId) return;
    if (!this.transitions[prevMoveId]) this.transitions[prevMoveId] = {};
    this.transitions[prevMoveId][nextMoveId] = (this.transitions[prevMoveId][nextMoveId] ?? 0) + 1;
    if (persist) this.saveToStorage();
  }

  /**
   * Returns existing moves ordered by endpoint match first, then trajectory similarity.
   * Used by Screen 3 (Learn Moves) when deciding whether to subsume a transcribed move.
   */
  findSimilarMoves(
    candidate: DanceMove,
    targetFromState: MarkovStateId = candidate.fromState,
    targetToState: MarkovStateId = candidate.toState,
    limit = 6
  ): Array<{ move: DanceMove; sameEndpoints: boolean; distance: number }> {
    return this.moves
      .filter((m) => m.style === candidate.style)
      .map((move) => ({
        move,
        sameEndpoints: move.fromState === targetFromState && move.toState === targetToState,
        distance: moveTrajectoryDistance(move, candidate),
      }))
      .sort((a, b) => {
        if (a.sameEndpoints !== b.sameEndpoints) return a.sameEndpoints ? -1 : 1;
        return a.distance - b.distance;
      })
      .slice(0, limit);
  }

  /**
   * Subsumes a newly transcribed observation into an existing move edge,
   * boosting its empirical sampleCount and Markov weight.
   */
  subsumeIntoMove(targetMoveId: string): DanceMove | null {
    const target = this.moves.find((m) => m.id === targetMoveId);
    if (!target) return null;
    const updated: DanceMove = {
      ...target,
      sampleCount: (target.sampleCount ?? 1) + 1,
      weight: Math.max(target.weight, 1) + 1,
    };
    this.saveMoveEdit(updated);
    return updated;
  }

  /**
   * Adds a new move explicitly as its own distinct Markov edge without auto-merging.
   */
  addMoveExact(move: DanceMove, persist = true): DanceMove {
    const unique = this.moves.some((m) => m.id === move.id)
      ? { ...move, id: `${move.id}_${Date.now().toString(36)}` }
      : move;
    this.moves.push(unique);
    if (persist) this.saveToStorage();
    return unique;
  }

  /**
   * Adds a new move or merges into an existing similar move at the same
   * (fromState, toState) edge—boosting its Markov weight instead of duplicating.
   */
  addMove(move: DanceMove, persist = true): { mergedInto?: DanceMove; added?: DanceMove } {
    const exactIdx = this.moves.findIndex((m) => m.id === move.id);
    if (exactIdx >= 0) {
      this.moves[exactIdx] = move;
      if (persist) this.saveToStorage();
      return { mergedInto: move };
    }

    if (move.source === "uploaded") {
      const sameEdge = this.moves.filter(
        (m) => m.style === move.style && m.fromState === move.fromState && m.toState === move.toState
      );
      for (const existing of sameEdge) {
        const sameName = existing.name.toLowerCase() === move.name.toLowerCase();
        const dist = moveTrajectoryDistance(existing, move);
        if (sameName || dist < 0.14) {
          existing.sampleCount = (existing.sampleCount ?? 1) + 1;
          existing.weight = Math.max(existing.weight, 1) + 1;
          if (persist) this.saveToStorage();
          return { mergedInto: existing };
        }
      }
    }

    this.moves.push(move);
    if (persist) this.saveToStorage();
    return { added: move };
  }
}
