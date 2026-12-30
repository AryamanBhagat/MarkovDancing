import React, { useEffect } from "react";

interface QuickTutorialModalProps {
  open: boolean;
  canStartEndless: boolean;
  onClose: () => void;
  onStartEndless: () => void;
}

const STEPS = [
  {
    num: "1",
    color: "#38bdf8",
    title: "Watch the 8-Beat Markov Chain",
    body: "The two dancers step on Salsa On1 timing (1 2 3 - 5 6 7 -) across 8 handhold states built from 364 motion-capture moves.",
  },
  {
    num: "2",
    color: "#10b981",
    title: "Pick Moves, Improvise, or Replay",
    body: "Choose the next move from the list, tap Random or Endless to let the Markov chain improvise, adjust BPM/Variety, and Replay your sequence.",
  },
  {
    num: "3",
    color: "#facc15",
    title: "Orbit, Inspect Graph, or Open Studio",
    body: "Drag or pinch the 3D stage to move the camera, tap the Markov HUD corner to inspect transitions, or use Move Studio to scrub & trim clips locally.",
  },
];

export const QuickTutorialModal: React.FC<QuickTutorialModalProps> = ({
  open,
  canStartEndless,
  onClose,
  onStartEndless,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Quick Tutorial"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 50,
        background: "rgba(9, 11, 15, 0.72)",
        backdropFilter: "blur(4px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 12,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(440px, 100%)",
          maxHeight: "90dvh",
          overflowY: "auto",
          background: "#161920",
          border: "1px solid #2e3442",
          borderRadius: 12,
          padding: 18,
          color: "#f3f4f6",
          boxShadow: "0 16px 40px rgba(0, 0, 0, 0.55)",
          display: "flex",
          flexDirection: "column",
          gap: 14,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
          <div>
            <div style={{ fontSize: 16, fontWeight: 700, color: "#f9fafb" }}>
              Welcome to MarkovDancing
            </div>
            <div style={{ fontSize: 12, color: "#9ca3af", marginTop: 2 }}>
              Quick 10-second guide to Salsa On1 choreography &amp; improvisation
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close tutorial"
            style={{
              background: "transparent",
              border: "1px solid #2e3442",
              borderRadius: 6,
              color: "#9ca3af",
              cursor: "pointer",
              padding: "2px 8px",
              fontSize: 14,
              lineHeight: 1.2,
            }}
          >
            ×
          </button>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {STEPS.map((step) => (
            <div
              key={step.num}
              style={{
                display: "flex",
                gap: 10,
                padding: 10,
                borderRadius: 8,
                background: "#1e222b",
                border: "1px solid #262b36",
                alignItems: "flex-start",
              }}
            >
              <div
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: 999,
                  background: step.color,
                  color: "#090b0f",
                  fontWeight: 700,
                  fontSize: 12,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                  marginTop: 1,
                }}
              >
                {step.num}
              </div>
              <div>
                <div style={{ fontSize: 13, fontWeight: 600, color: "#f9fafb" }}>{step.title}</div>
                <div style={{ fontSize: 12, color: "#9ca3af", marginTop: 2, lineHeight: 1.4 }}>
                  {step.body}
                </div>
              </div>
            </div>
          ))}
        </div>

        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: "7px 14px",
              borderRadius: 6,
              border: "1px solid #2e3442",
              background: "#262b36",
              color: "#f3f4f6",
              cursor: "pointer",
              fontSize: 13,
            }}
          >
            Explore on My Own
          </button>
          <button
            type="button"
            disabled={!canStartEndless}
            onClick={() => {
              onClose();
              onStartEndless();
            }}
            style={{
              padding: "7px 14px",
              borderRadius: 6,
              border: "none",
              background: canStartEndless ? "#0f766e" : "#1f2937",
              color: "#fff",
              fontWeight: 600,
              cursor: canStartEndless ? "pointer" : "not-allowed",
              fontSize: 13,
            }}
          >
            {canStartEndless ? "Start Endless Demo" : "Loading Moves..."}
          </button>
        </div>
      </div>
    </div>
  );
};
