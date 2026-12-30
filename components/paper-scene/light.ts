import { clamp, mix, smooth } from "@/components/live-cat-engine";
import { DPR, fibrePattern, glow, layer, LIGHT_X, LIGHT_Y, TAU } from "@/components/paper-scene/paint";

/** 光的剖面畫多寬。 */
const SPAN = 280;
/** 光還沒來、已經走掉時放的位置。 */
const AWAY = -400;

/** 照過整個畫面的同一道光。平常只停一片很淡的，隔一陣子從左上掃到右下。 */
export class Light {
  time = 0;
  /** 光走到哪，沿著掃的方向算。 */
  at = AWAY;
  power = 0;
  /** 平常那片柔光的位置，跟著手指和手機傾斜慢慢移。 */
  rest = 170;
  /** 手指或手機往左右偏多少，-1 到 1。 */
  lean = 0;
  private progress = -1;
  private next = 1.5;

  get sweeping() {
    return this.progress >= 0;
  }

  step(dt: number, reach: number, leanX: number, leanY: number) {
    this.time += dt;
    this.lean = leanX;
    this.rest = 170 + leanX * 70 + leanY * 40 + Math.sin(this.time * 0.35) * 16;
    if (this.progress < 0) {
      this.next -= dt;
      if (this.next >= 0) {
        return;
      }
      this.progress = 0;
    }
    this.progress += dt / 3.8;
    if (this.progress >= 1) {
      this.progress = -1;
      this.power = 0;
      this.at = AWAY;
      this.next = 13 + Math.random() * 5;
      return;
    }
    const p = this.progress;
    this.at = mix(-190, reach + 210, mix(p, smooth(p), 0.45));
    this.power = clamp(p / 0.08, 0, 1) * clamp((1 - p) / 0.08, 0, 1);
  }

  /** 畫面上這一點現在多亮。 */
  hit(x: number, y: number) {
    return this.power * glow(x * LIGHT_X + y * LIGHT_Y - this.at);
  }

  /** 光掃過紙邊時擦亮的那一段。x、y 是這張紙的原點在畫面上的位置。 */
  rim(ctx: CanvasRenderingContext2D, x: number, y: number, power = 1): CanvasGradient | null {
    if (!this.sweeping) {
      return null;
    }
    const base = x * LIGHT_X + y * LIGHT_Y;
    const [from, to] = [this.at - 74 - base, this.at + 92 - base];
    const gradient = ctx.createLinearGradient(from * LIGHT_X, from * LIGHT_Y, to * LIGHT_X, to * LIGHT_Y);
    const k = this.power * power;
    gradient.addColorStop(0, "rgba(255, 255, 255, 0)");
    gradient.addColorStop(0.32, `rgba(255, 255, 255, ${0.12 * k})`);
    gradient.addColorStop(0.46, `rgba(255, 253, 247, ${0.46 * k})`);
    gradient.addColorStop(0.66, `rgba(150, 190, 255, ${0.32 * k})`);
    gradient.addColorStop(1, "rgba(130, 178, 255, 0)");
    return gradient;
  }

  /** 平常沿著紙邊慢慢轉的那圈光，顏色和速度跟 .glow-frame--subtle 一樣。 */
  edge(ctx: CanvasRenderingContext2D, x: number, y: number, offset = 0, power = 1): CanvasGradient {
    const time = this.time + offset;
    const gradient = ctx.createConicGradient((time / 12) * TAU - Math.PI / 2, x, y);
    const k = (0.7 + 0.22 * Math.sin((time / 7) * TAU)) * power;
    const stops = [
      [0, "255, 255, 255", 0.04],
      [110, "255, 255, 255", 0.06],
      [165, "130, 178, 255", 0.42],
      [185, "255, 255, 255", 0.28],
      [220, "255, 255, 255", 0.05],
      [360, "255, 255, 255", 0.04],
    ] as const;
    for (const [degree, color, alpha] of stops) {
      gradient.addColorStop(degree / 360, `rgba(${color}, ${alpha * k})`);
    }
    return gradient;
  }
}

let profile: HTMLCanvasElement | null = null;

/** 光的剖面，前緣偏冷。畫成一條，每一列直接貼上去。 */
function lightProfile(): HTMLCanvasElement {
  if (profile) {
    return profile;
  }
  const [canvas, ctx] = layer(SPAN * 2, 1);
  const image = ctx.createImageData(SPAN * 2, 1);
  for (let i = 0; i < SPAN * 2; i += 1) {
    const q = i - SPAN;
    const cool = clamp((q - 4) / 90, 0, 1);
    image.data.set([mix(248, 150, cool), mix(245, 190, cool), mix(238, 255, cool), clamp(glow(q), 0, 1) * 255], i * 4);
  }
  ctx.putImageData(image, 0, 0);
  profile = canvas;
  return canvas;
}

/** 落在一張紙上的光。紙哪裡彎，光就在哪裡錯開。 */
export class Sheen {
  private readonly soft: HTMLCanvasElement;
  private readonly softCtx: CanvasRenderingContext2D;
  private readonly fine: HTMLCanvasElement;
  private readonly fineCtx: CanvasRenderingContext2D;
  private readonly glint: CanvasPattern;
  private readonly width: number;
  private readonly height: number;

  constructor(width: number, height: number) {
    this.width = Math.ceil(width);
    this.height = Math.ceil(height);
    [this.soft, this.softCtx] = layer(this.width, this.height);
    [this.fine, this.fineCtx] = layer(this.width * DPR, this.height * DPR);
    this.glint = fibrePattern(this.fineCtx, "glint");
  }

  /**
   * left、top 是要蓋住的範圍，用紙自己的座標。originX、originY 是紙的原點在畫面上的位置。
   * shift 回傳紙在那一列彎了多少。
   */
  paint(
    ctx: CanvasRenderingContext2D,
    light: Light,
    area: { left: number; top: number; originX: number; originY: number },
    shift: (y: number) => number,
    strength = 1,
  ) {
    const { soft, softCtx, fine, fineCtx, width, height } = this;
    const { left, top, originX, originY } = area;
    const half = SPAN / LIGHT_X;
    const step = 2;
    let lit = false;
    softCtx.clearRect(0, 0, width, height);
    const beams = light.sweeping ? [[light.rest, 0.3], [light.at, light.power]] : [[light.rest, 0.3]];
    for (const [at, power] of beams as [number, number][]) {
      softCtx.globalAlpha = power;
      for (let row = 0; row < height; row += step) {
        const y = row + top;
        const x = (at + shift(y) - (y + originY) * LIGHT_Y) / LIGHT_X - originX - left;
        if (x + half < 0 || x - half > width) {
          continue;
        }
        lit = true;
        softCtx.drawImage(lightProfile(), x - half, row, half * 2, step);
      }
    }
    if (!lit) {
      return;
    }
    // 光照到的地方，纖維一根一根亮起來
    fineCtx.setTransform(1, 0, 0, 1, 0, 0);
    fineCtx.globalCompositeOperation = "copy";
    fineCtx.drawImage(soft, 0, 0, fine.width, fine.height);
    fineCtx.globalCompositeOperation = "destination-in";
    fineCtx.setTransform(DPR, 0, 0, DPR, 0, 0);
    fineCtx.fillStyle = this.glint;
    fineCtx.fillRect(0, 0, width, height);

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = 0.15 * strength;
    ctx.drawImage(soft, left, top);
    ctx.globalAlpha = 0.2 * strength;
    ctx.drawImage(fine, left, top, width, height);
    ctx.restore();
  }
}
