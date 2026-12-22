"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { LiveCat, type CatCue } from "@/components/live-cat-engine";

const BOOT_MS = 420;
const SCAN_MS = 1000;
const CRASH_MS = 2600;
const FETCH_MS = 3200;

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** 讀收據的演出順序。內容其實已經解析完，finish 只是決定什麼時候給使用者看。 */
export function useReceiptCat() {
  const [phase, setPhase] = useState<CatCue>("idle");
  const timers = useRef<number[]>([]);
  const pending = useRef<(() => void) | null>(null);

  const clearTimers = useCallback(() => {
    timers.current.forEach((id) => window.clearTimeout(id));
    timers.current = [];
  }, []);

  useEffect(() => clearTimers, [clearTimers]);

  const after = (ms: number, run: () => void) => {
    timers.current.push(window.setTimeout(run, ms));
  };

  const finish = () => {
    clearTimers();
    const show = pending.current;
    pending.current = null;
    show?.();
  };

  /** 停下演出回去睡，還沒給使用者看的結果直接丟掉。 */
  const rest = () => {
    clearTimers();
    pending.current = null;
    setPhase("idle");
  };

  const fetchPrompt = () => {
    if (pending.current || (phase !== "idle" && phase !== "fetch")) {
      return;
    }
    clearTimers();
    setPhase("fetch");
    after(FETCH_MS, () => setPhase("idle"));
  };

  const read = (outcome: "ok" | "mismatch" | "error", show: () => void) => {
    clearTimers();
    pending.current = () => {
      show();
      if (outcome === "error") {
        setPhase("crash");
        after(CRASH_MS, () => setPhase("idle"));
      } else {
        setPhase(outcome === "mismatch" ? "confused" : "print");
      }
    };
    if (prefersReducedMotion()) {
      finish();
      return;
    }
    setPhase("boot");
    after(BOOT_MS, () => setPhase("scan"));
    after(BOOT_MS + (outcome === "error" ? SCAN_MS / 2 : SCAN_MS), finish);
  };

  return {
    phase,
    busy: phase === "boot" || phase === "scan",
    read,
    skip: finish,
    rest,
    fetchPrompt,
  };
}

interface ReceiptCatProps {
  phase: CatCue;
  /** 牠可以活動的範圍，落腳處用 data-cat 標在裡面。 */
  rootRef: RefObject<HTMLElement | null>;
}

/** 品項頁的彩蛋貓，平常在畫面外。純裝飾，不接收點擊，關閉動態效果時不出現。 */
export function ReceiptCat({ phase, rootRef }: ReceiptCatProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const catRef = useRef<LiveCat | null>(null);
  const seen = useRef(phase);

  useEffect(() => {
    const { current: stage } = stageRef;
    const { current: canvas } = canvasRef;
    const { current: root } = rootRef;
    if (!stage || !canvas || !root || prefersReducedMotion()) {
      return;
    }
    const cat = new LiveCat(canvas, stage, root);
    catRef.current = cat;
    return () => {
      cat.destroy();
      catRef.current = null;
    };
  }, [rootRef]);

  useLayoutEffect(() => {
    if (phase === seen.current) {
      return;
    }
    seen.current = phase;
    catRef.current?.cue(phase);
    if ((phase === "print" || phase === "confused") && prefersReducedMotion()) {
      rootRef.current?.querySelector('[data-cat="preview"]')?.scrollIntoView({ block: "center" });
    }
  }, [phase, rootRef]);

  return (
    <div
      ref={stageRef}
      aria-hidden="true"
      data-phase={phase}
      className="receipt-cat pointer-events-none absolute inset-y-0 left-1/2 z-10 w-dvw -translate-x-1/2 overflow-x-clip"
    >
      <canvas ref={canvasRef} className="invisible absolute top-0 left-0" />
    </div>
  );
}
