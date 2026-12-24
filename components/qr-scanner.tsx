"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { EmptyState } from "@/components/empty-state";
import { Modal } from "@/components/modal";
import { parseRoomLink, type RoomLink } from "@/lib/rooms/link";

const SCAN_INTERVAL_MS = 150;
/** 縮小後再辨識，手機才不會卡。 */
const MAX_FRAME_SIZE = 720;
const HINT_MS = 2_000;

function cameraErrorMessage(error: unknown): string {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError") {
    return "沒有相機權限，請到設定開啟";
  }
  if (name === "NotFoundError") {
    return "這台裝置沒有相機";
  }
  return "相機無法使用，請改輸入代碼";
}

function ScannerView({ onScan }: { onScan: (link: RoomLink) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const handleScan = useEffectEvent(onScan);

  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    let stream: MediaStream | null = null;

    const start = async () => {
      try {
        const [{ default: jsQR }, media] = await Promise.all([
          import("jsqr"),
          navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: "environment" } },
          }).then((result) => {
            stream = result;
            // 權限視窗還開著就取消掃描，之後才允許的話要立刻關掉相機
            if (!active) {
              result.getTracks().forEach((track) => track.stop());
            }
            return result;
          }),
        ]);
        const video = videoRef.current;
        if (!active || !video) {
          return;
        }
        video.srcObject = media;
        await video.play();

        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) {
          throw new Error("canvas unavailable");
        }

        let hintUntil = 0;
        const scan = () => {
          if (!active) {
            return;
          }
          const { videoWidth, videoHeight } = video;
          if (videoWidth > 0 && videoHeight > 0) {
            const scale = Math.min(1, MAX_FRAME_SIZE / Math.max(videoWidth, videoHeight));
            canvas.width = Math.round(videoWidth * scale);
            canvas.height = Math.round(videoHeight * scale);
            context.drawImage(video, 0, 0, canvas.width, canvas.height);
            const frame = context.getImageData(0, 0, canvas.width, canvas.height);
            const text = jsQR(frame.data, frame.width, frame.height)?.data;
            if (text) {
              const link = parseRoomLink(text, window.location.host);
              if (link) {
                handleScan(link);
                return;
              }
              hintUntil = Date.now() + HINT_MS;
            }
            setHint(Date.now() < hintUntil ? "這不是房間的 QR code" : null);
          }
          timer = window.setTimeout(scan, SCAN_INTERVAL_MS);
        };
        scan();
      } catch (error) {
        stream?.getTracks().forEach((track) => track.stop());
        if (active) {
          setCameraError(cameraErrorMessage(error));
        }
      }
    };
    void start();

    return () => {
      active = false;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  if (cameraError) {
    return (
      <div role="alert">
        <EmptyState title={cameraError} />
      </div>
    );
  }

  return (
    <>
      <video
        ref={videoRef}
        muted
        playsInline
        aria-label="相機畫面"
        className="aspect-square w-full rounded-[16px] bg-[var(--bg)] object-cover"
      />
      <p role="status" className="min-h-[22px] pt-3 text-center text-[14px]">
        {hint}
      </p>
    </>
  );
}

interface QrScannerProps {
  open: boolean;
  onClose: () => void;
  onScan: (link: RoomLink) => void;
}

/** 用相機掃房間 QR code，畫面只在裝置上辨識。 */
export function QrScanner({ open, onClose, onScan }: QrScannerProps) {
  return (
    <Modal
      open={open}
      title="QR code 掃描"
      onClose={onClose}
      actions={
        <button type="button" onClick={onClose} className="btn-base flex-1">
          取消
        </button>
      }
    >
      <ScannerView onScan={onScan} />
    </Modal>
  );
}
