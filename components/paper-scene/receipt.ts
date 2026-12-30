import { clamp, mix, smooth, Spring } from "@/components/live-cat-engine";
import { Sheen, type Light } from "@/components/paper-scene/light";
import { type Box, bump, clear, DPR, drawSheet, fibrePattern, gradient, type PaperElements, setupCanvas } from "@/components/paper-scene/paint";

/** 收據分成幾節，一節帶一節地彎。 */
const N = 18;
/** 畫面上緣以外還有多長。 */
const ABOVE = 120;
/** 轉動的軸心在畫面上緣再往上一點。 */
const PIVOT = -ABOVE * 0.3;
const PAD = 90;
const TOOTH = 6.5;
/** 靜止時的樣子：下緣微微往前捲。 */
const CURL = Array.from({ length: N + 1 }, (_, i) => {
  const u = i / N;
  return 0.5 * smooth(clamp((u - 0.76) / 0.24, 0, 1)) - 0.13 * bump(u - 0.6, 0.16);
});

/** 分帳：從畫面上緣垂下來的收據。 */
export class Receipt {
  readonly sag = new Spring(0, 150, 14);
  readonly turn = new Spring(0, 85, 10);
  readonly scale = new Spring(1, 260, 18);
  /** 進場和離場時往上收多少。 */
  offset = 0;
  /** 手指往下拉多少。 */
  pull = 0;
  /** 貓掛在上面的重量。 */
  weight = 0;
  held = false;
  /** 選了別的，淡掉多少。 */
  fade = 1;

  private readonly ctx: CanvasRenderingContext2D;
  private readonly fibre: CanvasPattern;
  private readonly sheen: Sheen;
  private readonly centre: number;
  private readonly labelAt: readonly [number, number];
  private readonly teeth: number;
  private readonly stretch: number;
  /** 每一節往前翻的角度，正的是下緣朝向人。 */
  private readonly phi = Float32Array.from(CURL);
  private readonly speed = new Float32Array(N + 1);
  private readonly ys = new Float32Array(N + 1);
  private readonly zs = new Float32Array(N + 1);
  private angle = 0;
  private dy = 0;

  constructor(
    private readonly el: PaperElements,
    private readonly box: Box,
    labelBox: Box,
  ) {
    const { width, height, left } = box;
    this.centre = left + width / 2;
    this.labelAt = [labelBox.left + labelBox.width / 2 - this.centre, labelBox.top + labelBox.height / 2];
    this.ctx = setupCanvas(el.canvas, width + PAD * 2, height + 150);
    el.canvas.style.left = `${left - PAD}px`;
    el.shade.style.width = `${width}px`;
    el.shade.style.height = `${height}px`;
    this.fibre = fibrePattern(this.ctx, "plain");
    this.sheen = new Sheen(width + 24, height + ABOVE + 40);
    this.teeth = Math.round(width / 13);
    this.layout(1);
    this.stretch = (height + ABOVE) / (this.ys[N]! + ABOVE);
    this.step(0, 0);
  }

  /** 從下緣傳上去的一陣抖動。 */
  flick(force: number) {
    this.speed[N]! += force;
  }

  private layout(stretch: number) {
    const length = (this.box.height + ABOVE) / N;
    let [y, z] = [-ABOVE, 0];
    for (let i = 0; i <= N; i += 1) {
      this.ys[i] = y;
      this.zs[i] = z;
      y += length * Math.cos(this.phi[i]!) * stretch;
      z += length * Math.sin(this.phi[i]!);
    }
  }

  step(dt: number, time: number) {
    const { sag, turn, phi, speed } = this;
    const [sagBefore, turnBefore] = [sag.v, turn.v];
    sag.target = this.pull + this.weight;
    sag.step(dt);
    turn.step(dt);
    this.scale.step(dt);
    // 往下拉就繃直，鬆手時抖一下往上傳
    const slack = 1 - clamp(sag.x / 46, 0, 0.86);
    const jerk = clamp((sag.v - sagBefore) * 0.02, -3, 3) + clamp(Math.abs(turn.v - turnBefore) * 0.02, 0, 1.4);
    const h = dt / 2;
    for (let pass = 0; pass < 2; pass += 1) {
      for (let i = 1; i <= N; i += 1) {
        const u = i / N;
        const above = phi[i - 1]! - CURL[i - 1]!;
        const here = phi[i]! - CURL[i]! * slack;
        const below = i < N ? phi[i + 1]! - CURL[i + 1]! : phi[i]! - CURL[i]!;
        const breeze = Math.sin(time * 0.9 - u * 3.4) * 0.5 + Math.sin(time * 1.7 - u * 5.1) * 0.22;
        const force = 620 * (above - 2 * here + below) - here * 46 - speed[i]! * 8.5 + breeze * u * 1.5 - jerk * u * 15;
        speed[i]! += force * h;
        phi[i] = clamp(phi[i]! + speed[i]! * h, -0.7, 0.95);
      }
    }
    this.layout(this.stretch);
    this.angle = ((-1.1 + Math.sin(time * 0.62) * 0.32 + turn.x) * Math.PI) / 180;
    this.dy = sag.x + this.offset;
  }

  private widen(z: number) {
    return 1 + z / 1700;
  }

  private at(y: number): [index: number, fraction: number] {
    const u = clamp((y + ABOVE) / (this.box.height + ABOVE), 0, 1) * N;
    const i = Math.min(N - 1, Math.floor(u));
    return [i, u - i];
  }

  private bendAt(y: number) {
    const [i, f] = this.at(y);
    return mix(this.phi[i]!, this.phi[i + 1]!, f);
  }

  /** 紙上的位置換成畫面上的位置。x 從中間算，y 從畫面上緣算。 */
  private map(x: number, y: number) {
    const [i, f] = this.at(y);
    const scale = this.widen(mix(this.zs[i]!, this.zs[i + 1]!, f));
    const [px, py] = [x * scale, mix(this.ys[i]!, this.ys[i + 1]!, f) - PIVOT];
    const [cos, sin] = [Math.cos(this.angle), Math.sin(this.angle)];
    return { x: this.centre + px * cos - py * sin, y: PIVOT + px * sin + py * cos + this.dy, scale };
  }

  /** 鋸齒邊上的一點，ratio 從左緣 0 到右緣 1。 */
  edge(ratio: number): readonly [number, number] {
    const { x, y } = this.map((ratio - 0.5) * this.box.width, this.box.height);
    return [x, y];
  }

  /** 沒有在動，可以少畫幾格。 */
  get still() {
    return !this.held && Math.abs(this.sag.v) + Math.abs(this.turn.v) < 0.6;
  }

  private outline(grow = 0) {
    const { ctx, ys, zs, teeth } = this;
    const half = (i: number) => (this.box.width / 2 + grow) * this.widen(zs[i]!);
    ctx.beginPath();
    ctx.moveTo(-half(0), ys[0]!);
    for (let i = 1; i <= N; i += 1) {
      ctx.lineTo(-half(i), ys[i]! - (i === N ? TOOTH : 0));
    }
    const [end, bottom] = [half(N), ys[N]!];
    for (let i = 0; i < teeth; i += 1) {
      ctx.lineTo(-end + ((i + 0.5) / teeth) * end * 2, bottom);
      ctx.lineTo(-end + ((i + 1) / teeth) * end * 2, bottom - TOOTH);
    }
    for (let i = N - 1; i >= 0; i -= 1) {
      ctx.lineTo(half(i), ys[i]!);
    }
    ctx.closePath();
  }

  private place(dx: number, dy: number, turn: number, scale: number) {
    const { ctx } = this;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.translate(PAD + this.box.width / 2 + dx, PIVOT + this.dy + dy);
    ctx.rotate(this.angle + turn);
    ctx.scale(scale, scale);
    ctx.translate(0, -PIVOT);
  }

  draw(light: Light) {
    clear(this.ctx);
    this.drawBack(light);
    this.place(0, 0, 0, this.scale.x);
    this.drawFace(light);
    this.moveElements(light);
  }

  /** 後面露出一點邊的那一張。 */
  private drawBack(light: Light) {
    const { ctx, box } = this;
    this.place(4, -4 - this.sag.x * 0.22, 0.056 - this.turn.x * 0.006, 1);
    this.outline(-2);
    const paper = gradient(ctx, [-box.width / 2, 0, box.width / 2, box.height], [[0, "#2d2d36"], [1, "#1e1e24"]]);
    const rim = light.rim(ctx, this.centre, 0, 0.5);
    for (const fill of [paper, this.fibre]) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    ctx.lineWidth = 1;
    for (const stroke of ["rgba(255, 255, 255, 0.05)", ...(rim ? [rim] : [])]) {
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }

  private drawFace(light: Light) {
    const { ctx, box, ys, phi } = this;
    const { width, height } = box;
    const paper = gradient(ctx, [-width * 0.42, -ABOVE, width * 0.42, height], [
      [0, "#4e4e58"],
      [0.46, "#3a3a43"],
      [1, "#292931"],
    ]);
    // 往哪裡彎，那裡就亮或暗
    const bend = gradient(ctx, [0, ys[0]!, 0, ys[N]!], Array.from(phi, (turn, i) => {
      const lit = Math.sin(turn - 0.03) * 0.42;
      const alpha = Math.min(0.34, Math.abs(lit));
      return [
        clamp((ys[i]! - ys[0]!) / (ys[N]! - ys[0]!), 0, 1),
        lit > 0 ? `rgba(235, 236, 248, ${alpha * 0.5})` : `rgba(4, 4, 8, ${alpha})`,
      ];
    }));
    const side = gradient(ctx, [-width / 2, 0, width / 2, 0], [
      [0, "rgba(255, 255, 255, 0.2)"],
      [0.3, "rgba(255, 255, 255, 0.1)"],
      [1, "rgba(0, 0, 0, 0.35)"],
    ]);
    const rim = light.rim(ctx, this.centre, this.dy);
    drawSheet(ctx, {
      outline: () => this.outline(),
      thick: [1, 1.6, "#1a1a1f"],
      area: [-width, -ABOVE, width * 2, height + 260],
      fills: [paper, bend, this.fibre],
      sheen: () =>
        this.sheen.paint(
          ctx,
          light,
          { left: -width / 2 - 12, top: -ABOVE, originX: this.centre, originY: this.dy },
          (y) => this.bendAt(y) * 95 + this.angle * 260,
        ),
      edges: [side, light.edge(ctx, 0, height * 0.45), ...(rim ? [rim] : [])],
    });
  }

  /** 影子和字跟著紙走。 */
  private moveElements(light: Light) {
    const { box, el, scale } = this;
    const foot = this.map(0, box.height);
    // 拿起來時影子離紙遠一點，也淡一點
    const lift = Math.max(0, this.zs[N]!) * 0.25 + (scale.x - 1) * 260;
    el.shade.style.transform = `translate3d(${foot.x - box.width / 2 + 6 - light.lean * 7}px, ${foot.y - box.height + 16 + lift}px, 0) rotate(${this.angle}rad)`;
    el.shade.style.opacity = String(clamp(0.78 - lift * 0.008, 0.3, 0.8) * this.fade * this.fade);
    const [labelX, labelY] = this.labelAt;
    const at = this.map(labelX, labelY);
    const flat = Math.max(0.6, Math.cos(this.bendAt(labelY)));
    const size = at.scale * scale.x;
    el.label.style.transform = `translate3d(${at.x - this.centre - labelX}px, ${at.y - labelY}px, 0) rotate(${this.angle}rad) scale(${size}, ${size * flat})`;
    el.canvas.style.opacity = String(this.fade);
    el.label.style.opacity = String(this.fade);
  }
}
