"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** 視窗那一筆瀏覽器紀錄上的記號。 */
const MARK = "modalOpen";

function hasMark(): boolean {
  return Boolean(window.history.state?.[MARK]);
}

function pushMark(): void {
  window.history.pushState({ ...window.history.state, [MARK]: true }, "");
}

/**
 * 打開視窗時多留一筆瀏覽器紀錄，手機返回鍵才會關視窗，而不是離開這一頁。
 * 一個頁面只用一份，content 是打開的那個視窗要顯示什麼。
 */
export function useModalHistory<T>() {
  const [content, setContent] = useState<T | null>(null);
  /** 正在儲存。這時候關掉視窗，存失敗就沒有地方說。 */
  const busyRef = useRef(false);
  const checkedRef = useRef(false);

  const open = useCallback((next: T) => {
    pushMark();
    setContent(next);
  }, []);

  const close = useCallback(() => {
    if (hasMark()) {
      window.history.back();
    }
    setContent(null);
  }, []);

  const setBusy = useCallback((busy: boolean) => {
    busyRef.current = busy;
  }, []);

  useEffect(() => {
    // 視窗開著時重新整理，視窗沒了，多的那一筆紀錄還在，先退掉
    if (!checkedRef.current && hasMark()) {
      window.history.back();
    }
    checkedRef.current = true;

    const handlePopState = () => {
      if (busyRef.current) {
        pushMark();
        return;
      }
      setContent(null);
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  return { content, open, close, setBusy };
}
