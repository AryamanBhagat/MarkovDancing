import React, { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Grid, Line, OrbitControls } from "@react-three/drei";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import * as THREE from "three";
import {
  createHandLinkTrackerState,
  getHandLinkEndpoints,
  resolveRuntimeHandLinks,
} from "../engine/poseNormalize";
import { HandLinkId, JointName, SkeletonPose, Vec3 } from "../types/dance";
export { blendPoses, interpolatePose } from "../engine/poseNormalize";

const BONE_PAIRS: Array<[JointName, JointName]> = [
  ["pelvis", "chest"],
  ["chest", "head"],
  ["chest", "lShoulder"],
  ["lShoulder", "lElbow"],
  ["lElbow", "lWrist"],
  ["chest", "rShoulder"],
  ["rShoulder", "rElbow"],
  ["rElbow", "rWrist"],
  ["pelvis", "lHip"],
  ["lHip", "lKnee"],
  ["lKnee", "lAnkle"],
  ["pelvis", "rHip"],
  ["rHip", "rKnee"],
  ["rKnee", "rAnkle"],
];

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

function computeFacingForward(pose: SkeletonPose): THREE.Vector3 {
  const ls = new THREE.Vector3(...pose.lShoulder);
  const rs = new THREE.Vector3(...pose.rShoulder);
  const chest = new THREE.Vector3(...pose.chest);
  const pelvis = new THREE.Vector3(...pose.pelvis);

  const left = ls.sub(rs);
  const up = chest.sub(pelvis);
  const fwd = new THREE.Vector3().crossVectors(left, up);
  fwd.y = 0;
  if (fwd.lengthSq() < 1e-5) {
    return new THREE.Vector3(0, 0, 1);
  }
  return fwd.normalize();
}

const BoneSegment: React.FC<{ a: Vec3; b: Vec3; color: string; radius?: number }> = ({
  a,
  b,
  color,
  radius = 0.034,
}) => {
  const { mid, quat, length } = useMemo(() => {
    const va = new THREE.Vector3(...a);
    const vb = new THREE.Vector3(...b);
    const dir = new THREE.Vector3().subVectors(vb, va);
    const len = dir.length();
    const midpoint = new THREE.Vector3().addVectors(va, vb).multiplyScalar(0.5);
    const q = new THREE.Quaternion();
    if (len > 0.0001) {
      q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    }
    return { mid: midpoint, quat: q, length: Math.max(0.01, len) };
  }, [a, b]);

  return (
    <mesh position={mid} quaternion={quat}>
      <cylinderGeometry args={[radius, radius, length, 8]} />
      <meshStandardMaterial color={color} />
    </mesh>
  );
};

type RobotExpression = "happy" | "wink" | "surprised" | "groovy" | "excited" | "determined";

const EXPRESSIONS: RobotExpression[] = [
  "happy",
  "wink",
  "surprised",
  "groovy",
  "excited",
  "determined",
];

function pickNextExpression(prev: RobotExpression): RobotExpression {
  const pool = EXPRESSIONS.filter((e) => e !== prev);
  return pool[Math.floor(Math.random() * pool.length)];
}

const RobotFace: React.FC<{
  headPos: Vec3;
  headQuat: THREE.Quaternion;
  shellColor: string;
  accentColor: string;
  glowColor: string;
  expression: RobotExpression;
}> = ({ headPos, headQuat, shellColor, accentColor, glowColor, expression }) => {
  const matProps = { color: glowColor, emissive: glowColor, emissiveIntensity: 0.9 };

  return (
    <group position={headPos} quaternion={headQuat}>
      {/* Robot head shell */}
      <mesh>
        <boxGeometry args={[0.20, 0.21, 0.19]} />
        <meshStandardMaterial color={shellColor} />
      </mesh>
      {/* Side ear pods */}
      <mesh position={[-0.105, 0.01, 0]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.032, 0.032, 0.025, 10]} />
        <meshStandardMaterial color={accentColor} />
      </mesh>
      <mesh position={[0.105, 0.01, 0]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.032, 0.032, 0.025, 10]} />
        <meshStandardMaterial color={accentColor} />
      </mesh>
      {/* Dark LED screen faceplate */}
      <mesh position={[0, -0.005, 0.086]}>
        <boxGeometry args={[0.165, 0.145, 0.026]} />
        <meshStandardMaterial color="#0b101b" roughness={0.35} />
      </mesh>

      {/* Left Eye */}
      {expression === "excited" ? (
        <group position={[-0.036, 0.022, 0.103]}>
          <mesh position={[-0.008, 0, 0]} rotation={[0, 0, 0.65]}>
            <boxGeometry args={[0.024, 0.009, 0.008]} />
            <meshStandardMaterial {...matProps} />
          </mesh>
          <mesh position={[0.008, 0, 0]} rotation={[0, 0, -0.65]}>
            <boxGeometry args={[0.024, 0.009, 0.008]} />
            <meshStandardMaterial {...matProps} />
          </mesh>
        </group>
      ) : (
        <mesh
          position={[-0.036, 0.022, 0.103]}
          rotation={[0, 0, expression === "determined" ? -0.25 : 0]}
        >
          <boxGeometry
            args={[
              expression === "surprised" ? 0.032 : 0.028,
              expression === "groovy" ? 0.016 : expression === "surprised" ? 0.038 : 0.03,
              0.008,
            ]}
          />
          <meshStandardMaterial {...matProps} />
        </mesh>
      )}

      {/* Right Eye */}
      {expression === "excited" ? (
        <group position={[0.036, 0.022, 0.103]}>
          <mesh position={[-0.008, 0, 0]} rotation={[0, 0, 0.65]}>
            <boxGeometry args={[0.024, 0.009, 0.008]} />
            <meshStandardMaterial {...matProps} />
          </mesh>
          <mesh position={[0.008, 0, 0]} rotation={[0, 0, -0.65]}>
            <boxGeometry args={[0.024, 0.009, 0.008]} />
            <meshStandardMaterial {...matProps} />
          </mesh>
        </group>
      ) : (
        <mesh
          position={[0.036, 0.022, 0.103]}
          rotation={[0, 0, expression === "determined" ? 0.25 : 0]}
        >
          <boxGeometry
            args={[
              expression === "wink" ? 0.032 : expression === "surprised" ? 0.032 : 0.028,
              expression === "wink"
                ? 0.008
                : expression === "groovy"
                  ? 0.016
                  : expression === "surprised"
                    ? 0.038
                    : 0.03,
              0.008,
            ]}
          />
          <meshStandardMaterial {...matProps} />
        </mesh>
      )}

      {/* Mouth */}
      {expression === "surprised" ? (
        <mesh position={[0, -0.034, 0.103]}>
          <torusGeometry args={[0.017, 0.0055, 8, 16]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
      ) : expression === "happy" || expression === "excited" ? (
        <group position={[0, -0.034, 0.103]}>
          <mesh position={[-0.026, 0.006, 0]} rotation={[0, 0, -0.5]}>
            <boxGeometry args={[0.024, 0.009, 0.008]} />
            <meshStandardMaterial {...matProps} />
          </mesh>
          <mesh position={[0, -0.003, 0]}>
            <boxGeometry args={[0.038, expression === "excited" ? 0.018 : 0.01, 0.008]} />
            <meshStandardMaterial {...matProps} />
          </mesh>
          <mesh position={[0.026, 0.006, 0]} rotation={[0, 0, 0.5]}>
            <boxGeometry args={[0.024, 0.009, 0.008]} />
            <meshStandardMaterial {...matProps} />
          </mesh>
        </group>
      ) : expression === "wink" || expression === "groovy" ? (
        <mesh position={[0.005, -0.032, 0.103]} rotation={[0, 0, 0.22]}>
          <boxGeometry args={[0.052, 0.01, 0.008]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
      ) : (
        <mesh position={[0, -0.034, 0.103]}>
          <boxGeometry args={[0.048, 0.01, 0.008]} />
          <meshStandardMaterial {...matProps} />
        </mesh>
      )}
    </group>
  );
};

const LowPolyDancer: React.FC<{
  pose: SkeletonPose;
  color: string;
  accent: string;
  faceGlow: string;
  expression: RobotExpression;
}> = ({ pose, color, accent, faceGlow, expression }) => {
  const { faceQuat, lFootPos, rFootPos, footQuat } = useMemo(() => {
    const fwd = computeFacingForward(pose);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), fwd);

    const la = new THREE.Vector3(...pose.lAnkle);
    const ra = new THREE.Vector3(...pose.rAnkle);
    const lf = la.addScaledVector(fwd, 0.055);
    lf.y = Math.max(0.025, lf.y - 0.02);
    const rf = ra.addScaledVector(fwd, 0.055);
    rf.y = Math.max(0.025, rf.y - 0.02);

    return {
      faceQuat: q,
      lFootPos: [lf.x, lf.y, lf.z] as Vec3,
      rFootPos: [rf.x, rf.y, rf.z] as Vec3,
      footQuat: q,
    };
  }, [pose]);

  return (
    <group>
      {JOINT_NAMES.filter((j) => j !== "head").map((joint) => {
        const isLeft = joint.startsWith("l");
        return (
          <mesh key={joint} position={pose[joint]}>
            <sphereGeometry args={[0.045, 10, 10]} />
            <meshStandardMaterial color={isLeft ? accent : color} />
          </mesh>
        );
      })}
      <RobotFace
        headPos={pose.head}
        headQuat={faceQuat}
        shellColor={color}
        accentColor={accent}
        glowColor={faceGlow}
        expression={expression}
      />
      <mesh position={lFootPos} quaternion={footQuat}>
        <boxGeometry args={[0.075, 0.045, 0.16]} />
        <meshStandardMaterial color={accent} />
      </mesh>
      <mesh position={rFootPos} quaternion={footQuat}>
        <boxGeometry args={[0.075, 0.045, 0.16]} />
        <meshStandardMaterial color={color} />
      </mesh>
      {BONE_PAIRS.map(([a, b]) => (
        <BoneSegment
          key={`${a}-${b}`}
          a={pose[a]}
          b={pose[b]}
          color={color}
          radius={a === "pelvis" && b === "chest" ? 0.055 : 0.033}
        />
      ))}
    </group>
  );
};

/**
 * Slowly glides OrbitControls target & camera along the couple's live world-space
 * centre of mass using a 2-stage critically-smooth exponential filter (no beat-end jerk).
 */
const FollowCameraControls: React.FC<{
  targetCom: Vec3;
}> = ({ targetCom }) => {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const smoothedGoalRef = useRef<THREE.Vector3>(new THREE.Vector3(0, 1.0, 0));
  const trackedRef = useRef<THREE.Vector3>(new THREE.Vector3(0, 1.0, 0));

  useFrame(({ camera }, delta) => {
    const controls = controlsRef.current;
    if (!controls) return;
    const dt = Math.min(0.05, delta);
    const goal = new THREE.Vector3(targetCom[0], 1.0, targetCom[2]);

    // 2-stage exponential glide for smooth acceleration & deceleration
    const a1 = 1 - Math.exp(-dt * 1.1);
    const a2 = 1 - Math.exp(-dt * 0.85);
    smoothedGoalRef.current.lerp(goal, a1);
    const next = trackedRef.current.clone().lerp(smoothedGoalRef.current, a2);

    const shift = next.clone().sub(trackedRef.current);
    if (shift.lengthSq() > 1e-8) {
      controls.target.add(shift);
      camera.position.add(shift);
      trackedRef.current.copy(next);
      controls.update();
    }
  });

  return <OrbitControls ref={controlsRef} target={[0, 1.0, 0]} enableDamping dampingFactor={0.08} />;
};

interface DanceStageProps {
  leadPose: SkeletonPose;
  followPose: SkeletonPose;
  couplePos: Vec3;
  coupleYaw: number;
  heldLinks?: HandLinkId[];
  beatKey?: string;
  hudTitle?: string;
  hudSubtitle?: string;
  compact?: boolean;
}

export const DanceStage: React.FC<DanceStageProps> = ({
  leadPose,
  followPose,
  couplePos,
  coupleYaw,
  heldLinks,
  beatKey,
  hudTitle,
  hudSubtitle,
  compact = false,
}) => {
  const [leadExpression, setLeadExpression] = useState<RobotExpression>("happy");
  const [followExpression, setFollowExpression] = useState<RobotExpression>("excited");
  const handTrackerRef = useRef(createHandLinkTrackerState());

  useEffect(() => {
    if (!beatKey) return;
    setLeadExpression((prev) => pickNextExpression(prev));
    setFollowExpression((prev) => pickNextExpression(prev));
  }, [beatKey]);

  const handLinks = useMemo(() => {
    const activeIds: HandLinkId[] =
      heldLinks !== undefined
        ? heldLinks
        : resolveRuntimeHandLinks(leadPose, followPose, handTrackerRef.current);
    return activeIds.map((id) => getHandLinkEndpoints(leadPose, followPose, id));
  }, [leadPose, followPose, heldLinks]);

  const liveCom = useMemo<Vec3>(() => {
    const lx = 0.5 * (leadPose.pelvis[0] + followPose.pelvis[0]);
    const lz = 0.5 * (leadPose.pelvis[2] + followPose.pelvis[2]);
    const cos = Math.cos(coupleYaw);
    const sin = Math.sin(coupleYaw);
    return [
      couplePos[0] + lx * cos + lz * sin,
      1.0,
      couplePos[2] - lx * sin + lz * cos,
    ];
  }, [leadPose.pelvis, followPose.pelvis, couplePos, coupleYaw]);

  return (
    <div style={{ width: "100%", height: "100%", position: "relative", touchAction: "none" }}>
      {hudTitle && (
        <div
          style={{
            position: "absolute",
            top: compact ? 8 : 12,
            left: compact ? 8 : 12,
            maxWidth: compact ? "calc(100% - 16px)" : "calc(100% - 24px)",
            zIndex: 10,
            padding: compact ? "6px 10px" : "8px 12px",
            borderRadius: 8,
            background: "rgba(15, 17, 22, 0.82)",
            border: "1px solid #2e3442",
            pointerEvents: "none",
          }}
        >
          <div style={{ fontSize: compact ? 12 : 13, fontWeight: 700, color: "#f9fafb" }}>{hudTitle}</div>
          {hudSubtitle && (
            <div style={{ fontSize: compact ? 10 : 11, color: "#9ca3af", marginTop: 2 }}>{hudSubtitle}</div>
          )}
        </div>
      )}

      <Canvas camera={{ position: [2.4, 2.0, 2.8], fov: 48 }}>
        <color attach="background" args={["#111318"]} />
        <ambientLight intensity={0.7} />
        <directionalLight position={[4, 6, 4]} intensity={1.1} />

        <Grid
          infiniteGrid
          cellSize={0.5}
          sectionSize={2}
          fadeDistance={24}
          cellColor="#262b36"
          sectionColor="#3a4254"
        />

        <group position={couplePos} rotation={[0, coupleYaw, 0]}>
          <LowPolyDancer
            pose={leadPose}
            color="#38bdf8"
            accent="#0284c7"
            faceGlow="#bae6fd"
            expression={leadExpression}
          />
          <LowPolyDancer
            pose={followPose}
            color="#fb7185"
            accent="#e11d48"
            faceGlow="#fecdd3"
            expression={followExpression}
          />
          {handLinks.map(([a, b], idx) => (
            <Line key={idx} points={[a, b]} color="#facc15" lineWidth={2} />
          ))}
        </group>

        <FollowCameraControls targetCom={liveCom} />
      </Canvas>
    </div>
  );
};
