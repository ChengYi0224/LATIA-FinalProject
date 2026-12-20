"use client";

import { useMemo } from "react";
import { generateQrMatrix, qrMatrixToSvgPath } from "@/components/client/qr";

interface QrCodeProps {
  value: string;
  ariaLabel?: string;
  size?: number;
}

export function QrCode({ value, ariaLabel = "QR code", size = 200 }: QrCodeProps) {
  const { viewBoxSize, path } = useMemo(() => {
    const quietZone = 4;
    const matrix = generateQrMatrix(value);
    return {
      viewBoxSize: matrix.size + quietZone * 2,
      path: qrMatrixToSvgPath(matrix, quietZone),
    };
  }, [value]);

  return (
    <div className="glow-frame inline-flex rounded-[18px] bg-[#f5f5f7] p-3 shadow-[0_18px_48px_rgba(0,0,0,0.45)]">
      <svg
        role="img"
        aria-label={ariaLabel}
        width={size}
        height={size}
        viewBox={`0 0 ${viewBoxSize} ${viewBoxSize}`}
        shapeRendering="crispEdges"
        className="block h-[200px] w-[200px] max-w-full"
      >
        <rect width={viewBoxSize} height={viewBoxSize} fill="#f5f5f7" />
        <path d={path} fill="#111113" />
      </svg>
    </div>
  );
}
