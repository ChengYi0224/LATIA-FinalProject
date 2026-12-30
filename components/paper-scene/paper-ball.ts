import { clamp, mix, Spring } from "@/components/live-cat-engine";
import type { Light } from "@/components/paper-scene/light";
import { type Box, clear, DPR, fibrePattern, seeded, setupCanvas } from "@/components/paper-scene/paint";

type Vec = readonly [number, number, number];
type Matrix = readonly [Vec, Vec, Vec];
interface Face {
  corners: readonly [number, number, number];
  tone: number;
  crease: number;
  creaseAt: number;
}

const COUNT = 64;
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const row = (r: Vec, m: Matrix): Vec => [
  r[0] * m[0][0] + r[1] * m[1][0] + r[2] * m[2][0],
  r[0] * m[0][1] + r[1] * m[1][1] + r[2] * m[2][1],
  r[0] * m[0][2] + r[1] * m[1][2] + r[2] * m[2][2],
];

/** 球面上灑一把點，每三點圍成一面，再把點推進推出，看起來就是揉皺的。 */
function crumple(): { points: Vec[]; faces: Face[] } {
  const random = seeded(1999);
  const sphere = Array.from({ length: COUNT }, (_, i): Vec => {
    const y = clamp(1 - ((i + 0.5) * 2) / COUNT + (random() - 0.5) * 0.07, -0.99, 0.99);
    const angle = i * 2.39996 + (random() - 0.5) * 0.45;
    const radius = Math.sqrt(1 - y * y);
    return [Math.cos(angle) * radius, y, Math.sin(angle) * radius];
  });
  const faces: Face[] = [];
  for (let i = 0; i < COUNT; i += 1) {
    for (let j = i + 1; j < COUNT; j += 1) {
      for (let k = j + 1; k < COUNT; k += 1) {
        const [a, b, c] = [sphere[i]!, sphere[j]!, sphere[k]!];
        const normal = cross(sub(b, a), sub(c, a));
        const side = dot(normal, a) < 0 ? -1 : 1;
        const limit = dot(normal, a) * side + 1e-9;
        // 其他點都在這一面的同一側，才是最外層
        if (sphere.every((p, n) => n === i || n === j || n === k || dot(normal, p) * side <= limit)) {
          faces.push({
            corners: side > 0 ? [i, j, k] : [i, k, j],
            tone: (random() - 0.5) * 15,
            crease: random(),
            creaseAt: 0.3 + random() * 0.4,
          });
        }
      }
    }
  }
  const points = sphere.map((p): Vec => {
    const k = 0.98 + (random() - 0.5) * 0.17;
    return [p[0] * k, p[1] * k, p[2] * k];
  });
  return { points, faces };
}

let shape: ReturnType<typeof crumple> | null = null;

/** 匿名投票：揉成一團的紙。滾的時候每一面重新受光。 */
export class PaperBall {
  readonly radius: number;
  /** 停著的時候，中心在畫面上的橫向位置。 */
  readonly homeX: number;
  readonly floor: number;
  readonly scale = new Spring(1, 260, 15);
  /** 離原位多遠，y 往上是負的。 */
  x = 0;
  y = 0;
  vx = 0;
  vy = 0;
  /** 手指要它去的位置。 */
  held: [number, number] | null = null;
  /** 由進場動畫帶著走，還不受力。 */
  entering = false;
  /** 選了匿名投票，不再滾回原位。 */
  leaving = false;
  fade = 1;

  private readonly ctx: CanvasRenderingContext2D;
  private readonly fibre: CanvasPattern;
  private readonly size: number;
  private readonly points: Vec[];
  private readonly faces: Face[];
  private readonly pops: Spring[];
  private pose: Matrix = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  private nextPop = 6;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly shade: HTMLElement,
    box: Box,
  ) {
    shape ??= crumple();
    this.points = shape.points;
    this.faces = shape.faces;
    this.pops = this.points.map(() => new Spring(0, 120, 7));
    this.radius = box.width * 0.485;
    this.size = this.radius * 2 + 44;
    this.homeX = box.left + box.width / 2;
    this.floor = box.top + box.height - 3;
    this.ctx = setupCanvas(canvas, this.size, this.size);
    this.fibre = fibrePattern(this.ctx, "plain");
    shade.style.width = `${this.radius * 1.7}px`;
    shade.style.height = "22px";
    this.rotate(0.4, 0.2);
  }

  /** 先前後翻，再順著地面滾。 */
  rotate(flip: number, roll: number) {
    const [cf, sf, cr, sr] = [Math.cos(flip), Math.sin(flip), Math.cos(roll), Math.sin(roll)];
    let pose = this.pose;
    pose = [row([1, 0, 0], pose), row([0, cf, -sf], pose), row([0, sf, cf], pose)];
    this.pose = [row([cr, -sr, 0], pose), row([sr, cr, 0], pose), row([0, 0, 1], pose)];
  }

  /** 紙自己彈開一點。 */
  crinkle(force: number) {
    for (let i = 0; i < 5; i += 1) {
      this.pops[Math.floor(Math.random() * this.pops.length)]!.v += (Math.random() - 0.35) * 1.5 * force;
    }
  }

  centre(): [number, number] {
    return [this.homeX + this.x, this.floor - this.radius * 0.965 + this.y];
  }

  get still() {
    return !this.held && !this.entering && Math.hypot(this.vx, this.vy) < 1;
  }

  /** 進場時直接放到這個位置，順便滾到對的角度。 */
  rollTo(x: number) {
    this.rotate(0, (x - this.x) / this.radius);
    this.x = x;
    this.vx = 0;
  }

  /** restless 是停著的時候偶爾自己彈開一點。 */
  step(dt: number, restless: boolean) {
    const [x, y] = [this.x, this.y];
    if (!this.entering) {
      this.move(dt);
    }
    // 貼著地滾照距離轉，拿在手上上下移就前後翻
    const flip = y < -1 || this.held ? (this.y - y) / this.radius : 0;
    this.rotate(-flip, (this.x - x) / this.radius);
    this.scale.step(dt);
    this.pops.forEach((pop) => pop.step(dt));
    this.nextPop -= dt;
    if (restless && this.nextPop < 0) {
      this.nextPop = 9 + Math.random() * 8;
      this.crinkle(0.22);
    }
  }

  private move(dt: number) {
    if (this.held) {
      this.vx = clamp((this.held[0] - this.x) * 16, -1500, 1500);
      this.vy = clamp((this.held[1] - this.y) * 16, -1500, 1500);
    } else {
      this.vy += 1700 * dt;
      if (!this.leaving) {
        this.vx -= (this.x * 17 + this.vx * (this.y >= -0.5 ? 3.4 : 0.5)) * dt;
      }
    }
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    if (this.y > 0) {
      if (this.vy > 60) {
        this.crinkle(Math.min(2, this.vy / 400));
      }
      this.y = 0;
      this.vy = this.vy > 90 ? -this.vy * 0.34 : 0;
    }
    if (!this.leaving && this.x < -46) {
      this.x = -46;
      this.vx = Math.abs(this.vx) * 0.35;
    }
  }

  draw(light: Light) {
    const { ctx, size, pose, canvas } = this;
    const [centreX, centreY] = this.centre();
    clear(ctx);
    ctx.setTransform(DPR, 0, 0, DPR, (size / 2) * DPR, (size / 2) * DPR);
    ctx.lineJoin = "round";
    const corners = this.points.map((p, i): Vec => {
      const k = (1 + this.pops[i]!.x) * this.radius * this.scale.x;
      return [dot(pose[0], p) * k, dot(pose[1], p) * k, dot(pose[2], p) * k];
    });
    const seen = this.faces
      .map((face) => ({ face, points: face.corners.map((i) => corners[i]!) as [Vec, Vec, Vec] }))
      .map(({ face, points: [a, b, c] }) => {
        const normal = cross(sub(b, a), sub(c, a));
        const length = Math.hypot(...normal) || 1;
        return { face, a, b, c, n: normal.map((v) => v / length) as unknown as Vec, depth: a[2] + b[2] + c[2] };
      })
      .filter(({ n }) => n[2] > 0.01)
      .sort((one, two) => one.depth - two.depth);
    for (const { face, a, b, c, n } of seen) {
      this.drawFace(light, face, [a, b, c], n, centreX, centreY);
    }
    // 紙紋跟著紙團一起轉
    ctx.globalCompositeOperation = "source-atop";
    ctx.save();
    ctx.transform(pose[0][0], pose[1][0], pose[0][1], pose[1][1], 0, 0);
    ctx.fillStyle = this.fibre;
    ctx.fillRect(-size, -size, size * 2, size * 2);
    ctx.restore();
    ctx.globalCompositeOperation = "source-over";

    // 拿起來時在車票前面
    canvas.style.zIndex = this.held || this.y < -30 ? "22" : "15";
    canvas.style.opacity = String(this.fade);
    canvas.style.transform = `translate3d(${centreX - size / 2}px, ${centreY - size / 2}px, 0)`;
    const lift = clamp(-this.y / 90, 0, 1);
    this.shade.style.transform = `translate3d(${centreX - this.radius * 0.85 + 5}px, ${this.floor - 11}px, 0) scale(${1 - lift * 0.36})`;
    this.shade.style.opacity = String((0.9 - lift * 0.62) * this.fade * this.fade);
  }

  private drawFace(light: Light, face: Face, [a, b, c]: [Vec, Vec, Vec], n: Vec, centreX: number, centreY: number) {
    const { ctx, radius } = this;
    const middle: Vec = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
    const lit = Math.max(0, n[0] * (light.lean * 0.18 - 0.5) - n[1] * 0.7 + n[2] * 0.5);
    const bounce = Math.max(0, n[0] * 0.8 + n[1] * 0.16 + n[2] * 0.2);
    const raised = clamp((Math.hypot(...middle) / radius - 0.72) / 0.28, 0, 1);
    const low = 0.8 + 0.2 * clamp(1 - middle[1] / radius, 0, 1.4);
    const beam =
      light.hit(centreX + middle[0], centreY + middle[1]) *
      Math.max(0, n[0] * -0.34 + n[1] * -0.42 + n[2] * 0.84) ** 4;
    const shade = clamp((15 + lit * 92 + bounce * 15 + face.tone) * (0.66 + raised * 0.34) * low + beam * 48, 12, 225);
    const color = `rgb(${Math.floor(shade + 1)} ${Math.floor(shade + 1)} ${Math.floor(shade + 5 + beam * 5)})`;
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.lineTo(c[0], c[1]);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    const bright = lit > 0.42;
    ctx.strokeStyle = bright ? `rgba(240, 238, 230, ${0.03 + (lit - 0.42) * 0.2 + beam * 0.2})` : color;
    ctx.lineWidth = bright ? 0.7 : 0.9;
    ctx.stroke();
    if (face.crease > 0.35) {
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(mix(b[0], c[0], face.creaseAt), mix(b[1], c[1], face.creaseAt));
      ctx.strokeStyle =
        face.crease > 0.68 ? `rgba(245, 243, 236, ${0.05 + lit * 0.09 + beam * 0.16})` : "rgba(0, 0, 0, 0.17)";
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }
  }
}
