import {
  DanceMove,
  HandLinkId,
  JointName,
  MarkovStateId,
  PoseFrame,
  SkeletonPose,
  SoloMoveClip,
  Vec3,
} from "../types/dance";

type ArmStyle =
  | "closed_lead"
  | "closed_follow"
  | "open_l2r_lead"
  | "open_l2r_follow"
  | "open_2h"
  | "turn_halo_lead"
  | "turn_halo_follow"
  | "self_turn";

interface DancerPoseParams {
  x: number;
  z: number;
  yaw: number;
  /** Forward/back stride of Left ankle relative to torso (meters) */
  lStepZ?: number;
  /** Forward/back stride of Right ankle relative to torso (meters) */
  rStepZ?: number;
  /** Lateral stride of Left / Right ankle (meters, + = outward left, - = inward) */
  lStepX?: number;
  rStepX?: number;
  /** Foot lift during a step (meters) */
  lLift?: number;
  rLift?: number;
  /** Cuban hip sway (+X = left hip pop, -X = right hip pop) */
  hipSwayX?: number;
  /** Torso twist relative to pelvis (radians) */
  torsoTwist?: number;
  /** Knee bend depth (meters) */
  kneeBend?: number;
  armStyle?: ArmStyle;
  /** 0..1 progress for raising arm in a halo/prep */
  armRaise?: number;
}

/**
 * Builds a 15-joint pose with right-handed dancer coordinates:
 * facing `yaw` (0 = +Z), +lx = dancer's LEFT, -lx = dancer's RIGHT, +lz = forward.
 */
export function buildDancerPose(p: DancerPoseParams): SkeletonPose {
  const cos = Math.cos(p.yaw);
  const sin = Math.sin(p.yaw);
  const world = (lx: number, ly: number, lz: number): Vec3 => [
    p.x + lx * cos + lz * sin,
    ly,
    p.z - lx * sin + lz * cos,
  ];

  const bend = p.kneeBend ?? 0.04;
  const sway = p.hipSwayX ?? 0;
  const twist = p.torsoTwist ?? 0;
  const lZ = p.lStepZ ?? 0;
  const rZ = p.rStepZ ?? 0;
  const lX = p.lStepX ?? 0;
  const rX = p.rStepX ?? 0;
  const lLift = p.lLift ?? 0;
  const rLift = p.rLift ?? 0;
  const raise = p.armRaise ?? 0;

  const pelvisY = 0.92 - bend * 0.45;
  const chestY = 1.38 - bend * 0.45;
  const headY = 1.66 - bend * 0.45;

  const shCos = Math.cos(twist);
  const shSin = Math.sin(twist);
  const shPt = (lx: number, ly: number, lz: number): Vec3 =>
    world(lx * shCos + lz * shSin, ly, -lx * shSin + lz * shCos);

  // Default relaxed Salsa frame arms
  let lElbow = shPt(0.28, 1.13 - bend * 0.4, 0.16);
  let lWrist = shPt(0.2, 1.15 - bend * 0.4, 0.36);
  let rElbow = shPt(-0.28, 1.13 - bend * 0.4, 0.16);
  let rWrist = shPt(-0.2, 1.15 - bend * 0.4, 0.36);

  switch (p.armStyle) {
    case "closed_lead":
      lElbow = shPt(0.28, 1.16, 0.18);
      lWrist = shPt(0.22, 1.24, 0.42);
      rElbow = shPt(-0.28, 1.18, 0.2);
      rWrist = shPt(-0.16, 1.28, 0.52);
      break;
    case "closed_follow":
      rElbow = shPt(-0.28, 1.16, 0.18);
      rWrist = shPt(-0.22, 1.24, 0.42);
      lElbow = shPt(0.24, 1.26, 0.24);
      lWrist = shPt(0.16, 1.4, 0.48);
      break;
    case "open_l2r_lead":
      lElbow = shPt(0.26, 1.1, 0.18);
      lWrist = shPt(0.2, 1.12, 0.42);
      rElbow = shPt(-0.28, 1.06, 0.06);
      rWrist = shPt(-0.26, 1.02, 0.2);
      break;
    case "open_l2r_follow":
      rElbow = shPt(-0.26, 1.1, 0.18);
      rWrist = shPt(-0.2, 1.12, 0.42);
      lElbow = shPt(0.28, 1.06, 0.06);
      lWrist = shPt(0.26, 1.02, 0.2);
      break;
    case "open_2h":
      lElbow = shPt(0.26, 1.1, 0.18);
      lWrist = shPt(0.2, 1.14, 0.42);
      rElbow = shPt(-0.26, 1.1, 0.18);
      rWrist = shPt(-0.2, 1.14, 0.42);
      break;
    case "turn_halo_lead":
      lElbow = shPt(0.24, 1.35 + raise * 0.28, 0.22);
      lWrist = shPt(0.1 + (1 - raise) * 0.1, 1.55 + raise * 0.35, 0.42);
      rElbow = shPt(-0.28, 1.06, 0.06);
      rWrist = shPt(-0.26, 1.02, 0.2);
      break;
    case "turn_halo_follow":
      rElbow = shPt(-0.22, 1.4 + raise * 0.25, 0.15);
      rWrist = shPt(-0.05, 1.68 + raise * 0.22, 0.12);
      lElbow = shPt(0.28, 1.08, 0.08);
      lWrist = shPt(0.24, 1.06, 0.22);
      break;
    case "self_turn":
      lElbow = shPt(0.22, 1.4 + raise * 0.25, 0.14);
      lWrist = shPt(0.05, 1.68 + raise * 0.22, 0.12);
      rElbow = shPt(-0.28, 1.06, 0.08);
      rWrist = shPt(-0.24, 1.04, 0.2);
      break;
    default:
      break;
  }

  const comZ = (lZ + rZ) * 0.32;
  const comX = sway + (lX + rX) * 0.25;

  const pose: Record<JointName, Vec3> = {
    pelvis: world(comX, pelvisY, comZ),
    chest: shPt(comX * 0.4, chestY, comZ),
    head: shPt(comX * 0.3, headY, comZ),
    lShoulder: shPt(0.2 + comX * 0.3, chestY, comZ),
    lElbow,
    lWrist,
    rShoulder: shPt(-0.2 + comX * 0.3, chestY, comZ),
    rElbow,
    rWrist,
    lHip: world(0.11 + comX, pelvisY - 0.02, comZ),
    lKnee: world(0.12 + lX * 0.7 + comX * 0.3, 0.48 + lLift * 0.5 - bend * 0.3, lZ * 0.65 + 0.03),
    lAnkle: world(0.12 + lX, 0.05 + lLift, lZ),
    rHip: world(-0.11 + comX, pelvisY - 0.02, comZ),
    rKnee: world(-0.12 + rX * 0.7 + comX * 0.3, 0.48 + rLift * 0.5 - bend * 0.3, rZ * 0.65 + 0.03),
    rAnkle: world(-0.12 + rX, 0.05 + rLift, rZ),
  };

  return pose;
}

/**
 * Legacy helper kept for compatibility; builds a standing facing pose.
 */
export function makeNeutralPose(
  xOffset: number,
  zOffset: number,
  yaw: number,
  stepZ = 0,
  kneeBend = 0.05
): SkeletonPose {
  return buildDancerPose({
    x: xOffset,
    z: zOffset,
    yaw,
    lStepZ: stepZ,
    rStepZ: -stepZ * 0.5,
    kneeBend,
  });
}

/**
 * Resting pose aligned with the current Markov boundary state.
 */
export function makeStateIdlePose(state: MarkovStateId): { lead: SkeletonPose; follow: SkeletonPose } {
  const isClosed = state === "Closed_B1";
  const is2H = state === "Open_2H_B1";
  const isShine = state === "Shine_B1";
  const zDist = isShine ? 0.52 : isClosed ? 0.36 : 0.48;

  return {
    lead: buildDancerPose({
      x: 0,
      z: -zDist,
      yaw: 0,
      armStyle: isShine ? "self_turn" : isClosed ? "closed_lead" : is2H ? "open_2h" : "open_l2r_lead",
    }),
    follow: buildDancerPose({
      x: 0,
      z: zDist,
      yaw: Math.PI,
      armStyle: isShine ? "self_turn" : isClosed ? "closed_follow" : is2H ? "open_2h" : "open_l2r_follow",
    }),
  };
}

/** Sample frames at half-beat resolution for smooth knee lifts & turns */
function sampleFrames(
  durationBeats: 4 | 8,
  builder: (beat: number) => { lead: SkeletonPose; follow: SkeletonPose; heldLinks?: HandLinkId[] }
): PoseFrame[] {
  const frames: PoseFrame[] = [];
  const steps = durationBeats * 2;
  for (let i = 0; i <= steps; i++) {
    const beatOffset = i * 0.5;
    const { lead, follow, heldLinks } = builder(beatOffset);
    frames.push(heldLinks ? { beatOffset, lead, follow, heldLinks } : { beatOffset, lead, follow });
  }
  return frames;
}

const smoothPulse = (b: number, peakBeat: number, width = 0.5): number => {
  const d = Math.abs(b - peakBeat);
  return d >= width ? 0 : Math.cos((d / width) * (Math.PI / 2));
};

// Lead: 1 L-fwd, 2 R-replace, 3 L-together, 4 hold, 5 R-back, 6 L-replace, 7 R-together, 8 hold
function salsaFootworkLead(b: number): Partial<DancerPoseParams> {
  let lZ = 0;
  let rZ = 0;
  let sway = 0;
  if (b <= 3) {
    lZ = smoothPulse(b, 1, 1.0) * 0.26;
    rZ = -smoothPulse(b, 2, 0.8) * 0.05;
    sway = smoothPulse(b, 1, 1.0) * 0.04 - smoothPulse(b, 2, 0.9) * 0.04;
  } else if (b > 3 && b <= 4) {
    sway = smoothPulse(b, 3.5, 0.6) * 0.03;
  } else if (b > 4 && b <= 7) {
    rZ = -smoothPulse(b, 5, 1.0) * 0.26;
    lZ = smoothPulse(b, 6, 0.8) * 0.05;
    sway = -smoothPulse(b, 5, 1.0) * 0.04 + smoothPulse(b, 6, 0.9) * 0.04;
  }
  const lLift = (smoothPulse(b, 0.5, 0.45) + smoothPulse(b, 2.5, 0.45) + smoothPulse(b, 5.5, 0.45)) * 0.07;
  const rLift = (smoothPulse(b, 1.5, 0.45) + smoothPulse(b, 4.5, 0.45) + smoothPulse(b, 6.5, 0.45)) * 0.07;
  const kneeBend = 0.04 + (smoothPulse(b, 1, 0.7) + smoothPulse(b, 5, 0.7)) * 0.06;
  return { lStepZ: lZ, rStepZ: rZ, lLift, rLift, hipSwayX: sway, kneeBend };
}

// Follow mirrors Lead: 1 R-back, 2 L-replace, 3 R-together, 4 hold, 5 L-fwd, 6 R-replace, 7 L-together, 8 hold
function salsaFootworkFollow(b: number): Partial<DancerPoseParams> {
  let lZ = 0;
  let rZ = 0;
  let sway = 0;
  if (b <= 3) {
    rZ = -smoothPulse(b, 1, 1.0) * 0.26;
    lZ = smoothPulse(b, 2, 0.8) * 0.05;
    sway = -smoothPulse(b, 1, 1.0) * 0.04 + smoothPulse(b, 2, 0.9) * 0.04;
  } else if (b > 3 && b <= 4) {
    sway = -smoothPulse(b, 3.5, 0.6) * 0.03;
  } else if (b > 4 && b <= 7) {
    lZ = smoothPulse(b, 5, 1.0) * 0.26;
    rZ = -smoothPulse(b, 6, 0.8) * 0.05;
    sway = smoothPulse(b, 5, 1.0) * 0.04 - smoothPulse(b, 6, 0.9) * 0.04;
  }
  const rLift = (smoothPulse(b, 0.5, 0.45) + smoothPulse(b, 2.5, 0.45) + smoothPulse(b, 5.5, 0.45)) * 0.07;
  const lLift = (smoothPulse(b, 1.5, 0.45) + smoothPulse(b, 4.5, 0.45) + smoothPulse(b, 6.5, 0.45)) * 0.07;
  const kneeBend = 0.04 + (smoothPulse(b, 1, 0.7) + smoothPulse(b, 5, 0.7)) * 0.06;
  return { lStepZ: lZ, rStepZ: rZ, lLift, rLift, hipSwayX: sway, kneeBend };
}

export const STARTER_SALSA_MOVES: DanceMove[] = [
  {
    id: "salsa_basic",
    name: "Basic Step",
    style: "salsa_on1",
    fromState: "Closed_B1",
    toState: "Closed_B1",
    durationBeats: 8,
    weight: 1.5,
    source: "builtin",
    frames: sampleFrames(8, (b) => ({
      lead: buildDancerPose({
        x: 0,
        z: -0.36,
        yaw: 0,
        armStyle: "closed_lead",
        ...salsaFootworkLead(b),
      }),
      follow: buildDancerPose({
        x: 0,
        z: 0.36,
        yaw: Math.PI,
        armStyle: "closed_follow",
        ...salsaFootworkFollow(b),
      }),
    })),
  },
  {
    id: "salsa_side_basic",
    name: "Side Basic (Cucaracha)",
    style: "salsa_on1",
    fromState: "Closed_B1",
    toState: "Closed_B1",
    durationBeats: 8,
    weight: 1.1,
    source: "builtin",
    frames: sampleFrames(8, (b) => {
      const sideL = smoothPulse(b, 1, 1.0) * 0.24;
      const sideR = -smoothPulse(b, 5, 1.0) * 0.24;
      const swayLead = smoothPulse(b, 1, 1.0) * 0.07 - smoothPulse(b, 5, 1.0) * 0.07;
      return {
        lead: buildDancerPose({
          x: 0,
          z: -0.36,
          yaw: 0,
          lStepX: sideL,
          rStepX: sideR,
          hipSwayX: swayLead,
          lLift: smoothPulse(b, 0.5, 0.45) * 0.07,
          rLift: smoothPulse(b, 4.5, 0.45) * 0.07,
          kneeBend: 0.05 + (smoothPulse(b, 1, 0.8) + smoothPulse(b, 5, 0.8)) * 0.06,
          armStyle: "closed_lead",
        }),
        follow: buildDancerPose({
          x: 0,
          z: 0.36,
          yaw: Math.PI,
          rStepX: -sideL,
          lStepX: -sideR,
          hipSwayX: -swayLead,
          rLift: smoothPulse(b, 0.5, 0.45) * 0.07,
          lLift: smoothPulse(b, 4.5, 0.45) * 0.07,
          kneeBend: 0.05 + (smoothPulse(b, 1, 0.8) + smoothPulse(b, 5, 0.8)) * 0.06,
          armStyle: "closed_follow",
        }),
      };
    }),
  },
  {
    id: "salsa_open_break",
    name: "Open Break",
    style: "salsa_on1",
    fromState: "Closed_B1",
    toState: "Open_L2R_B5",
    durationBeats: 4,
    weight: 1.2,
    source: "builtin",
    frames: sampleFrames(4, (b) => {
      const t = Math.min(1, b / 4);
      const sep = smoothPulse(b, 1.2, 1.2) * 0.22;
      const baseDist = 0.36 + t * 0.12;
      return {
        lead: buildDancerPose({
          x: 0,
          z: -(baseDist + sep * 0.5),
          yaw: 0,
          lStepZ: -smoothPulse(b, 1, 1.0) * 0.24,
          lLift: smoothPulse(b, 0.5, 0.45) * 0.07,
          kneeBend: 0.05 + smoothPulse(b, 1, 0.8) * 0.06,
          armStyle: b < 1.5 ? "closed_lead" : "open_l2r_lead",
        }),
        follow: buildDancerPose({
          x: 0,
          z: baseDist + sep * 0.5,
          yaw: Math.PI,
          rStepZ: -smoothPulse(b, 1, 1.0) * 0.24,
          rLift: smoothPulse(b, 0.5, 0.45) * 0.07,
          kneeBend: 0.05 + smoothPulse(b, 1, 0.8) * 0.06,
          armStyle: b < 1.5 ? "closed_follow" : "open_l2r_follow",
        }),
      };
    }),
  },
  {
    id: "salsa_follow_right_turn",
    name: "Follow Right Turn",
    style: "salsa_on1",
    fromState: "Open_L2R_B5",
    toState: "Open_L2R_B1",
    durationBeats: 4,
    weight: 1.4,
    source: "builtin",
    frames: sampleFrames(4, (b) => {
      const spinProgress = Math.max(0, Math.min(1, (b - 0.5) / 2.5));
      const followYaw = Math.PI - spinProgress * Math.PI * 2;
      const haloRaise = smoothPulse(b, 1.75, 1.5);
      return {
        lead: buildDancerPose({
          x: 0,
          z: -0.48,
          yaw: 0,
          ...salsaFootworkLead(b + 4),
          armStyle: haloRaise > 0.15 ? "turn_halo_lead" : "open_l2r_lead",
          armRaise: haloRaise,
        }),
        follow: buildDancerPose({
          x: 0,
          z: 0.48,
          yaw: followYaw,
          ...salsaFootworkFollow(b + 4),
          armStyle: haloRaise > 0.15 ? "turn_halo_follow" : "open_l2r_follow",
          armRaise: haloRaise,
        }),
      };
    }),
  },
  {
    id: "salsa_follow_left_turn",
    name: "Follow Left (Inside) Turn",
    style: "salsa_on1",
    fromState: "Open_L2R_B5",
    toState: "Open_L2R_B1",
    durationBeats: 4,
    weight: 1.0,
    source: "builtin",
    frames: sampleFrames(4, (b) => {
      const spinProgress = Math.max(0, Math.min(1, (b - 0.5) / 2.5));
      const followYaw = Math.PI + spinProgress * Math.PI * 2;
      const haloRaise = smoothPulse(b, 1.75, 1.5);
      return {
        lead: buildDancerPose({
          x: 0,
          z: -0.48,
          yaw: 0,
          ...salsaFootworkLead(b + 4),
          armStyle: haloRaise > 0.15 ? "turn_halo_lead" : "open_l2r_lead",
          armRaise: haloRaise,
        }),
        follow: buildDancerPose({
          x: 0,
          z: 0.48,
          yaw: followYaw,
          ...salsaFootworkFollow(b + 4),
          armStyle: haloRaise > 0.15 ? "turn_halo_follow" : "open_l2r_follow",
          armRaise: haloRaise,
        }),
      };
    }),
  },
  {
    id: "salsa_open_basic",
    name: "Open Basic",
    style: "salsa_on1",
    fromState: "Open_L2R_B1",
    toState: "Open_L2R_B1",
    durationBeats: 8,
    weight: 1.0,
    source: "builtin",
    frames: sampleFrames(8, (b) => ({
      lead: buildDancerPose({
        x: 0,
        z: -0.48,
        yaw: 0,
        armStyle: "open_l2r_lead",
        ...salsaFootworkLead(b),
      }),
      follow: buildDancerPose({
        x: 0,
        z: 0.48,
        yaw: Math.PI,
        armStyle: "open_l2r_follow",
        ...salsaFootworkFollow(b),
      }),
    })),
  },
  {
    id: "salsa_lead_right_turn",
    name: "Lead Right Turn",
    style: "salsa_on1",
    fromState: "Open_L2R_B1",
    toState: "Open_L2R_B5",
    durationBeats: 4,
    weight: 1.1,
    source: "builtin",
    frames: sampleFrames(4, (b) => {
      const spinProgress = Math.max(0, Math.min(1, (b - 0.5) / 2.5));
      const leadYaw = -spinProgress * Math.PI * 2;
      const haloRaise = smoothPulse(b, 1.75, 1.5);
      return {
        lead: buildDancerPose({
          x: 0,
          z: -0.48,
          yaw: leadYaw,
          ...salsaFootworkLead(b),
          armStyle: haloRaise > 0.15 ? "self_turn" : "open_l2r_lead",
          armRaise: haloRaise,
        }),
        follow: buildDancerPose({
          x: 0,
          z: 0.48,
          yaw: Math.PI,
          ...salsaFootworkFollow(b),
          armStyle: "open_l2r_follow",
        }),
      };
    }),
  },
  {
    id: "salsa_return_closed",
    name: "Return to Closed",
    style: "salsa_on1",
    fromState: "Open_L2R_B1",
    toState: "Closed_B1",
    durationBeats: 8,
    weight: 1.1,
    source: "builtin",
    frames: sampleFrames(8, (b) => {
      const closeT = Math.max(0, Math.min(1, (b - 4) / 3));
      const dist = 0.48 - closeT * 0.12;
      return {
        lead: buildDancerPose({
          x: 0,
          z: -dist,
          yaw: 0,
          ...salsaFootworkLead(b),
          armStyle: closeT > 0.5 ? "closed_lead" : "open_l2r_lead",
        }),
        follow: buildDancerPose({
          x: 0,
          z: dist,
          yaw: Math.PI,
          ...salsaFootworkFollow(b),
          armStyle: closeT > 0.5 ? "closed_follow" : "open_l2r_follow",
        }),
      };
    }),
  },
  {
    id: "salsa_cross_body_lead",
    name: "Cross-Body Lead",
    style: "salsa_on1",
    fromState: "Closed_B1",
    toState: "Closed_B1",
    durationBeats: 8,
    weight: 1.2,
    source: "builtin",
    endTransform: { deltaYaw: Math.PI, deltaPos: [0, 0, 0] },
    frames: sampleFrames(8, (b) => {
      const clearT = Math.max(0, Math.min(1, b / 3));
      const passT = Math.max(0, Math.min(1, (b - 3.5) / 3.5));
      const settleT = Math.max(0, Math.min(1, (b - 5.5) / 2.0));

      const leadX = -Math.sin(clearT * Math.PI * 0.5) * 0.52 * (1 - settleT);
      const leadZ = -0.36 + clearT * 0.36 + passT * 0.36;
      const leadYaw = clearT * (Math.PI * 0.5) + passT * (Math.PI * 0.5);

      const followX = Math.sin(passT * Math.PI) * 0.12;
      const followZ = 0.36 - passT * 0.72;
      const followYaw = Math.PI - passT * Math.PI;

      const stride = smoothPulse(b, 5, 1.5) * 0.2;

      return {
        lead: buildDancerPose({
          x: leadX,
          z: leadZ,
          yaw: leadYaw,
          lStepZ: stride,
          rStepZ: -stride * 0.5,
          lLift: smoothPulse(b, 1.5, 0.5) * 0.07 + smoothPulse(b, 5.5, 0.5) * 0.07,
          kneeBend: 0.06,
          armStyle: "closed_lead",
        }),
        follow: buildDancerPose({
          x: followX,
          z: followZ,
          yaw: followYaw,
          lStepZ: stride,
          rStepZ: -stride * 0.5,
          rLift: smoothPulse(b, 4.5, 0.5) * 0.08 + smoothPulse(b, 6.5, 0.5) * 0.08,
          kneeBend: 0.06,
          armStyle: "closed_follow",
        }),
      };
    }),
  },
  {
    id: "salsa_catch_two_hands",
    name: "Catch Two Hands",
    style: "salsa_on1",
    fromState: "Open_L2R_B1",
    toState: "Open_2H_B1",
    durationBeats: 8,
    weight: 0.8,
    source: "builtin",
    frames: sampleFrames(8, (b) => ({
      lead: buildDancerPose({
        x: 0,
        z: -0.48,
        yaw: 0,
        ...salsaFootworkLead(b),
        armStyle: b > 4 ? "open_2h" : "open_l2r_lead",
      }),
      follow: buildDancerPose({
        x: 0,
        z: 0.48,
        yaw: Math.PI,
        ...salsaFootworkFollow(b),
        armStyle: b > 4 ? "open_2h" : "open_l2r_follow",
      }),
    })),
  },
  {
    id: "salsa_two_hand_check_return",
    name: "Two-Hand Check & Close",
    style: "salsa_on1",
    fromState: "Open_2H_B1",
    toState: "Closed_B1",
    durationBeats: 8,
    weight: 1.0,
    source: "builtin",
    frames: sampleFrames(8, (b) => {
      const closeT = Math.max(0, Math.min(1, (b - 4) / 3));
      const dist = 0.48 - closeT * 0.12;
      return {
        lead: buildDancerPose({
          x: 0,
          z: -dist,
          yaw: 0,
          ...salsaFootworkLead(b),
          armStyle: closeT > 0.5 ? "closed_lead" : "open_2h",
        }),
        follow: buildDancerPose({
          x: 0,
          z: dist,
          yaw: Math.PI,
          ...salsaFootworkFollow(b),
          armStyle: closeT > 0.5 ? "closed_follow" : "open_2h",
        }),
      };
    }),
  },
  {
    id: "salsa_break_to_shine",
    name: "Open Break to Shine",
    style: "salsa_on1",
    fromState: "Open_L2R_B1",
    toState: "Shine_B1",
    durationBeats: 8,
    weight: 0.7,
    source: "builtin",
    frames: sampleFrames(8, (b) => {
      const releaseT = Math.max(0, Math.min(1, (b - 2) / 3));
      const dist = 0.48 + releaseT * 0.06;
      return {
        heldLinks: b < 2.5 ? ["L2R"] : [],
        lead: buildDancerPose({
          x: 0,
          z: -dist,
          yaw: 0,
          ...salsaFootworkLead(b),
          armStyle: b < 2.5 ? "open_l2r_lead" : "self_turn",
        }),
        follow: buildDancerPose({
          x: 0,
          z: dist,
          yaw: Math.PI,
          ...salsaFootworkFollow(b),
          armStyle: b < 2.5 ? "open_l2r_follow" : "self_turn",
        }),
      };
    }),
  },
  {
    id: "salsa_shine_styling",
    name: "Shine Styling (Solo)",
    style: "salsa_on1",
    fromState: "Shine_B1",
    toState: "Shine_B1",
    durationBeats: 8,
    weight: 1.0,
    source: "builtin",
    isShine: true,
    frames: sampleFrames(8, (b) => {
      const flair = Math.sin((b / 8) * Math.PI * 2) * 0.14;
      return {
        heldLinks: [],
        lead: buildDancerPose({
          x: 0,
          z: -0.52,
          yaw: 0,
          ...salsaFootworkLead(b),
          armStyle: "self_turn",
        }),
        follow: buildDancerPose({
          x: flair * 0.5,
          z: 0.52,
          yaw: Math.PI,
          ...salsaFootworkFollow(b),
          torsoTwist: flair * 2.0,
          armStyle: "self_turn",
          armRaise: 0.5 + 0.4 * Math.sin((b / 4) * Math.PI),
        }),
      };
    }),
  },
  {
    id: "salsa_reconnect_from_shine",
    name: "Reconnect from Shine",
    style: "salsa_on1",
    fromState: "Shine_B1",
    toState: "Open_L2R_B1",
    durationBeats: 8,
    weight: 1.0,
    source: "builtin",
    frames: sampleFrames(8, (b) => {
      const joinT = Math.max(0, Math.min(1, (b - 4) / 3));
      const dist = 0.54 - joinT * 0.06;
      return {
        heldLinks: b >= 6.0 ? ["L2R"] : [],
        lead: buildDancerPose({
          x: 0,
          z: -dist,
          yaw: 0,
          ...salsaFootworkLead(b),
          armStyle: b >= 5.5 ? "open_l2r_lead" : "self_turn",
        }),
        follow: buildDancerPose({
          x: 0,
          z: dist,
          yaw: Math.PI,
          ...salsaFootworkFollow(b),
          armStyle: b >= 5.5 ? "open_l2r_follow" : "self_turn",
        }),
      };
    }),
  },
];

function sampleSoloClip(
  id: string,
  name: string,
  category: SoloMoveClip["category"],
  builder: (beat: number) => SkeletonPose
): SoloMoveClip {
  const frames: SoloMoveClip["frames"] = [];
  for (let i = 0; i <= 16; i++) {
    const beatOffset = i * 0.5;
    frames.push({ beatOffset, pose: builder(beatOffset) });
  }
  return { id, name, category, durationBeats: 8, frames };
}

export const STARTER_SOLO_LIBRARY = {
  lead: {
    basic_step: [
      sampleSoloClip("starter_solo_lead_basic", "Basic Step (Solo)", "basic_step", (b) =>
        buildDancerPose({ x: 0, z: 0, yaw: 0, ...salsaFootworkLead(b), armStyle: "self_turn" })
      ),
    ],
    spin_8b: [
      sampleSoloClip("starter_solo_lead_spin_8b", "8-Beat Spin (Solo)", "spin_8b", (b) => {
        const spinT = Math.max(0, Math.min(1, (b - 1) / 5.5));
        return buildDancerPose({
          x: 0,
          z: 0,
          yaw: spinT * Math.PI * 2,
          ...salsaFootworkLead(b),
          armStyle: "self_turn",
        });
      }),
    ],
    man_styling: [
      sampleSoloClip("starter_solo_lead_styling", "Man Styling / Suzy Q (Solo)", "man_styling", (b) => {
        const side = Math.sin((b / 4) * Math.PI) * 0.16;
        return buildDancerPose({
          x: side * 0.4,
          z: 0,
          yaw: side * 0.5,
          ...salsaFootworkLead(b),
          lStepX: side,
          rStepX: -side,
          torsoTwist: side * 1.4,
          armStyle: "self_turn",
        });
      }),
    ],
  },
  follow: [
    sampleSoloClip("starter_solo_follow_styling", "Lady Styling (Solo)", "follow_styling", (b) => {
      const sway = Math.sin((b / 4) * Math.PI) * 0.14;
      return buildDancerPose({
        x: sway * 0.35,
        z: 0,
        yaw: 0,
        ...salsaFootworkFollow(b),
        torsoTwist: sway * 1.8,
        armStyle: "self_turn",
        armRaise: 0.45 + 0.35 * Math.sin((b / 4) * Math.PI),
      });
    }),
  ],
};
