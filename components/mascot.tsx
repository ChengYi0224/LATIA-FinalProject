"use client";

import { useId, useState } from "react";

export type MascotPose = "passed" | "failed";

/** 同一條線疊兩次、第二次略為偏移，線條才會像手繪一樣有粗細。 */
function Stroke({ d, w = 2.7 }: { d: string; w?: number }) {
  return (
    <>
      <path d={d} strokeWidth={w} />
      <path d={d} strokeWidth={w * 0.72} transform="translate(0.8 -0.1) rotate(0.45 80 65)" />
    </>
  );
}

const STANDING_SHEET =
  "M48 50Q46 36 50 20Q59 24 66 32Q80 28 94 32Q102 23 111 21Q114 36 111 50Q112 76 117 99L107 94L98 102L88 95L80 103L70 95L61 101L53 94L43 100Q48 74 48 50Z";

function OpenEyes() {
  return (
    <g className="mascot-blink">
      <Stroke d="M60.500 48Q61 42 68 42Q75.500 42.500 75.500 49Q75 55.500 68 55.500Q60 55 60.500 48Z" w={2.1} />
      <Stroke d="M84.500 47.500Q85 41.500 92 41.500Q99 42 99.500 48Q99 54.500 92 54.500Q84 54 84.500 47.500Z" w={2.1} />
      <ellipse cx="68.500" cy="49" rx="2" ry="4" fill="currentColor" stroke="none" />
      <ellipse cx="92" cy="48" rx="2" ry="4" fill="currentColor" stroke="none" />
    </g>
  );
}

function StandingFace() {
  return (
    <>
      <OpenEyes />
      <path d="M77 57Q80 55.500 83 57L80 60.400Z" fill="currentColor" strokeWidth="1" />
      <Stroke d="M59 60L52 58M60 65L53 67M101 59L108 56M101 64L107 65" w={1.5} />
      <Stroke d="M61 75L83 74M93 75L100 74M60 84L74 84M92 83L100 84" w={2} />
    </>
  );
}

function Passed({ maskId }: { maskId: string }) {
  return (
    <>
      <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="160" height="130">
        <rect width="160" height="130" fill="#fff" stroke="none" />
        <path d={STANDING_SHEET} fill="#000" stroke="none" transform="rotate(6 80 60)" />
      </mask>
      <g mask={`url(#${maskId})`}>
        <Stroke d="M58 91Q26 88 26 63Q28 45 42 46Q48 50 45 55Q42 58 39 58Q34 72 58 78" />
        <Stroke d="M62 86L53 104Q50 112 57 113L63 112Q67 111 68 106L76 90" />
        <Stroke d="M89 88L97 105Q99 112 105 111L111 109Q114 106 110 101L103 84" />
      </g>
      <g transform="rotate(6 80 60)">
        <Stroke d={STANDING_SHEET} />
        <StandingFace />
      </g>
      <g className="mascot-dash" opacity="0.45">
        <Stroke d="M6 80L18 79M2 93L16 94" w={2} />
      </g>
    </>
  );
}

function Failed({ peeking }: { peeking: boolean }) {
  return (
    <>
      <g className="mascot-breathe">
        <Stroke d="M80 69Q96 52 117 60Q138 71 140 98L132 103L124 97L115 104L106 98L97 105L88 99L79 106" />
        <Stroke d="M96 77L112 76M120 76L126 77M95 86L107 86M119 86L127 85" w={2} />
      </g>
      <Stroke d="M23 105Q20 93 24 83Q22 70 26 57Q36 61 43 69Q53 66 63 69Q70 60 79 56Q84 69 81 82Q85 94 79 106L70 99L61 106L51 100L42 107L33 100Z" />
      {peeking ? (
        <>
          <Stroke d="M34 83Q35 78 41 78Q47 79 47 84Q46 89 41 89Q34 89 34 83Z" w={2} />
          <ellipse cx="42" cy="84" rx="1.800" ry="3.400" fill="currentColor" stroke="none" />
        </>
      ) : (
        <Stroke d="M35 84Q40 88 46 84" w={2.3} />
      )}
      <Stroke d="M59 84Q65 88 70 83" w={2.3} />
      <path d="M50 89Q53 87.500 56 89L53 92.400Z" fill="currentColor" strokeWidth="1" />
      <Stroke d="M29 88L20 86M30 93L21 95" w={1.5} />
      <Stroke d="M88 107Q110 116 132 108Q137 104 141 108Q144 114 136 118Q110 125 86 116Q81 109 88 107Z" />
    </>
  );
}

interface MascotProps {
  pose: MascotPose;
  className?: string;
}

/**
 * 揭曉結果上披著收據的塗鴉貓。
 * 純裝飾，輕戳會有反應：醒著會跳一下，睡著會睜一隻眼。
 */
export function Mascot({ pose, className = "" }: MascotProps) {
  const maskId = `mascot-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const [poked, setPoked] = useState(false);
  const pokeClass = poked ? (pose === "failed" ? "mascot-doze" : "mascot-hop") : "";

  return (
    <svg
      viewBox="0 0 160 130"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      onClick={() => setPoked(true)}
      className={`mascot block h-auto shrink-0 overflow-visible text-[var(--text)] ${className}`}
    >
      <g
        className={pokeClass}
        onAnimationEnd={(event) => {
          if (event.target === event.currentTarget) {
            setPoked(false);
          }
        }}
      >
        {pose === "passed" ? <Passed maskId={maskId} /> : null}
        {pose === "failed" ? <Failed peeking={poked} /> : null}
      </g>
    </svg>
  );
}
