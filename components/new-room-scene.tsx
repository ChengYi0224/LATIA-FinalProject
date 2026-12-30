"use client";

import { useEffect, useLayoutEffect, useRef, type MouseEvent } from "react";
import { prefersReducedMotion } from "@/components/egg-cat";
import { PaperScene, type RoomKind } from "@/components/paper-scene/scene";

interface NewRoomSceneProps {
  onPick: (kind: RoomKind) => void;
}

/**
 * 建立房間頁的收據、車票和紙團。點是選，拖著可以玩，貓會跟著反應。
 * 按鈕和字是一般的元素，紙畫在後面的畫布上，鍵盤和螢幕閱讀器都能用。
 */
export function NewRoomScene({ onPick }: NewRoomSceneProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<PaperScene | null>(null);
  const onPickRef = useRef(onPick);

  useEffect(() => {
    onPickRef.current = onPick;
  }, [onPick]);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) {
      return;
    }
    const part = <T extends HTMLElement>(name: string) => stage.querySelector<T>(`[data-paper="${name}"]`)!;
    const build = (enter: boolean) => {
      const leaving = sceneRef.current?.leaving;
      sceneRef.current?.destroy();
      sceneRef.current = null;
      try {
        sceneRef.current = new PaperScene(
          {
            stage,
            cat: part("cat"),
            bill: { button: part("bill"), label: part("bill-label"), canvas: part("bill-paper"), shade: part("bill-shade") },
            trip: {
              button: part("trip"),
              label: part("trip-label"),
              canvas: part("trip-paper"),
              back: part("trip-back"),
              shade: part("trip-shade"),
            },
            signal: {
              button: part("signal"),
              label: part("signal-label"),
              canvas: part("signal-paper"),
              shade: part("signal-shade"),
            },
          },
          { reduced: prefersReducedMotion(), onPick: (kind) => onPickRef.current(kind) },
          enter,
          leaving,
        );
      } catch {
        // 瀏覽器畫不出紙，換成一般的按鈕，一樣選得到
        stage.dataset.plain = "";
        for (const name of ["bill-label", "trip-label", "signal-label"]) {
          part(name).removeAttribute("style");
        }
      }
    };
    build(true);
    // 轉向或改視窗大小時，紙的大小跟著重算，不再演一次進場
    let size = `${stage.clientWidth}x${stage.clientHeight}`;
    const observer = new ResizeObserver(() => {
      const next = `${stage.clientWidth}x${stage.clientHeight}`;
      if (next !== size && sceneRef.current) {
        size = next;
        build(false);
      }
    });
    observer.observe(stage);
    return () => {
      observer.disconnect();
      sceneRef.current?.destroy();
      sceneRef.current = null;
    };
  }, []);

  // 手指和滑鼠由場景分辨是點還是拖，這裡只接鍵盤和螢幕閱讀器。沒有場景時全部由這裡接
  const pickByKey = (event: MouseEvent, kind: RoomKind) => {
    if (!sceneRef.current) {
      onPick(kind);
    } else if (event.detail === 0) {
      sceneRef.current.pick(kind);
    }
  };

  return (
    <div className="paper-scene">
      <div ref={stageRef} className="paper-stage">
        <div aria-hidden="true">
          <div data-paper="bill-shade" className="paper-shade" />
          <div data-paper="trip-shade" className="paper-shade paper-shade--trip" />
          <div data-paper="signal-shade" className="paper-shade paper-shade--signal" />
          <canvas data-paper="bill-paper" className="z-20" />
          <canvas data-paper="trip-back" className="z-[14]" />
          <canvas data-paper="trip-paper" className="z-[16]" />
          <canvas data-paper="signal-paper" className="z-[15]" />
          <div className="egg-cat">
            <canvas data-paper="cat" className="invisible" />
          </div>
        </div>
        <button type="button" data-paper="bill" className="paper-button paper-button--bill" onClick={(event) => pickByKey(event, "bill")}>
          <span data-paper="bill-label" className="paper-label">
            分帳
          </span>
        </button>
        <button type="button" data-paper="trip" className="paper-button paper-button--trip" onClick={(event) => pickByKey(event, "trip")}>
          <span data-paper="trip-label" className="paper-label">
            旅行
          </span>
        </button>
        <div className="paper-vote">
          {/* 紙團和「匿名投票」是同一個選項，螢幕閱讀器只念一次 */}
          <button
            type="button"
            data-paper="signal"
            tabIndex={-1}
            aria-hidden="true"
            className="paper-button paper-button--signal"
            onClick={(event) => pickByKey(event, "signal")}
          />
          <button
            type="button"
            data-paper="signal-label"
            className="paper-label paper-label--signal"
            onClick={(event) => pickByKey(event, "signal")}
          >
            匿名投票
          </button>
        </div>
      </div>
    </div>
  );
}
