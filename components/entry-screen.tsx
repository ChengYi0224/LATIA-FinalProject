"use client";

import { useCallback, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { markInternalNav } from "@/components/back-button";
import { fetchRoom } from "@/components/client/api";
import {
  clearRecentRooms,
  pushRecentRoom,
  readRecentRooms,
} from "@/components/client/storage";
import { EggCat } from "@/components/egg-cat";
import { ScanIcon } from "@/components/icons";
import { QrScanner } from "@/components/qr-scanner";
import { isValidRoomCode, normalizeRoomCode, ROOM_CODE_LENGTH } from "@/lib/rooms/code";
import { managePath, type RoomLink } from "@/lib/rooms/link";

export function EntryScreen() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [focused, setFocused] = useState(false);
  const [recentRooms, setRecentRooms] = useState<string[]>([]);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shaking, setShaking] = useState(false);
  /** 每打錯一次加一，貓才會再搖一次頭。 */
  const [shakeKey, setShakeKey] = useState(0);
  const [checking, setChecking] = useState(false);
  const checkingRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const triggerError = useCallback((message: string) => {
    setError(message);
    setShaking(true);
    setShakeKey((prev) => prev + 1);
    // 選起來，直接打就能重打
    if (document.activeElement === inputRef.current) {
      inputRef.current?.select();
    }
  }, []);

  const enterRoom = useCallback(
    async (rawCode: string) => {
      const normalized = normalizeRoomCode(rawCode);
      if (!normalized || checkingRef.current) {
        return;
      }
      if (!isValidRoomCode(normalized)) {
        triggerError("找不到這個房間");
        return;
      }

      checkingRef.current = true;
      setChecking(true);
      setError(null);

      const res = await fetchRoom(normalized);
      checkingRef.current = false;
      setChecking(false);

      if (!res.ok) {
        triggerError(res.status === 404 ? "找不到這個房間" : res.message);
        return;
      }

      pushRecentRoom(res.data.room.code);
      setCode("");
      setFocused(false);
      setError(null);
      markInternalNav();
      router.push(`/r/${res.data.room.code}`, {
        transitionTypes: ["nav-forward"],
      });
    },
    [router, triggerError],
  );

  const openLink = (link: RoomLink) => {
    if (link.ownerKey) {
      setFocused(false);
      setError(null);
      markInternalNav();
      router.push(managePath(link.code, link.ownerKey), {
        transitionTypes: ["nav-forward"],
      });
      return;
    }
    setCode(link.code);
    void enterRoom(link.code);
  };

  const handleChange = (value: string) => {
    // 查詢中不收字，但不停用輸入框，停用會失去游標
    if (checkingRef.current) {
      return;
    }
    const normalized = normalizeRoomCode(value).slice(0, ROOM_CODE_LENGTH);
    setCode(normalized);
    if (error) {
      setError(null);
    }
    if (normalized.length === ROOM_CODE_LENGTH) {
      void enterRoom(normalized);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void enterRoom(code);
  };

  const handleClearRecent = () => {
    clearRecentRooms();
    setRecentRooms([]);
    inputRef.current?.focus();
  };

  const showRecent = focused && code.length === 0 && recentRooms.length > 0;

  return (
    <div className="flex flex-1 flex-col justify-between">
      <div className="flex flex-1 flex-col items-center justify-center pb-8">
        <form
          onSubmit={handleSubmit}
          noValidate
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              setFocused(false);
            }
          }}
          className="relative w-full stagger-item"
          style={{ ["--i" as string]: 0 }}
        >
          <EggCat cue="nope" cueKey={shakeKey} />
          <div data-cat="home">
            <div
              className={`glow-frame glow-frame--code ${error ? "glow-frame--bad" : ""} ${
                shaking ? "is-shaking" : ""
              }`}
              onAnimationEnd={(event) => {
                if (event.animationName === "shake") {
                  setShaking(false);
                }
              }}
            >
              <input
                ref={inputRef}
                type="text"
                value={code}
                onChange={(event) => handleChange(event.target.value)}
                onFocus={() => {
                  setRecentRooms(readRecentRooms());
                  setFocused(true);
                }}
                placeholder="代碼"
                aria-label="房間代碼"
                aria-invalid={error ? true : undefined}
                autoComplete="off"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                inputMode="text"
                maxLength={12}
                aria-busy={checking}
                className="relative z-[1] h-16 w-full rounded-[18px] border border-[var(--line)] bg-[var(--surface)] px-14 text-center text-[26px] font-semibold tracking-[0.28em] text-[var(--text)] outline-none placeholder:font-medium placeholder:tracking-[0.14em] placeholder:text-[var(--faint)] focus:border-[var(--accent)] focus:bg-[var(--surface-raised)] aria-busy:opacity-60"
              />
              <button
                type="button"
                disabled={checking}
                onClick={() => {
                  setFocused(false);
                  setError(null);
                  setScanning(true);
                }}
                aria-label="掃描 QR code"
                className="absolute top-2 right-2 z-[2] flex h-12 w-12 items-center justify-center rounded-[12px] transition-colors hover:bg-[var(--control)] disabled:opacity-40"
              >
                <ScanIcon className="text-[var(--faint)]" />
              </button>
            </div>
          </div>

          <div
            className={`min-h-[28px] pt-3 text-center text-[14px] transition-opacity duration-150 ${
              error || checking ? "opacity-100" : "opacity-0"
            }`}
            role={error ? "alert" : "status"}
          >
            {error ? (
              <span className="text-[var(--bad)]">{error}</span>
            ) : checking ? (
              <span className="text-[var(--faint)]">查詢中</span>
            ) : null}
          </div>

          {showRecent ? (
            <div className="popover-panel absolute top-[74px] right-0 left-0 z-10 overflow-hidden rounded-[16px] border border-[var(--line-bright)] bg-[var(--surface)] shadow-[0_18px_44px_rgba(0,0,0,0.48)]">
              <div className="divide-y divide-[var(--line)]">
                {recentRooms.map((item) => (
                  <button
                    key={item}
                    type="button"
                    onMouseDown={(event) => {
                      event.preventDefault();
                    }}
                    onClick={() => {
                      setCode(item);
                      void enterRoom(item);
                    }}
                    className="flex h-12 w-full items-center justify-between px-4 text-[16px] font-medium tracking-[0.2em] text-[var(--text)] transition-colors hover:bg-[var(--surface-raised)]"
                  >
                    <span>{item}</span>
                  </button>
                ))}
              </div>
              <div className="border-t border-[var(--line)] px-4 py-2 text-right">
                <button
                  type="button"
                  onMouseDown={(event) => {
                    event.preventDefault();
                  }}
                  onClick={handleClearRecent}
                  className="text-[13px] text-[var(--faint)] transition-colors hover:text-[var(--text)]"
                >
                  清除
                </button>
              </div>
            </div>
          ) : null}
        </form>
      </div>

      <QrScanner
        open={scanning}
        onClose={() => setScanning(false)}
        onScan={(link) => {
          setScanning(false);
          openLink(link);
        }}
      />

      <footer
        className="stagger-item pb-2 text-center"
        style={{ ["--i" as string]: 2 }}
      >
        <Link
          href="/new"
          transitionTypes={["nav-forward"]}
          onClick={markInternalNav}
          className="inline-flex h-10 items-center px-4 text-[14px] text-[var(--muted)] transition-colors hover:text-[var(--text)]"
        >
          建立房間
        </Link>
      </footer>
    </div>
  );
}
