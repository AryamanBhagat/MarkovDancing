import {
  DanceMove,
  HandLinkId,
  JointName,
  MarkovStateId,
  PoseFrame,
  SkeletonPose,
  SoloPoseFrame,
  Vec3,
} from "../types/dance";

const JOINT_NAMES: JointName[] = [
  "pelvis",
  "chest",
  "head",
  "lShoulder",
  "lElbow",
  "lWrist",
  "rShoulder",
  "rElbow",
  "rWrist",
  "lHip",
  "lKnee",
  "lAnkle",
  "rHip",
  "rKnee",
  "rAnkle",
];

const ARM_JOINTS: JointName[] = ["lElbow", "lWrist", "rElbow", "rWrist"];
const WRIST_JOINTS: JointName[] = ["lWrist", "rWrist"];

function lerpVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function distVec3(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function closestPointOnSegment(p: Vec3, a: Vec3, b: Vec3): Vec3 {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const lenSq = abx * abx + aby * aby + abz * abz;
  if (lenSq < 1e-6) return a;
  const t = Math.max(
    0,
    Math.min(1, ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby + (p[2] - a[2]) * abz) / lenSq)
  );
  return [a[0] + abx * t, a[1] + aby * t, a[2] + abz * t];
}

function pushOutFromSegment(p: Vec3, a: Vec3, b: Vec3, minRadius: number): Vec3 {
  const c = closestPointOnSegment(p, a, b);
  const dx = p[0] - c[0];
  const dy = p[1] - c[1];
  const dz = p[2] - c[2];
  const d = Math.hypot(dx, dy, dz);
  if (d >= minRadius) return p;
  if (d < 1e-5) {
    return [p[0] + minRadius, p[1], p[2]];
  }
  const scale = minRadius / d;
  return [c[0] + dx * scale, c[1] + dy * scale, c[2] + dz * scale];
}

export function interpolatePose(frames: PoseFrame[], beatOffset: number, who: "lead" | "follow"): SkeletonPose {
  if (frames.length === 1) return frames[0][who];
  let prev = frames[0];
  let next = frames[frames.length - 1];

  for (let i = 0; i < frames.length - 1; i++) {
    if (beatOffset >= frames[i].beatOffset && beatOffset <= frames[i + 1].beatOffset) {
      prev = frames[i];
      next = frames[i + 1];
      break;
    }
  }

  const span = next.beatOffset - prev.beatOffset || 1;
  const t = Math.max(0, Math.min(1, (beatOffset - prev.beatOffset) / span));
  const out = {} as SkeletonPose;
  for (const j of JOINT_NAMES) {
    out[j] = lerpVec3(prev[who][j], next[who][j], t);
  }
  return out;
}

export function blendPoses(a: SkeletonPose, b: SkeletonPose, alpha: number): SkeletonPose {
  const t = Math.max(0, Math.min(1, alpha));
  const out = {} as SkeletonPose;
  for (const j of JOINT_NAMES) {
    out[j] = lerpVec3(a[j], b[j], t);
  }
  return out;
}

/** Computes `endPose - startPose` per joint for smooth decaying seam offsets. */
export function computePoseResidual(endPose: SkeletonPose, startPose: SkeletonPose): SkeletonPose {
  const out = {} as SkeletonPose;
  for (const j of JOINT_NAMES) {
    out[j] = [
      endPose[j][0] - startPose[j][0],
      endPose[j][1] - startPose[j][1],
      endPose[j][2] - startPose[j][2],
    ];
  }
  return out;
}

/**
 * Adds a cubic-smoothstep decaying residual offset to `targetPose`.
 * At progress=0, returns `targetPose + residual` (exact continuity); at progress=1, returns `targetPose`.
 */
export function applyResidualDecay(
  targetPose: SkeletonPose,
  residual: SkeletonPose,
  progress01: number
): SkeletonPose {
  const t = Math.max(0, Math.min(1, progress01));
  const w = 1 - (3 * t * t - 2 * t * t * t);
  if (w <= 0.0001) return targetPose;
  const out = {} as SkeletonPose;
  for (const j of JOINT_NAMES) {
    out[j] = [
      targetPose[j][0] + residual[j][0] * w,
      targetPose[j][1] + residual[j][1] * w,
      targetPose[j][2] + residual[j][2] * w,
    ];
  }
  return out;
}

/**
 * Prevents elbows and wrists from clipping inside either dancer's torso cylinder or head.
 */
export function resolveTorsoCollision(pose: SkeletonPose, partnerPose: SkeletonPose): SkeletonPose {
  const out = { ...pose };
  for (const j of ARM_JOINTS) {
    let p = out[j];
    p = pushOutFromSegment(p, pose.pelvis, pose.chest, 0.15);
    p = pushOutFromSegment(p, pose.chest, pose.head, 0.13);
    p = pushOutFromSegment(p, partnerPose.pelvis, partnerPose.chest, 0.16);
    p = pushOutFromSegment(p, partnerPose.chest, partnerPose.head, 0.14);
    out[j] = p;
  }
  return out;
}

function computeDancerForward(pose: SkeletonPose): Vec3 {
  const lx = pose.lShoulder[0] - pose.rShoulder[0];
  const ly = pose.lShoulder[1] - pose.rShoulder[1];
  const lz = pose.lShoulder[2] - pose.rShoulder[2];
  const ux = pose.chest[0] - pose.pelvis[0];
  const uy = pose.chest[1] - pose.pelvis[1];
  const uz = pose.chest[2] - pose.pelvis[2];
  const fx = ly * uz - lz * uy;
  const fz = lx * uy - ly * ux;
  const len = Math.hypot(fx, fz);
  if (len < 1e-5) return [0, 0, 1];
  return [fx / len, 0, fz / len];
}

/**
 * Tests whether transitioning from `(endLead, endFollow)` to `(startLead, startFollow)`
 * requires an extreme wrist jump (> 1.05m) or slicing a wrist front<->back through a torso.
 */
export function checkTransitionCollision(
  endLead: SkeletonPose,
  endFollow: SkeletonPose,
  startLead: SkeletonPose,
  startFollow: SkeletonPose
): { collides: boolean; maxWristGap: number } {
  let maxWristGap = 0;

  for (const role of ["lead", "follow"] as const) {
    const aPose = role === "lead" ? endLead : endFollow;
    const bPose = role === "lead" ? startLead : startFollow;
    for (const w of WRIST_JOINTS) {
      const gap = distVec3(aPose[w], bPose[w]);
      if (gap > maxWristGap) maxWristGap = gap;
    }
  }

  if (maxWristGap > 1.05) {
    return { collides: true, maxWristGap };
  }

  const samples = [0.25, 0.5, 0.75];
  for (const [pa, pb] of [
    [endLead, startLead],
    [endFollow, startFollow],
  ] as const) {
    const fa = computeDancerForward(pa);
    const fb = computeDancerForward(pb);
    for (const w of WRIST_JOINTS) {
      const da = (pa[w][0] - pa.chest[0]) * fa[0] + (pa[w][2] - pa.chest[2]) * fa[2];
      const db = (pb[w][0] - pb.chest[0]) * fb[0] + (pb[w][2] - pb.chest[2]) * fb[2];
      // Only flag genuine front <-> back crossings across the dancer's torso plane
      if (da * db < -0.005) {
        for (const u of samples) {
          const pt = lerpVec3(pa[w], pb[w], u);
          const midPelvis = lerpVec3(pa.pelvis, pb.pelvis, u);
          const midChest = lerpVec3(pa.chest, pb.chest, u);
          const c = closestPointOnSegment(pt, midPelvis, midChest);
          if (distVec3(pt, c) < 0.14) {
            return { collides: true, maxWristGap };
          }
        }
      }
    }
  }

  return { collides: false, maxWristGap };
}

/**
 * Samples `frames` across [trimStartBeat, trimEndBeat], maps onto [0..targetDurationBeats],
 * re-centers Beat-0 couple midpoint to (0, _, 0) facing +Z, grounds lowest ankle to y=0.05,
 * and recalculates `endTransform.deltaYaw` and `endTransform.deltaPos`.
 */
export function trimAndNormalizeFrames(
  frames: PoseFrame[],
  trimStartBeat: number,
  trimEndBeat: number,
  targetDurationBeats: 4 | 8
): { frames: PoseFrame[]; endTransform: NonNullable<DanceMove["endTransform"]> } {
  const safeStart = Math.max(0, trimStartBeat);
  const safeEnd = Math.max(safeStart + 0.25, trimEndBeat);
  const span = safeEnd - safeStart;
  const steps = targetDurationBeats * 4;

  const raw: Array<{ beatOffset: number; lead: SkeletonPose; follow: SkeletonPose }> = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const srcBeat = safeStart + t * span;
    raw.push({
      beatOffset: i * 0.25,
      lead: interpolatePose(frames, srcBeat, "lead"),
      follow: interpolatePose(frames, srcBeat, "follow"),
    });
  }

  const l0 = raw[0].lead;
  const f0 = raw[0].follow;
  const midX = 0.5 * (l0.pelvis[0] + f0.pelvis[0]);
  const midZ = 0.5 * (l0.pelvis[2] + f0.pelvis[2]);

  const dx0 = f0.pelvis[0] - l0.pelvis[0];
  const dz0 = f0.pelvis[2] - l0.pelvis[2];
  const alpha = -Math.atan2(dx0, dz0);
  const cosA = Math.cos(alpha);
  const sinA = Math.sin(alpha);

  let minAnkleY = Infinity;
  for (const fr of raw) {
    minAnkleY = Math.min(
      minAnkleY,
      fr.lead.lAnkle[1],
      fr.lead.rAnkle[1],
      fr.follow.lAnkle[1],
      fr.follow.rAnkle[1]
    );
  }
  const yShift = Number.isFinite(minAnkleY) ? 0.05 - minAnkleY : 0;

  const transformPose = (pose: SkeletonPose): SkeletonPose => {
    const out = {} as SkeletonPose;
    for (const j of JOINT_NAMES) {
      const [px, py, pz] = pose[j];
      const rx = px - midX;
      const rz = pz - midZ;
      out[j] = [
        Number((rx * cosA + rz * sinA).toFixed(3)),
        Number((py + yShift).toFixed(3)),
        Number((-rx * sinA + rz * cosA).toFixed(3)),
      ];
    }
    return out;
  };

  const normalized: PoseFrame[] = raw.map((fr) => ({
    beatOffset: fr.beatOffset,
    lead: transformPose(fr.lead),
    follow: transformPose(fr.follow),
  }));

  const lastL = normalized[normalized.length - 1].lead;
  const lastF = normalized[normalized.length - 1].follow;
  const deltaYaw = Number(
    Math.atan2(lastF.pelvis[0] - lastL.pelvis[0], lastF.pelvis[2] - lastL.pelvis[2]).toFixed(4)
  );
  const deltaPos: Vec3 = [
    Number((0.5 * (lastL.pelvis[0] + lastF.pelvis[0])).toFixed(3)),
    0,
    Number((0.5 * (lastL.pelvis[2] + lastF.pelvis[2])).toFixed(3)),
  ];

  return {
    frames: normalized,
    endTransform: { deltaYaw, deltaPos },
  };
}

/**
 * Returns explicit nearest-frame `heldLinks` when annotated on the move,
 * or `undefined` when runtime fallback detection should be used.
 */
export function interpolateHeldLinks(
  frames: PoseFrame[],
  beatOffset: number
): HandLinkId[] | undefined {
  if (frames.length === 0) return undefined;
  let nearest = frames[0];
  let bestDist = Math.abs(beatOffset - nearest.beatOffset);
  for (let i = 1; i < frames.length; i++) {
    const d = Math.abs(beatOffset - frames[i].beatOffset);
    if (d < bestDist) {
      bestDist = d;
      nearest = frames[i];
    }
  }
  return nearest.heldLinks;
}

export function interpolateSoloPose(frames: SoloPoseFrame[], beatOffset: number): SkeletonPose {
  if (frames.length === 1) return frames[0].pose;
  let prev = frames[0];
  let next = frames[frames.length - 1];
  for (let i = 0; i < frames.length - 1; i++) {
    if (beatOffset >= frames[i].beatOffset && beatOffset <= frames[i + 1].beatOffset) {
      prev = frames[i];
      next = frames[i + 1];
      break;
    }
  }
  const span = next.beatOffset - prev.beatOffset || 1;
  const t = Math.max(0, Math.min(1, (beatOffset - prev.beatOffset) / span));
  const out = {} as SkeletonPose;
  for (const j of JOINT_NAMES) {
    out[j] = lerpVec3(prev.pose[j], next.pose[j], t);
  }
  return out;
}

function translatePoseXZ(pose: SkeletonPose, dx: number, dz: number): SkeletonPose {
  const out = {} as SkeletonPose;
  for (const j of JOINT_NAMES) {
    out[j] = [pose[j][0] + dx, pose[j][1], pose[j][2] + dz];
  }
  return out;
}

function rotatePoseY180(pose: SkeletonPose): SkeletonPose {
  const out = {} as SkeletonPose;
  for (const j of JOINT_NAMES) {
    out[j] = [-pose[j][0], pose[j][1], -pose[j][2]];
  }
  return out;
}

/**
 * Composes separate 1-person Lead and Follow poses into a couple frame at ~1.0m
 * shine separation, keeping Leader facing +Z (at z = -sep/2) and Follower facing -Z (at z = +sep/2).
 */
export function composeShineCouplePoses(
  leadSolo: SkeletonPose,
  followSolo: SkeletonPose,
  separation = 1.0
): { lead: SkeletonPose; follow: SkeletonPose } {
  const half = separation * 0.5;
  return {
    lead: translatePoseXZ(leadSolo, 0, -half),
    follow: translatePoseXZ(rotatePoseY180(followSolo), 0, half),
  };
}

/**
 * Symmetrically enforces a minimum horizontal XZ pelvis clearance so partners
 * never merge or slice horizontally through one another.
 */
export function enforcePelvisSeparation(
  lead: SkeletonPose,
  follow: SkeletonPose,
  minDist = 0.42
): { lead: SkeletonPose; follow: SkeletonPose } {
  const dx = follow.pelvis[0] - lead.pelvis[0];
  const dz = follow.pelvis[2] - lead.pelvis[2];
  const d = Math.hypot(dx, dz);
  if (d >= minDist) return { lead, follow };

  const push = (minDist - d) * 0.5;
  const nx = d < 1e-4 ? 0 : dx / d;
  const nz = d < 1e-4 ? 1 : dz / d;
  return {
    lead: translatePoseXZ(lead, -nx * push, -nz * push),
    follow: translatePoseXZ(follow, nx * push, nz * push),
  };
}

/** Extrapolates ~8cm past the wrist along the forearm toward knuckles/palm. */
export function computePalmPos(pose: SkeletonPose, side: "l" | "r"): Vec3 {
  const elbow = side === "l" ? pose.lElbow : pose.rElbow;
  const wrist = side === "l" ? pose.lWrist : pose.rWrist;
  const dx = wrist[0] - elbow[0];
  const dy = wrist[1] - elbow[1];
  const dz = wrist[2] - elbow[2];
  const norm = Math.hypot(dx, dy, dz);
  if (norm < 1e-5) return wrist;
  const scale = 0.08 / norm;
  return [wrist[0] + dx * scale, wrist[1] + dy * scale, wrist[2] + dz * scale];
}

export function getHandLinkEndpoints(
  leadPose: SkeletonPose,
  followPose: SkeletonPose,
  id: HandLinkId
): [Vec3, Vec3] {
  switch (id) {
    case "L2R":
      return [leadPose.lWrist, followPose.rWrist];
    case "R2L":
      return [leadPose.rWrist, followPose.lWrist];
    case "L2L":
      return [leadPose.lWrist, followPose.lWrist];
    case "R2R":
      return [leadPose.rWrist, followPose.rWrist];
  }
}

export interface HandLinkTrackerState {
  active: Set<HandLinkId>;
  dwellCounts: Record<HandLinkId, number>;
  prevLeadPalms: { l: Vec3; r: Vec3 } | null;
  prevFollowPalms: { l: Vec3; r: Vec3 } | null;
}

export function createHandLinkTrackerState(): HandLinkTrackerState {
  return {
    active: new Set(),
    dwellCounts: { L2R: 0, R2L: 0, L2L: 0, R2R: 0 },
    prevLeadPalms: null,
    prevFollowPalms: null,
  };
}

/**
 * Runtime fallback hand-holding detector:
 * Uses palm projection (+8cm), 1-to-1 exclusive matching, engage/release hysteresis,
 * and multi-frame co-movement dwell so passing hands do not falsely link.
 */
export function resolveRuntimeHandLinks(
  leadPose: SkeletonPose,
  followPose: SkeletonPose,
  tracker: HandLinkTrackerState
): HandLinkId[] {
  const lp = { l: computePalmPos(leadPose, "l"), r: computePalmPos(leadPose, "r") };
  const fp = { l: computePalmPos(followPose, "l"), r: computePalmPos(followPose, "r") };

  const defs: Array<{ id: HandLinkId; ls: "l" | "r"; fs: "l" | "r" }> = [
    { id: "L2R", ls: "l", fs: "r" },
    { id: "R2L", ls: "r", fs: "l" },
    { id: "L2L", ls: "l", fs: "l" },
    { id: "R2R", ls: "r", fs: "r" },
  ];

  const dists: Record<HandLinkId, number> = { L2R: 9, R2L: 9, L2L: 9, R2R: 9 };
  const eligible = new Set<HandLinkId>();

  for (const { id, ls, fs } of defs) {
    const d = distVec3(lp[ls], fp[fs]);
    dists[id] = d;

    let relStep = 0;
    if (tracker.prevLeadPalms && tracker.prevFollowPalms) {
      const vlx = lp[ls][0] - tracker.prevLeadPalms[ls][0];
      const vly = lp[ls][1] - tracker.prevLeadPalms[ls][1];
      const vlz = lp[ls][2] - tracker.prevLeadPalms[ls][2];
      const vfx = fp[fs][0] - tracker.prevFollowPalms[fs][0];
      const vfy = fp[fs][1] - tracker.prevFollowPalms[fs][1];
      const vfz = fp[fs][2] - tracker.prevFollowPalms[fs][2];
      relStep = Math.hypot(vlx - vfx, vly - vfy, vlz - vfz);
    }

    if (tracker.active.has(id)) {
      if (d < 0.30 && relStep < 0.12) {
        eligible.add(id);
        tracker.dwellCounts[id] = 3;
      } else {
        tracker.dwellCounts[id] = 0;
      }
    } else if (d < 0.21 && relStep < 0.08) {
      tracker.dwellCounts[id] += 1;
      if (tracker.dwellCounts[id] >= 3) {
        eligible.add(id);
      }
    } else {
      tracker.dwellCounts[id] = Math.max(0, tracker.dwellCounts[id] - 1);
    }
  }

  tracker.prevLeadPalms = lp;
  tracker.prevFollowPalms = fp;

  const straight = (["L2R", "R2L"] as HandLinkId[]).filter((id) => eligible.has(id));
  const crossed = (["L2L", "R2R"] as HandLinkId[]).filter((id) => eligible.has(id));

  let chosen: HandLinkId[] = [];
  if (straight.length > 0 && crossed.length > 0) {
    if (straight.length !== crossed.length) {
      chosen = straight.length > crossed.length ? straight : crossed;
    } else {
      const sAvg = straight.reduce((acc, id) => acc + dists[id], 0) / straight.length;
      const cAvg = crossed.reduce((acc, id) => acc + dists[id], 0) / crossed.length;
      chosen = sAvg <= cAvg ? straight : crossed;
    }
  } else {
    chosen = straight.length > 0 ? straight : crossed;
  }

  tracker.active = new Set(chosen);
  return chosen;
}

function buildNeutralStance(zOffset: number, yaw: number, style: "closed_lead" | "closed_follow" | "open_2h" | "open_l2r_lead" | "open_l2r_follow" | "shine"): SkeletonPose {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const pt = (lx: number, ly: number, lz: number): Vec3 => [
    lx * cos + lz * sin,
    ly,
    zOffset - lx * sin + lz * cos,
  ];
  let lElbow = pt(0.24, 1.12, 0.12);
  let lWrist = pt(0.18, 1.08, 0.24);
  let rElbow = pt(-0.24, 1.12, 0.12);
  let rWrist = pt(-0.18, 1.08, 0.24);
  if (style === "closed_lead") {
    lElbow = pt(0.28, 1.16, 0.18);
    lWrist = pt(0.22, 1.24, 0.42);
    rElbow = pt(-0.28, 1.18, 0.2);
    rWrist = pt(-0.16, 1.28, 0.52);
  } else if (style === "closed_follow") {
    rElbow = pt(-0.28, 1.16, 0.18);
    rWrist = pt(-0.22, 1.24, 0.42);
    lElbow = pt(0.24, 1.26, 0.24);
    lWrist = pt(0.16, 1.4, 0.48);
  } else if (style === "open_l2r_lead") {
    lElbow = pt(0.26, 1.1, 0.18);
    lWrist = pt(0.2, 1.12, 0.42);
  } else if (style === "open_l2r_follow") {
    rElbow = pt(-0.26, 1.1, 0.18);
    rWrist = pt(-0.2, 1.12, 0.42);
  } else if (style === "open_2h") {
    lElbow = pt(0.26, 1.1, 0.18);
    lWrist = pt(0.18, 1.12, 0.42);
    rElbow = pt(-0.26, 1.1, 0.18);
    rWrist = pt(-0.18, 1.12, 0.42);
  }
  return {
    pelvis: pt(0, 0.9, 0),
    chest: pt(0, 1.36, 0),
    head: pt(0, 1.64, 0),
    lShoulder: pt(0.17, 1.38, 0),
    lElbow,
    lWrist,
    rShoulder: pt(-0.17, 1.38, 0),
    rElbow,
    rWrist,
    lHip: pt(0.1, 0.85, 0),
    lKnee: pt(0.1, 0.47, 0.02),
    lAnkle: pt(0.1, 0.05, 0),
    rHip: pt(-0.1, 0.85, 0),
    rKnee: pt(-0.1, 0.47, 0.02),
    rAnkle: pt(-0.1, 0.05, 0),
  };
}

/** Static resting stance aligned to a Markov boundary state (used only before moves start). */
export function makeStateIdlePose(state: MarkovStateId): { lead: SkeletonPose; follow: SkeletonPose } {
  const isClosed = state === "Closed_B1";
  const is2H = state === "Open_2H_B1";
  const isShine = state === "Shine_B1";
  const zDist = isShine ? 0.52 : isClosed ? 0.36 : 0.48;
  return {
    lead: buildNeutralStance(-zDist, 0, isShine ? "shine" : isClosed ? "closed_lead" : is2H ? "open_2h" : "open_l2r_lead"),
    follow: buildNeutralStance(zDist, Math.PI, isShine ? "shine" : isClosed ? "closed_follow" : is2H ? "open_2h" : "open_l2r_follow"),
  };
}
