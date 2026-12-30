import { clamp, mix, smooth, Spring } from "@/components/live-cat-engine";
import { Sheen, type Light } from "@/components/paper-scene/light";
import { type Box, clear, DPR, drawSheet, fibrePattern, gradient, type PaperElements, setupCanvas } from "@/components/paper-scene/paint";

const PAD = 64;
const NOTCH = 9.5;
const CORNER = 4;
/** 虛線在左邊幾成的地方。 */
const SPLIT = 0.27;
/** 撕開的那一側，毛邊一格多高。 */
const FRAY = 3.4;
const radians = (degree: number) => (degree * Math.PI) / 180;

interface Colors {
  from: string;
  middle: string;
  to: string;
  side: string;
  edge: string;
}
const FRONT: Colors = { from: "#4f4f59", middle: "#3a3a43", to: "#2a2a32", side: "#1b1b20", edge: "rgba(255, 255, 255, 0.22)" };
const BACK: Colors = { from: "#39423f", middle: "#2a302e", to: "#1e2322", side: "#151918", edge: "rgba(176, 206, 185, 0.34)" };

/** 旅行：兩張疊著的車票，前面那張撥得動，沿虛線撕得開。 */
export class Ticket {
  readonly x = new Spring(0, 140, 15);
  readonly y = new Spring(0, 140, 15);
  readonly turn = new Spring(0, 110, 13);
  readonly scale = new Spring(1, 260, 18);
  readonly backX = new Spring(-1, 100, 13);
  readonly backY = new Spring(0, 100, 13);
  readonly backTurn = new Spring(-6.2, 85, 12);
  readonly bend = new Spring(0, 230, 15);
  /** 進場還差多遠：往右、往下、轉幾度。 */
  enter: readonly [number, number, number] = [0, 0, 0];
  /** 撕開的進度，0 是還沒撕。 */
  tear = 0;
  held = false;
  fade = 1;

  private readonly ctx: CanvasRenderingContext2D;
  private readonly backCtx: CanvasRenderingContext2D;
  private readonly fibre: CanvasPattern;
  private readonly backFibre: CanvasPattern;
  private readonly sheen: Sheen;
  private readonly backSheen: Sheen;
  private readonly centre: readonly [number, number];
  private readonly labelAt: readonly [number, number];
  private angle = 0;
  private at: [number, number] = [0, 0];

  constructor(
    private readonly el: PaperElements & { back: HTMLCanvasElement },
    private readonly box: Box,
    labelBox: Box,
  ) {
    const { left, top, width, height } = box;
    this.centre = [left + width / 2, top + height / 2];
    this.labelAt = [
      labelBox.left + labelBox.width / 2 - this.centre[0],
      labelBox.top + labelBox.height / 2 - this.centre[1],
    ];
    this.ctx = setupCanvas(el.canvas, width + PAD * 2, height + PAD * 2);
    this.backCtx = setupCanvas(el.back, width + PAD * 2, height + PAD * 2);
    for (const canvas of [el.canvas, el.back]) {
      canvas.style.left = `${left - PAD}px`;
      canvas.style.top = `${top - PAD}px`;
    }
    el.shade.style.left = `${left}px`;
    el.shade.style.top = `${top}px`;
    el.shade.style.width = `${width}px`;
    el.shade.style.height = `${height}px`;
    this.fibre = fibrePattern(this.ctx, "plain");
    this.backFibre = fibrePattern(this.backCtx, "plain");
    this.sheen = new Sheen(width + 16, height + 24);
    this.backSheen = new Sheen(width + 16, height + 24);
    this.step(0, 0);
  }

  step(dt: number, time: number) {
    const before = this.y.v;
    for (const spring of [this.x, this.y, this.turn, this.scale, this.backX, this.backY, this.backTurn, this.bend]) {
      spring.step(dt);
    }
    // 甩動時卡紙會彎，停下來彈回去
    this.bend.v -= clamp((this.y.v - before) * 0.5, -60, 60);
    this.angle = radians(1.35 + Math.sin(time * 0.7) * 0.22 + this.turn.x + this.enter[2]);
    this.at = [
      this.centre[0] + this.x.x + this.enter[0],
      this.centre[1] + this.y.x - 2 + Math.sin(time * 0.7) * 1.2 + this.enter[1],
    ];
  }

  /** 滑鼠移上來，兩張錯開一點。 */
  fan(open: boolean) {
    [this.backX.target, this.backY.target, this.backTurn.target] = open ? [-9, -4, -9.2] : [-1, 0, -6.2];
  }

  /** 踩在離左緣 x 的地方，往下沉一點。 */
  press(x: number, force: number) {
    const side = clamp(x / this.box.width - 0.5, -0.5, 0.5);
    this.y.v += force * 0.3;
    this.turn.v += side * force * 0.12;
    this.bend.v += force * 0.4;
  }

  get still() {
    return !this.held && Math.abs(this.x.v) + Math.abs(this.y.v) + Math.abs(this.backX.v) + Math.abs(this.bend.v) < 0.6;
  }

  private droop(x: number) {
    const u = (x * 2) / this.box.width;
    return this.bend.x * (0.5 - u * u);
  }

  /** 票上的位置換成畫面上的位置，從中心算。 */
  private map(x: number, y: number): [number, number] {
    const [cos, sin, scale] = [Math.cos(this.angle), Math.sin(this.angle), this.scale.x];
    const bent = y + this.droop(x);
    return [this.at[0] + (x * cos - bent * sin) * scale, this.at[1] + (x * sin + bent * cos) * scale];
  }

  /** 上緣，貓站的地方。x 是離左緣多遠，不給就是正中間。 */
  ledge(x: number | null) {
    const { width, height } = this.box;
    const [left, right] = [this.map(-width / 2, -height / 2)[0], this.map(width / 2, -height / 2)[0]];
    const ratio = clamp((x ?? (right - left) / 2) / (right - left), 0, 1);
    const at = (ratio - 0.5) * width;
    const [y0, y1] = [this.map(at - 6, -height / 2)[1], this.map(at + 6, -height / 2)[1]];
    return { left, right, y: (y0 + y1) / 2 + 1, slope: Math.atan2(y1 - y0, 12) };
  }

  /** 從 from 到 to 的一段票。沒有缺口的那一側是撕開的毛邊。 */
  private outline(ctx: CanvasRenderingContext2D, from: number, to: number) {
    const { width, height } = this.box;
    const [a, b, top, bottom] = [from - width / 2, to - width / 2, -height / 2, height / 2];
    const [leftNotch, rightNotch] = [from === 0, to === width];
    const at = (x: number, y: number) => y + this.droop(x);
    const fray = (y: number) => (Math.round((y - top) / FRAY) % 2 ? 1.7 : -1.1);
    const [start, end] = [a + (leftNotch ? CORNER : 0), b - (rightNotch ? CORNER : 0)];
    ctx.beginPath();
    for (let i = 0; i <= 8; i += 1) {
      const x = mix(start, end, i / 8);
      ctx.lineTo(x, at(x, top));
    }
    if (rightNotch) {
      ctx.quadraticCurveTo(b, at(b, top), b, at(b, top) + CORNER);
      ctx.arc(b, at(b, 0), NOTCH, -Math.PI / 2, Math.PI / 2, true);
      ctx.lineTo(b, at(b, bottom) - CORNER);
      ctx.quadraticCurveTo(b, at(b, bottom), end, at(end, bottom));
    } else {
      for (let y = top; y < bottom; y += FRAY) {
        ctx.lineTo(b + fray(y), at(b, y));
      }
    }
    for (let i = 8; i >= 0; i -= 1) {
      const x = mix(start, end, i / 8);
      ctx.lineTo(x, at(x, bottom));
    }
    if (leftNotch) {
      ctx.quadraticCurveTo(a, at(a, bottom), a, at(a, bottom) - CORNER);
      ctx.arc(a, at(a, 0), NOTCH, Math.PI / 2, -Math.PI / 2, true);
      ctx.lineTo(a, at(a, top) + CORNER);
      ctx.quadraticCurveTo(a, at(a, top), start, at(start, top));
    } else {
      for (let y = bottom; y > top; y -= FRAY) {
        ctx.lineTo(a + fray(y), at(a, y));
      }
    }
    ctx.closePath();
  }

  private drawPaper(
    ctx: CanvasRenderingContext2D,
    light: Light,
    paper: { colors: Colors; fibre: CanvasPattern; sheen: Sheen; strength: number; from?: number; to?: number },
    origin: readonly [number, number],
    angle: number,
  ) {
    const { width, height } = this.box;
    const { colors, strength } = paper;
    const fills: (CanvasGradient | CanvasPattern)[] = [
      gradient(ctx, [-width * 0.36, -height * 0.8, width * 0.36, height * 0.8], [
        [0, colors.from],
        [0.48, colors.middle],
        [1, colors.to],
      ]),
      paper.fibre,
    ];
    const bent = clamp(this.bend.x / 26, -1, 1);
    if (Math.abs(bent) > 0.01) {
      const [bright, dark] = bent > 0 ? [0, 1] : [1, 0];
      fills.splice(1, 0, gradient(ctx, [-width / 2, 0, width / 2, 0], [
        [bright, `rgba(240, 240, 250, ${Math.abs(bent) * 0.13})`],
        [0.5, "rgba(0, 0, 0, 0)"],
        [dark, `rgba(0, 0, 0, ${Math.abs(bent) * 0.26})`],
      ]));
    }
    const side = gradient(ctx, [-width * 0.3, -height / 2, width * 0.3, height / 2], [
      [0, colors.edge],
      [0.55, "rgba(255, 255, 255, 0.05)"],
      [1, "rgba(0, 0, 0, 0.36)"],
    ]);
    const rim = light.rim(ctx, origin[0], origin[1], strength);
    drawSheet(ctx, {
      outline: () => this.outline(ctx, paper.from ?? 0, paper.to ?? width),
      thick: [0.9, 2, colors.side],
      area: [-width, -height, width * 2, height * 2],
      fills,
      sheen: () =>
        paper.sheen.paint(
          ctx,
          light,
          { left: -width / 2 - 8, top: -height / 2 - 12, originX: origin[0], originY: origin[1] },
          (y) => angle * 420 + y * 0.12 + this.bend.x * 2.4,
          strength,
        ),
      edges: [side, light.edge(ctx, 0, 0, 5, strength), ...(rim ? [rim] : [])],
    });
  }

  /** 存根上的三條短線。 */
  private drawStub() {
    const { ctx } = this;
    const { width } = this.box;
    const x = -width / 2 + (width * SPLIT) / 2 + 4;
    const lines = [
      [-10, 12, 3, "rgba(157, 187, 166, 0.5)"],
      [0, 12, 2, "rgba(214, 209, 198, 0.2)"],
      [9, 8, 1.5, "rgba(214, 209, 198, 0.14)"],
    ] as const;
    ctx.save();
    ctx.lineCap = "round";
    for (const [dy, half, thick, color] of lines) {
      const y = this.droop(x) + dy;
      ctx.lineWidth = thick;
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.moveTo(x - half, y);
      ctx.lineTo(x + half, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** 票面壓出來的細框，一邊暗一邊亮。 */
  private drawFrame() {
    const { ctx } = this;
    const { width, height } = this.box;
    const [left, right, top, bottom] = [-width / 2 + width * SPLIT + 10, width / 2 - 18, -height / 2 + 8, height / 2 - 8];
    const middle = (left + right) / 2;
    const line = (color: string) => {
      ctx.beginPath();
      ctx.moveTo(left, top + this.droop(left));
      ctx.quadraticCurveTo(middle, top + this.droop(middle) * 1.1, right, top + this.droop(right));
      ctx.lineTo(right, bottom + this.droop(right));
      ctx.quadraticCurveTo(middle, bottom + this.droop(middle) * 1.1, left, bottom + this.droop(left));
      ctx.closePath();
      ctx.strokeStyle = color;
      ctx.stroke();
    };
    ctx.save();
    ctx.lineWidth = 1;
    line("rgba(0, 0, 0, 0.24)");
    ctx.translate(0.7, 0.8);
    line("rgba(226, 222, 212, 0.11)");
    ctx.restore();
  }

  /** 虛線是打穿的小洞，右下緣有一點亮。 */
  private drawPerforation() {
    const { ctx } = this;
    const { width, height } = this.box;
    const x = -width / 2 + width * SPLIT;
    const top = -height / 2 + this.droop(x) + 2;
    ctx.save();
    ctx.setLineDash([3.4, 3.6]);
    for (const [dx, thick, color] of [[0, 1.5, "rgba(8, 8, 11, 0.85)"], [1.1, 0.9, "rgba(255, 255, 255, 0.26)"]] as const) {
      ctx.lineWidth = thick;
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.moveTo(x + dx, top);
      ctx.lineTo(x + dx, top + height - 4);
      ctx.stroke();
    }
    ctx.restore();
  }

  private place(ctx: CanvasRenderingContext2D, dx: number, dy: number, turn: number, scale: number) {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.translate(this.box.width / 2 + PAD + dx, this.box.height / 2 + PAD + dy);
    ctx.rotate(turn);
    ctx.scale(scale, scale);
  }

  draw(light: Light, time: number) {
    clear(this.ctx);
    this.drawBackTicket(light, time);
    // 進場時整張畫布一起移，不然紙離開畫布的範圍就被切掉
    const [enterX, enterY] = this.enter;
    this.el.canvas.style.transform = `translate3d(${enterX}px, ${enterY}px, 0)`;
    this.el.back.style.transform = `translate3d(${enterX * 0.7}px, ${enterY}px, 0)`;
    const [dx, dy] = [this.at[0] - this.centre[0] - enterX, this.at[1] - this.centre[1] - enterY];
    const front = { colors: FRONT, fibre: this.fibre, sheen: this.sheen, strength: 1 };
    if (this.tear > 0) {
      this.drawTorn(light, front, dx, dy);
    } else {
      this.place(this.ctx, dx, dy, this.angle, this.scale.x);
      this.drawPaper(this.ctx, light, front, this.at, this.angle);
      this.drawStub();
      this.drawFrame();
      this.drawPerforation();
    }
    this.moveElements(light, dx + enterX, dy + enterY);
  }

  private drawBackTicket(light: Light, time: number) {
    const { backCtx: ctx, tear, enter } = this;
    clear(ctx);
    const turn = this.angle + radians(this.backTurn.x + Math.sin(time * 0.55) * 0.4) - tear * 0.2;
    const dx = this.backX.x + this.x.x * 0.35 - tear * 24;
    const dy = this.backY.x - 8 + this.y.x * 0.3 + tear * 18;
    this.place(ctx, dx, dy, turn, 0.965);
    ctx.globalAlpha = 1 - smooth(clamp((tear - 0.45) / 0.5, 0, 1));
    this.drawPaper(
      ctx,
      light,
      { colors: BACK, fibre: this.backFibre, sheen: this.backSheen, strength: 0.7 },
      [this.centre[0] + dx + enter[0] * 0.7, this.centre[1] + dy + enter[1]],
      turn,
    );
    ctx.globalAlpha = 1;
  }

  /** 從虛線撕開，兩半各自飛走。 */
  private drawTorn(light: Light, front: Parameters<Ticket["drawPaper"]>[2], dx: number, dy: number) {
    const { ctx, tear } = this;
    const { width, height } = this.box;
    const seam = width * SPLIT;
    const open = smooth(clamp(tear / 0.42, 0, 1));
    const away = this.flown();
    ctx.globalAlpha = 1 - smooth(clamp((tear - 0.62) / 0.38, 0, 1));
    this.place(ctx, dx - away * 46, dy + away * 62, this.angle, this.scale.x);
    ctx.translate(-width / 2 + seam, height / 2);
    ctx.rotate(-(open * 0.13 + away * 0.3));
    ctx.translate(width / 2 - seam, -height / 2);
    this.drawPaper(ctx, light, { ...front, to: seam }, this.at, this.angle);
    this.drawStub();
    this.place(ctx, dx + away * 96, dy - away * 30, this.angle, this.scale.x * (1 + 0.03 * open));
    ctx.translate(-width / 2 + seam, height / 2);
    ctx.rotate(open * 0.13 + away * 0.12);
    ctx.translate(width / 2 - seam, -height / 2);
    this.drawPaper(ctx, light, { ...front, from: seam }, this.at, this.angle);
    this.drawFrame();
    ctx.globalAlpha = 1;
  }

  private flown() {
    return smooth(clamp((this.tear - 0.34) / 0.66, 0, 1));
  }

  private moveElements(light: Light, dx: number, dy: number) {
    const { el, box, tear, fade } = this;
    const scale = this.scale.x;
    const lift = (scale - 1) * 420 + Math.abs(this.y.x) * 0.15;
    el.shade.style.transform = `translate3d(${dx + 5 - light.lean * 8}px, ${dy + 18 + lift}px, 0) rotate(${this.angle}rad)`;
    const arriving = 1 - clamp(Math.abs(this.enter[0]) / 200, 0, 0.7);
    el.shade.style.opacity = String(clamp((0.82 - lift * 0.01) * (1 - tear), 0, 0.85) * arriving * fade * fade);
    const [labelX, labelY] = this.labelAt;
    const [x, y] = this.map(labelX, labelY);
    const away = this.flown();
    const turn = this.angle - (8 * this.bend.x * labelX) / box.width ** 2 + away * 0.16;
    el.label.style.transform = `translate3d(${x - this.centre[0] - labelX + away * 96}px, ${y - this.centre[1] - labelY - away * 30}px, 0) rotate(${turn}rad) scale(${scale})`;
    el.label.style.opacity = String(fade * (1 - smooth(clamp((tear - 0.55) / 0.4, 0, 1))));
    el.canvas.style.opacity = String(fade);
    el.back.style.opacity = String(fade);
  }
}
