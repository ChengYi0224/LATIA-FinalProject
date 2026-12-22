"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { LiveCat, type CatCue, type CatHabit } from "@/components/live-cat-engine";

export function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

interface EggCatProps {
  /** 要牠現在做的事，不傳就只會偶爾自己出現。 */
  cue?: CatCue;
  /** 同一個 cue 要再做一次時，把數字加大。 */
  cueKey?: number;
  kind?: CatHabit["kind"];
  /** 第一次自己出現前等幾秒。 */
  first?: CatHabit["first"];
  /** 結果吐到卡片上的那一刻。 */
  onLand?: () => void;
}

const DEFAULT_FIRST = [12, 20] as const;

/**
 * 彩蛋貓，平常在畫面外。放在 relative 容器的第一層，容器裡用 data-cat="home" 標出牠可以站的邊。
 * 純裝飾，不接收點擊，關閉動態效果時不出現。
 */
export function EggCat({
  cue = "idle",
  cueKey = 0,
  kind = "ledge",
  first = DEFAULT_FIRST,
  onLand,
}: EggCatProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const catRef = useRef<LiveCat | null>(null);
  const seen = useRef({ cue, cueKey });
  const onLandRef = useRef(onLand);
  const [firstMin, firstMax] = first;

  useEffect(() => {
    onLandRef.current = onLand;
  }, [onLand]);

  useEffect(() => {
    const { current: stage } = stageRef;
    const { current: canvas } = canvasRef;
    const root = stage?.parentElement;
    if (!stage || !canvas || !root || prefersReducedMotion()) {
      return;
    }
    const cat = new LiveCat(canvas, stage, root, {
      kind,
      first: [firstMin, firstMax],
      onLand: () => onLandRef.current?.(),
    });
    catRef.current = cat;
    if (kind === "none") {
      // 不會自己出現的，放上去就是要牠馬上演
      cat.cue(seen.current.cue);
    }
    return () => {
      cat.destroy();
      catRef.current = null;
    };
  }, [kind, firstMin, firstMax]);

  useLayoutEffect(() => {
    const before = seen.current;
    seen.current = { cue, cueKey };
    if (cue === before.cue && cueKey <= before.cueKey) {
      return;
    }
    catRef.current?.cue(cue);
    if ((cue === "print" || cue === "confused") && prefersReducedMotion()) {
      stageRef.current?.parentElement
        ?.querySelector('[data-cat="preview"]')
        ?.scrollIntoView({ block: "center" });
    }
  }, [cue, cueKey]);

  // 往上多留空間給貓站在上緣，其他方向切掉，畫布才不會把頁面撐高
  return (
    <div
      ref={stageRef}
      aria-hidden="true"
      data-phase={cue}
      className="egg-cat pointer-events-none absolute -top-[200px] bottom-0 left-1/2 z-10 w-dvw -translate-x-1/2 overflow-clip"
    >
      <canvas ref={canvasRef} className="invisible absolute top-0 left-0" />
    </div>
  );
}
