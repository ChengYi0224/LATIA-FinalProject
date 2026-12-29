"use client";

import { useCallback, useEffect, useEffectEvent, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  isBillStep,
  resolveBillNavigation,
  syncBillStepStackOnPopState,
  type BillNavStep,
} from "@/components/client/bill-form";

interface UseBillStepsOptions {
  /** 目前的步驟，type 是第一步之前的那一頁。 */
  step: BillNavStep;
  getUrl: (step: BillNavStep) => string;
  onPopToType?: () => void;
}

/** 分帳四個步驟的換頁，讓畫面上的上一頁和手機返回鍵退到同一個地方。 */
export function useBillSteps({ step, getUrl, onPopToType }: UseBillStepsOptions) {
  const router = useRouter();
  const stackRef = useRef<BillNavStep[]>([]);

  const syncStack = useEffectEvent(() => {
    const raw = new URLSearchParams(window.location.search).get("step");
    const popped: BillNavStep | null = isBillStep(raw) ? raw : raw === null ? "type" : null;
    stackRef.current = syncBillStepStackOnPopState(stackRef.current, popped);
    if (popped === "type") {
      onPopToType?.();
    }
  });

  useEffect(() => {
    const handlePopState = () => syncStack();
    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
    };
  }, []);

  const navigate = (next: BillNavStep, mode: "forward" | "back") => {
    const nav = resolveBillNavigation(stackRef.current, step, next, mode);
    stackRef.current = nav.nextStack;
    if (nav.method === "push") {
      router.push(getUrl(next), { transitionTypes: ["nav-forward"] });
      return;
    }
    if (nav.method === "back") {
      router.back();
      return;
    }
    router.replace(getUrl(next), { transitionTypes: ["nav-back"] });
  };

  /** 流程結束，回傳這次一共往前走了幾步。 */
  const finish = useCallback(() => {
    const depth = stackRef.current.length;
    stackRef.current = [];
    return depth;
  }, []);

  return { navigate, finish };
}
