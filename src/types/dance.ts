export type DanceStyle = "salsa_on1" | "bachata";

export type Vec3 = [number, number, number];

/**
 * 15-joint simplified mannequin skeleton.
 * Matches both SMPL-X body joints (CoMPAS3D) and MediaPipe Pose landmarks.
 */
export type JointName =
  | "pelvis"
  | "chest"
  | "head"
  | "lShoulder"
  | "lElbow"
  | "lWrist"
  | "rShoulder"
  | "rElbow"
  | "rWrist"
  | "lHip"
  | "lKnee"
  | "lAnkle"
  | "rHip"
  | "rKnee"
  | "rAnkle";

export type SkeletonPose = Record<JointName, Vec3>;

export type HandLinkId = "L2R" | "R2L" | "L2L" | "R2R";

export type LeaderShineBehavior = "auto" | "basic_step" | "spin_8b" | "man_styling";

export type SoloCategory = "basic_step" | "spin_8b" | "man_styling" | "follow_styling";

export interface PoseFrame {
  /** Beat offset from start of the move, e.g. 0.0 to 8.0 */
  beatOffset: number;
  lead: SkeletonPose;
  follow: SkeletonPose;
  /** Optional explicit hand-to-hand interlinked grips on this frame */
  heldLinks?: HandLinkId[];
}

export interface SoloPoseFrame {
  beatOffset: number;
  pose: SkeletonPose;
}

export interface SoloMoveClip {
  id: string;
  name: string;
  category: SoloCategory;
  durationBeats: 4 | 8;
  frames: SoloPoseFrame[];
}

export type KnownMarkovStateId =
  | "Closed_B1"
  | "Open_L2R_B1"
  | "Open_L2R_B5"
  | "Open_2H_B1"
  | "Crossed_R2R_B1"
  | "Crossed_2H_B1"
  | "Hammerlock_L_B1"
  | "Hammerlock_R_B1"
  | "Hammerlock_B1"
  | "Shine_B1";

/** Extensible state identifier allowing auto-discovered states */
export type MarkovStateId = KnownMarkovStateId | (string & {});

export type MoveSource = "builtin" | "compas3d" | "uploaded";

export interface DanceMove {
  id: string;
  name: string;
  style: DanceStyle;
  fromState: MarkovStateId;
  toState: MarkovStateId;
  /** Typically 4 (half-bar) or 8 (full Salsa bar) */
  durationBeats: 4 | 8;
  /** Relative probability / learned frequency weight */
  weight: number;
  /** Number of times observed in dataset or user uploads */
  sampleCount?: number;
  source: MoveSource;
  /** Marks solo/shine moves eligible for independent dual-track composition */
  isShine?: boolean;
  /** Couple-local beat-indexed frames */
  frames: PoseFrame[];
  /** Net floor rotation/offset applied to couple frame at end of move */
  endTransform?: {
    deltaYaw: number;
    deltaPos: Vec3;
  };
}

export interface DancePack {
  dataset?: string;
  sequence?: string;
  moves: DanceMove[];
  /** 2nd-order empirical transition counts: transitions[prevMoveId][nextMoveId] = count */
  transitions?: Record<string, Record<string, number>>;
  /** Normalized solo 1-person clips extracted from Separate_Leader & Separate_Follower */
  soloLibrary?: {
    lead: Record<Exclude<LeaderShineBehavior, "auto">, SoloMoveClip[]>;
    follow: SoloMoveClip[];
  };
}

export type AppMode = "deciding" | "dancing" | "replaying" | "endless";

export type VarietyMode = "realistic" | "balanced" | "creative";
