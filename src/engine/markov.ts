import {
  DanceMove,
  DancePack,
  DanceStyle,
  LeaderShineBehavior,
  MarkovStateId,
  SkeletonPose,
  SoloMoveClip,
  VarietyMode,
} from "../types/dance";
import { checkTransitionCollision } from "./poseNormalize";

function baseMoveName(name: string): string {
  return name.replace(/\s*\(mocap\)\s*$/i, "").trim().toLowerCase();
}

const LEGACY_STORAGE_MOVES_KEY = "markovdancing_learned_moves_v1";
const LEGACY_STORAGE_TRANSITIONS_KEY = "markovdancing_learned_transitions_v1";
const STORAGE_OVERRIDES_KEY = "markovdancing_studio_overrides_v1";

function cloneMove(move: DanceMove): DanceMove {
  return JSON.parse(JSON.stringify(move)) as DanceMove;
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
      // Remove any legacy learned/uploaded localStorage state from earlier versions
      window.localStorage.removeItem(LEGACY_STORAGE_MOVES_KEY);
      window.localStorage.removeItem(LEGACY_STORAGE_TRANSITIONS_KEY);

      const rawOverrides = window.localStorage.getItem(STORAGE_OVERRIDES_KEY);
      if (rawOverrides) {
        const parsedOverrides = JSON.parse(rawOverrides) as Array<DanceMove & { source: string }>;
        for (const m of parsedOverrides) {
          if (m.source !== "compas3d") continue;
          this.overrides.set(m.id, m);
          const idx = this.moves.findIndex((existing) => existing.id === m.id);
          if (idx >= 0) {
            this.moves[idx] = m;
          } else {
            this.moves.push(m);
          }
        }
      }
    } catch {
      // Ignore malformed storage entries
    }
  }

  saveToStorage(): void {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(
        STORAGE_OVERRIDES_KEY,
        JSON.stringify(Array.from(this.overrides.values()))
      );
    } catch {
      // Ignore storage quota errors
    }
  }

  clearStudioEdits(): void {
    this.moves = this.moves.filter((m) => this.originals.has(m.id));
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
    this.overrides.set(updated.id, updated);
    this.saveToStorage();
  }

  saveMoveAsNew(newMove: DanceMove): void {
    this.moves.push(newMove);
    this.overrides.set(newMove.id, newMove);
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
    this.overrides.delete(id);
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

  recordTransition(prevMoveId: string | null | undefined, nextMoveId: string): void {
    if (!prevMoveId) return;
    if (!this.transitions[prevMoveId]) this.transitions[prevMoveId] = {};
    this.transitions[prevMoveId][nextMoveId] = (this.transitions[prevMoveId][nextMoveId] ?? 0) + 1;
  }

  addMove(move: DanceMove, persist = true): { mergedInto?: DanceMove; added?: DanceMove } {
    const exactIdx = this.moves.findIndex((m) => m.id === move.id);
    if (exactIdx >= 0) {
      this.moves[exactIdx] = move;
      if (persist) this.saveToStorage();
      return { mergedInto: move };
    }

    this.moves.push(move);
    if (persist) this.saveToStorage();
    return { added: move };
  }
}
