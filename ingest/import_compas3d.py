"""
CoMPAS3D (Rosie-Lab/compas3d) Importer for MarkovDancing.

Converts CoMPAS3D 30fps SMPL-X mocap files (*_leader.npz, *_follower.npz) and
ELAN annotation files (*.txt) into a canonical DancePack JSON file containing:
  - 15-joint couple-normalized 3D DanceMoves
  - Bounded 22-class canonical Salsa vocabulary (filtering Errors & noise)
  - Global edge deduplication with Intermediate/Pro medoid selection
  - Support-threshold (--min-count) and dead-end state pruning
  - Empirical 2nd-order transition counts (prevMoveId -> nextMoveId)

Uses zero external ML dependencies (pure Python stdlib + Rodrigues FK on the
22-joint SMPL-X kinematic tree).

Single sequence:
    python3 ingest/import_compas3d.py \
        --leader /tmp/sample_leader.npz \
        --follower /tmp/sample_follower.npz \
        --annotations /tmp/sample_ann.txt \
        --out src/data/compas3dPack.json

Batch across Pairs 1-5:
    python3 ingest/import_compas3d.py \
        --hf-pairs Pair1 Pair2 Pair3 Pair4 Pair5 \
        --min-count 3 \
        --out src/data/compas3dPack.json
"""

from __future__ import annotations

import argparse
import ast
import json
import math
import os
import re
import struct
import tempfile
import urllib.request
import zipfile
from collections import defaultdict, deque
from typing import Dict, List, Optional, Set, Tuple

HF_API_BASE = "https://huggingface.co/api/datasets/Rosie-Lab/compas3d/tree/main"
HF_RAW_BASE = "https://huggingface.co/datasets/Rosie-Lab/compas3d/resolve/main"

# Proficiency lookup from CoMPAS3D dataset card
PAIR_PROFICIENCY = {
    "pair1": ("beginner", 0),
    "pair2": ("intermediate", 1),
    "pair3": ("beginner", 0),
    "pair4": ("intermediate", 1),
    "pair5": ("pro", 2),
}

# SMPL-X 22 body joints kinematic tree (indices 0..21)
SMPLX_PARENTS = [
    -1, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 9, 9, 12, 13, 14, 16, 17, 18, 19
]

# Average SMPL-X T-pose bone offsets (meters, Y-up canonical body frame)
SMPLX_OFFSETS = [
    (0.0, 0.0, 0.0),
    (0.095, -0.09, 0.0),
    (-0.095, -0.09, 0.0),
    (0.0, 0.11, 0.0),
    (0.0, -0.38, 0.0),
    (0.0, -0.38, 0.0),
    (0.0, 0.13, 0.0),
    (0.0, -0.39, 0.0),
    (0.0, -0.39, 0.0),
    (0.0, 0.14, 0.0),
    (0.0, -0.06, 0.12),
    (0.0, -0.06, 0.12),
    (0.0, 0.12, 0.0),
    (0.07, 0.06, 0.0),
    (-0.07, 0.06, 0.0),
    (0.0, 0.13, 0.0),
    (0.11, 0.0, 0.0),
    (-0.11, 0.0, 0.0),
    (0.25, 0.0, 0.0),
    (-0.25, 0.0, 0.0),
    (0.24, 0.0, 0.0),
    (-0.24, 0.0, 0.0),
]

SMPLX_TO_JOINT_NAME = {
    0: "pelvis",
    9: "chest",
    15: "head",
    16: "lShoulder",
    18: "lElbow",
    20: "lWrist",
    17: "rShoulder",
    19: "rElbow",
    21: "rWrist",
    1: "lHip",
    4: "lKnee",
    7: "lAnkle",
    2: "rHip",
    5: "rKnee",
    8: "rAnkle",
}

JOINT_ORDER = list(SMPLX_TO_JOINT_NAME.values())

IGNORED_SUBSTRINGS = (
    "markers swap",
    "indescribable",
)


def load_npy_from_npz(zf: zipfile.ZipFile, name: str) -> Tuple[Tuple[int, ...], Tuple[float, ...]]:
    with zf.open(name) as f:
        magic = f.read(6)
        if magic != b"\x93NUMPY":
            raise ValueError(f"Invalid NPY header in {name}")
        major, _minor = struct.unpack("BB", f.read(2))
        hlen = struct.unpack("<H" if major == 1 else "<I", f.read(2 if major == 1 else 4))[0]
        hdr = ast.literal_eval(f.read(hlen).decode("latin1").strip())
        shape = tuple(hdr["shape"])
        count = 1
        for d in shape:
            count *= d
        raw = f.read(count * 8)
        vals = struct.unpack("<" + "d" * count, raw)
        return shape, vals


def rodrigues(rx: float, ry: float, rz: float) -> List[List[float]]:
    theta = math.sqrt(rx * rx + ry * ry + rz * rz)
    if theta < 1e-8:
        return [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]]
    kx, ky, kz = rx / theta, ry / theta, rz / theta
    c, s = math.cos(theta), math.sin(theta)
    v = 1.0 - c
    return [
        [c + kx * kx * v, kx * ky * v - kz * s, kx * kz * v + ky * s],
        [ky * kx * v + kz * s, c + ky * ky * v, ky * kz * v - kx * s],
        [kz * kx * v - ky * s, kz * ky * v + kx * s, c + kz * kz * v],
    ]


def matmul(a: List[List[float]], b: List[List[float]]) -> List[List[float]]:
    return [
        [
            a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j]
            for j in range(3)
        ]
        for i in range(3)
    ]


def matvec(a: List[List[float]], v: Tuple[float, float, float]) -> List[float]:
    return [
        a[0][0] * v[0] + a[0][1] * v[1] + a[0][2] * v[2],
        a[1][0] * v[0] + a[1][1] * v[1] + a[1][2] * v[2],
        a[2][0] * v[0] + a[2][1] * v[1] + a[2][2] * v[2],
    ]


def smplx_frame_to_three_joints(
    trans_xyz: Tuple[float, float, float], pose_slice: Tuple[float, ...]
) -> Dict[str, List[float]]:
    """Compute 15 body joints in Three.js Y-up coordinates: (vx, vz, -vy)."""
    rots: List[List[List[float]]] = []
    pos: List[List[float]] = []

    for j in range(22):
        r_local = rodrigues(pose_slice[j * 3], pose_slice[j * 3 + 1], pose_slice[j * 3 + 2])
        if j == 0:
            rots.append(r_local)
            pos.append([trans_xyz[0], trans_xyz[1], trans_xyz[2]])
        else:
            par = SMPLX_PARENTS[j]
            rots.append(matmul(rots[par], r_local))
            off = matvec(rots[par], SMPLX_OFFSETS[j])
            p_par = pos[par]
            pos.append([p_par[0] + off[0], p_par[1] + off[1], p_par[2] + off[2]])

    out: Dict[str, List[float]] = {}
    for idx, jname in SMPLX_TO_JOINT_NAME.items():
        vx, vy, vz = pos[idx]
        out[jname] = [vx, vz, -vy]
    return out


def dist3(a: List[float], b: List[float]) -> float:
    return math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2)


def _dancer_forward(pose: Dict[str, List[float]]) -> List[float]:
    ls = pose["lShoulder"]
    rs = pose["rShoulder"]
    ch = pose["chest"]
    pv = pose["pelvis"]
    lx, ly, lz = ls[0] - rs[0], ls[1] - rs[1], ls[2] - rs[2]
    ux, uy, uz = ch[0] - pv[0], ch[1] - pv[1], ch[2] - pv[2]
    fx = ly * uz - lz * uy
    fz = lx * uy - ly * ux
    norm = math.hypot(fx, fz)
    if norm < 1e-5:
        return [0.0, 0.0, 1.0]
    return [fx / norm, 0.0, fz / norm]


def _palm_pos(pose: Dict[str, List[float]], side: str) -> List[float]:
    """Projects ~8cm past the wrist along the forearm toward the knuckles/fingers."""
    elbow = pose[f"{side}Elbow"]
    wrist = pose[f"{side}Wrist"]
    dx, dy, dz = wrist[0] - elbow[0], wrist[1] - elbow[1], wrist[2] - elbow[2]
    norm = math.sqrt(dx * dx + dy * dy + dz * dz)
    if norm < 1e-5:
        return wrist
    scale = 0.08 / norm
    return [wrist[0] + dx * scale, wrist[1] + dy * scale, wrist[2] + dz * scale]


def _hand_curls(pose_slice: Tuple[float, ...]) -> Tuple[float, float]:
    """Returns approximate L2 curl magnitude for (left_hand, right_hand) from SMPL-X 75..165."""
    if len(pose_slice) < 165:
        return 0.0, 0.0
    l_curl = math.sqrt(sum(v * v for v in pose_slice[75:120]))
    r_curl = math.sqrt(sum(v * v for v in pose_slice[120:165]))
    return l_curl, r_curl


STATE_DEFAULT_LINKS: Dict[str, List[str]] = {
    "Closed_B1": ["L2R"],
    "Open_L2R_B1": ["L2R"],
    "Open_L2R_B5": ["L2R"],
    "Open_2H_B1": ["L2R", "R2L"],
    "Crossed_R2R_B1": ["R2R"],
    "Crossed_2H_B1": ["L2L", "R2R"],
    "Hammerlock_L_B1": ["L2R"],
    "Hammerlock_R_B1": ["R2R"],
    "Hammerlock_B1": ["L2R"],
    "Shine_B1": [],
}


def compute_held_links_sequence(
    raw_frames: List[Tuple[float, Dict[str, List[float]], Dict[str, List[float]]]],
    curls: List[Tuple[Tuple[float, float], Tuple[float, float]]],
    from_state: str,
    to_state: str,
    is_shine: bool = False,
) -> List[List[str]]:
    """
    Computes per-frame exclusive 1-to-1 hand-holding links combining:
    palm proximity, hysteresis, multi-frame co-movement dwell, SMPL-X finger curl,
    and Markov boundary state priors.
    """
    n = len(raw_frames)
    if is_shine or (from_state == "Shine_B1" and to_state == "Shine_B1"):
        return [[] for _ in range(n)]

    pair_defs = [
        ("L2R", "l", "r"),
        ("R2L", "r", "l"),
        ("L2L", "l", "l"),
        ("R2R", "r", "r"),
    ]

    palms = []
    for _, l_pose, f_pose in raw_frames:
        palms.append(
            (
                {"l": _palm_pos(l_pose, "l"), "r": _palm_pos(l_pose, "r")},
                {"l": _palm_pos(f_pose, "l"), "r": _palm_pos(f_pose, "r")},
            )
        )

    seq: List[List[str]] = []
    prev_active: Set[str] = set(STATE_DEFAULT_LINKS.get(from_state, []))
    closed_only = from_state == "Closed_B1" and to_state == "Closed_B1"

    for s in range(n):
        if s == 0:
            links = list(STATE_DEFAULT_LINKS.get(from_state, []))
            seq.append(links)
            prev_active = set(links)
            continue
        if s == n - 1:
            links = list(STATE_DEFAULT_LINKS.get(to_state, []))
            seq.append(links)
            prev_active = set(links)
            continue

        lp, fp = palms[s]
        lp_prev, fp_prev = palms[s - 1]
        (lc_l, rc_l), (lc_f, rc_f) = curls[s] if s < len(curls) else ((0.0, 0.0), (0.0, 0.0))

        dists: Dict[str, float] = {}
        rel_steps: Dict[str, float] = {}
        eligible: Set[str] = set()

        for pid, ls, fs in pair_defs:
            if closed_only and pid == "R2L":
                continue
            d = dist3(lp[ls], fp[fs])
            dists[pid] = d
            # Relative displacement between lead palm step and follow palm step
            vl = [lp[ls][k] - lp_prev[ls][k] for k in range(3)]
            vf = [fp[fs][k] - fp_prev[fs][k] for k in range(3)]
            rel_step = math.sqrt(sum((vl[k] - vf[k]) ** 2 for k in range(3)))
            rel_steps[pid] = rel_step

            l_curl = lc_l if ls == "l" else rc_l
            f_curl = lc_f if fs == "l" else rc_f
            curl_bonus = 0.03 if (l_curl > 0.15 and f_curl > 0.15) else 0.0

            if pid in prev_active:
                if d < (0.31 + curl_bonus) and rel_step < 0.18:
                    eligible.add(pid)
            else:
                engage_thresh = 0.21 + curl_bonus
                next_ok = True
                if s + 1 < n:
                    lp_nxt, fp_nxt = palms[s + 1]
                    next_ok = dist3(lp_nxt[ls], fp_nxt[fs]) < (engage_thresh + 0.04)
                if d < engage_thresh and rel_step < 0.11 and next_ok:
                    eligible.add(pid)

        # Exclusive 1-to-1 resolution: straight {L2R, R2L} vs crossed {L2L, R2R}
        straight = [p for p in ("L2R", "R2L") if p in eligible]
        crossed = [p for p in ("L2L", "R2R") if p in eligible]

        if straight and crossed:
            if len(straight) > len(crossed):
                chosen = straight
            elif len(crossed) > len(straight):
                chosen = crossed
            else:
                s_score = sum(dists[p] for p in straight) / len(straight)
                c_score = sum(dists[p] for p in crossed) / len(crossed)
                chosen = straight if s_score <= c_score else crossed
        else:
            chosen = straight or crossed

        seq.append(chosen)
        prev_active = set(chosen)

    return seq


def _is_wrist_behind_torso(wrist: List[float], pose: Dict[str, List[float]]) -> bool:
    fwd = _dancer_forward(pose)
    ch = pose["chest"]
    dx, dz = wrist[0] - ch[0], wrist[2] - ch[2]
    proj = dx * fwd[0] + dz * fwd[2]
    return proj < -0.06 and math.hypot(dx, dz) < 0.50


def classify_boundary_state(
    lead: Dict[str, List[float]],
    follow: Dict[str, List[float]],
    text_hint: str = "",
    shine_hint: bool = False,
) -> str:
    """
    Infers the Markov boundary state from 3D wrist proximity, behind-back
    arm geometry, shine cues, and ELAN text hints without aliasing Left/Right hammerlocks.
    """
    hint = text_hint.lower()
    if shine_hint:
        d_min = min(
            dist3(lead["lWrist"], follow["rWrist"]),
            dist3(lead["rWrist"], follow["lWrist"]),
            dist3(lead["rWrist"], follow["rWrist"]),
            dist3(lead["lWrist"], follow["lWrist"]),
        )
        if d_min > 0.34:
            return "Shine_B1"

    if "left hl" in hint or "left half-hl" in hint:
        return "Hammerlock_L_B1"
    if "right hl" in hint or "right half-hl" in hint:
        return "Hammerlock_R_B1"
    if "hammerlock" in hint:
        if _is_wrist_behind_torso(follow["rWrist"], follow):
            return "Hammerlock_R_B1"
        return "Hammerlock_L_B1"

    # Geometric behind-torso check even when ELAN text didn't mention HL
    if _is_wrist_behind_torso(follow["lWrist"], follow) and not _is_wrist_behind_torso(follow["rWrist"], follow):
        return "Hammerlock_L_B1"
    if _is_wrist_behind_torso(follow["rWrist"], follow) and not _is_wrist_behind_torso(follow["lWrist"], follow):
        return "Hammerlock_R_B1"

    d_l2r = dist3(lead["lWrist"], follow["rWrist"])
    d_r2l = dist3(lead["rWrist"], follow["lWrist"])
    d_r2r = dist3(lead["rWrist"], follow["rWrist"])
    d_l2l = dist3(lead["lWrist"], follow["lWrist"])
    d_body = dist3(lead["pelvis"], follow["pelvis"])
    d_r_to_f_chest = dist3(lead["rWrist"], follow["chest"])

    if "crossed hold" in hint:
        if d_l2l < 0.38 and d_r2r < 0.38:
            return "Crossed_2H_B1"
        return "Crossed_R2R_B1"
    if "closed hold" in hint or "closed hand" in hint:
        return "Closed_B1"

    if "open hold" in hint:
        if d_r2l < 0.35 and d_l2r < 0.35:
            return "Open_2H_B1"
        return "Open_L2R_B1"

    if d_r_to_f_chest < 0.42 and d_body < 0.72:
        return "Closed_B1"
    if d_l2l < 0.35 and d_r2r < 0.35:
        return "Crossed_2H_B1"
    if d_r2r < 0.32 and d_l2r > 0.38:
        return "Crossed_R2R_B1"
    if d_l2r < 0.35 and d_r2l < 0.35:
        return "Open_2H_B1"
    return "Open_L2R_B1"


def normalize_move_label(raw_label: str) -> Optional[str]:
    """
    Maps verbose ELAN descriptions into a strict, bounded canonical Salsa
    vocabulary (22 move classes). Returns None for noise/empty labels so
    unwanted artifacts do not enter the Markov graph.
    """
    low = re.sub(r"\s+", " ", raw_label.strip().lower())
    if not low or low == "standing":
        return None
    if any(bad in low for bad in IGNORED_SUBSTRINGS):
        return None

    if "360 xbl" in low:
        return "360 XBL (Mocap)"
    if "xbl" in low and ("inside" in low or "left (inside)" in low):
        return "XBL Inside Turn (Mocap)"
    if "xbl" in low and ("outside" in low or "right (outside)" in low):
        return "XBL Outside Turn (Mocap)"
    if "xbl" in low:
        return "Cross-Body Lead (Mocap)"

    if "dile que no" in low:
        return "Dile Que No (Mocap)"
    if "enchufla" in low:
        return "Enchufla (Mocap)"
    if "copa" in low:
        return "Copa (Mocap)"
    if "natural top" in low:
        return "Natural Top (Mocap)"
    if "siete" in low:
        return "Siete (Mocap)"
    if low.startswith("check") or low.startswith("reverse check") or "crossed hold check" in low:
        return "Check (Mocap)"
    if "open break" in low and "change of directions" not in low and "right turn" not in low:
        return "Open Break (Mocap)"

    has_f_right = (
        "right turn for the follower" in low
        or "right (outside) turn for the follower" in low
        or "follower executes a single right turn" in low
    )
    has_f_left = "left turn for the follower" in low or "left (inside) turn for the follower" in low
    has_l_right = "right turn for the leader" in low or "leader's right turn" in low
    has_l_left = "left turn for the leader" in low or "leader's left turn" in low

    if (has_f_right or has_f_left) and (has_l_right or has_l_left):
        return "Double Turn (Mocap)"
    if "double right turn for the follower" in low or "double left turn for the follower" in low:
        return "Double Turn (Mocap)"
    if "change of directions" in low or "swap position" in low:
        return "Change of Directions (Mocap)"
    if has_f_right:
        return "Follow Right Turn (Mocap)"
    if has_f_left:
        return "Follow Left Turn (Mocap)"
    if has_l_right:
        return "Lead Right Turn (Mocap)"
    if has_l_left:
        return "Lead Left Turn (Mocap)"

    if "hand throw" in low or "hands throw" in low or "lasso " in low:
        return "Hand Throw (Mocap)"
    if "arm lock" in low:
        return "Walk / Circle (Mocap)"
    if "comb " in low:
        return "Follow Right Turn (Mocap)"
    if "side basic" in low or "steps sideways" in low:
        return "Side Basic (Mocap)"
    if "basic step" in low or "back basic" in low:
        return "Basic Step (Mocap)"
    if "walking" in low or "walks around" in low or "walks forward" in low or low.startswith("walk "):
        return "Walk / Circle (Mocap)"
    if any(
        k in low
        for k in (
            "suzy q",
            "hip movement",
            "steps on beats",
            "body shake",
            "body roll",
            "lady styling",
            "man styling",
            "sliding",
            "swing step",
        )
    ):
        return "Shine / Styling (Mocap)"

    return f"{raw_label.strip()[:42]} (Unmapped)"


def is_solo_shine_label(move_name: str, raw_desc: str = "") -> bool:
    if move_name == "Shine / Styling (Mocap)":
        return True
    low = raw_desc.lower()
    return any(k in low for k in ("suzy q", "hip movement", "lady styling", "man styling", "body shake", "body roll"))


def classify_solo_leader_category(desc: str) -> Optional[str]:
    low = desc.strip().lower()
    if not low or any(b in low for b in IGNORED_SUBSTRINGS):
        return None
    if "turn" in low:
        return "spin_8b"
    if "basic" in low:
        return "basic_step"
    return "man_styling"


def classify_solo_follower_category(desc: str) -> Optional[str]:
    low = desc.strip().lower()
    if not low or any(b in low for b in IGNORED_SUBSTRINGS):
        return None
    return "follow_styling"


def slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")


def parse_all_annotations(
    txt_path: str,
) -> Tuple[
    List[Tuple[float, float, str]],
    List[Tuple[float, float, str]],
    List[Tuple[float, float, str]],
    List[Tuple[float, float]],
]:
    together: List[Tuple[float, float, str]] = []
    sep_leader: List[Tuple[float, float, str]] = []
    sep_follower: List[Tuple[float, float, str]] = []
    errors: List[Tuple[float, float]] = []
    with open(txt_path, "r", encoding="utf-8") as f:
        for line in f:
            cols = line.rstrip("\n").split("\t")
            if len(cols) < 9:
                continue
            track = cols[0].strip()
            try:
                t_start = float(cols[3])
                t_end = float(cols[5])
            except ValueError:
                continue
            desc = cols[8].strip()
            if track == "Together":
                together.append((t_start, t_end, desc))
            elif track == "Separate_Leader":
                sep_leader.append((t_start, t_end, desc))
            elif track == "Separate_Follower":
                sep_follower.append((t_start, t_end, desc))
            elif track == "Errors":
                errors.append((t_start, t_end))
    return together, sep_leader, sep_follower, errors


def parse_annotations(txt_path: str) -> Tuple[List[Tuple[float, float, str]], List[Tuple[float, float]]]:
    together, _, _, errors = parse_all_annotations(txt_path)
    return together, errors


def overlaps_error(t0: float, t1: float, errors: List[Tuple[float, float]]) -> bool:
    for e0, e1 in errors:
        overlap = min(t1, e1) - max(t0, e0)
        if overlap > 0.25:
            return True
    return False


def normalize_clip_frames(
    raw_frames: List[Tuple[float, Dict[str, List[float]], Dict[str, List[float]]]],
    held_links_seq: Optional[List[List[str]]] = None,
) -> Tuple[List[Dict], Dict]:
    """
    Normalizes frames so Beat 0 has couple midpoint at (0, _, 0), Lead-to-Follow
    pointing along +Z, and lowest ankle resting at y = 0.05.
    """
    _, l0, f0 = raw_frames[0]
    mid_x = 0.5 * (l0["pelvis"][0] + f0["pelvis"][0])
    mid_z = 0.5 * (l0["pelvis"][2] + f0["pelvis"][2])

    dx0 = f0["pelvis"][0] - l0["pelvis"][0]
    dz0 = f0["pelvis"][2] - l0["pelvis"][2]
    theta0 = math.atan2(dx0, dz0)
    alpha = -theta0
    cos_a, sin_a = math.cos(alpha), math.sin(alpha)

    min_y = min(
        min(l["lAnkle"][1], l["rAnkle"][1], f["lAnkle"][1], f["rAnkle"][1])
        for _, l, f in raw_frames
    )
    y_shift = 0.05 - min_y

    def transform_pose(pose: Dict[str, List[float]]) -> Dict[str, List[float]]:
        out: Dict[str, List[float]] = {}
        for j, pt in pose.items():
            rx = pt[0] - mid_x
            rz = pt[2] - mid_z
            nx = rx * cos_a + rz * sin_a
            nz = -rx * sin_a + rz * cos_a
            ny = pt[1] + y_shift
            out[j] = [round(nx, 3), round(ny, 3), round(nz, 3)]
        return out

    norm_frames: List[Dict] = []
    for idx, (beat_off, lead, follow) in enumerate(raw_frames):
        frame_obj: Dict = {
            "beatOffset": round(beat_off, 2),
            "lead": transform_pose(lead),
            "follow": transform_pose(follow),
        }
        if held_links_seq is not None and idx < len(held_links_seq):
            frame_obj["heldLinks"] = held_links_seq[idx]
        norm_frames.append(frame_obj)

    last_l = norm_frames[-1]["lead"]
    last_f = norm_frames[-1]["follow"]
    dx_end = last_f["pelvis"][0] - last_l["pelvis"][0]
    dz_end = last_f["pelvis"][2] - last_l["pelvis"][2]
    delta_yaw = round(math.atan2(dx_end, dz_end), 4)
    delta_pos = [
        round(0.5 * (last_l["pelvis"][0] + last_f["pelvis"][0]), 3),
        0.0,
        round(0.5 * (last_l["pelvis"][2] + last_f["pelvis"][2]), 3),
    ]

    return norm_frames, {"deltaYaw": delta_yaw, "deltaPos": delta_pos}


def normalize_solo_frames(
    raw_frames: List[Tuple[float, Dict[str, List[float]]]]
) -> List[Dict]:
    """
    Normalizes a 1-person solo clip so Beat-0 pelvis is at (0, _, 0) facing +Z
    with lowest ankle grounded at y = 0.05.
    """
    _, p0 = raw_frames[0]
    cx, cz = p0["pelvis"][0], p0["pelvis"][2]
    fwd = _dancer_forward(p0)
    theta0 = math.atan2(fwd[0], fwd[2])
    alpha = -theta0
    cos_a, sin_a = math.cos(alpha), math.sin(alpha)
    min_y = min(min(p["lAnkle"][1], p["rAnkle"][1]) for _, p in raw_frames)
    y_shift = 0.05 - min_y

    out_frames: List[Dict] = []
    for beat_off, pose in raw_frames:
        np: Dict[str, List[float]] = {}
        for j, pt in pose.items():
            rx = pt[0] - cx
            rz = pt[2] - cz
            np[j] = [
                round(rx * cos_a + rz * sin_a, 3),
                round(pt[1] + y_shift, 3),
                round(-rx * sin_a + rz * cos_a, 3),
            ]
        out_frames.append({"beatOffset": round(beat_off, 2), "pose": np})
    return out_frames


def _has_corrupted_overlap(
    l_trans: Tuple[float, ...], f_trans: Tuple[float, ...], n_frames: int
) -> bool:
    """Detects exact-duplicate or collapsed takes where Leader == Follower."""
    if n_frames <= 0:
        return True
    step = max(1, n_frames // 200)
    dists = sorted(
        math.hypot(l_trans[i * 3] - f_trans[i * 3], l_trans[i * 3 + 1] - f_trans[i * 3 + 1])
        for i in range(0, n_frames, step)
    )
    return dists[len(dists) // 2] < 0.05


def extract_sequence_segments(
    leader_npz: str,
    follower_npz: str,
    ann_txt: str,
    pair_name: str = "Pair1",
    solo_clips_out: Optional[List[Dict]] = None,
) -> List[Dict]:
    """Extracts clean, Beat-0-normalized partner & shine segments from one take."""
    with zipfile.ZipFile(leader_npz) as zl:
        _, fps_arr = load_npy_from_npz(zl, "mocap_frame_rate.npy")
        fps = float(fps_arr[0])
        l_trans_shape, l_trans = load_npy_from_npz(zl, "trans.npy")
        _, l_poses = load_npy_from_npz(zl, "poses.npy")

    with zipfile.ZipFile(follower_npz) as zf:
        f_trans_shape, f_trans = load_npy_from_npz(zf, "trans.npy")
        _, f_poses = load_npy_from_npz(zf, "poses.npy")

    n_frames = min(l_trans_shape[0], f_trans_shape[0])
    if _has_corrupted_overlap(l_trans, f_trans, n_frames):
        print(f"Skipping corrupted duplicate take ({os.path.basename(ann_txt)})", flush=True)
        return []

    together, sep_leader, sep_follower, errors = parse_all_annotations(ann_txt)
    proficiency, prof_rank = PAIR_PROFICIENCY.get(pair_name.lower(), ("unknown", 0))
    take_slug = slugify(os.path.splitext(os.path.basename(ann_txt))[0])

    def sample_pair_window(t0: float, t1: float, duration_beats: int):
        dur = t1 - t0
        samples = duration_beats * 4
        raw_frames = []
        curls = []
        for s in range(samples + 1):
            t_sec = t0 + (s / samples) * dur
            f_idx = max(0, min(n_frames - 1, int(round(t_sec * fps))))
            lt = l_trans[f_idx * 3 : f_idx * 3 + 3]
            lp = l_poses[f_idx * 165 : f_idx * 165 + 165]
            ft = f_trans[f_idx * 3 : f_idx * 3 + 3]
            fp = f_poses[f_idx * 165 : f_idx * 165 + 165]
            lead_j = smplx_frame_to_three_joints(lt, lp)
            follow_j = smplx_frame_to_three_joints(ft, fp)
            beat_off = (s / samples) * duration_beats
            raw_frames.append((beat_off, lead_j, follow_j))
            curls.append((_hand_curls(lp), _hand_curls(fp)))
        return raw_frames, curls

    # Extract solo 8-beat library clips from Separate_Leader & Separate_Follower
    if solo_clips_out is not None:
        for idx, (t0, t1, desc) in enumerate(sep_leader):
            dur = t1 - t0
            if dur < 1.8 or dur > 3.8 or overlaps_error(t0, t1, errors):
                continue
            cat = classify_solo_leader_category(desc)
            if not cat:
                continue
            raw_frames, _ = sample_pair_window(t0, t1, 8)
            solo_frames = normalize_solo_frames([(b, l) for b, l, _ in raw_frames])
            solo_clips_out.append(
                {
                    "id": f"solo_lead_{cat}_{take_slug}_{idx}",
                    "name": desc.strip()[:48],
                    "role": "lead",
                    "category": cat,
                    "durationBeats": 8,
                    "frames": solo_frames,
                    "prof_rank": prof_rank,
                }
            )
        for idx, (t0, t1, desc) in enumerate(sep_follower):
            dur = t1 - t0
            if dur < 1.8 or dur > 3.8 or overlaps_error(t0, t1, errors):
                continue
            cat = classify_solo_follower_category(desc)
            if not cat:
                continue
            raw_frames, _ = sample_pair_window(t0, t1, 8)
            solo_frames = normalize_solo_frames([(b, f) for b, _, f in raw_frames])
            solo_clips_out.append(
                {
                    "id": f"solo_follow_{cat}_{take_slug}_{idx}",
                    "name": desc.strip()[:48],
                    "role": "follow",
                    "category": cat,
                    "durationBeats": 8,
                    "frames": solo_frames,
                    "prof_rank": prof_rank,
                }
            )

    # Combine chronological Together moves + paired Separate_Follower/Leader shine gaps
    timeline_events: List[Tuple[float, float, str, Optional[str], bool]] = []
    for t0, t1, desc in together:
        dur = t1 - t0
        if dur < 1.5 or dur > 4.0 or overlaps_error(t0, t1, errors):
            continue
        name = normalize_move_label(desc)
        if name is None or name.endswith("(Unmapped)"):
            continue
        shine_flag = is_solo_shine_label(name, desc)
        timeline_events.append((t0, t1, desc, name, shine_flag))

    for f0, f1, fdesc in sep_follower:
        dur = f1 - f0
        if dur < 1.5 or dur > 4.0 or overlaps_error(f0, f1, errors):
            continue
        if classify_solo_follower_category(fdesc) is None:
            continue
        overlaps_tog = any(min(f1, t1) - max(f0, t0) > 0.4 for t0, t1, _ in together)
        if overlaps_tog:
            continue
        overlaps_lead = any(
            min(f1, l1) - max(f0, l0) > 0.5 and classify_solo_leader_category(ldesc) is not None
            for l0, l1, ldesc in sep_leader
        )
        if overlaps_lead:
            timeline_events.append((f0, f1, fdesc, "Shine / Styling (Mocap)", True))

    timeline_events.sort(key=lambda e: e[0])

    extracted: List[Dict] = []
    for t0, t1, desc, name, shine_flag in timeline_events:
        dur = t1 - t0
        duration_beats = 8 if dur >= 1.8 else 4
        raw_frames, curls = sample_pair_window(t0, t1, duration_beats)

        min_pelvis_xz = min(
            math.hypot(l["pelvis"][0] - f["pelvis"][0], l["pelvis"][2] - f["pelvis"][2])
            for _, l, f in raw_frames
        )
        if min_pelvis_xz < 0.30:
            continue
        if shine_flag and min_pelvis_xz < 0.45:
            continue

        from_state = classify_boundary_state(raw_frames[0][1], raw_frames[0][2], desc, shine_hint=shine_flag)
        to_state = classify_boundary_state(raw_frames[-1][1], raw_frames[-1][2], shine_hint=shine_flag)
        if shine_flag and from_state == "Shine_B1" and to_state != "Shine_B1":
            to_state = "Shine_B1"

        held_links_seq = compute_held_links_sequence(
            raw_frames, curls, from_state, to_state, is_shine=shine_flag
        )
        norm_frames, end_transform = normalize_clip_frames(raw_frames, held_links_seq)

        extracted.append(
            {
                "t0": t0,
                "t1": t1,
                "name": name,
                "from_state": from_state,
                "to_state": to_state,
                "duration_beats": duration_beats,
                "is_shine": shine_flag or (from_state == "Shine_B1" and to_state == "Shine_B1"),
                "frames": norm_frames,
                "end_transform": end_transform,
                "proficiency": proficiency,
                "prof_rank": prof_rank,
            }
        )

    # Ensure contiguous segments share exact boundary states
    for i in range(len(extracted) - 1):
        if abs(extracted[i]["t1"] - extracted[i + 1]["t0"]) < 0.35:
            if extracted[i]["from_state"] == "Shine_B1" and extracted[i + 1]["from_state"] != "Shine_B1":
                extracted[i]["to_state"] = extracted[i + 1]["from_state"]
            elif extracted[i + 1]["from_state"] == "Shine_B1":
                extracted[i]["to_state"] = "Shine_B1"
            else:
                extracted[i]["to_state"] = extracted[i + 1]["from_state"]

    return extracted


def _flatten_frames(frames: List[Dict]) -> List[float]:
    vec: List[float] = []
    for fr in frames:
        for role in ("lead", "follow"):
            pose = fr[role]
            for j in JOINT_ORDER:
                vec.extend(pose[j])
    return vec


def select_medoid_candidate(candidates: List[Dict]) -> Dict:
    """
    Prefer higher-proficiency takes (Pro/Intermediate over Beginner) and pick
    the actual recorded execution closest to the pool mean trajectory.
    """
    if len(candidates) == 1:
        return candidates[0]

    higher = [c for c in candidates if c["prof_rank"] >= 1]
    pool = higher if len(higher) >= 2 else candidates
    pool = pool[:30]

    vecs = [_flatten_frames(c["frames"]) for c in pool]
    dim = len(vecs[0])
    mean_vec = [sum(v[d] for v in vecs) / len(vecs) for d in range(dim)]

    best_idx = 0
    best_dist = float("inf")
    for idx, v in enumerate(vecs):
        dist = sum((v[d] - mean_vec[d]) ** 2 for d in range(dim))
        if dist < best_dist:
            best_dist = dist
            best_idx = idx
    return pool[best_idx]


def prune_dead_ends_and_unreachable(
    moves: List[Dict], transitions: Dict[str, Dict[str, int]], root_state: str = "Closed_B1"
) -> Tuple[List[Dict], Dict[str, Dict[str, int]]]:
    """
    1) Iteratively removes sink edges whose `toState` has 0 outgoing edges.
    2) If `root_state` exists, keeps only the strongly reachable component
       starting from `root_state` so Endless Dancing never dead-ends.
    """
    kept = list(moves)
    changed = True
    while changed:
        changed = False
        out_states: Set[str] = {m["fromState"] for m in kept}
        filtered = [m for m in kept if m["toState"] in out_states]
        if len(filtered) != len(kept):
            kept = filtered
            changed = True

    all_from = {m["fromState"] for m in kept}
    if root_state in all_from:
        adj: Dict[str, List[str]] = defaultdict(list)
        for m in kept:
            adj[m["fromState"]].append(m["toState"])
        reachable: Set[str] = set()
        q: deque = deque([root_state])
        while q:
            st = q.popleft()
            if st in reachable:
                continue
            reachable.add(st)
            for nxt in adj[st]:
                if nxt not in reachable:
                    q.append(nxt)
        kept = [m for m in kept if m["fromState"] in reachable and m["toState"] in reachable]

    kept_ids = {m["id"] for m in kept}
    clean_trans: Dict[str, Dict[str, int]] = {}
    for prev_id, targets in transitions.items():
        if prev_id not in kept_ids:
            continue
        valid_targets = {nid: cnt for nid, cnt in targets.items() if nid in kept_ids}
        if valid_targets:
            clean_trans[prev_id] = valid_targets

    return kept, clean_trans


def _select_diverse_solo_clips(clips: List[Dict], limit_per_name: int = 2, max_total: int = 10) -> List[Dict]:
    """Selects diverse high-proficiency solo clips without bloating pack JSON."""
    ordered = sorted(clips, key=lambda c: (-c.get("prof_rank", 0), c["id"]))
    by_name: Dict[str, int] = defaultdict(int)
    selected: List[Dict] = []
    for c in ordered:
        key = slugify(c["name"])
        if by_name[key] >= limit_per_name:
            continue
        by_name[key] += 1
        selected.append(
            {
                "id": c["id"],
                "name": c["name"],
                "category": c["category"],
                "durationBeats": c["durationBeats"],
                "frames": c["frames"],
            }
        )
        if len(selected) >= max_total:
            break
    return selected


def build_pack_from_sequences(
    sequence_segments: List[List[Dict]],
    sequence_label: str,
    min_count: int = 3,
    max_moves: Optional[int] = None,
    prune_dead_ends: bool = True,
    solo_clips: Optional[List[Dict]] = None,
) -> Dict:
    """
    Merges segments across all takes using global canonical edge IDs,
    medoid clip selection, support pruning, and dead-end removal.
    """
    candidates_by_key: Dict[Tuple[str, str, str, int], List[Dict]] = defaultdict(list)
    transitions: Dict[str, Dict[str, int]] = defaultdict(lambda: defaultdict(int))

    def make_edge_id(seg: Dict) -> str:
        clean_name = seg["name"].replace(" (Mocap)", "")
        return (
            f"compas3d_{slugify(clean_name)}_{slugify(seg['from_state'])}_"
            f"{slugify(seg['to_state'])}_{seg['duration_beats']}b"
        )

    for extracted in sequence_segments:
        seg_ids: List[str] = []
        for seg in extracted:
            key = (seg["name"], seg["from_state"], seg["to_state"], seg["duration_beats"])
            candidates_by_key[key].append(seg)
            seg_ids.append(make_edge_id(seg))

        for i in range(len(extracted) - 1):
            if abs(extracted[i]["t1"] - extracted[i + 1]["t0"]) < 0.35:
                transitions[seg_ids[i]][seg_ids[i + 1]] += 1

    moves: List[Dict] = []
    for key, cands in candidates_by_key.items():
        if len(cands) < min_count:
            continue
        name, from_state, to_state, duration_beats = key
        rep = select_medoid_candidate(cands)
        move_id = make_edge_id(rep)
        move_entry: Dict = {
            "id": move_id,
            "name": name,
            "style": "salsa_on1",
            "fromState": from_state,
            "toState": to_state,
            "durationBeats": duration_beats,
            "weight": float(len(cands)),
            "sampleCount": len(cands),
            "source": "compas3d",
            "frames": rep["frames"],
            "endTransform": rep["end_transform"],
        }
        if rep.get("is_shine"):
            move_entry["isShine"] = True
        moves.append(move_entry)

    # Sort descending by sampleCount
    moves.sort(key=lambda m: m["sampleCount"], reverse=True)
    if max_moves is not None and len(moves) > max_moves:
        moves = moves[:max_moves]

    clean_trans = {k: dict(v) for k, v in transitions.items()}
    if prune_dead_ends:
        moves, clean_trans = prune_dead_ends_and_unreachable(moves, clean_trans)

    out_pack: Dict = {
        "dataset": "Rosie-Lab/compas3d",
        "sequence": sequence_label,
        "moves": moves,
        "transitions": clean_trans,
    }
    if solo_clips:
        lead_clips = [c for c in solo_clips if c["role"] == "lead"]
        follow_clips = [c for c in solo_clips if c["role"] == "follow"]
        out_pack["soloLibrary"] = {
            "lead": {
                "basic_step": _select_diverse_solo_clips([c for c in lead_clips if c["category"] == "basic_step"], 3, 8),
                "spin_8b": _select_diverse_solo_clips([c for c in lead_clips if c["category"] == "spin_8b"], 3, 8),
                "man_styling": _select_diverse_solo_clips([c for c in lead_clips if c["category"] == "man_styling"], 2, 10),
            },
            "follow": _select_diverse_solo_clips(follow_clips, 2, 12),
        }

    return out_pack


def _fetch_json(url: str) -> List[Dict]:
    with urllib.request.urlopen(url, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def download_hf_sequence(seq_path: str, work_dir: str) -> Tuple[str, str, str]:
    base_name = os.path.basename(seq_path.rstrip("/"))
    base_url = f"{HF_RAW_BASE}/{seq_path}"
    leader = os.path.join(work_dir, f"{base_name}_leader.npz")
    follower = os.path.join(work_dir, f"{base_name}_follower.npz")
    ann = os.path.join(work_dir, f"{base_name}.txt")

    for suffix, dest in [
        (f"{base_name}_leader.npz", leader),
        (f"{base_name}_follower.npz", follower),
        (f"{base_name}.txt", ann),
    ]:
        if not os.path.exists(dest):
            urllib.request.urlretrieve(f"{base_url}/{suffix}", dest)
    return leader, follower, ann


def discover_and_download_pairs(pairs: List[str], cache_dir: str) -> List[Tuple[str, str, str, str]]:
    """
    Crawls requested Pairs on Hugging Face and downloads annotated takes
    (those with .txt, _leader.npz, and _follower.npz) into `cache_dir`.
    """
    os.makedirs(cache_dir, exist_ok=True)
    items: List[Tuple[str, str, str, str]] = []

    for pair in pairs:
        entries = _fetch_json(f"{HF_API_BASE}/{pair}")
        takes = [e["path"] for e in entries if e.get("type") == "directory"]
        for take_path in sorted(takes):
            take_name = os.path.basename(take_path)
            leader = os.path.join(cache_dir, f"{take_name}_leader.npz")
            follower = os.path.join(cache_dir, f"{take_name}_follower.npz")
            ann = os.path.join(cache_dir, f"{take_name}.txt")

            if os.path.exists(leader) and os.path.exists(follower) and os.path.exists(ann):
                items.append((pair, leader, follower, ann))
                continue

            take_files = _fetch_json(f"{HF_API_BASE}/{take_path}")
            names = {os.path.basename(f.get("path", "")) for f in take_files}
            req_l = f"{take_name}_leader.npz"
            req_f = f"{take_name}_follower.npz"
            req_t = f"{take_name}.txt"
            if not (req_l in names and req_f in names and req_t in names):
                continue

            print(f"Downloading {take_path}...", flush=True)
            download_hf_sequence(take_path, cache_dir)
            items.append((pair, leader, follower, ann))

    return items


def discover_cached_takes(cache_dir: str) -> List[Tuple[str, str, str, str]]:
    items: List[Tuple[str, str, str, str]] = []
    if not os.path.isdir(cache_dir):
        return items
    for fname in sorted(os.listdir(cache_dir)):
        if not fname.endswith(".txt"):
            continue
        take_name = fname[:-4]
        pair = take_name.split("_")[0]
        leader = os.path.join(cache_dir, f"{take_name}_leader.npz")
        follower = os.path.join(cache_dir, f"{take_name}_follower.npz")
        ann = os.path.join(cache_dir, fname)
        if os.path.exists(leader) and os.path.exists(follower):
            items.append((pair, leader, follower, ann))
    return items


def main() -> None:
    parser = argparse.ArgumentParser(description="Import CoMPAS3D mocap sequences into DancePack JSON.")
    parser.add_argument("--leader", help="Path to *_leader.npz")
    parser.add_argument("--follower", help="Path to *_follower.npz")
    parser.add_argument("--annotations", help="Path to ELAN *.txt")
    parser.add_argument("--hf-sequence", help="Single HF sequence path, e.g. Pair1/Pair1_song1_take1")
    parser.add_argument("--hf-pairs", nargs="+", help="Batch HF pairs, e.g. Pair1 Pair2 Pair3 Pair4 Pair5")
    parser.add_argument("--offline-cache", action="store_true", help="Build batch pack from --cache-dir only")
    parser.add_argument("--cache-dir", default="/tmp/compas3d_cache", help="Local cache directory for batch mode")
    parser.add_argument("--min-count", type=int, default=10, help="Minimum occurrences to keep an edge (batch mode)")
    parser.add_argument("--max-moves", type=int, default=None, help="Optional cap on kept moves")
    parser.add_argument("--no-prune", action="store_true", help="Disable sink/dead-end state pruning")
    parser.add_argument(
        "--sweep",
        nargs="+",
        type=int,
        default=None,
        help="Dry-run sweep of --min-count values (prints nodes, edges, moves without writing output)",
    )
    parser.add_argument("--out", default="public/compas3dPack.json", help="Output DancePack JSON path")
    args = parser.parse_args()

    if args.hf_pairs or args.offline_cache:
        takes = (
            discover_cached_takes(args.cache_dir)
            if args.offline_cache
            else discover_and_download_pairs(args.hf_pairs, args.cache_dir)
        )
        if not takes:
            raise SystemExit("No annotated takes found.")
        all_segments = []
        solo_clips: List[Dict] = []
        for pair, leader, follower, ann in takes:
            segs = extract_sequence_segments(
                leader, follower, ann, pair_name=pair, solo_clips_out=solo_clips
            )
            all_segments.append(segs)

        if args.sweep:
            print(f"Sweep across {len(takes)} takes (prune_dead_ends={not args.no_prune}):")
            print("min_count | nodes | state_edges | moves | transitions | states")
            for mc in args.sweep:
                p = build_pack_from_sequences(
                    all_segments,
                    sequence_label=f"{len(takes)}_takes_merged",
                    min_count=mc,
                    max_moves=args.max_moves,
                    prune_dead_ends=not args.no_prune,
                    solo_clips=solo_clips,
                )
                ms = p["moves"]
                st = sorted({m["fromState"] for m in ms} | {m["toState"] for m in ms})
                state_edges = {(m["fromState"], m["toState"]) for m in ms}
                tot_tr = sum(sum(v.values()) for v in p["transitions"].values())
                print(
                    f"{mc:9d} | {len(st):5d} | {len(state_edges):11d} | {len(ms):5d} | {tot_tr:11d} | {', '.join(st)}"
                )
            return

        pack = build_pack_from_sequences(
            all_segments,
            sequence_label=f"{len(takes)}_takes_merged",
            min_count=args.min_count,
            max_moves=args.max_moves,
            prune_dead_ends=not args.no_prune,
            solo_clips=solo_clips,
        )
    elif args.hf_sequence:
        with tempfile.TemporaryDirectory() as tmp:
            leader, follower, ann = download_hf_sequence(args.hf_sequence, tmp)
            pair = args.hf_sequence.split("/")[0]
            solo_clips = []
            segs = extract_sequence_segments(
                leader, follower, ann, pair_name=pair, solo_clips_out=solo_clips
            )
            pack = build_pack_from_sequences(
                [segs],
                sequence_label=slugify(os.path.basename(args.hf_sequence)),
                min_count=1,
                prune_dead_ends=not args.no_prune,
                solo_clips=solo_clips,
            )
    elif args.leader and args.follower and args.annotations:
        solo_clips = []
        segs = extract_sequence_segments(
            args.leader, args.follower, args.annotations, pair_name="Pair1", solo_clips_out=solo_clips
        )
        pack = build_pack_from_sequences(
            [segs],
            sequence_label="single_sequence",
            min_count=1,
            prune_dead_ends=not args.no_prune,
            solo_clips=solo_clips,
        )
    else:
        raise SystemExit(
            "Provide --hf-pairs, --offline-cache, --hf-sequence, or all of --leader, --follower, --annotations."
        )

    os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(pack, f)

    states = sorted({m["fromState"] for m in pack["moves"]} | {m["toState"] for m in pack["moves"]})
    total_trans = sum(sum(v.values()) for v in pack["transitions"].values())
    print(
        f"Wrote {len(pack['moves'])} moves across {len(states)} states "
        f"({len(pack['transitions'])} transition rows, {total_trans} transitions) to {args.out}"
    )


if __name__ == "__main__":
    main()
