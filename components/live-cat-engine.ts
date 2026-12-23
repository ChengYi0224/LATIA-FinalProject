/**
 * 活的貓：一副即時計算的骨架，每一格都從上一格的身體狀態接著動，沒有預先畫好的姿勢圖。
 * 牠只能用走的、跳的移動，站在頁面上標了 data-cat 的元素邊緣。
 *
 * 牠是彩蛋：平常不在畫面上，沒人操作時才偶爾冒出來，待一下就走。
 */

export type CatCue =
  | "idle"
  | "fetch"
  | "boot"
  | "scan"
  | "print"
  | "confused"
  | "crash"
  /** 代碼打錯，探頭搖搖頭 */
  | "nope"
  /** 投完票，把選票吞下去，嘴巴拉上 */
  | "gulp"
  /** 可以揭曉了，去拍按鈕 */
  | "ready"
  /** 憋不住，把結果吐出來 */
  | "passed"
  | "failed";

export interface CatHabit {
  /** 第一次出現要等幾秒。 */
  first: readonly [number, number];
  /** ledge 在邊緣上探頭或路過，peek 只探頭，paper 去玩紙團和收據，none 不會自己出現。 */
  kind: "ledge" | "peek" | "paper" | "none";
  /** 結果吐到卡片上的那一刻。 */
  onLand?: () => void;
}
type SpotName = "home" | "prompt" | "text" | "preview" | "slip" | "card" | "stage";

/** 身體姿勢。單位是 px，高度從地面往上算，前後以身體面向為正。 */
interface Pose {
  hip: number;
  shoulder: number;
  length: number;
  hipR: number;
  shoulderR: number;
  arch: number;
  headX: number;
  headY: number;
  hindFoot: number;
  frontFoot: number;
  tailBase: number;
  tailCurl: number;
}

const STAND: Pose = { hip: 19, shoulder: 20, length: 27, hipR: 10.2, shoulderR: 9.4, arch: 0, headX: 8, headY: 12, hindFoot: -1, frontFoot: 1, tailBase: 0.75, tailCurl: 0.13 };
const SIT: Pose = { hip: 13.2, shoulder: 22, length: 14, hipR: 13.6, shoulderR: 9.8, arch: -1, headX: 2, headY: 15, hindFoot: 9, frontFoot: 2, tailBase: -0.12, tailCurl: 0.1 };
const CROUCH: Pose = { hip: 15, shoulder: 9, length: 26, hipR: 11.0, shoulderR: 9.8, arch: 1, headX: 11, headY: 6, hindFoot: 3, frontFoot: 3, tailBase: 0.05, tailCurl: 0.03 };
const AIR: Pose = { hip: 19, shoulder: 21, length: 34, hipR: 9.6, shoulderR: 9.0, arch: 1, headX: 10, headY: 8, hindFoot: -13, frontFoot: 13, tailBase: 0.25, tailCurl: -0.03 };
const STRETCH: Pose = { hip: 22, shoulder: 9, length: 31, hipR: 10.2, shoulderR: 9.4, arch: -3, headX: 8, headY: 8, hindFoot: -2, frontFoot: 15, tailBase: 1.35, tailCurl: 0.1 };
const PEER: Pose = { ...STAND, shoulder: 15, headX: 11, headY: 5, tailBase: 0.95 };
const SPLAT: Pose = { hip: 9.5, shoulder: 9, length: 31, hipR: 9.6, shoulderR: 9, arch: -1, headX: 12, headY: 2.5, hindFoot: -11, frontFoot: 10, tailBase: -0.15, tailCurl: -0.02 };
const HANG: Pose = { hip: 13, shoulder: 12, length: 33, hipR: 10.6, shoulderR: 8.4, arch: 0, headX: 5, headY: 1, hindFoot: 0, frontFoot: 0, tailBase: -1.2, tailCurl: 0.07 };
/** 吊著時，前腳離肩膀、後腳離屁股多遠。 */
const ARM = 36;
const LEG = 21;
const LOAF: Pose = { hip: 11, shoulder: 10.5, length: 19, hipR: 12.4, shoulderR: 10.4, arch: 1, headX: 7, headY: 3.5, hindFoot: 5, frontFoot: -1, tailBase: -0.2, tailCurl: 0.16 };
const STIFF: Pose = { ...STAND, hip: 21, shoulder: 21, length: 33, tailBase: 0, tailCurl: 0 };

const POSE_KEYS = Object.keys(STAND) as (keyof Pose)[];

/** 有慣性的數值：朝目標加速，會衝過頭再回來。 */
class Spring {
  v = 0;
  target: number;
  constructor(
    public x: number,
    private k = 190,
    private c = 19,
  ) {
    this.target = x;
  }
  step(dt: number) {
    this.v += ((this.target - this.x) * this.k - this.v * this.c) * dt;
    this.x += this.v * dt;
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => t * t * (3 - 2 * t);
const rand = (a: number, b: number) => a + Math.random() * (b - a);

type Script = Generator<void, void, void>;
type Point = readonly [number, number];
interface Spot {
  left: number;
  right: number;
  y: number;
}

const W = 260;
const H = 300;
const OX = 130;
const OY = 130;
const LINE = 1.95;
/** 骨架的單位換成畫面大小。 */
const SIZE = 0.86;
/** 躲在邊緣後面時，要往下沉多少才完全看不到。 */
const HIDDEN = 58;
const TAIL_N = 9;
const PIXEL = 2;

export class LiveCat {
  private raf = 0;
  private dt = 1 / 60;
  private last = 0;
  private time = 0;
  private script: Script;
  private queued: (() => Script) | null = null;
  private present = false;
  private leaving = false;
  /** 往落腳的邊緣後面沉多少，大於 0 時邊緣以下看不到。 */
  private sink = 0;
  private behind = false;
  private impatient = false;
  /** 收據和紙團輪流玩，第一次先扯收據。 */
  private slipNext = false;
  private actedAt = 0;
  private visits = 0;

  private spot: SpotName = "home";
  /** 站著時相對於落腳處左緣的位置。 */
  private x = 0;
  private world: Point = [0, 0];
  private air: Point | null = null;
  private speed = 0;
  private gait = 0;
  private running = false;

  private pose = Object.fromEntries(POSE_KEYS.map((key) => [key, new Spring(SIT[key])])) as Record<keyof Pose, Spring>;
  private turn = new Spring(1, 90, 17);
  private yaw = new Spring(0, 120, 17);
  private pitch = new Spring(0, 120, 17);
  private tilt = new Spring(0, 130, 13);
  private lean = new Spring(0, 160, 18);
  /** 兩隻前腳伸過頭頂抓著東西，0 到 1。 */
  private hang = new Spring(0, 200, 24);
  private lids = new Spring(1, 260, 28);
  private paw = new Spring(0, 200, 20);
  /** 往前伸手拍，跟舔手用的 paw 是同一隻腳。 */
  private swat = new Spring(0, 420, 26);
  private ball: { el: SVGElement; x: Spring } | null = null;
  private mouth = new Spring(0, 300, 22);
  /** 嘴巴拉鍊拉上的比例。 */
  private zip = 0;
  /** 飛向嘴巴的選票，位置以腳下為原點。 */
  private ballot: { x: number; y: number; turn: number; size: number; crumpled?: boolean } | null = null;
  /** 被扯的收據：往下拉多少、歪多少。 */
  private slip: { el: HTMLElement; tilt: number; sag: Spring; sway: Spring } | null = null;
  /** 背上的包袱，y 是離背多高，0 就是背著。 */
  private bundle: Spring | null = null;
  /** 演完留在結果卡片裡。 */
  private settled: "passed" | "failed" | null = null;
  /** 在場的時候認定腳下的元素，標記換到別的元素也不會瞬間移動。 */
  private held = new Map<SpotName, HTMLElement>();
  private walk = new Spring(0, 120, 20);
  private puff = new Spring(0, 200, 16);
  private tail = Array.from({ length: TAIL_N }, () => 0);

  private knead = 0;
  private kneadPhase = 0;
  private lickPhase = 0;
  private wiggle = 0;
  private shake = 0;
  private stiff = false;
  private dead = false;
  private earFlick = 0;
  private nextBlink = 2;
  private blink = 0;
  private note = false;
  /** 紙條還插在按鈕裡，只畫露出來的部分。 */
  private noteInSlot = false;
  private tapped: { x: number; at: number } | null = null;
  private beam = 0;
  private look: Point | null = null;
  private pointer: Point | null = null;
  private pointerAt = -10;
  /** 不看手指的位置，免得視線洩漏按了哪一顆。 */
  private discreet = false;

  /** 0 是塗鴉貓，1 是機器貓，中間值代表從腳往上變到哪。 */
  private robot = 0;
  private robotTarget = 0;
  private smoke: { x: number; y: number; life: number }[] = [];
  private paper: HTMLElement | null = null;
  private frozen = 0;

  private readonly ctx: CanvasRenderingContext2D;
  private readonly small = document.createElement("canvas");
  private readonly smallCtx: CanvasRenderingContext2D;
  private readonly colors: { ink: string; fill: string; led: string };
  private readonly dpr = Math.min(3, window.devicePixelRatio || 1);
  private readonly abort = new AbortController();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly stage: HTMLElement,
    private readonly root: HTMLElement,
    private readonly habit: CatHabit,
  ) {
    canvas.width = W * this.dpr;
    canvas.height = H * this.dpr;
    canvas.style.width = `${W}px`;
    canvas.style.height = `${H}px`;
    this.small.width = Math.ceil(W / PIXEL);
    this.small.height = Math.ceil(H / PIXEL);
    this.ctx = canvas.getContext("2d")!;
    this.smallCtx = this.small.getContext("2d", { willReadFrequently: true })!;
    const css = getComputedStyle(root);
    this.colors = {
      ink: css.getPropertyValue("--text").trim() || "#f5f5f7",
      fill: css.getPropertyValue("--bg").trim() || "#111113",
      led: css.getPropertyValue("--accent").trim() || "#4c8dff",
    };
    this.script = this.away();
    const signal = this.abort.signal;
    window.addEventListener("pointermove", (e) => this.notice(e), { signal, passive: true });
    window.addEventListener("pointerdown", (e) => this.touch(e), { signal, passive: true });
    window.addEventListener("keydown", () => (this.actedAt = this.time), { signal, passive: true });
    window.addEventListener("scroll", () => (this.actedAt = this.time), { signal, passive: true });
    this.raf = requestAnimationFrame(this.frame);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.abort.abort();
    if (this.ball) {
      this.ball.el.style.transform = "";
    }
    if (this.slip) {
      this.slip.el.style.translate = "";
      this.slip.el.style.rotate = "";
    }
    this.releasePaper();
  }

  // ---- 外面發生的事 ----

  cue(cue: CatCue) {
    if (cue === "idle") {
      if (this.present && !this.leaving) {
        this.play(() => this.leave());
      }
      return;
    }
    const scripts: Record<Exclude<CatCue, "idle">, () => Script> = {
      fetch: () => this.fetchNote(),
      boot: () => this.boot(),
      scan: () => this.scan(),
      print: () => this.print(false),
      confused: () => this.print(true),
      crash: () => this.crash(),
      nope: () => this.nope(),
      gulp: () => this.gulp(),
      ready: () => this.tapButton(),
      passed: () => this.spit("passed"),
      failed: () => this.spit("failed"),
    };
    if (cue === "boot") {
      this.impatient = false;
    }
    if ((cue === "print" || cue === "confused") && !this.impatient) {
      this.holdPaper();
    }
    this.play(scripts[cue]);
  }

  /** 使用者不想等，清單直接全部露出來。 */
  releasePaper() {
    if (this.paper) {
      this.paper.style.clipPath = "";
      this.paper = null;
    }
  }

  private play(make: () => Script) {
    // 人在半空中就先落地，再做下一件事
    if (this.air) {
      this.queued = make;
      return;
    }
    this.queued = null;
    this.reset();
    this.script = make();
  }

  private reset() {
    this.leaving = false;
    this.knead = 0;
    this.wiggle = 0;
    this.shake = 0;
    this.beam = 0;
    this.running = false;
    this.stiff = false;
    this.note = false;
    this.noteInSlot = false;
    this.paw.target = 0;
    this.swat.target = 0;
    this.hang.target = 0;
    this.mouth.target = 0;
    this.zip = 0;
    this.ballot = null;
    this.tilt.target = 0;
    this.dead = false;
    this.puff.target = 0;
    this.lids.target = 1;
    this.look = null;
  }

  private notice(event: PointerEvent) {
    const box = this.stage.getBoundingClientRect();
    this.pointer = [event.clientX - box.left, event.clientY - box.top];
    this.pointerAt = this.time;
  }

  private touch(event: PointerEvent) {
    // 清單還沒踩完就點下去，代表不想等
    this.releasePaper();
    this.impatient = this.robotTarget > 0;
    this.actedAt = this.time;
    this.notice(event);
    this.tapped = this.pointer && { x: this.pointer[0], at: this.time };
    const rehearsing = this.habit.kind === "none" && !this.settled;
    if (!this.pointer || !this.present || this.air || this.robotTarget > 0 || rehearsing) {
      return;
    }
    const [x, y] = this.world;
    if (Math.abs(this.pointer[0] - x) < 28 && this.pointer[1] < y + 2 && this.pointer[1] > y - 48) {
      const from = this.pointer[0];
      const { settled } = this;
      this.play(() => (settled ? this.settle(settled, true) : this.poked(from)));
    }
  }

  // ---- 落腳處 ----

  private find(name: SpotName): Spot | null {
    const held = this.present ? this.held.get(name) : undefined;
    const el = held?.isConnected
      ? held
      : this.root.querySelector<HTMLElement>(`[data-cat="${name}"]`);
    // 收起來的區塊還有寬度，但牠不能站在看不見的地方
    if (!el || el.closest('[aria-hidden="true"]')) {
      return null;
    }
    const box = el.getBoundingClientRect();
    if (box.width === 0) {
      return null;
    }
    this.held.set(name, el);
    const stage = this.stage.getBoundingClientRect();
    const inset = Number(el.dataset.catInset ?? 0) * box.width;
    return {
      left: box.left - stage.left + inset,
      right: box.right - stage.left - inset,
      y: (el.dataset.catEdge === "bottom" ? box.bottom : box.top) - stage.top - Number(el.dataset.catLift ?? 0),
    };
  }

  /** 頭在畫面上的實際位置，視線、光和叼東西都從這裡算。 */
  private headAt(): Point {
    const p = this.pose;
    return [
      this.world[0] + this.turn.x * (p.length.x / 2 + p.headX.x) * SIZE,
      this.world[1] - (p.shoulder.x + p.headY.x) * SIZE,
    ];
  }

  /** 看向真的提示條，不是憑感覺看一個方向。 */
  private lookAt(name: "mismatch" | "error") {
    const box = this.root.querySelector(`[data-cat-look="${name}"]`)?.getBoundingClientRect();
    if (box) {
      const stage = this.stage.getBoundingClientRect();
      this.look = [box.left - stage.left + box.width * 0.35, box.top - stage.top + box.height / 2];
    }
  }

  private width() {
    const spot = this.find(this.spot);
    return spot ? spot.right - spot.left : 200;
  }

  // ---- 動作 ----

  private to(pose: Pose) {
    for (const key of POSE_KEYS) {
      this.pose[key].target = pose[key];
    }
  }

  private *wait(seconds: number, each?: (t: number) => void): Script {
    for (let t = 0; t < seconds; t += this.dt) {
      each?.(t);
      yield;
    }
  }

  private *face(direction: number): Script {
    this.turn.target = direction;
    for (let t = 0; t < 0.6 && this.turn.x * direction < 0.55; t += this.dt) {
      yield;
    }
  }

  private *walkTo(goal: number, top: number, pose: Pose = STAND): Script {
    this.to(pose);
    this.running = top > 170;
    for (let t = 0; t < 6; t += this.dt) {
      const gap = goal - this.x;
      if (Math.abs(gap) < 2) {
        break;
      }
      const direction = Math.sign(gap);
      this.turn.target = direction;
      // 還沒轉過身之前不會倒著滑
      const facing = clamp(this.turn.x * direction, 0, 1);
      const standing = clamp((this.pose.hip.x - 12) / 6, 0, 1);
      const wanted = direction * Math.min(top, 14 + Math.abs(gap) * 5) * facing * standing;
      this.speed += clamp(wanted - this.speed, -900 * this.dt, 620 * this.dt * (top > 170 ? 2 : 1));
      this.x += this.speed * this.dt;
      yield;
    }
    this.speed = 0;
    this.running = false;
  }

  private *jump(name: SpotName, goalRatio: number): Script {
    const target = this.find(name);
    if (!target) {
      return;
    }
    const goalX = () => {
      const spot = this.find(name) ?? target;
      return [mix(spot.left, spot.right, goalRatio), spot.y] as const;
    };
    const [aimX, aimY] = goalX();
    this.look = [aimX, aimY];
    const direction = Math.sign(aimX - this.world[0]) || 1;
    this.to(CROUCH);
    yield* this.face(direction);
    // 起跳前壓低，扭兩下屁股
    yield* this.wait(0.26, (t) => {
      this.wiggle = Math.sin(t * 46) * 2.2;
    });
    this.wiggle = 0;

    const start = this.world;
    const rise = Math.max(26, start[1] - aimY + 24);
    const drop = Math.max(8, aimY - (start[1] - rise));
    const gravity = 1500;
    const up = Math.sqrt((2 * rise) / gravity);
    const total = up + Math.sqrt((2 * drop) / gravity);
    let follow = name === "preview";
    this.air = start;
    this.pose.hip.v += 130;
    this.pose.shoulder.v += 170;
    this.to(AIR);
    for (let t = 0; t < total; t += this.dt) {
      const p = t / total;
      const [gx, gy] = goalX();
      const vy = -gravity * up + gravity * t;
      const y = start[1] - gravity * up * t + 0.5 * gravity * t * t + (gy - aimY) * p;
      this.air = [mix(start[0], gx, p), y];
      this.lean.target = clamp(vy / 900, -0.6, 0.6) * direction;
      if (follow && vy > 120) {
        // 開始往下掉，畫面才跟著牠捲
        follow = false;
        this.paper?.scrollIntoView({ block: "center", behavior: "smooth" });
      }
      if (p > 0.62) {
        this.pose.hindFoot.target = -4;
        this.pose.frontFoot.target = 9;
      }
      yield;
    }
    const spot = this.find(name) ?? target;
    this.spot = name;
    this.x = mix(spot.left, spot.right, goalRatio) - spot.left;
    this.air = null;
    this.lean.target = 0;
    this.look = null;
    // 落地的重量壓在前腳，再彈回來
    this.to(CROUCH);
    this.pose.shoulder.v -= 210;
    this.pose.hip.v -= 90;
    this.pose.headY.v -= 90;
    if (this.queued) {
      const next = this.queued;
      this.queued = null;
      this.reset();
      this.script = next();
      return;
    }
    yield* this.wait(0.13);
    this.to(STAND);
    yield* this.wait(0.12);
  }

  /** 直接放到畫面外的起點，這時候還看不到牠。 */
  private place(name: SpotName, x: number, direction: number) {
    this.present = true;
    this.spot = name;
    this.x = x;
    this.speed = 0;
    this.turn.x = direction;
    this.turn.target = direction;
    this.turn.v = 0;
    this.to(STAND);
    for (const key of POSE_KEYS) {
      this.pose[key].x = STAND[key];
      this.pose[key].v = 0;
    }
  }

  /** 邊緣一路接到螢幕邊才從旁邊走進來，不然會像走在半空中。 */
  private reachesEdge(spot: Spot) {
    return spot.left < 40;
  }

  /** 進場。side 是從哪一側來，-1 是左邊。 */
  private *enter(name: SpotName, side: number, landing?: number): Script {
    const spot = this.find(name);
    if (!spot) {
      return;
    }
    const width = spot.right - spot.left;
    if (this.reachesEdge(spot)) {
      const outside = spot.left + 40;
      this.place(name, side < 0 ? -outside : width + outside, -side);
      return;
    }
    // 從邊緣後面跳上來
    this.place(name, landing ?? width * (side < 0 ? 0.1 : 0.9), -side);
    this.behind = true;
    this.to(AIR);
    yield* this.arc((t) => HIDDEN - 430 * t + 850 * t * t, (y, vy) => {
      if (vy > 0) {
        this.behind = false;
      }
      return vy > 0 && y >= 0;
    });
    this.to(CROUCH);
    this.pose.shoulder.v -= 170;
    yield* this.wait(0.12);
    this.to(STAND);
  }

  /** 原地垂直跳的那一段，y 是相對於邊緣的高度，往下為正。 */
  private *arc(height: (t: number) => number, done: (y: number, vy: number) => boolean): Script {
    let before = height(0);
    for (let t = this.dt; t < 1.5; t += this.dt) {
      const y = height(t);
      const finished = done(y, y - before);
      before = y;
      this.sink = finished ? 0 : y;
      if (finished) {
        return;
      }
      yield;
    }
  }

  /** 退場，然後回到畫面外等。 */
  private *leave(): Script {
    this.reset();
    this.leaving = true;
    this.robotTarget = 0;
    const spot = this.find(this.spot);
    if (spot && this.sink > 0) {
      yield* this.duck();
    } else if (spot && this.reachesEdge(spot)) {
      const width = spot.right - spot.left;
      const right = this.x > width / 2;
      yield* this.walkTo(right ? width + spot.left + 44 : -spot.left - 44, 250);
    } else if (spot) {
      this.to(CROUCH);
      yield* this.wait(0.16);
      this.to(AIR);
      yield* this.arc((t) => -330 * t + 900 * t * t, (y, vy) => {
        if (vy > 0) {
          this.behind = true;
        }
        return y > HIDDEN;
      });
    }
    this.present = false;
    this.behind = false;
    this.sink = 0;
    yield* this.away();
  }

  private *duck(): Script {
    this.behind = true;
    for (let speed = 40; this.sink < HIDDEN; speed += 900 * this.dt) {
      this.sink += speed * this.dt;
      yield;
    }
  }

  /** 在畫面外。沒人在操作的時候才偶爾出來。 */
  private *away(): Script {
    this.discreet = false;
    this.pointer = null;
    this.present = false;
    this.leaving = false;
    this.robotTarget = 0;
    this.robot = 0;
    while (this.habit.kind === "none") {
      yield;
    }
    yield* this.wait(this.visits === 0 ? rand(...this.habit.first) : rand(28, 55));
    while (this.shouldStayAway()) {
      yield* this.wait(1);
    }
    this.visits += 1;
    if (this.habit.kind === "paper") {
      this.slipNext = !this.slipNext;
      yield* this.slipNext ? this.tugSlip() : this.playBall();
      yield* this.leave();
      return;
    }
    const pick = Math.random();
    if (pick < 0.5 || this.habit.kind === "peek") {
      yield* this.peek();
    } else if (pick < 0.7) {
      yield* this.passBy();
    } else if (pick < 0.85) {
      yield* this.pounce();
    } else {
      yield* this.visit();
    }
    yield* this.leave();
  }

  /** 有人在操作、開著視窗，或那條邊不在畫面裡，就不要出來。 */
  private shouldStayAway() {
    const spot = this.find("home");
    const dialog = document.querySelector('[role="dialog"]');
    if (!spot || (dialog && !dialog.contains(this.root))) {
      return true;
    }
    // 結果卡片裡已經有一隻了
    if (this.root.querySelector('[data-cat="stage"]')) {
      return true;
    }
    const top = spot.y + this.stage.getBoundingClientRect().top;
    return (
      top < 60 ||
      top > window.innerHeight ||
      this.time - this.actedAt < Math.min(3, this.habit.first[0]) ||
      Boolean(document.activeElement?.matches("input, textarea"))
    );
  }

  /** 走進來撥一下紙團，紙團滾開又滾回來。 */
  private *playBall(): Script {
    const spot = this.find("home");
    const el = this.root.querySelector<SVGElement>('[data-cat="home"] svg');
    if (!spot || !el) {
      return;
    }
    this.ball = { el, x: new Spring(0, 24, 3) };
    this.place("home", -spot.left - 44, 1);
    yield* this.walkTo(-25, 150);
    this.to(CROUCH);
    this.look = [spot.left + 50, spot.y - 40];
    yield* this.wait(0.5);
    yield* this.wait(0.42, (t) => {
      this.wiggle = Math.sin(t * 40) * 2;
    });
    this.wiggle = 0;
    const rolling = this.ball.x;
    const follow = () => {
      this.look = [spot.left + 50 + rolling.x * 5, spot.y - 40];
    };
    for (const force of [75, 165]) {
      this.swat.target = 1;
      yield* this.wait(0.09);
      rolling.v += force;
      yield* this.wait(0.08);
      this.swat.target = 0;
      yield* this.wait(0.8, follow);
    }
    // 紙團滾回來，往後縮一下
    this.to({ ...CROUCH, headX: 7 });
    yield* this.wait(0.7);
    this.look = null;
    this.to(STAND);
    yield* this.wait(0.2);
  }

  /** 跳上去抓住收據的鋸齒邊，掛著扯，撕下一條叼走。 */
  private *tugSlip(): Script {
    const floor = this.find("home");
    const el = this.root.querySelector<HTMLElement>('[data-cat="slip"]');
    const edge = this.find("slip");
    if (!floor || !el || !edge) {
      return;
    }
    const tilt = this.slip?.tilt ?? (parseFloat(getComputedStyle(el).rotate) || 0);
    const slip = { el, tilt, sag: new Spring(0, 150, 7), sway: new Spring(0, 60, 4) };
    this.place("home", -floor.left - 44, 1);
    yield* this.walkTo(-20, 150);
    // 抬頭看好位置，扭兩下屁股
    const gripX = edge.left + 46;
    this.look = [gripX, edge.y];
    yield* this.wait(0.45);
    this.to(CROUCH);
    yield* this.wait(0.5, (t) => {
      this.wiggle = t > 0.16 ? Math.sin(t * 46) * 2.2 : 0;
    });
    this.wiggle = 0;

    // 抓著的那一點不動，身體繞著它晃
    const grip = (): Point => {
      const now = this.find("slip") ?? edge;
      return [gripX, now.y - 3];
    };
    const hangAt = (): Point => {
      const reach = this.pose.length.x / 2 + ARM;
      const side = 18 - this.pose.shoulder.x - this.pose.headY.x;
      const [cos, sin] = [Math.cos(this.lean.x), Math.sin(this.lean.x)];
      const [x, y] = grip();
      return [x - SIZE * (reach * cos - side * sin), y - SIZE * (-18 + reach * sin + side * cos)];
    };
    const start = this.world;
    this.air = start;
    this.pose.hip.v += 130;
    this.pose.shoulder.v += 170;
    this.to(HANG);
    this.hang.target = 1;
    this.lean.target = -Math.PI / 2;
    const flight = 0.42;
    yield* this.wait(flight, (t) => {
      const p = clamp(t / flight, 0, 1);
      const [x, y] = hangAt();
      this.air = [mix(start[0], x, p), mix(start[1], y, 1 - (1 - p) * (1 - p))];
    });
    this.slip = slip;
    slip.sag.target = 9;
    slip.sag.v = 190;
    slip.sway.v = 14;
    const swing = (t: number) => {
      this.lean.target = -Math.PI / 2 + Math.sin(t * 6.4) * 0.3 * Math.exp(-t * 0.5);
      this.air = hangAt();
    };
    yield* this.wait(1.25, swing);
    // 往下扯三下，一下比一下用力
    for (const force of [150, 210, 300]) {
      slip.sag.v += force;
      slip.sway.v += force * 0.05;
      this.pose.hindFoot.v += 90;
      this.pose.length.v -= 60;
      this.puff.target = 0.35;
      yield* this.wait(0.36, () => {
        this.lean.target = -Math.PI / 2;
        this.air = hangAt();
      });
    }
    // 撕下來了，收據彈回去，牠掉下來
    this.puff.target = 0;
    this.hang.target = 0;
    slip.sag.target = 0;
    slip.sag.v = -260;
    this.note = true;
    const from = this.world;
    const landing = () => {
      const now = this.find("home") ?? floor;
      return [now.left - 24, now.y] as const;
    };
    this.to(AIR);
    this.lean.target = 0;
    const fall = Math.sqrt((2 * Math.max(20, landing()[1] - from[1])) / 1500);
    for (let t = 0; t < fall; t += this.dt) {
      const p = t / fall;
      this.air = [mix(from[0], landing()[0], p), mix(from[1], landing()[1], p * p)];
      yield;
    }
    this.air = null;
    this.x = -24;
    this.to(CROUCH);
    this.pose.shoulder.v -= 210;
    this.pose.hip.v -= 120;
    yield* this.wait(0.3);
    // 看一眼有沒有人發現，叼著跑
    this.to(STAND);
    this.look = [this.world[0] + 120, this.world[1] - 60];
    yield* this.wait(0.55);
    const going = this.leave();
    going.next();
    this.note = true;
    yield* going;
  }

  /** 揭曉：憋著憋著憋不住，把結果吐到卡片上，然後跳進卡片裡待著。 */
  private *spit(outcome: "passed" | "failed"): Script {
    const card = this.find("card");
    const word = this.root.querySelector('[data-cat-look="word"]')?.getBoundingClientRect();
    if (!card || !word) {
      this.habit.onLand?.();
      return;
    }
    const stage = this.stage.getBoundingClientRect();
    const goal: Point = [word.left - stage.left + word.width / 2, word.top - stage.top + word.height / 2];
    this.zip = 1;
    yield* this.rise(
      clamp(goal[0] - card.left + 104, 40, (card.right - card.left) * 0.82),
      -1,
      0.5,
      5,
      "card",
    );
    // 嘴巴拉著，越抖越大力
    this.lids.target = 1.15;
    yield* this.wait(1.15, (t) => {
      const effort = t / 1.15;
      this.shake = Math.sin(t * 90) * 2.2 * effort;
      this.puff.target = effort * 0.7;
      this.tilt.target = Math.sin(t * 9) * 0.12;
      this.pose.shoulder.target = SIT.shoulder - 5 * effort;
    });
    this.shake = 0;
    this.tilt.target = 0;
    this.zip = 0;
    this.puff.target = 0;
    this.mouth.x = 0.8;
    this.mouth.target = 1.2;
    this.look = goal;
    this.pose.shoulder.target = SIT.shoulder;
    this.pose.headX.v += 190;
    this.pose.shoulder.v += 120;
    const mouth = this.headAt();
    const flight = 0.4;
    yield* this.wait(flight, (t) => {
      const p = clamp(t / flight, 0, 1);
      this.ballot = {
        x: mix(mouth[0], goal[0], p) - this.world[0],
        y: mix(mouth[1] + 6, goal[1], p) - Math.sin(p * Math.PI) * 26 - this.world[1],
        turn: -p * 9,
        size: 0.7 + p * 0.6,
        crumpled: true,
      };
    });
    this.ballot = null;
    this.habit.onLand?.();
    this.mouth.target = 0;
    // 吐完鬆一口氣，看看自己吐了什麼
    this.lids.target = 0.1;
    yield* this.wait(0.45);
    this.lids.target = 1;
    yield* this.wait(0.7);
    // 爬上邊緣，跳進卡片
    this.to(CROUCH);
    const { sink } = this;
    this.behind = false;
    yield* this.wait(0.16, (t) => {
      this.sink = sink * (1 - t / 0.16);
    });
    this.sink = 0;
    yield* this.jump("stage", 0.42);
    yield* this.settle(outcome, false);
  }

  /** 留在卡片裡。成立就背著包袱在門口等，不成立就睡。 */
  private *settle(outcome: "passed" | "failed", poked: boolean): Script {
    this.settled = outcome;
    if (outcome === "failed") {
      if (poked) {
        // 睜眼看一下是誰，再睡回去
        this.lids.target = 0.7;
        yield* this.wait(1.1);
      } else {
        yield* this.walkTo(this.width() * 0.7, 70);
        yield* this.face(-1);
        yield* this.wait(0.2);
      }
      this.to(LOAF);
      this.lids.target = 0.45;
      yield* this.wait(0.7);
      this.lids.target = 0.08;
      this.tilt.target = 0.1 * this.turnSide();
      const nap = () => {
        this.look = [this.world[0] + this.turnSide() * 40, this.world[1] + 20];
      };
      while (true) {
        yield* this.wait(rand(10, 16), nap);
        // 耳朵動一下，微微睜眼，沒事就繼續睡
        this.earFlick = 1;
        this.lids.target = 0.5;
        yield* this.wait(0.9, nap);
        this.lids.target = 0.08;
      }
    }
    if (!this.bundle) {
      // 包袱從上面掉到背上，被壓得沉一下
      this.look = [this.world[0], this.world[1] - 120];
      yield* this.wait(0.4);
      this.bundle = new Spring(110, 0, 0);
      while (this.bundle.x > 0) {
        this.bundle.v -= 1500 * this.dt;
        yield;
      }
      this.bundle = new Spring(0, 260, 14);
      this.pose.hip.v -= 230;
      this.pose.shoulder.v -= 200;
      this.look = null;
      yield* this.wait(0.45);
      yield* this.walkTo(this.width() * 0.62, 80);
    } else if (poked) {
      this.pose.hip.v += 150;
      this.pose.shoulder.v += 190;
      this.bundle.v += 160;
      yield* this.wait(0.4);
    }
    // 到門口了，回頭看你跟上來沒有
    this.to({ ...STAND, tailBase: 0.35, tailCurl: 0.16 });
    while (true) {
      this.look = [this.world[0] - 160, this.world[1] - 40];
      yield* this.wait(rand(1.6, 2.6));
      this.look = null;
      this.tilt.target = 0.18;
      yield* this.wait(rand(1, 1.8));
      this.tilt.target = 0;
    }
  }

  /** 代碼不對：從輸入框後面探頭，搖搖頭。 */
  private *nope(): Script {
    if (this.present) {
      yield* this.vanish();
    }
    const spot = this.find("home");
    if (!spot) {
      return;
    }
    yield* this.rise((spot.right - spot.left) * 0.8, -1, 0.42);
    this.lids.target = 0.45;
    yield* this.wait(0.95, (t) => {
      this.look = [this.world[0] + Math.sin(t * 17) * 90, this.world[1] - 20];
    });
    this.look = null;
    yield* this.wait(0.35);
  }

  /**
   * 投完票：從題目後面冒出來，接住選票吞掉，嘴巴拉上。
   * 位置、方向、節奏都不看投了什麼，旁人從牠身上看不出答案。
   */
  private *gulp(): Script {
    this.discreet = true;
    if (this.present) {
      yield* this.vanish();
    }
    const spot = this.find("home");
    if (!spot) {
      return;
    }
    const width = spot.right - spot.left;
    const x = [0.78, 0.5, 0.2].map((part) => width * part).find((at) => !this.coversTitle(spot, at));
    yield* this.rise(x ?? width * 0.78, -1, 0.4, 5);
    this.mouth.target = 1;
    const from: Point = [-74, 44];
    yield* this.wait(0.55, (t) => {
      const p = clamp(t / 0.5, 0, 1);
      const [headX, headY] = this.headAt();
      const to: Point = [headX - this.world[0], headY - this.world[1] + 6];
      this.ballot = {
        x: mix(from[0], to[0], p),
        y: mix(from[1], to[1], p) - Math.sin(p * Math.PI) * 34,
        turn: p * 5,
        size: 1 - Math.max(0, p - 0.75) * 2.4,
      };
      this.look = [this.world[0] + this.ballot.x, this.world[1] + this.ballot.y];
    });
    this.ballot = null;
    this.look = null;
    // 嚼兩下，吞下去
    this.lids.target = 0.1;
    yield* this.wait(0.55, (t) => {
      this.mouth.target = Math.max(0, Math.sin(t * 24)) * 0.4;
    });
    this.mouth.target = 0;
    this.pose.shoulder.v -= 90;
    yield* this.wait(0.22);
    this.lids.target = 1.1;
    yield* this.wait(0.42, (t) => {
      this.zip = clamp(t / 0.34, 0, 1);
    });
    // 裝沒事
    for (const direction of [1, -1]) {
      this.look = [this.world[0] + direction * 130, this.world[1] - 50];
      yield* this.wait(0.42);
    }
    const zipped = this.zip;
    const going = this.leave();
    going.next();
    this.zip = zipped;
    yield* going;
  }

  /** 可以揭曉了：走到按鈕上面，低頭拍兩下。 */
  private *tapButton(): Script {
    const button = this.root.querySelector('[data-cat-look="reveal"]')?.getBoundingClientRect();
    const spot = this.find("home");
    if (this.present || !button || !spot) {
      return;
    }
    const stage = this.stage.getBoundingClientRect();
    const target: Point = [button.left + button.width / 2 - stage.left, button.top - stage.top];
    yield* this.enter("home", 1);
    yield* this.walkTo(target[0] - spot.left + 18, 130);
    yield* this.face(-1);
    this.to(PEER);
    this.look = target;
    yield* this.wait(0.5);
    for (let i = 0; i < 2; i += 1) {
      this.swat.target = 1;
      yield* this.wait(0.13);
      this.swat.target = 0;
      yield* this.wait(0.22);
    }
    yield* this.wait(0.7);
  }

  /** 只探出頭和前腳，左右看看就縮回去。 */
  private *peek(): Script {
    const spot = this.find("home");
    if (!spot) {
      return;
    }
    const first = Math.random() < 0.5 ? -1 : 1;
    const at = (side: number) =>
      (spot.right - spot.left) * (side < 0 ? rand(0.12, 0.25) : rand(0.75, 0.88));
    const choice = [first, -first]
      .map((side) => ({ side, x: at(side) }))
      .find(({ x }) => !this.coversTitle(spot, x));
    if (!choice) {
      return;
    }
    const { side, x } = choice;
    yield* this.rise(x, -side, 0.9);
    for (const direction of [side, -side]) {
      this.look = [this.world[0] + direction * 120, this.world[1] - 40];
      yield* this.wait(rand(0.6, 1));
    }
    this.look = null;
  }

  /** 在這裡探頭會不會蓋到標題的字。 */
  private coversTitle(spot: Spot, x: number) {
    const stage = this.stage.getBoundingClientRect();
    const centre = stage.left + spot.left + x;
    const edge = stage.top + spot.y;
    return [...this.root.querySelectorAll("h1")].some((title) => {
      const text = document.createRange();
      text.selectNodeContents(title);
      return [...text.getClientRects()].some(
        (line) =>
          line.right > centre - 34 &&
          line.left < centre + 34 &&
          line.bottom > edge - 42 &&
          line.top < edge,
      );
    });
  }

  /** 從邊緣後面慢慢升起來，depth 是停下來時還藏在後面的高度。 */
  private *rise(
    x: number,
    direction: number,
    seconds: number,
    depth = 17,
    spot: SpotName = "home",
  ): Script {
    this.place(spot, x, direction);
    this.behind = true;
    this.sink = HIDDEN;
    this.to(SIT);
    for (const key of POSE_KEYS) {
      this.pose[key].x = SIT[key];
    }
    // 尾巴收在後面，只露出頭
    this.pose.tailBase.x = -1.3;
    this.pose.tailBase.target = -1.3;
    this.pose.tailCurl.x = 0;
    this.pose.tailCurl.target = 0;
    this.tail.fill(-1.3);
    const rise = new Spring(HIDDEN, 90, 15);
    rise.target = depth;
    yield* this.wait(seconds, () => {
      rise.step(this.dt);
      this.sink = rise.x;
    });
  }

  /** 路過，半路停下來看一眼。 */
  private *passBy(): Script {
    const side = Math.random() < 0.5 ? -1 : 1;
    yield* this.enter("home", side);
    const width = this.width();
    yield* this.walkTo(width * (side < 0 ? rand(0.3, 0.55) : rand(0.45, 0.7)), 85);
    this.look = [this.world[0], this.world[1] - 50];
    yield* this.wait(rand(0.7, 1.2));
    this.look = null;
    yield* this.walkTo(width * (side < 0 ? 0.92 : 0.08), 110);
  }

  /** 路過時看到什麼，壓低身體撲過去，撲了個空。 */
  private *pounce(): Script {
    const side = Math.random() < 0.5 ? -1 : 1;
    yield* this.enter("home", side);
    const width = this.width();
    yield* this.walkTo(width * (side < 0 ? rand(0.25, 0.45) : rand(0.55, 0.75)), 85);
    const goal = clamp(this.x - side * 56, 20, width - 20);
    this.to(CROUCH);
    this.look = [this.world[0] - side * 90, this.world[1] - 8];
    yield* this.wait(0.5);
    yield* this.jump("home", goal / width);
    yield* this.wait(rand(0.5, 0.9));
  }

  /** 進來坐一下，舔舔手。 */
  private *visit(): Script {
    const side = Math.random() < 0.5 ? -1 : 1;
    yield* this.enter("home", side);
    yield* this.walkTo(this.width() * (side < 0 ? 0.2 : 0.8), 80);
    yield* this.lick();
    this.to(STRETCH);
    this.lids.target = 0.1;
    yield* this.wait(0.8);
    this.lids.target = 1;
  }

  private *lick(): Script {
    this.to(SIT);
    yield* this.wait(0.35);
    this.paw.target = 1;
    this.lids.target = 0.12;
    this.look = [this.world[0] + this.turn.target * 14, this.world[1] + 16];
    yield* this.wait(rand(1.5, 2.3), (t) => {
      this.lickPhase = t * 11;
      this.tilt.target = 0.12 + Math.sin(t * 11) * 0.09;
    });
    this.paw.target = 0;
    this.lids.target = 1;
    this.tilt.target = 0;
    this.look = null;
    yield* this.wait(rand(0.6, 1.2));
  }

  private *poked(from: number): Script {
    // 先拍回去，再溜走
    const side = Math.sign(from - this.world[0]) || 1;
    this.to(SIT);
    this.look = [from, this.world[1] - 20];
    this.puff.target = 0.5;
    yield* this.face(side);
    for (let i = 0; i < 2; i += 1) {
      this.swat.target = 1;
      yield* this.wait(0.12);
      this.swat.target = 0;
      yield* this.wait(0.1);
    }
    this.puff.target = 0;
    yield* this.leave();
  }

  private *fetchNote(): Script {
    if (this.present) {
      yield* this.vanish();
    }
    const spot = this.find("prompt");
    if (!spot) {
      return;
    }
    // 從手指按的那一側來，叼的就是按下去的那個位置，用鍵盤按的話是右邊的複製圖示
    const width = spot.right - spot.left;
    const recent = this.tapped && this.time - this.tapped.at < 1.5;
    const tap = clamp(recent ? this.tapped!.x - spot.left : width - 24, 20, width - 20);
    const side = tap > width / 2 ? 1 : -1;
    const reach = (PEER.length / 2 + PEER.headX) * SIZE;
    const stand = tap + side * reach;
    yield* this.enter("prompt", side, stand);
    yield* this.walkTo(stand, 230, PEER);
    // 低頭咬住，往上抽出來
    this.to({ ...PEER, headY: 3 });
    this.look = [spot.left + tap, spot.y + 10];
    yield* this.wait(0.2);
    this.note = true;
    this.noteInSlot = true;
    this.to({ ...STAND, headY: 19 });
    this.look = null;
    yield* this.wait(0.34);
    this.noteInSlot = false;
    const going = this.leave();
    going.next();
    this.note = true;
    yield* going;
  }

  /** 還在別的地方忙的時候又被叫，先躲到邊緣後面。 */
  private *vanish(): Script {
    yield* this.duck();
    this.present = false;
    this.behind = false;
    this.sink = 0;
  }

  private *boot(): Script {
    this.robotTarget = 1;
    if (this.present && this.spot !== "text") {
      yield* this.vanish();
      this.robot = 0;
    }
    if (!this.present) {
      // 從第一個字那一側進來，跟讀的方向一樣
      yield* this.enter("text", -1);
    }
    yield* this.walkTo(this.width() * 0.12, 330, PEER);
  }

  private *scan(): Script {
    this.robotTarget = 1;
    if (!this.present) {
      yield* this.enter("text", -1);
    }
    const width = this.width();
    const goal = width * 0.86;
    this.beam = 1;
    // 一邊沿著邊緣走一邊低頭看，光從眼睛照下去
    yield* this.walkTo(goal, Math.abs(goal - this.x) / 0.8, PEER);
    while (true) {
      yield;
    }
  }

  private *print(confused: boolean): Script {
    if (!this.paper || !this.present) {
      this.releasePaper();
      yield* this.leave();
      return;
    }
    this.robotTarget = 1;
    // 從讀完的位置直接往下跳，不折回去
    yield* this.jump("preview", clamp(this.x / this.width(), 0.14, 0.86));
    // 用前腳一下一下把清單踩出來
    this.to({ ...CROUCH, hip: 18, shoulder: 14, headY: 9 });
    this.look = [this.world[0] + this.turn.target * 16, this.world[1] + 60];
    this.knead = 1;
    const steps = 7;
    yield* this.wait(0.84, (t) => {
      this.kneadPhase = (t / 0.84) * steps * Math.PI;
      const done = Math.floor((t / 0.84) * steps) + 1;
      if (this.paper) {
        this.paper.style.clipPath = `inset(-1px -1px ${100 - (done / steps) * 100}% -1px)`;
      }
    });
    this.releasePaper();
    this.knead = 0;
    if (confused) {
      this.to(SIT);
      for (const direction of [-1, 1]) {
        this.lookAt("mismatch");
        this.tilt.target = direction * 0.4;
        yield* this.wait(0.9);
      }
      this.tilt.target = 0;
      this.look = null;
    } else {
      this.look = null;
      this.to(SIT);
      yield* this.wait(0.5);
    }
    yield* this.leave();
  }

  private *crash(): Script {
    if (!this.present) {
      return;
    }
    this.robotTarget = 1;
    this.speed = 0;
    this.stiff = true;
    this.to(STIFF);
    yield* this.wait(0.22, () => {
      this.shake = Math.sin(this.time * 110) * 2.4;
    });
    this.shake = 0;
    // 腿一軟，四腳攤開趴平，頭垂下來冒煙
    this.dead = true;
    this.stiff = false;
    this.to(SPLAT);
    this.pose.hip.v -= 120;
    this.pose.shoulder.v -= 160;
    this.look = [this.headAt()[0], this.world[1] + 30];
    this.tilt.target = 0.16 * this.turnSide();
    yield* this.wait(1.15, (t) => {
      if (t > 0.25 && Math.random() < this.dt * 8) {
        const [headX] = this.headAt();
        this.smoke.push({ x: headX - this.world[0] + rand(-5, 5), y: -24, life: 1 });
      }
      this.shake = t > 0.8 && t < 0.9 ? Math.sin(t * 120) * 1.4 : 0;
    });
    this.dead = false;
    this.shake = 0;
    this.look = null;
    this.robotTarget = 0;
    this.to(CROUCH);
    yield* this.wait(0.35);
    // 甩一甩頭
    this.to(STAND);
    yield* this.wait(0.5, (t) => {
      this.shake = Math.sin(t * 60) * 2.6 * (1 - t * 2);
      this.tilt.target = Math.sin(t * 38) * 0.3;
    });
    this.shake = 0;
    this.tilt.target = 0;
    this.lookAt("error");
    this.to(PEER);
    yield* this.wait(0.6);
    yield* this.leave();
  }

  private turnSide() {
    return this.turn.x < 0 ? -1 : 1;
  }

  private holdPaper() {
    this.releasePaper();
    this.paper = this.root.querySelector<HTMLElement>('[data-cat="preview"]');
    if (this.paper) {
      this.paper.style.clipPath = "inset(-1px -1px 100% -1px)";
    }
  }

  // ---- 每一格 ----

  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const elapsed = this.last ? (now - this.last) / 1000 : 1 / 60;
    this.last = now;
    this.dt = Math.min(elapsed, 1 / 30);
    this.time += this.dt;

    // 站的地方不見了，就跳回還在的地方
    if (this.present && !this.air && this.spot !== "home" && !this.find(this.spot)) {
      const next: SpotName = this.spot === "preview" && this.find("text") ? "text" : "home";
      const spot = this.find(next);
      if (spot) {
        this.spot = next;
        this.x = clamp(this.world[0] - spot.left, 0, spot.right - spot.left);
        this.queued = null;
        this.reset();
        this.script = this.fallTo(next, this.world);
      }
    }
    if (this.present && !this.find("home") && !this.find(this.spot)) {
      // 換到別的步驟了，連站的地方都沒有
      this.air = null;
      this.behind = false;
      this.sink = 0;
      this.script = this.away();
    }
    if (this.ball) {
      const { el, x } = this.ball;
      x.step(this.dt);
      el.style.transform = `translateX(${x.x}px) rotate(${x.x * 0.9}deg)`;
    }
    if (this.slip) {
      const { el, tilt, sag, sway } = this.slip;
      sag.step(this.dt);
      sway.step(this.dt);
      el.style.translate = `0 ${sag.x}px`;
      el.style.rotate = `${tilt + sway.x * 0.12}deg`;
    }
    this.bundle?.step(this.dt);
    if (this.script.next().done) {
      this.script = this.present ? this.leave() : this.away();
    }

    this.canvas.style.visibility = this.present ? "visible" : "hidden";
    if (!this.present) {
      return;
    }
    const spot = this.find(this.spot);
    if (this.air) {
      this.world = this.air;
    } else if (spot) {
      this.world = [spot.left + this.x, spot.y + this.sink];
    }
    this.simulate();

    this.canvas.style.transform = `translate(${this.world[0] - OX}px, ${this.world[1] - OY}px)`;
    // 機器貓的動作一格一格的，像伺服馬達
    this.frozen -= this.dt;
    if (this.robot < 1 || this.frozen <= 0) {
      this.frozen = 0.045;
      this.render();
    }
  };

  /** 腳下的東西被收走，從原地跳回還在的地方。 */
  private *fallTo(name: SpotName, from: Point): Script {
    this.world = from;
    this.air = from;
    this.to(AIR);
    this.robotTarget = 0;
    const start = from;
    const aim = this.find(name);
    const total = 0.4 + Math.min(0.35, Math.abs((aim?.y ?? from[1]) - from[1]) / 1100);
    for (let t = 0; t < total; t += this.dt) {
      const spot = this.find(name);
      const p = t / total;
      const goal: Point = spot ? [spot.left + this.x, spot.y] : start;
      this.air = [mix(start[0], goal[0], p), mix(start[1], goal[1], p) - Math.sin(p * Math.PI) * 46];
      yield;
    }
    this.air = null;
    this.to(CROUCH);
    this.pose.shoulder.v -= 180;
    yield* this.wait(0.16);
    if (this.queued) {
      const next = this.queued;
      this.queued = null;
      this.script = next();
      return;
    }
    yield* this.leave();
  }

  private simulate() {
    const { dt } = this;
    for (const key of POSE_KEYS) {
      this.pose[key].step(dt);
    }
    const pace = Math.abs(this.speed);
    this.walk.target = clamp(pace / 40, 0, 1);
    const stride = this.running ? 44 : 22;
    this.gait = (this.gait + (pace * dt) / (stride * 1.7)) % 1;

    this.aim();
    for (const spring of [this.turn, this.yaw, this.pitch, this.tilt, this.lean, this.hang, this.lids, this.paw, this.swat, this.mouth, this.walk, this.puff]) {
      spring.step(dt);
    }

    this.nextBlink -= dt;
    if (this.nextBlink < 0) {
      this.blink = 0.15;
      this.nextBlink = rand(1.8, 5);
      if (Math.random() < 0.4) {
        this.earFlick = 1;
      }
    }
    this.blink = Math.max(0, this.blink - dt);
    this.earFlick = Math.max(0, this.earFlick - dt * 4);

    // 尾巴一節帶一節，越後面反應越慢
    const base = this.pose.tailBase.x + (this.air ? -this.lean.x * this.turnSide() : 0);
    const swing = this.stiff ? 0 : mix(0.12, 0.3, this.puff.x) + 0.1 * this.walk.x;
    let follow = base;
    for (let i = 0; i < TAIL_N; i += 1) {
      const wave = Math.sin(this.time * (2.1 + this.walk.x * 4) - i * 0.62) * swing * (0.3 + i * 0.16);
      const goal = follow + this.pose.tailCurl.x + wave - (i > 5 ? -0.1 : 0);
      this.tail[i] = mix(this.tail[i]!, goal, 1 - Math.exp(-dt * (20 - i * 1.6)));
      follow = this.tail[i]! - wave * 0.6;
    }

    this.robot += clamp(this.robotTarget - this.robot, -dt / 0.5, dt / 0.32);
    this.smoke = this.smoke.filter((puff) => {
      puff.life -= dt * 1.3;
      puff.y -= dt * 26;
      puff.x += Math.sin(this.time * 6 + puff.y) * dt * 10;
      return puff.life > 0;
    });
  }

  /** 眼睛要看哪：劇本指定的、剛動過的游標、正在打字的欄位，都沒有就看前面。 */
  private aim() {
    let at = this.look;
    if (!at && !this.discreet && this.pointer && this.time - this.pointerAt < 1.6) {
      at = this.pointer;
    }
    const focused = document.activeElement;
    if (!at && focused instanceof HTMLElement && focused.matches("input, textarea") && this.root.contains(focused)) {
      const box = focused.getBoundingClientRect();
      const stage = this.stage.getBoundingClientRect();
      at = [box.left + 40 - stage.left, box.top + box.height / 2 - stage.top];
    }
    if (at) {
      const [headX, headY] = this.headAt();
      this.yaw.target = clamp((at[0] - headX) / 70, -1, 1);
      this.pitch.target = clamp((at[1] - headY) / 70, -1, 1);
    } else {
      this.yaw.target = this.turn.target * (0.35 + 0.35 * this.walk.x) + Math.sin(this.time * 0.7) * 0.22;
      this.pitch.target = this.beam ? 0.9 : Math.sin(this.time * 0.43) * 0.12;
    }
  }

  // ---- 畫 ----

  private render() {
    const { ctx, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    if (this.behind) {
      ctx.beginPath();
      ctx.rect(0, 0, W, OY - this.sink);
      ctx.clip();
    }
    this.paint(ctx);
    ctx.restore();
    if (this.ballot) {
      // 選票從題目前面飛過來，不能被邊緣切掉
      const { x, y, turn, size } = this.ballot;
      ctx.save();
      ctx.translate(OX + x, OY + y);
      ctx.rotate(turn);
      ctx.scale(size, size);
      ctx.beginPath();
      if (this.ballot.crumpled) {
        for (const [px, py] of [[-7, -2], [-3, -7], [3, -6], [7, -2], [6, 4], [1, 7], [-5, 5]] as const) {
          ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.moveTo(-3, -7);
        ctx.lineTo(0, 0);
        ctx.lineTo(6, 4);
        ctx.moveTo(0, 0);
        ctx.lineTo(-5, 5);
      } else {
        ctx.rect(-7, -5, 14, 10);
      }
      ctx.fillStyle = this.colors.fill;
      ctx.strokeStyle = this.colors.ink;
      ctx.lineWidth = LINE * 0.85;
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  private paint(ctx: CanvasRenderingContext2D) {
    if (this.beam && this.robot > 0.6) {
      this.drawBeam(ctx);
    }
    if (this.robot <= 0) {
      this.drawCat(ctx, LINE, false);
      return;
    }
    // 同一副身體，下半截已經是像素、上半截還是手繪線條
    const edge = OY + 6 - this.robot * 74;
    if (this.robot < 1) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, W, edge);
      ctx.clip();
      this.drawCat(ctx, LINE, false);
      ctx.restore();
    }
    const s = this.smallCtx;
    s.setTransform(1 / PIXEL, 0, 0, 1 / PIXEL, 0, 0);
    s.clearRect(0, 0, W, H);
    this.drawCat(s, PIXEL * 1.15, true);
    this.snapPixels();
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, this.robot < 1 ? edge : 0, W, H);
    ctx.clip();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.small, 0, 0, this.small.width * PIXEL, this.small.height * PIXEL);
    ctx.restore();
    if (this.robot < 1) {
      ctx.fillStyle = this.colors.led;
      ctx.fillRect(OX - 34, edge - 1, 68, 2);
    }
  }

  /** 縮小畫的時候邊緣會糊，把每一格收成乾淨的單色。 */
  private snapPixels() {
    const image = this.smallCtx.getImageData(0, 0, this.small.width, this.small.height);
    const d = image.data;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3]! < 120) {
        d[i + 3] = 0;
        continue;
      }
      d[i + 3] = 255;
      const [r, b] = [d[i]!, d[i + 2]!];
      if (b - r > 40) {
        // 眼睛的藍光只留亮的格子
        const lit = b > 135;
        d[i] = lit ? 76 : 17;
        d[i + 1] = lit ? 141 : 17;
        d[i + 2] = lit ? 255 : 19;
        continue;
      }
      const on = r > 118;
      d[i] = on ? 245 : 17;
      d[i + 1] = on ? 245 : 17;
      d[i + 2] = on ? 247 : 19;
    }
    this.smallCtx.putImageData(image, 0, 0);
  }

  private drawBeam(ctx: CanvasRenderingContext2D) {
    const box = this.root.querySelector('[data-cat="text"]')?.getBoundingClientRect();
    if (!box || this.spot !== "text" || this.air) {
      return;
    }
    const depth = Math.min(box.height, H - OY) - 2;
    const [worldX, worldY] = this.headAt();
    const eyeX = worldX - this.world[0] + OX + this.yaw.x * 4;
    const eyeY = worldY - this.world[1] + OY + 3;
    const aim = eyeX + this.turn.x * 10;
    const light = ctx.createLinearGradient(0, eyeY, 0, OY + depth);
    light.addColorStop(0, `color-mix(in srgb, ${this.colors.led} 55%, transparent)`);
    light.addColorStop(1, `color-mix(in srgb, ${this.colors.led} 12%, transparent)`);
    ctx.fillStyle = light;
    ctx.save();
    const stage = this.stage.getBoundingClientRect();
    ctx.beginPath();
    ctx.rect(box.left - stage.left - this.world[0] + OX + 1, eyeY, box.width - 2, OY + depth - eyeY);
    ctx.clip();
    ctx.beginPath();
    ctx.moveTo(eyeX - 8, eyeY);
    ctx.lineTo(eyeX + 8, eyeY);
    ctx.lineTo(aim + 34, OY + depth);
    ctx.lineTo(aim - 34, OY + depth);
    ctx.fill();
    ctx.restore();
  }

  private drawCat(ctx: CanvasRenderingContext2D, line: number, pixel: boolean) {
    const p = this.pose;
    const t = this.turn.x;
    const { ink, fill } = this.colors;
    const wobble = (n: number) =>
      pixel ? 0 : Math.sin(n * 12.9898 + Math.floor(this.time * 7) * 78.233) * 0.32;

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.translate(OX + this.shake, OY);
    ctx.scale(SIZE, SIZE);
    if (Math.abs(this.lean.x) > 0.001) {
      ctx.translate(0, -18);
      ctx.rotate(this.lean.x);
      ctx.translate(0, 18);
    }

    // 走路：腳踩著地面不滑，身體跟著腳步起伏
    const amount = this.walk.x;
    const cycle = this.gait * Math.PI * 2;
    const bounce = this.running ? Math.sin(cycle) * 4 * amount : Math.sin(cycle * 2) * 1.1 * amount;
    const breath = Math.sin(this.time * 2.2) * 0.45;
    const length = p.length.x + (this.running ? Math.cos(cycle) * 6 * amount : 0);
    const hip: Point = [t * (-length / 2) + this.wiggle, -(p.hip.x + bounce)];
    const kneadPush = this.knead * Math.abs(Math.sin(this.kneadPhase)) * 2;
    const shoulder: Point = [t * (length / 2), -(p.shoulder.x + (this.running ? -bounce : bounce) * 0.8 - kneadPush)];

    const stride = (this.running ? 44 : 22) / 2;
    const foot = (home: number, phase: number): Point => {
      const at = (this.gait + phase) % 1;
      const duty = 0.59;
      const planted = at < duty;
      const swing = planted ? 0 : (at - duty) / (1 - duty);
      const reach = planted ? mix(stride, -stride, at / duty) : mix(-stride, stride, smooth(swing));
      const lift = planted ? 0 : Math.sin(swing * Math.PI) * (this.running ? 9 : 6);
      return [t * (home + reach * amount), -lift * amount];
    };
    const order = this.running ? [0.08, 0.5, 0, 0.58] : [0.5, 0.75, 0, 0.25];
    const floating = this.air ? -5 : 0;
    const hindHome = -length / 2 + p.hindFoot.x;
    const frontHome = length / 2 + p.frontFoot.x;
    let farHind = foot(hindHome, order[0]!);
    let farFront = foot(frontHome, order[1]!);
    let nearHind = foot(hindHome, order[2]!);
    let nearFront = foot(frontHome, order[3]!);

    const headYaw = this.yaw.x;
    const head: Point = [
      shoulder[0] + t * p.headX.x + headYaw * 2,
      shoulder[1] - p.headY.x + this.pitch.x * 2.5 + breath * 0.6 - bounce * 0.3,
    ];
    if (this.paw.x > 0.01) {
      const lick = Math.sin(this.lickPhase) * 2.4;
      nearFront = [
        mix(nearFront[0], head[0] + t * 7, clamp(this.paw.x, 0, 1.3)),
        mix(nearFront[1], head[1] + 9 + lick, clamp(this.paw.x, 0, 1.3)),
      ];
    }
    if (this.swat.x > 0.01) {
      nearFront = [
        mix(nearFront[0], shoulder[0] + t * 21, this.swat.x),
        mix(nearFront[1], shoulder[1] + 7, this.swat.x),
      ];
    }
    if (this.hang.x > 0.01) {
      const grab = (from: Point, x: number, y: number): Point => [
        mix(from[0], t * x, this.hang.x),
        mix(from[1], y, this.hang.x),
      ];
      const kick = Math.sin(this.time * 13) * 4;
      // 左右各一隻，補回畫腳時往上抬的那一段
      farFront = grab(farFront, length / 2 + ARM, head[1] - 8 + 8.2);
      nearFront = grab(nearFront, length / 2 + ARM, head[1] + 8 + 8.2);
      farHind = grab(farHind, -length / 2 - LEG - kick * 0.5, hip[1] - 5 + kick + 8.2);
      nearHind = grab(nearHind, -length / 2 - LEG + kick * 0.5, hip[1] + 5 + kick + 8.2);
    }
    const armpit = (side: number): Point => [shoulder[0], shoulder[1] + side * 7 * this.hang.x];
    const press = (side: number) => Math.max(0, Math.sin(this.kneadPhase + side * Math.PI)) * 7 * this.knead;

    // 中間那一節往外彎，後腿膝蓋朝前、前腿手肘朝後
    const leg = (from: Point, to: Point, bend: number, dx: number, dy: number) => {
      const a: Point = [from[0] + dx, from[1] + 2];
      const b: Point = [to[0] + dx, to[1] - 3.2 + floating - dy];
      const slack = clamp(24 - Math.hypot(b[0] - a[0], b[1] - a[1]), 0, 14);
      return () => {
        ctx.moveTo(a[0], a[1]);
        ctx.quadraticCurveTo((a[0] + b[0]) / 2 + t * bend * slack * 0.6, (a[1] + b[1]) / 2, b[0], b[1]);
        ctx.lineTo(b[0] + t * 2.2, b[1] + 0.2);
      };
    };
    const depth = 3 + (1 - Math.abs(t)) * 4;
    const tube = (path: () => void, size: number) => {
      ctx.beginPath();
      path();
      ctx.lineWidth = size;
      ctx.stroke();
    };
    const limbs = (paths: (() => void)[], size: number) => {
      ctx.strokeStyle = ink;
      paths.forEach((path) => tube(path, size + line));
      ctx.strokeStyle = fill;
      paths.forEach((path) => tube(path, size - line));
    };

    limbs([leg(hip, farHind, 1, depth, 0), leg(armpit(-1), farFront, -1, depth, press(1))], 6.4);

    // 尾巴、身體、靠近的腳一起描邊，接縫才不會有線
    const tail = () => {
      let [x, y] = [hip[0] - t * (p.hipR.x - 4), hip[1] - 2];
      ctx.moveTo(x, y);
      this.tail.forEach((angle) => {
        x -= Math.cos(angle) * 4.1 * t + (1 - Math.abs(t)) * 1.4;
        y -= Math.sin(angle) * 4.1;
        ctx.lineTo(x, y);
      });
    };
    const near = [leg(hip, nearHind, 1, -1, 0), leg(armpit(1), nearFront, -1, -1, press(0))];
    const blobs: (readonly [number, number, number])[] = [];
    for (let i = 0; i <= 14; i += 1) {
      const u = i / 14;
      blobs.push([
        mix(hip[0], shoulder[0], u),
        mix(hip[1], shoulder[1], u) - p.arch.x * 4 * u * (1 - u),
        mix(p.hipR.x, p.shoulderR.x, smooth(u)) + breath * (1 - Math.abs(u - 0.5)) + wobble(i),
      ]);
    }
    for (let i = 1; i <= 4; i += 1) {
      const u = i / 5;
      blobs.push([mix(shoulder[0], head[0], u), mix(shoulder[1], head[1], u), 7.6]);
    }
    const tailSize = 5 + this.puff.x * 6;
    const disc = (grow: number) => {
      for (const [x, y, r] of blobs) {
        ctx.beginPath();
        ctx.arc(x, y, Math.max(0.5, r + grow), 0, Math.PI * 2);
        ctx.fill();
      }
    };
    if (this.puff.x > 0.05) {
      this.drawFur(ctx, blobs, line);
    }
    ctx.strokeStyle = ink;
    ctx.fillStyle = ink;
    tube(tail, tailSize + line);
    near.forEach((path) => tube(path, 6.8 + line));
    disc(line / 2);
    ctx.strokeStyle = fill;
    ctx.fillStyle = fill;
    tube(tail, tailSize - line);
    near.forEach((path) => tube(path, 6.8 - line));
    disc(-line / 2);

    if (this.bundle) {
      this.drawBundle(ctx, mix(hip[0], shoulder[0], 0.3), Math.min(hip[1], shoulder[1]) - 10.5 - this.bundle.x, line);
      ctx.strokeStyle = ink;
      ctx.fillStyle = fill;
    }

    // 近的那隻後腿在肚子上留一條弧線，坐著時更明顯
    ctx.strokeStyle = ink;
    ctx.lineWidth = line * 0.85;
    const sitting = clamp((p.hipR.x - 11) / 2.4, 0, 1);
    if (sitting > 0.1 && Math.abs(t) > 0.3) {
      ctx.globalAlpha = sitting;
      ctx.beginPath();
      ctx.arc(hip[0] + t * 2, hip[1] + 3, 7.5, t > 0 ? -1.7 : -1.44 - 1.6, t > 0 ? -0.1 : -1.44);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    // 背上的條紋
    for (const u of [0.18, 0.38, 0.58]) {
      const [x, y, r] = blobs[Math.round(u * 14)]!;
      ctx.beginPath();
      ctx.moveTo(x, y - r + 1.4);
      ctx.lineTo(x + t * 0.8, y - r + 6.4);
      ctx.stroke();
    }

    if (this.note) {
      this.drawNote(ctx, head, t, line);
    }
    this.drawHead(ctx, head, line, pixel, wobble);
    if (this.paw.x > 0.35 || this.swat.x > 0.2) {
      limbs([leg(shoulder, nearFront, -1, -1, 0)], 6.8);
    }
    ctx.restore();

    ctx.fillStyle = ink;
    for (const puff of this.smoke) {
      ctx.globalAlpha = pixel ? 1 : puff.life;
      const size = 3 + puff.life * 4;
      ctx.fillRect(OX + puff.x, OY + puff.y, size, size);
    }
    ctx.globalAlpha = 1;
  }

  private drawFur(ctx: CanvasRenderingContext2D, blobs: (readonly [number, number, number])[], line: number) {
    ctx.strokeStyle = this.colors.ink;
    ctx.lineWidth = line;
    ctx.beginPath();
    blobs.slice(0, 15).forEach(([x, y, r], i) => {
      const angle = -Math.PI / 2 + Math.sin(i * 2.3 + Math.floor(this.time * 20)) * 0.5;
      ctx.moveTo(x, y - r);
      ctx.lineTo(x + Math.cos(angle) * 4, y - r - 5.5 * this.puff.x);
    });
    ctx.stroke();
  }

  /** 打了結的包袱。 */
  private drawBundle(ctx: CanvasRenderingContext2D, x: number, y: number, line: number) {
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = this.colors.fill;
    ctx.strokeStyle = this.colors.ink;
    ctx.lineWidth = line * 0.9;
    ctx.beginPath();
    ctx.moveTo(-2, -15);
    ctx.quadraticCurveTo(-9, -23, -10, -16);
    ctx.quadraticCurveTo(-8, -13, 0, -14);
    ctx.quadraticCurveTo(8, -13, 10, -17);
    ctx.quadraticCurveTo(8, -23, 2, -15);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -14);
    ctx.bezierCurveTo(13, -13, 14, 1, 7, 2);
    ctx.quadraticCurveTo(0, 3.5, -7, 2);
    ctx.bezierCurveTo(-14, 1, -13, -13, 0, -14);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-1, -13);
    ctx.quadraticCurveTo(-5, -9, -6, -5);
    ctx.moveTo(1.500, -13);
    ctx.quadraticCurveTo(4, -10, 4.500, -7);
    ctx.lineWidth = line * 0.6;
    ctx.stroke();
    ctx.restore();
  }

  private drawNote(ctx: CanvasRenderingContext2D, head: Point, t: number, line: number) {
    ctx.save();
    if (this.noteInSlot) {
      ctx.beginPath();
      ctx.rect(-W, -H, W * 2, H);
      ctx.clip();
    }
    ctx.translate(head[0] + this.yaw.x * 8, head[1] + 7);
    ctx.rotate(Math.sin(this.time * 13) * 0.16 * this.walk.x - t * this.walk.x * 0.35);
    ctx.beginPath();
    ctx.moveTo(-7, 0);
    ctx.lineTo(8, 0);
    ctx.lineTo(8, 15);
    for (let i = 0; i < 5; i += 1) {
      ctx.lineTo(8 - (i + 1) * 3, i % 2 ? 15 : 12);
    }
    ctx.closePath();
    ctx.fillStyle = this.colors.fill;
    ctx.strokeStyle = this.colors.ink;
    ctx.lineWidth = line * 0.85;
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private drawHead(
    ctx: CanvasRenderingContext2D,
    head: Point,
    line: number,
    pixel: boolean,
    wobble: (n: number) => number,
  ) {
    const { ink, fill, led } = this.colors;
    const yaw = this.yaw.x;
    const pitch = this.pitch.x;
    const ear = this.earFlick * Math.sin(this.earFlick * 18) * 3 - this.puff.x * 3;
    ctx.save();
    ctx.translate(head[0], head[1]);
    // 身體吊直了，臉還是正的
    ctx.rotate(this.tilt.x - this.lean.x * this.hang.x * 0.92);

    // 頭轉動時，耳朵和五官往看的方向挪，遠的那邊變窄
    const e = yaw * 2.4;
    ctx.beginPath();
    ctx.moveTo(-15 + wobble(1), 1);
    ctx.quadraticCurveTo(-16, -7, -13.5 + e, -17.5 - ear + wobble(2));
    ctx.quadraticCurveTo(-9 + e, -15.5, -5.5 + e, -10.8);
    ctx.quadraticCurveTo(e, -12.4 + wobble(3), 5.5 + e, -10.8);
    ctx.quadraticCurveTo(9 + e, -15.5, 13.5 + e, -17.5 + ear * 0.4 + wobble(4));
    ctx.quadraticCurveTo(16, -7, 15 + wobble(5), 1);
    ctx.quadraticCurveTo(13.5, 11, wobble(6), 11);
    ctx.quadraticCurveTo(-13.5, 11, -15 + wobble(1), 1);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.strokeStyle = ink;
    ctx.lineWidth = line;
    ctx.fill();
    ctx.stroke();

    const fx = yaw * 5;
    const fy = pitch * 3;
    const thin = line * 0.82;
    ctx.lineWidth = thin;
    if (!pixel) {
      ctx.beginPath();
      for (const [x, len] of [[-3, 3.6], [0.3, 4.6], [3.6, 3.4]] as const) {
        ctx.moveTo(x + e, -10.4);
        ctx.lineTo(x + e * 1.1, -10.4 + len);
      }
      ctx.stroke();
    }

    const open = this.blink > 0 ? 0.08 : clamp(this.lids.x, 0.05, 1.15);
    for (const side of [-1, 1]) {
      const x = side * 6.2 * (1 - Math.max(0, side * yaw) * 0.16) + fx;
      const y = 0.5 + fy;
      if (pixel) {
        this.drawLed(ctx, x, y, side, led);
        continue;
      }
      if (open < 0.3) {
        ctx.beginPath();
        ctx.moveTo(x - 3.4, y + 0.4);
        ctx.quadraticCurveTo(x, y + 3.4, x + 3.4, y + 0.4);
        ctx.stroke();
        continue;
      }
      ctx.beginPath();
      ctx.ellipse(x, y, 3.9, 4 * open, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.save();
      ctx.clip();
      ctx.fillStyle = ink;
      ctx.beginPath();
      ctx.ellipse(x + yaw * 1.5, y + pitch * 1.5, 1.35, 2.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = ink;
    ctx.beginPath();
    ctx.moveTo(fx * 1.25 - 1.7, 5 + fy);
    ctx.lineTo(fx * 1.25 + 1.7, 5 + fy);
    ctx.lineTo(fx * 1.25, 7 + fy);
    ctx.fill();
    if (this.mouth.x > 0.06) {
      ctx.beginPath();
      ctx.ellipse(fx * 1.25, 8.4 + fy, 2.6 + this.mouth.x, 3.4 * this.mouth.x, 0, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.stroke();
    }
    if (this.zip > 0) {
      const start = fx * 1.25 - 5.5;
      const end = start + 11 * this.zip;
      ctx.beginPath();
      ctx.moveTo(start, 8.6 + fy);
      ctx.lineTo(end, 8.6 + fy);
      for (let tooth = start + 1.2; tooth < end; tooth += 2.2) {
        ctx.moveTo(tooth, 7.3 + fy);
        ctx.lineTo(tooth, 9.9 + fy);
      }
      ctx.stroke();
    }
    if (!pixel) {
      ctx.lineWidth = line * 0.6;
      ctx.beginPath();
      for (const side of [-1, 1]) {
        const twitch = Math.sin(this.time * 3 + side) * 0.5;
        ctx.moveTo(side * 12 + fx * 0.6, 4 + fy * 0.6);
        ctx.lineTo(side * 19 + fx * 0.6, 2.6 + fy * 0.6 + twitch);
        ctx.moveTo(side * 12 + fx * 0.6, 6.6 + fy * 0.6);
        ctx.lineTo(side * 18.500 + fx * 0.6, 7.6 + fy * 0.6 - twitch);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  /** 機器貓的眼睛：讀的時候跑資料，當機是叉叉，困惑時一隻閃爍。 */
  private drawLed(ctx: CanvasRenderingContext2D, x: number, y: number, side: number, led: string) {
    const q = PIXEL;
    ctx.fillStyle = led;
    if (this.dead) {
      for (let i = -1; i <= 1; i += 1) {
        ctx.fillRect(x + i * q - q / 2, y + i * q - q / 2, q, q);
        ctx.fillRect(x + i * q - q / 2, y - i * q - q / 2, q, q);
      }
      return;
    }
    if (this.beam) {
      for (let row = -1; row <= 1; row += 1) {
        for (let col = -1; col <= 1; col += 1) {
          if (Math.sin((col + Math.floor(this.time * 22)) * 7.1 + row * 3.7 + side) > -0.15) {
            ctx.fillRect(x + col * q - q / 2, y + row * q - q / 2, q, q);
          }
        }
      }
      return;
    }
    if (this.blink > 0 || (side > 0 && Math.abs(this.tilt.target) > 0.3 && Math.sin(this.time * 17) > 0)) {
      ctx.fillRect(x - q * 1.5, y, q * 3, q);
      return;
    }
    ctx.fillRect(x - q * 1.5, y - q * 1.5, q * 3, q * 3);
  }
}
