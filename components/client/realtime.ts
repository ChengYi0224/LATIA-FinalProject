"use client";

import { useEffect, useRef } from "react";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isValidRoomCode, normalizeRoomCode } from "@/lib/rooms/code";

const DEFAULT_CONNECTED_POLL_MS = 15_000;
const FALLBACK_POLL_MS = 3_000;

let realtimeClient: SupabaseClient | null = null;

function getRealtimeClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    return null;
  }
  if (!realtimeClient) {
    realtimeClient = createClient(url, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  return realtimeClient;
}

interface UseRoomRevealSyncOptions {
  code: string;
  enabled: boolean;
  connectedPollMs?: number;
  onRefresh: () => void | Promise<void>;
}

/**
 * 監聽房間揭曉的 Realtime 廣播事件；收到事件後只呼叫 onRefresh 重新查詢 API。
 * Realtime 未設定或斷線時自動切換為每 3 秒輪詢，連線正常時依 connectedPollMs 定期同步。
 */
export function useRoomRevealSync({
  code,
  enabled,
  connectedPollMs = DEFAULT_CONNECTED_POLL_MS,
  onRefresh,
}: UseRoomRevealSyncOptions): void {
  const refreshRef = useRef(onRefresh);

  useEffect(() => {
    refreshRef.current = onRefresh;
  }, [onRefresh]);

  useEffect(() => {
    const normalized = normalizeRoomCode(code);
    if (!enabled || !isValidRoomCode(normalized)) {
      return;
    }

    let disposed = false;
    let pollTimer: number | null = null;
    let isSubscribed = false;

    const triggerRefresh = () => {
      if (!disposed) {
        void refreshRef.current();
      }
    };

    const schedulePoll = (intervalMs: number) => {
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
      }
      pollTimer = window.setInterval(triggerRefresh, intervalMs);
    };

    schedulePoll(FALLBACK_POLL_MS);

    const supabase = getRealtimeClient();
    const channel = supabase
      ? supabase
          .channel(`room:${normalized}`)
          .on("broadcast", { event: "revealed" }, () => {
            // 不信任廣播內容，只把它當成重新詢問 API 的提示
            triggerRefresh();
          })
          .subscribe((status) => {
            if (disposed) {
              return;
            }
            if (status === "SUBSCRIBED") {
              isSubscribed = true;
              schedulePoll(connectedPollMs);
            } else if (
              status === "CHANNEL_ERROR" ||
              status === "TIMED_OUT" ||
              status === "CLOSED"
            ) {
              isSubscribed = false;
              schedulePoll(FALLBACK_POLL_MS);
            }
          })
      : null;

    const handleOnline = () => {
      triggerRefresh();
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        triggerRefresh();
        if (!isSubscribed) {
          schedulePoll(FALLBACK_POLL_MS);
        }
      }
    };

    window.addEventListener("online", handleOnline);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      disposed = true;
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
      }
      window.removeEventListener("online", handleOnline);
      document.removeEventListener("visibilitychange", handleVisibility);
      if (supabase && channel) {
        void supabase.removeChannel(channel);
      }
    };
  }, [code, connectedPollMs, enabled]);
}
