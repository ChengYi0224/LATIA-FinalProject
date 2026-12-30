import {
  AIR,
  ARM,
  clamp,
  CROUCH,
  HANG,
  LiveCat,
  LOAF,
  mix,
  type Point,
  POSE_KEYS,
  type Script,
  SIT,
  SIZE,
  type Spot,
  type SpotName,
  STAND,
} from "@/components/live-cat-engine";
import type { PaperBall } from "@/components/paper-scene/paper-ball";
import type { Receipt } from "@/components/paper-scene/receipt";
import type { Ticket } from "@/components/paper-scene/ticket";

const GRAVITY = 1500;

export interface CatWorld {
  receipt: Receipt;
  ticket: Ticket;
  ball: PaperBall;
  width: number;
  /** 牠在地上站的高度。 */
  floor: number;
  /** 還在選房間。選好了就不再出來。 */
  open: boolean;
}

/**
 * 建立房間頁的貓。身體、大小、多久出來一次都和其他頁一樣，多了扯收據、撥紙團，
 * 還有使用者動到紙時出來看：動收據和車票從車票後面探頭，動紙團才發現牠躲在紙團後面。
 */
export class PaperCat extends LiveCat {
  protected clipped = false;
  /** 躲在紙團後面。 */
  private tucked = false;
  private pressed = false;
  private tugNext = true;

  constructor(
    private readonly drawing: HTMLCanvasElement,
    stage: HTMLElement,
    private readonly scene: CatWorld,
  ) {
    super(drawing, stage, stage, { kind: "ledge", first: [6, 11] });
  }

  // ---- 站的地方 ----

  protected find(name: SpotName): Spot | null {
    if (name === "home") {
      return { left: 0, right: this.scene.width, y: this.scene.floor };
    }
    return name === "ticket" ? this.ledge(this.present && this.spot === name && !this.air ? this.x : null) : null;
  }

  private ledge(x: number | null) {
    return this.scene.ticket.ledge(x);
  }

  protected shouldStayAway() {
    return !this.scene.open || this.time - this.actedAt < 3;
  }

  protected simulate() {
    if (!this.air) {
      this.lean.target = this.spot === "ticket" ? this.ledge(this.x).slope : 0;
    }
    // 躲在紙團或車票後面時，由紙擋住牠
    this.drawing.style.zIndex = this.tucked ? "14" : this.behind ? "15" : "21";
    super.simulate();
  }

  // ---- 自己出來玩 ----

  protected *act(): Script {
    const tug = this.tugNext;
    this.tugNext = !tug;
    yield* tug ? this.tugReceipt() : this.batBall();
  }

  /** 從車票後面跳上來，抓住收據的鋸齒邊扯三下，撕一角，叼著躲回去。 */
  private *tugReceipt(): Script {
    const { receipt, ticket } = this.scene;
    const grip = (): Point => {
      const [x, y] = receipt.edge(0.8);
      return [x, y - 3];
    };
    const watch = () => {
      this.look = grip();
    };
    const { left, right } = this.ledge(null);
    yield* this.enter("ticket", 1, (right - left) * 0.74);
    ticket.press(this.x, 60);
    yield* this.walkTo(grip()[0] - left - 16, 90);
    yield* this.face(1);
    // 抬頭看好位置，扭兩下屁股
    yield* this.wait(0.45, watch);
    this.to(CROUCH);
    yield* this.wait(0.5, (t) => {
      watch();
      this.wiggle = t > 0.16 ? Math.sin(t * 46) * 2.2 : 0;
    });
    this.wiggle = 0;

    // 抓著的那一點不動，身體繞著它晃。收據被手指拉走也跟著去
    const hangAt = (): Point => {
      const reach = this.pose.length.x / 2 + ARM;
      const side = 18 - this.pose.shoulder.x - this.pose.headY.x;
      const [cos, sin] = [Math.cos(this.lean.x), Math.sin(this.lean.x)];
      const [x, y] = grip();
      return [x - SIZE * (reach * cos - side * sin), y - SIZE * (-18 + reach * sin + side * cos)];
    };
    const start = this.world;
    ticket.press(this.x, 70);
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
    receipt.weight = 7;
    receipt.sag.v += 130;
    receipt.turn.v += 8;
    yield* this.wait(1.25, (t) => {
      this.lean.target = -Math.PI / 2 + Math.sin(t * 6.4) * 0.3 * Math.exp(-t * 0.5);
      this.air = hangAt();
    });
    for (const force of [110, 160, 230]) {
      receipt.sag.v += force;
      receipt.turn.v += force * 0.03;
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
    this.note = true;
    receipt.weight = 0;
    receipt.sag.v = -230;
    receipt.flick(-4);
    yield* this.drop(14);
    ticket.press(this.x, 130);
    yield* this.wait(0.3);
    // 看一眼有沒有人發現，叼著躲回去
    this.to(STAND);
    this.look = [this.world[0] + 120, this.world[1] - 60];
    yield* this.wait(0.55);
    const going = this.leave();
    going.next();
    this.note = true;
    yield* going;
  }

  /** 從半空中掉回車票上。 */
  private *drop(dx: number): Script {
    const from = this.world;
    const land = () => {
      const { left, right } = this.ledge(null);
      const x = clamp(from[0] + dx, left + 30, right - 40);
      return { x, y: this.ledge(x - left).y, offset: x - left };
    };
    this.to(AIR);
    this.lean.target = 0;
    const total = Math.sqrt((2 * Math.max(20, land().y - from[1])) / GRAVITY);
    for (let t = 0; t < total; t += this.dt) {
      const p = t / total;
      const goal = land();
      this.air = [mix(from[0], goal.x, p), mix(from[1], goal.y, p * p)];
      yield;
    }
    this.air = null;
    this.spot = "ticket";
    this.x = land().offset;
    this.to(CROUCH);
    this.pose.shoulder.v -= 210;
    this.pose.hip.v -= 120;
  }

  /** 從右邊走進來撥紙團，紙團滾開又滾回來，往後縮一下就走。 */
  private *batBall(): Script {
    const { ball, width } = this.scene;
    const watch = () => {
      this.look = ball.centre();
    };
    this.place("home", width + 44, -1);
    yield* this.walkTo(ball.homeX + ball.x + ball.radius + 26, 110);
    this.to(CROUCH);
    yield* this.wait(0.5, watch);
    yield* this.wait(0.42, (t) => {
      watch();
      this.wiggle = Math.sin(t * 40) * 2;
    });
    this.wiggle = 0;
    for (const force of [75, 165]) {
      if (ball.held) {
        break;
      }
      this.swat.target = 1;
      yield* this.wait(0.09, watch);
      ball.vx -= force;
      ball.crinkle(0.5);
      yield* this.wait(0.08, watch);
      this.swat.target = 0;
      yield* this.wait(0.85, watch);
    }
    this.to({ ...CROUCH, headX: 7 });
    yield* this.wait(0.7, watch);
    this.look = null;
    this.to(STAND);
    yield* this.wait(0.2);
  }

  // ---- 使用者動到紙 ----

  /** 去使用者動到的那張紙。牠正掛在收據上，或躲在紙團後面時不理會。 */
  react(to: "receipt" | "ticket" | "ball") {
    if (!this.scene.open || this.air || this.tucked) {
      return;
    }
    const scripts = { receipt: () => this.reach(), ticket: () => this.ride(), ball: () => this.found() };
    this.play(scripts[to]);
  }

  /** 從車票後面探出來。已經在車票上就留在原地。 */
  private *showUp(x: number, facing: number): Script {
    const peek = 9;
    if (this.present && this.spot === "ticket") {
      this.sink = Math.min(this.sink, peek);
      this.behind = this.sink > 0;
      return;
    }
    if (this.present) {
      yield* this.duck();
      this.present = false;
    }
    yield* this.rise(x, facing, 0.5, peek, "ticket");
  }

  /** 車票被拖著走，牠扒在後面跟著歪。 */
  private *ride(): Script {
    const { ticket } = this.scene;
    const { left, right } = this.ledge(null);
    yield* this.showUp((right - left) * 0.8, -1);
    this.lids.target = 1.1;
    while (ticket.held) {
      this.tilt.target = clamp(-ticket.turn.x * 0.035 - ticket.x.v * 0.0006, -0.32, 0.32);
      this.pose.headX.target = SIT.headX - clamp(ticket.x.v * 0.01, -4, 4);
      yield;
    }
    this.tilt.target = 0;
    this.lids.target = 0.5;
    yield* this.wait(0.35, (t) => {
      this.shake = Math.sin(t * 60) * 1.8 * (1 - t / 0.35);
    });
    this.shake = 0;
    yield* this.wait(0.5);
    this.lids.target = 1;
    yield* this.wait(0.5);
  }

  /** 收據被拉下來，牠探頭看，搆得到就伸手拍。 */
  private *reach(): Script {
    const { receipt } = this.scene;
    const { left, right } = this.ledge(null);
    yield* this.showUp(clamp(receipt.edge(0.82)[0] - left + 30, 60, right - left - 40), -1);
    while (receipt.held) {
      const [x, y] = receipt.edge(0.82);
      const near = this.world[1] - y < 104 && Math.abs(x - this.world[0]) < 74;
      this.look = [x, y];
      this.turn.target = x < this.world[0] ? -1 : 1;
      this.swat.target = near && Math.sin(this.time * 11) > 0.35 ? 1 : 0;
      if (near && this.swat.x > 0.9) {
        receipt.turn.v += 26 * this.dt * this.turnSide();
      }
      yield;
    }
    this.swat.target = 0;
    yield* this.wait(0.8, () => {
      this.look = receipt.edge(0.82);
    });
    this.look = null;
    yield* this.wait(0.4);
  }

  /** 紙團被拿走，才發現牠躲在後面。紙團滾回來會再蓋住牠。 */
  private *found(): Script {
    const { ball } = this.scene;
    if (this.present) {
      yield* this.leave();
      return;
    }
    const watch = () => {
      this.look = ball.centre();
      this.turn.target = ball.x < 0 ? -1 : 1;
    };
    this.place("home", ball.homeX, 1);
    this.to(SIT);
    for (const key of POSE_KEYS) {
      this.pose[key].x = SIT[key];
    }
    this.tucked = true;
    this.lids.x = 0.1;
    this.lids.target = 1.15;
    this.earFlick = 1;
    // 還沒蓋住牠又被拿走，就從頭再等一次
    let covered = false;
    while (!covered) {
      while (ball.held) {
        watch();
        yield;
      }
      for (let t = 0; t < 2.4 && !ball.held && (Math.abs(ball.x) > ball.radius + 16 || ball.y < -8); t += this.dt) {
        watch();
        yield;
      }
      if (ball.held) {
        continue;
      }
      this.swat.target = 1;
      yield* this.wait(0.11, watch);
      ball.vx += ball.x < 0 ? -60 : 60;
      this.swat.target = 0;
      this.to(LOAF);
      this.lids.target = 0.6;
      for (let t = 0; t < 3 && !ball.held && Math.abs(ball.x) > 5; t += this.dt) {
        watch();
        yield;
      }
      covered = !ball.held;
      if (!covered) {
        this.to(SIT);
        this.lids.target = 1.15;
      }
    }
    this.present = false;
    this.tucked = false;
    this.look = null;
  }

  // ---- 使用者動到牠 ----

  /** 點牠會跳一下、拍回來。按著不放會瞇眼呼嚕。 */
  protected touch(event: PointerEvent) {
    this.actedAt = this.time;
    this.notice(event);
    if (!this.pointer || !this.present || this.air || this.tucked || !this.scene.open) {
      return;
    }
    const [px, py] = this.pointer;
    const [x, y] = this.world;
    if (Math.abs(px - x) > 32 || py > y - this.sink + 4 || py < y - 54) {
      return;
    }
    this.pressed = true;
    this.play(() => this.petted(px));
  }

  release() {
    this.pressed = false;
  }

  private *petted(from: number): Script {
    const { sink } = this;
    for (let t = 0; t < 0.24 && this.pressed; t += this.dt) {
      yield;
    }
    if (this.pressed) {
      this.to(sink > 0 ? SIT : LOAF);
      this.lids.target = 0.07;
      while (this.pressed) {
        this.tilt.target = Math.sin(this.time * 2.4) * 0.1;
        this.shake = Math.sin(this.time * 70) * 0.3;
        yield;
      }
      this.shake = 0;
      this.tilt.target = 0;
      this.lids.target = 1;
      yield* this.wait(0.8);
      return;
    }
    this.look = [from, this.world[1] - 20];
    this.puff.target = 0.45;
    yield* this.face(Math.sign(from - this.world[0]) || 1);
    yield* this.arc((t) => sink - 210 * t + 900 * t * t, (y, vy) => vy > 0 && y >= sink);
    this.sink = sink;
    this.pose.shoulder.v -= 150;
    this.pose.hip.v -= 80;
    for (let i = 0; i < 2; i += 1) {
      this.swat.target = 1;
      yield* this.wait(0.12);
      this.swat.target = 0;
      yield* this.wait(0.1);
    }
    this.puff.target = 0;
    if (this.spot === "ticket") {
      this.scene.ticket.press(this.x, 60);
    }
    yield* this.wait(0.9);
  }

  /** 選好房間了，躲起來。掛在收據上的先鬆手。 */
  bow() {
    this.scene.receipt.weight = 0;
    this.tucked = false;
    if (!this.present) {
      return;
    }
    if (!this.air) {
      this.play(() => this.leave());
      return;
    }
    this.queued = null;
    this.reset();
    this.script = this.letGo();
  }

  private *letGo(): Script {
    yield* this.drop(0);
    yield* this.wait(0.2);
    yield* this.leave();
  }
}
