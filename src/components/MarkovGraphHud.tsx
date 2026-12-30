import React, { useEffect, useMemo, useState } from "react";
import { DanceMove, MarkovStateId } from "../types/dance";

interface MarkovGraphHudProps {
  moves: DanceMove[];
  currentState: MarkovStateId;
  activeFromState?: MarkovStateId | null;
  activeToState?: MarkovStateId | null;
  activeMoveName?: string | null;
  queuedFromState?: MarkovStateId | null;
  queuedToState?: MarkovStateId | null;
  compact?: boolean;
}

const SHORT_LABELS: Record<string, string> = {
  Closed_B1: "Closed",
  Open_L2R_B1: "Open L2R",
  Open_2H_B1: "Open 2H",
  Crossed_R2R_B1: "Cross R2R",
  Crossed_2H_B1: "Cross 2H",
  Hammerlock_L_B1: "HL Left",
  Hammerlock_R_B1: "HL Right",
  Hammerlock_B1: "HL",
  Shine_B1: "Shine",
};

function formatStateLabel(state: string): string {
  if (SHORT_LABELS[state]) return SHORT_LABELS[state];
  return state.length > 11 ? `${state.slice(0, 10)}…` : state;
}

function shortMoveLabel(name: string): string {
  const clean = name.replace(/\s*\(Mocap\)\s*$/i, "").trim();
  return clean.length > 18 ? `${clean.slice(0, 17)}…` : clean;
}

interface AggEdge {
  key: string;
  from: string;
  to: string;
  count: number;
  totalWeight: number;
  moveNames: string[];
}

export const MarkovGraphHud: React.FC<MarkovGraphHudProps> = ({
  moves,
  currentState,
  activeFromState,
  activeToState,
  activeMoveName,
  queuedFromState,
  queuedToState,
  compact = false,
}) => {
  const [collapsed, setCollapsed] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth < 820 : compact
  );
  useEffect(() => {
    if (compact) setCollapsed(true);
  }, [compact]);
  const [hoveredEdgeKey, setHoveredEdgeKey] = useState<string | null>(null);
  const [pinnedEdgeKey, setPinnedEdgeKey] = useState<string | null>(null);

  const { states, edges, outCountByState } = useMemo(() => {
    const stateSet = new Set<string>();
    const edgeMap = new Map<string, AggEdge>();
    const outCounts = new Map<string, number>();

    for (const m of moves) {
      stateSet.add(m.fromState);
      stateSet.add(m.toState);
      outCounts.set(m.fromState, (outCounts.get(m.fromState) ?? 0) + 1);

      const key = `${m.fromState}__${m.toState}`;
      const existing = edgeMap.get(key);
      if (existing) {
        existing.count += 1;
        existing.totalWeight += Math.max(0.1, m.weight);
        if (!existing.moveNames.includes(m.name)) {
          existing.moveNames.push(m.name);
        }
      } else {
        edgeMap.set(key, {
          key,
          from: m.fromState,
          to: m.toState,
          count: 1,
          totalWeight: Math.max(0.1, m.weight),
          moveNames: [m.name],
        });
      }
    }

    stateSet.add(currentState);
    if (activeFromState) stateSet.add(activeFromState);
    if (activeToState) stateSet.add(activeToState);

    if (activeFromState && activeToState) {
      const activeKey = `${activeFromState}__${activeToState}`;
      if (!edgeMap.has(activeKey)) {
        edgeMap.set(activeKey, {
          key: activeKey,
          from: activeFromState,
          to: activeToState,
          count: 1,
          totalWeight: 1,
          moveNames: [activeMoveName || "New Move"],
        });
      }
    }

    const priority = [
      "Closed_B1",
      "Open_L2R_B1",
      "Open_2H_B1",
      "Crossed_R2R_B1",
      "Crossed_2H_B1",
      "Hammerlock_L_B1",
      "Hammerlock_R_B1",
      "Shine_B1",
    ];
    const ordered = Array.from(stateSet).sort((a, b) => {
      const ia = priority.indexOf(a);
      const ib = priority.indexOf(b);
      if (ia >= 0 && ib >= 0) return ia - ib;
      if (ia >= 0) return -1;
      if (ib >= 0) return 1;
      return a.localeCompare(b);
    });

    return { states: ordered, edges: Array.from(edgeMap.values()), outCountByState: outCounts };
  }, [moves, currentState, activeFromState, activeToState, activeMoveName]);

  const width = 340;
  const height = 248;
  const cx = width / 2;
  const cy = height / 2;
  const rx = 112;
  const ry = 76;
  const nodeRadius = 21;

  const positions = useMemo(() => {
    const map = new Map<string, { x: number; y: number; angle: number }>();
    const n = Math.max(1, states.length);
    states.forEach((st, i) => {
      const angle = -Math.PI / 2 + (i / n) * Math.PI * 2;
      map.set(st, {
        x: cx + Math.cos(angle) * rx,
        y: cy + Math.sin(angle) * ry,
        angle,
      });
    });
    return map;
  }, [states]);

  const maxWeight = useMemo(() => Math.max(1, ...edges.map((e) => e.totalWeight)), [edges]);

  const inspectedKey = hoveredEdgeKey ?? pinnedEdgeKey;
  const inspectedEdge = useMemo(
    () => (inspectedKey ? edges.find((e) => e.key === inspectedKey) ?? null : null),
    [edges, inspectedKey]
  );

  // Render default edges first, then hovered/queued, then active edge on top
  const sortedEdges = useMemo(() => {
    const rank = (e: AggEdge) => {
      if (e.from === activeFromState && e.to === activeToState) return 3;
      if (e.key === inspectedKey) return 2;
      if (e.from === queuedFromState && e.to === queuedToState) return 1;
      return 0;
    };
    return [...edges].sort((a, b) => rank(a) - rank(b));
  }, [edges, activeFromState, activeToState, queuedFromState, queuedToState, inspectedKey]);

  const currentOutCount = outCountByState.get(currentState) ?? 0;

  return (
    <div
      style={{
        position: "absolute",
        bottom: compact ? 8 : 12,
        left: compact ? 8 : 12,
        zIndex: 10,
        borderRadius: 10,
        background: "rgba(15, 17, 22, 0.88)",
        border: "1px solid #2e3442",
        backdropFilter: "blur(6px)",
        color: "#f3f4f6",
        overflowX: "hidden",
        overflowY: collapsed ? "hidden" : "auto",
        width: collapsed ? "auto" : `min(${width}px, calc(100% - ${compact ? 16 : 24}px))`,
        maxWidth: `calc(100% - ${compact ? 16 : 24}px)`,
        maxHeight: `calc(100% - ${compact ? 16 : 24}px)`,
        boxShadow: "0 6px 24px rgba(0,0,0,0.45)",
      }}
    >
      <div
        onClick={() => setCollapsed((c) => !c)}
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          padding: "6px 10px",
          borderBottom: collapsed ? "none" : "1px solid #262b36",
          fontSize: 11,
          fontWeight: 600,
          cursor: "pointer",
        }}
      >
        <span>
          {collapsed && compact
            ? `Markov (${states.length} · ${moves.length})`
            : `Markov Chain (${states.length} states · ${moves.length} moves)`}
        </span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setCollapsed((c) => !c);
          }}
          style={{
            background: "transparent",
            border: "none",
            color: "#9ca3af",
            cursor: "pointer",
            fontSize: 14,
            lineHeight: 1,
            padding: "2px 4px",
            minHeight: "auto",
          }}
          title={collapsed ? "Show Markov Graph" : "Hide Markov Graph"}
        >
          {collapsed ? "+" : "−"}
        </button>
      </div>

      {!collapsed && (
        <>
          <svg
            viewBox={`0 0 ${width} ${height}`}
            style={{ display: "block", width: "100%", height: "auto" }}
          >
            <defs>
              <marker id="mk-arrow-idle" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
                <path d="M0,0 L6,3 L0,6 Z" fill="#4b5563" />
              </marker>
              <marker id="mk-arrow-hover" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
                <path d="M0,0 L6,3 L0,6 Z" fill="#e5e7eb" />
              </marker>
              <marker id="mk-arrow-active" markerWidth="7" markerHeight="7" refX="5.5" refY="3.5" orient="auto">
                <path d="M0,0 L7,3.5 L0,7 Z" fill="#facc15" />
              </marker>
              <marker id="mk-arrow-queued" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
                <path d="M0,0 L6,3 L0,6 Z" fill="#38bdf8" />
              </marker>
            </defs>

            {sortedEdges.map((edge) => {
              const p1 = positions.get(edge.from);
              const p2 = positions.get(edge.to);
              if (!p1 || !p2) return null;

              const isActive = edge.from === activeFromState && edge.to === activeToState;
              const isQueued = !isActive && edge.from === queuedFromState && edge.to === queuedToState;
              const isInspected = edge.key === inspectedKey;

              const stroke = isActive
                ? "#facc15"
                : isInspected
                  ? "#e5e7eb"
                  : isQueued
                    ? "#38bdf8"
                    : "#4b5563";
              const marker = isActive
                ? "url(#mk-arrow-active)"
                : isInspected
                  ? "url(#mk-arrow-hover)"
                  : isQueued
                    ? "url(#mk-arrow-queued)"
                    : "url(#mk-arrow-idle)";
              const relWeight = Math.sqrt(edge.totalWeight / maxWeight);
              const strokeWidth = isActive ? 2.6 : isInspected ? 2.2 : isQueued ? 2.0 : 0.9 + relWeight * 1.3;
              const opacity = isActive || isQueued || isInspected ? 1 : 0.38 + relWeight * 0.32;

              let pathD: string;
              let labelX: number;
              let labelY: number;

              if (edge.from === edge.to) {
                const a = p1.angle;
                const sx = p1.x + Math.cos(a - 0.36) * (nodeRadius + 1);
                const sy = p1.y + Math.sin(a - 0.36) * (nodeRadius + 1);
                const ex = p1.x + Math.cos(a + 0.36) * (nodeRadius + 4);
                const ey = p1.y + Math.sin(a + 0.36) * (nodeRadius + 4);
                const c1x = p1.x + Math.cos(a - 0.55) * (nodeRadius + 30);
                const c1y = p1.y + Math.sin(a - 0.55) * (nodeRadius + 30);
                const c2x = p1.x + Math.cos(a + 0.55) * (nodeRadius + 30);
                const c2y = p1.y + Math.sin(a + 0.55) * (nodeRadius + 30);
                pathD = `M ${sx.toFixed(1)} ${sy.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${ex.toFixed(1)} ${ey.toFixed(1)}`;
                labelX = 0.125 * sx + 0.375 * c1x + 0.375 * c2x + 0.125 * ex;
                labelY = 0.125 * sy + 0.375 * c1y + 0.375 * c2y + 0.125 * ey;
              } else {
                const dx = p2.x - p1.x;
                const dy = p2.y - p1.y;
                const len = Math.hypot(dx, dy) || 1;
                const ux = dx / len;
                const uy = dy / len;
                const px = -uy;
                const py = ux;
                const curve = 18;
                const sx = p1.x + ux * (nodeRadius + 1) + px * 4;
                const sy = p1.y + uy * (nodeRadius + 1) + py * 4;
                const ex = p2.x - ux * (nodeRadius + 4) + px * 4;
                const ey = p2.y - uy * (nodeRadius + 4) + py * 4;
                const mx = (sx + ex) * 0.5 + px * curve;
                const my = (sy + ey) * 0.5 + py * curve;
                pathD = `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`;
                labelX = 0.25 * sx + 0.5 * mx + 0.25 * ex;
                labelY = 0.25 * sy + 0.5 * my + 0.25 * ey;
              }

              const activeTag = isActive && activeMoveName ? shortMoveLabel(activeMoveName) : null;
              const pillW = activeTag ? Math.max(36, activeTag.length * 5.2 + 10) : 16;

              return (
                <g
                  key={edge.key}
                  style={{ cursor: "pointer" }}
                  onMouseEnter={() => setHoveredEdgeKey(edge.key)}
                  onMouseLeave={() => setHoveredEdgeKey((k) => (k === edge.key ? null : k))}
                  onClick={() => setPinnedEdgeKey((k) => (k === edge.key ? null : edge.key))}
                >
                  {/* Wide invisible hit target for easy hover/click */}
                  <path d={pathD} fill="none" stroke="transparent" strokeWidth={10} />
                  <path
                    d={pathD}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={strokeWidth}
                    strokeDasharray={isQueued ? "4 3" : undefined}
                    opacity={opacity}
                    markerEnd={marker}
                  />
                  {/* Edge move count badge (or active move name pill) */}
                  <g transform={`translate(${labelX.toFixed(1)}, ${labelY.toFixed(1)})`}>
                    <rect
                      x={-pillW / 2}
                      y={-7}
                      width={pillW}
                      height={14}
                      rx={7}
                      fill={isActive ? "#422006" : isInspected ? "#374151" : "#111318"}
                      stroke={isActive ? "#facc15" : isInspected ? "#e5e7eb" : "#374151"}
                      strokeWidth={isActive || isInspected ? 1.2 : 0.8}
                      opacity={isActive || isInspected ? 1 : 0.9}
                    />
                    <text
                      x={0}
                      y={3}
                      textAnchor="middle"
                      fill={isActive ? "#fef08a" : isInspected ? "#ffffff" : "#d1d5db"}
                      fontSize="8"
                      fontWeight={isActive || isInspected ? 700 : 500}
                    >
                      {activeTag ?? edge.count}
                    </text>
                  </g>
                </g>
              );
            })}

            {states.map((st) => {
              const pos = positions.get(st);
              if (!pos) return null;
              const isFrom = st === activeFromState;
              const isTo = st === activeToState;
              const isCurrent = !activeFromState && st === currentState;
              const outCount = outCountByState.get(st) ?? 0;

              let fill = "#1e222b";
              let stroke = "#4b5563";
              let strokeW = 1.4;
              if (isCurrent) {
                fill = "#0c4a6e";
                stroke = "#38bdf8";
                strokeW = 2.4;
              } else if (isTo) {
                fill = "#064e3b";
                stroke = "#10b981";
                strokeW = 2.4;
              } else if (isFrom) {
                fill = "#422006";
                stroke = "#facc15";
                strokeW = 2.4;
              }

              return (
                <g key={st}>
                  <circle cx={pos.x} cy={pos.y} r={nodeRadius} fill={fill} stroke={stroke} strokeWidth={strokeW} />
                  <text
                    x={pos.x}
                    y={pos.y - 1}
                    textAnchor="middle"
                    fill="#f9fafb"
                    fontSize="8"
                    fontWeight={isCurrent || isFrom || isTo ? 700 : 500}
                  >
                    {formatStateLabel(st)}
                  </text>
                  <text
                    x={pos.x}
                    y={pos.y + 9}
                    textAnchor="middle"
                    fill={isCurrent || isFrom || isTo ? "#bae6fd" : "#9ca3af"}
                    fontSize="7"
                  >
                    {outCount} moves
                  </text>
                  <title>{`${st}: ${outCount} outgoing moves`}</title>
                </g>
              );
            })}
          </svg>
          <div
            style={{
              padding: "6px 10px 8px",
              borderTop: "1px solid #262b36",
              fontSize: 10,
              lineHeight: 1.35,
              color: "#d1d5db",
            }}
          >
            {inspectedEdge ? (
              <div>
                <div style={{ fontWeight: 600, color: "#f9fafb" }}>
                  {formatStateLabel(inspectedEdge.from)} → {formatStateLabel(inspectedEdge.to)} ({inspectedEdge.count}{" "}
                  {inspectedEdge.count === 1 ? "move" : "moves"})
                  {pinnedEdgeKey === inspectedEdge.key ? " · pinned" : ""}
                </div>
                <div style={{ color: "#9ca3af", marginTop: 2 }}>
                  {inspectedEdge.moveNames.map(shortMoveLabel).join(", ")}
                </div>
              </div>
            ) : activeMoveName && activeFromState && activeToState ? (
              <div>
                <span style={{ color: "#facc15", fontWeight: 600 }}>{activeMoveName}</span>
                <span style={{ color: "#9ca3af" }}>
                  {" "}
                  ({formatStateLabel(activeFromState)} → {formatStateLabel(activeToState)})
                </span>
              </div>
            ) : (
              <div style={{ color: "#9ca3af" }}>
                At <strong style={{ color: "#f3f4f6" }}>{formatStateLabel(currentState)}</strong> ({currentOutCount}{" "}
                available) · hover or click any edge to see moves
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
