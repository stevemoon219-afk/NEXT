/**
 * useGesture — MediaPipe Tasks-Vision hand tracking
 * Returns real-time gesture state: { gesture, pinch, landmarks }
 * gesture: "none" | "pinch" | "spread" | "point" | "fist" | "air_draw"
 */
import { useState, useEffect, useRef, useCallback } from "react";

const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function classify(landmarks) {
  if (!landmarks || landmarks.length === 0) return { gesture: "none", pinch: 0 };
  const lm = landmarks[0];
  if (!lm || lm.length < 21) return { gesture: "none", pinch: 0 };

  const thumb_tip  = lm[4];
  const index_tip  = lm[8];
  const middle_tip = lm[12];
  const pinky_tip  = lm[20];
  const index_pip  = lm[6];
  const middle_pip = lm[10];

  const pinchDist = dist(thumb_tip, index_tip);

  // Pinch: thumb and index close together
  if (pinchDist < 0.06) return { gesture: "pinch", pinch: pinchDist, tip: index_tip };

  // Spread: all fingers extended and far apart
  const span = dist(thumb_tip, pinky_tip);
  if (span > 0.35) return { gesture: "spread", pinch: pinchDist };

  // Point: only index extended
  const indexUp  = index_tip.y  < index_pip.y;
  const middleUp = middle_tip.y < middle_pip.y;
  if (indexUp && !middleUp) return { gesture: "point", pinch: pinchDist, tip: index_tip };

  // Air draw: index + middle up
  if (indexUp && middleUp) return { gesture: "air_draw", pinch: pinchDist, tip: index_tip };

  return { gesture: "fist", pinch: pinchDist };
}

export function useGesture(videoRef, enabled = false) {
  const [gesture, setGesture] = useState({ gesture: "none", pinch: 0 });
  const landmarkerRef = useRef(null);
  const rafRef        = useRef(null);
  const lastTimeRef   = useRef(0);
  const detectRef     = useRef(null);

  const detect = useCallback(async (time) => {
    if (!enabled || !landmarkerRef.current || !videoRef.current) return;
    if (time - lastTimeRef.current < 66) { // ~15fps
      rafRef.current = requestAnimationFrame(t => detectRef.current?.(t));
      return;
    }
    lastTimeRef.current = time;
    try {
      const results = landmarkerRef.current.detectForVideo(videoRef.current, time);
      setGesture(classify(results.landmarks));
    } catch { /* ignore transient frame errors */ }
    rafRef.current = requestAnimationFrame(t => detectRef.current?.(t));
  }, [enabled, videoRef]);

  useEffect(() => { detectRef.current = detect; }, [detect]);

  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    (async () => {
      try {
        // Dynamically import to avoid WASM loading at startup
        const { HandLandmarker, FilesetResolver } = await import("@mediapipe/tasks-vision");
        const fs = await FilesetResolver.forVisionTasks(
          "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm"
        );
        if (cancelled) return;
        landmarkerRef.current = await HandLandmarker.createFromOptions(fs, {
          baseOptions:      { modelAssetPath: MODEL_URL, delegate: "GPU" },
          runningMode:      "VIDEO",
          numHands:         2,
          minHandDetectionConfidence: 0.5,
          minTrackingConfidence:      0.5,
        });
        rafRef.current = requestAnimationFrame(detect);
      } catch (e) {
        console.warn("MediaPipe hand tracking unavailable:", e);
      }
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafRef.current);
      landmarkerRef.current?.close();
      landmarkerRef.current = null;
    };
  }, [enabled, detect]);

  return gesture;
}
