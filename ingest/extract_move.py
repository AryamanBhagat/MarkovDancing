"""
Move Ingestion Service for MarkovDancing (Screen 3: Learn Moves).

Supports two ingestion pathways:
  1. /api/ingest-dataset: CoMPAS3D / Hugging Face format (*_leader.npz,
     *_follower.npz, ELAN *.txt, optional *.mp4) or HF sequence path.
     Uses pure-Python SMPL-X FK (no OpenCV/MediaPipe required).
  2. /api/ingest-move: Experimental single-clip MP4 video extractor using
     OpenCV + MediaPipe Pose with geometric state guessing.

Run locally:
    uvicorn ingest.extract_move:app --reload --port 8000
"""

from __future__ import annotations

import os
import tempfile
import uuid
from typing import Dict, List, Literal, Optional, Tuple

from fastapi import FastAPI, File, Form, HTTPException, UploadFile

from ingest.import_compas3d import (
    classify_boundary_state,
    download_hf_sequence,
    extract_sequence_segments,
    normalize_clip_frames,
    slugify,
)

app = FastAPI(title="MarkovDancing Ingest API")

try:
    import cv2  # type: ignore
    import mediapipe as mp  # type: ignore

    HAS_CV_MP = True
except ImportError:
    cv2 = None
    mp = None
    HAS_CV_MP = False


def _mediapipe_landmarks_to_pose(
    world_landmarks, x_shift: float, z_shift: float = 0.0
) -> Dict[str, List[float]]:
    lm = world_landmarks.landmark

    def pt(idx: int) -> List[float]:
        return [lm[idx].x + x_shift, -lm[idx].y, -lm[idx].z + z_shift]

    def mid(i: int, j: int) -> List[float]:
        a, b = pt(i), pt(j)
        return [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5]

    return {
        "pelvis": mid(23, 24),
        "chest": mid(11, 12),
        "head": pt(0),
        "lShoulder": pt(11),
        "lElbow": pt(13),
        "lWrist": pt(15),
        "rShoulder": pt(12),
        "rElbow": pt(14),
        "rWrist": pt(16),
        "lHip": pt(23),
        "lKnee": pt(25),
        "lAnkle": pt(27),
        "rHip": pt(24),
        "rKnee": pt(26),
        "rAnkle": pt(28),
    }


def extract_frames_from_video(
    video_path: str,
    bpm: float,
    duration_beats: int,
    start_sec: float = 0.0,
) -> Tuple[List[Dict], Dict, str, str]:
    if not HAS_CV_MP:
        raise RuntimeError(
            "OpenCV and MediaPipe are not installed yet (future MP4 capability). "
            "Run: pip install -r ingest/requirements.txt, or use Hugging Face dataset (.npz + .txt) upload."
        )

    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        raise RuntimeError("Could not open uploaded video file.")

    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    clip_sec = duration_beats * (60.0 / bpm)
    samples = duration_beats * 4

    mp_pose = mp.solutions.pose
    raw_frames: List[Tuple[float, Dict[str, List[float]], Dict[str, List[float]]]] = []
    prev_lead: Optional[Dict[str, List[float]]] = None
    prev_follow: Optional[Dict[str, List[float]]] = None

    with mp_pose.Pose(static_image_mode=False, model_complexity=1) as pose_left, mp_pose.Pose(
        static_image_mode=False, model_complexity=1
    ) as pose_right:
        for s in range(samples + 1):
            t_sec = start_sec + (s / samples) * clip_sec
            frame_idx = min(max(0, int(round(t_sec * fps))), max(0, total_frames - 1))
            cap.set(cv2.CAP_PROP_POS_FRAMES, frame_idx)
            ok, frame = cap.read()
            if not ok or frame is None:
                continue

            _h, w, _c = frame.shape
            mid_x = w // 2
            rgb_left = cv2.cvtColor(frame[:, : int(mid_x * 1.1)], cv2.COLOR_BGR2RGB)
            rgb_right = cv2.cvtColor(frame[:, int(mid_x * 0.9) :], cv2.COLOR_BGR2RGB)

            res_l = pose_left.process(rgb_left)
            res_r = pose_right.process(rgb_right)

            lead_pose = (
                _mediapipe_landmarks_to_pose(res_l.pose_world_landmarks, x_shift=0.0, z_shift=-0.38)
                if res_l.pose_world_landmarks
                else prev_lead
            )
            follow_pose = (
                _mediapipe_landmarks_to_pose(res_r.pose_world_landmarks, x_shift=0.0, z_shift=0.38)
                if res_r.pose_world_landmarks
                else prev_follow
            )

            if lead_pose and follow_pose:
                prev_lead, prev_follow = lead_pose, follow_pose
                beat_off = (s / samples) * duration_beats
                raw_frames.append((beat_off, lead_pose, follow_pose))

    cap.release()
    if len(raw_frames) < 2:
        raise RuntimeError(
            "Could not detect two dancers across the clip. Ensure both dancers are visible in left/right halves."
        )

    norm_frames, end_transform = normalize_clip_frames(raw_frames)
    detected_from = classify_boundary_state(raw_frames[0][1], raw_frames[0][2])
    detected_to = classify_boundary_state(raw_frames[-1][1], raw_frames[-1][2])
    return norm_frames, end_transform, detected_from, detected_to


@app.post("/api/ingest-dataset")
async def ingest_dataset(
    leader_npz: Optional[UploadFile] = File(None),
    follower_npz: Optional[UploadFile] = File(None),
    annotations_txt: Optional[UploadFile] = File(None),
    video_mp4: Optional[UploadFile] = File(None),
    hf_sequence: str = Form(""),
    max_candidates: int = Form(12),
):
    """
    Transcribes Hugging Face / CoMPAS3D dataset files (.npz + ELAN .txt + optional .mp4)
    or a Hugging Face sequence path into candidate DanceMove objects for Screen 3 review.
    """
    _ = video_mp4  # Accepted in upload form for future audio/video preview correlation
    with tempfile.TemporaryDirectory() as tmp:
        if leader_npz and follower_npz and annotations_txt:
            l_path = os.path.join(tmp, "leader.npz")
            f_path = os.path.join(tmp, "follower.npz")
            t_path = os.path.join(tmp, "annotations.txt")
            with open(l_path, "wb") as lf:
                lf.write(await leader_npz.read())
            with open(f_path, "wb") as ff:
                ff.write(await follower_npz.read())
            with open(t_path, "wb") as tf:
                tf.write(await annotations_txt.read())
            pair_name = "Pair1"
        elif hf_sequence.strip():
            seq = hf_sequence.strip()
            try:
                l_path, f_path, t_path = download_hf_sequence(seq, tmp)
            except Exception as exc:
                raise HTTPException(status_code=400, detail=f"Could not fetch HF sequence '{seq}': {exc}") from exc
            pair_name = seq.split("/")[0]
        else:
            raise HTTPException(
                status_code=400,
                detail="Provide leader .npz, follower .npz, and ELAN .txt files (or a Hugging Face sequence path).",
            )

        segs = extract_sequence_segments(l_path, f_path, t_path, pair_name=pair_name)
        candidates = []
        for idx, seg in enumerate(segs[: max(1, min(30, max_candidates))]):
            candidates.append(
                {
                    "id": f"uploaded_{slugify(seg['name'])}_{uuid.uuid4().hex[:6]}",
                    "name": seg["name"],
                    "style": "salsa_on1",
                    "fromState": seg["from_state"],
                    "toState": seg["to_state"],
                    "durationBeats": seg["duration_beats"],
                    "weight": 1.0,
                    "sampleCount": 1,
                    "source": "uploaded",
                    "frames": seg["frames"],
                    "endTransform": seg["end_transform"],
                    "segmentIndex": idx + 1,
                }
            )

    if not candidates:
        raise HTTPException(status_code=422, detail="No clean dance segments found in dataset files.")

    return {"candidates": candidates, "totalSegments": len(segs)}


@app.post("/api/ingest-move")
async def ingest_move(
    file: UploadFile = File(...),
    name: str = Form(""),
    from_state: str = Form("auto"),
    to_state: str = Form("auto"),
    duration_beats: Literal[4, 8] = Form(8),
    bpm: float = Form(160.0),
    start_sec: float = Form(0.0),
):
    suffix = os.path.splitext(file.filename or "clip.mp4")[1] or ".mp4"
    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
        tmp.write(await file.read())
        tmp_path = tmp.name

    try:
        frames, end_transform, detected_from, detected_to = extract_frames_from_video(
            video_path=tmp_path,
            bpm=bpm,
            duration_beats=duration_beats,
            start_sec=start_sec,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)

    final_from = detected_from if from_state == "auto" else from_state
    final_to = detected_to if to_state == "auto" else to_state
    guessed_name = name.strip() or f"Transcribed {final_from} → {final_to}"

    return {
        "id": f"uploaded_{uuid.uuid4().hex[:8]}",
        "name": guessed_name,
        "style": "salsa_on1",
        "fromState": final_from,
        "toState": final_to,
        "durationBeats": duration_beats,
        "weight": 1.0,
        "sampleCount": 1,
        "source": "uploaded",
        "frames": frames,
        "endTransform": end_transform,
    }
