import { mix, smooth } from "@/components/live-cat-engine";

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}
export interface PaperElements {
  canvas: HTMLCanvasElement;
  shade: HTMLElement;
  label: HTMLElement;
}
type Fill = CanvasGradient | CanvasPattern;

/** 紙的畫布最多畫到兩倍，再細在手機上看不出來，只會變慢。 */
export const DPR = typeof window === "undefined" ? 1 : Math.min(2, window.devicePixelRatio || 1);
export const TAU = Math.PI * 2;
/** 光從左上往右下掃的方向。 */
export const LIGHT_X = Math.cos(0.56);
export const LIGHT_Y = Math.sin(0.56);

/** 鐘形，離中心 width 就降到四成以下。 */
export const bump = (distance: number, width: number) => Math.exp(-(distance * distance) / (width * width));
/** 光的強弱：一道亮的，外圍一圈淡的，後面跟一道細的。 */
export const glow = (q: number) => bump(q, 24) * 0.62 + bump(q - 8, 82) * 0.34 + bump(q + 62, 8) * 0.24;

/** 固定種子的亂數，每次打開紙紋和紙團都長得一樣。 */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function layer(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width);
  canvas.height = Math.ceil(height);
  return [canvas, canvas.getContext("2d")!];
}

export function setupCanvas(canvas: HTMLCanvasElement, width: number, height: number): CanvasRenderingContext2D {
  canvas.width = Math.ceil(width * DPR);
  canvas.height = Math.ceil(height * DPR);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  return canvas.getContext("2d")!;
}

export function clear(ctx: CanvasRenderingContext2D) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
}

export function gradient(
  ctx: CanvasRenderingContext2D,
  line: readonly [x0: number, y0: number, x1: number, y1: number],
  stops: readonly (readonly [at: number, color: string])[],
): CanvasGradient {
  const made = ctx.createLinearGradient(...line);
  for (const [at, color] of stops) {
    made.addColorStop(at, color);
  }
  return made;
}

/** 畫一張紙：先畫厚度，再把底色、明暗、紙紋和反光疊在紙的形狀裡，最後描邊。 */
export function drawSheet(
  ctx: CanvasRenderingContext2D,
  sheet: {
    outline: () => void;
    /** 厚度往右下露出多少，什麼顏色。 */
    thick: readonly [x: number, y: number, color: string];
    area: readonly [x: number, y: number, width: number, height: number];
    fills: readonly Fill[];
    sheen: () => void;
    edges: readonly Fill[];
  },
) {
  const [x, y, color] = sheet.thick;
  ctx.save();
  ctx.translate(x, y);
  sheet.outline();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();

  sheet.outline();
  ctx.save();
  ctx.clip();
  for (const fill of sheet.fills) {
    ctx.fillStyle = fill;
    ctx.fillRect(...sheet.area);
  }
  sheet.sheen();
  ctx.restore();

  sheet.outline();
  ctx.lineWidth = 1.1;
  for (const edge of sheet.edges) {
    ctx.strokeStyle = edge;
    ctx.stroke();
  }
}

const TILE = 180;

/** 紙纖維。glint 是只有光照到才亮起來的那些。 */
function makeFibre(glint: boolean): HTMLCanvasElement {
  const px = TILE * 2;
  const [canvas, ctx] = layer(px, px);
  const random = seeded(glint ? 77 : 41);
  if (!glint) {
    const image = ctx.createImageData(px, px);
    const n = px / 2;
    const coarse = Array.from({ length: n * n }, random);
    const at = (x: number, y: number) => coarse[(y % n) * n + (x % n)]!;
    for (let y = 0; y < px; y += 1) {
      for (let x = 0; x < px; x += 1) {
        const [ix, iy] = [x >> 1, y >> 1];
        const [fx, fy] = [smooth(x / 2 - ix), smooth(y / 2 - iy)];
        const low = mix(mix(at(ix, iy), at(ix + 1, iy), fx), mix(at(ix, iy + 1), at(ix + 1, iy + 1), fx), fy);
        const v = (low - 0.5) * 0.62 + (random() - 0.5) * 0.5;
        const i = (y * px + x) * 4;
        image.data.fill(v > 0 ? 236 : 0, i, i + 3);
        image.data[i + 3] = Math.abs(v) * (v > 0 ? 17 : 66);
      }
    }
    ctx.putImageData(image, 0, 0);
  }
  const strands = glint ? 900 : 260;
  for (let i = 0; i < strands; i += 1) {
    const [x, y, angle] = [random() * px, random() * px, random() * TAU];
    const length = glint ? 2 + random() * 11 : 6 + random() * 16;
    const bend = (random() - 0.5) * 8;
    ctx.strokeStyle = glint
      ? `rgba(255, 253, 246, ${0.18 + random() * random() * 0.82})`
      : random() < 0.5
        ? "rgba(240, 238, 230, 0.05)"
        : "rgba(0, 0, 0, 0.13)";
    ctx.lineWidth = glint ? 0.7 + random() * 0.7 : 0.9;
    // 跨過邊緣的在另一邊補畫，拼起來才沒有縫
    for (const ox of [0, -px, px]) {
      for (const oy of [0, -px, px]) {
        if (x + ox < -20 || x + ox > px + 20 || y + oy < -20 || y + oy > px + 20) {
          continue;
        }
        const [dx, dy] = [Math.cos(angle) * length, Math.sin(angle) * length];
        ctx.beginPath();
        ctx.moveTo(x + ox, y + oy);
        ctx.quadraticCurveTo(x + ox + dx / 2 + bend, y + oy + dy / 2, x + ox + dx, y + oy + dy);
        ctx.stroke();
      }
    }
  }
  return canvas;
}

let fibres: { plain: HTMLCanvasElement; glint: HTMLCanvasElement } | null = null;

export function fibrePattern(ctx: CanvasRenderingContext2D, kind: "plain" | "glint"): CanvasPattern {
  fibres ??= { plain: makeFibre(false), glint: makeFibre(true) };
  const pattern = ctx.createPattern(fibres[kind], "repeat")!;
  pattern.setTransform(new DOMMatrix().scale(0.5));
  return pattern;
}
