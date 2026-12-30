import { clamp, smooth, Spring } from "@/components/live-cat-engine";
import { Light } from "@/components/paper-scene/light";
import { type Box, LIGHT_X, LIGHT_Y } from "@/components/paper-scene/paint";
import { PaperBall } from "@/components/paper-scene/paper-ball";
import { PaperCat, type CatWorld } from "@/components/paper-scene/paper-cat";
import { Receipt } from "@/components/paper-scene/receipt";
import { Ticket } from "@/components/paper-scene/ticket";

export type RoomKind = "bill" | "trip" | "signal";

/** 畫面上的元素，由 NewRoomScene 交過來。 */
export interface SceneElements {
  stage: HTMLElement;
  cat: HTMLCanvasElement;
  bill: { button: HTMLElement; label: HTMLElement; canvas: HTMLCanvasElement; shade: HTMLElement };
  trip: { button: HTMLElement; label: HTMLElement; canvas: HTMLCanvasElement; back: HTMLCanvasElement; shade: HTMLElement };
  signal: { button: HTMLElement; label: HTMLElement; canvas: HTMLCanvasElement; shade: HTMLElement };
}

interface Options {
  reduced: boolean;
  /** 選好了，離場動畫演到一半就換頁。 */
  onPick: (kind: RoomKind) => void;
}

/** 選了之後離場演到哪。畫面大小變了要重建時，交給下一個場景接著演。 */
export interface Leaving {
  kind: RoomKind;
  elapsed: number;
  sent: boolean;
}

interface Drag {
  grab: (dragging: boolean) => void;
  move: (dx: number, dy: number) => void;
  drop: (dragged: boolean) => void;
}

/** 移動超過這個距離就是在拖，不是點。 */
const DRAG_FROM = 9;
/** 點下去之後幾秒換頁。離場動畫會跟換頁動畫疊在一起。 */
const LEAVE_AFTER = 0.42;
/** 停著的時候，每張紙隔幾秒重畫一次。紙只剩很慢的晃動，再密也看不出來。 */
const IDLE_REDRAW = 1 / 15;
/** 關閉動態效果時，全部停下來幾秒之後就不再重畫。 */
const SETTLE_TIME = 0.6;

/** 進場用的減速曲線，和其他頁的 --ease-out-expo 一樣前面快後面慢。 */
const expo = (t: number) => (t >= 1 ? 1 : 1 - 2 ** (-10 * Math.max(0, t)));

/**
 * 畫面往右、往下各斜了幾度。用重力的方向算，手機橫拿時才不會左右和前後顛倒，
 * 拿到快垂直時也不會突然換邊。
 */
export function tilt(beta: number, gamma: number, turned: number): [right: number, down: number] {
  const radians = Math.PI / 180;
  const [front, side, screenTurn] = [beta * radians, gamma * radians, turned * radians];
  const [x, y] = [Math.cos(front) * Math.sin(side), -Math.sin(front)];
  const [cos, sin] = [Math.cos(screenTurn), Math.sin(screenTurn)];
  const degrees = (value: number) => Math.asin(clamp(value, -1, 1)) / radians;
  return [degrees(x * cos - y * sin), degrees(-x * sin - y * cos)];
}

/** 建立房間頁：收據、車票、紙團，和照過它們的光。 */
export class PaperScene {
  private readonly light = new Light();
  private readonly world: CatWorld;
  private readonly cat: PaperCat | null;
  private readonly width: number;
  private readonly height: number;
  private readonly labelRight: number;
  private readonly labelLeft: number;
  private readonly push = new Spring(0, 210, 15);
  private readonly pushTurn = new Spring(0, 180, 9);
  private readonly abort = new AbortController();
  private raf = 0;
  private last = 0;
  private time = 0;
  private drawnAt = { receipt: 0, ticket: 0, ball: 0 };
  private quiet = 0;
  private picked: RoomKind | null = null;
  private pickedAt = 0;
  private sent = false;
  private lift = 0;
  private settled = { receipt: false, ticket: false };
  private entering: boolean;
  private readonly lean = { x: 0, y: 0, toX: 0, toY: 0 };

  constructor(
    private readonly el: SceneElements,
    private readonly options: Options,
    enter: boolean,
    leaving: Leaving | null = null,
  ) {
    const frame = el.stage.getBoundingClientRect();
    const box = (node: HTMLElement): Box => {
      const { left, top, width, height } = node.getBoundingClientRect();
      return { left: left - frame.left, top: top - frame.top, width, height };
    };
    this.width = frame.width;
    this.height = frame.height;
    for (const { label } of [el.bill, el.trip, el.signal]) {
      label.style.transform = "";
    }
    const label = box(el.signal.label);
    this.labelLeft = label.left;
    this.labelRight = label.left + label.width;
    const receipt = new Receipt(el.bill, box(el.bill.button), box(el.bill.label));
    const ticket = new Ticket(el.trip, box(el.trip.button), box(el.trip.label));
    const ball = new PaperBall(el.signal.canvas, el.signal.shade, box(el.signal.button));
    this.world = {
      receipt,
      ticket,
      ball,
      width: this.width,
      floor: Math.min(this.height - 8, ball.floor + 19),
      open: true,
    };
    this.entering = enter && !options.reduced;
    ball.entering = this.entering;
    el.signal.label.style.opacity = this.entering ? "0" : "";
    // 瀏覽器畫不出來時會在這裡出錯，要在接上手指和滑鼠之前
    this.step(0);
    this.draw();
    this.bindBill();
    this.bindTrip();
    this.bindSignal();
    this.bindLean();
    this.cat = options.reduced ? null : new PaperCat(el.cat, el.stage, this.world);
    this.wake();
    if (leaving) {
      this.sent = leaving.sent;
      this.pick(leaving.kind);
      this.pickedAt = -leaving.elapsed;
    }
  }

  get leaving(): Leaving | null {
    return this.picked && { kind: this.picked, elapsed: this.time - this.pickedAt, sent: this.sent };
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.abort.abort();
    this.cat?.destroy();
  }

  /** 鍵盤和螢幕閱讀器選的，沒有手指位置。 */
  pick(kind: RoomKind) {
    if (this.picked) {
      return;
    }
    const { receipt, ticket, ball } = this.world;
    this.picked = kind;
    this.pickedAt = this.time;
    this.wake();
    this.world.open = false;
    this.entering = false;
    receipt.offset = 0;
    ticket.enter = [0, 0, 0];
    ball.entering = false;
    this.cat?.bow();
    if (kind === "bill") {
      receipt.sag.v += 190;
    }
    if (kind === "signal") {
      ball.leaving = true;
      ball.vy = -230;
      ball.vx = -30;
    }
    if (this.options.reduced) {
      this.send();
    }
  }

  private send() {
    if (!this.sent) {
      this.sent = true;
      this.options.onPick(this.picked!);
    }
  }

  // ---- 手指和滑鼠 ----

  private point(event: PointerEvent): [number, number] {
    const frame = this.el.stage.getBoundingClientRect();
    return [event.clientX - frame.left, event.clientY - frame.top];
  }

  /** 短點是選，拖曳是玩。 */
  private bind(button: HTMLElement, kind: RoomKind, drag: Drag) {
    const { signal } = this.abort;
    let hold: { id: number; x: number; y: number; dragged: boolean } | null = null;
    button.addEventListener("pointerdown", (event) => {
      if (this.picked || hold || event.button !== 0) {
        return;
      }
      const [x, y] = this.point(event);
      hold = { id: event.pointerId, x, y, dragged: false };
      button.setPointerCapture(event.pointerId);
      this.wake();
      drag.grab(false);
    }, { signal });
    button.addEventListener("pointermove", (event) => {
      if (hold?.id !== event.pointerId) {
        return;
      }
      const [x, y] = this.point(event);
      const [dx, dy] = [x - hold.x, y - hold.y];
      if (!hold.dragged && Math.hypot(dx, dy) > DRAG_FROM) {
        hold.dragged = true;
        drag.grab(true);
      }
      if (hold.dragged) {
        this.wake();
        drag.move(dx, dy);
      }
    }, { signal });
    const end = (event: PointerEvent) => {
      if (hold?.id !== event.pointerId) {
        return;
      }
      const { dragged } = hold;
      hold = null;
      this.wake();
      drag.drop(dragged);
      if (!dragged && event.type === "pointerup") {
        this.pick(kind);
      }
    };
    button.addEventListener("pointerup", end, { signal });
    button.addEventListener("pointercancel", end, { signal });
  }

  private bindBill() {
    const { receipt } = this.world;
    this.bind(this.el.bill.button, "bill", {
      grab: (dragging) => {
        receipt.scale.target = dragging ? 1.012 : 0.985;
        if (dragging) {
          receipt.held = true;
          this.cat?.react("receipt");
        }
      },
      move: (dx, dy) => {
        receipt.pull = clamp(dy * 0.62, -18, 72);
        receipt.turn.target = clamp(-dx * 0.085, -12, 12);
      },
      drop: (dragged) => {
        receipt.scale.target = 1;
        receipt.held = false;
        receipt.turn.target = 0;
        receipt.pull = 0;
        if (dragged) {
          receipt.sag.v -= receipt.sag.x * 2;
          receipt.flick(-receipt.sag.x * 0.04);
        }
      },
    });
  }

  private bindTrip() {
    const { ticket } = this.world;
    const { button } = this.el.trip;
    const { signal } = this.abort;
    this.bind(button, "trip", {
      grab: (dragging) => {
        ticket.scale.target = dragging ? 1.035 : 0.98;
        if (dragging) {
          ticket.held = true;
          this.cat?.react("ticket");
        }
      },
      move: (dx, dy) => {
        ticket.x.target = clamp(dx * 0.5, -46, 34);
        ticket.y.target = clamp(dy * 0.42, -38, 38);
        ticket.turn.target = clamp(dx * 0.13, -10, 10);
        ticket.backX.target = clamp(-dx * 0.3 - 8, -28, 22);
        ticket.backY.target = clamp(-dy * 0.22 - 3, -16, 14);
        ticket.backTurn.target = clamp(-6.2 - dx * 0.16, -16, 2);
      },
      drop: () => {
        ticket.held = false;
        ticket.scale.target = 1;
        for (const spring of [ticket.x, ticket.y, ticket.turn]) {
          spring.target = 0;
        }
        ticket.fan(false);
      },
    });
    button.addEventListener("pointerenter", (event) => {
      if (event.pointerType === "mouse" && !ticket.held) {
        this.wake();
        ticket.fan(true);
      }
    }, { signal });
    button.addEventListener("pointerleave", () => {
      if (!ticket.held) {
        this.wake();
        ticket.fan(false);
      }
    }, { signal });
  }

  private bindSignal() {
    const { ball } = this.world;
    let from: [number, number] = [0, 0];
    const drag: Drag = {
      grab: (dragging) => {
        ball.scale.target = dragging ? 1.05 : 0.95;
        if (!dragging) {
          ball.crinkle(0.8);
          return;
        }
        ball.entering = false;
        from = [ball.x, ball.y];
        ball.held = from;
        this.cat?.react("ball");
      },
      move: (dx, dy) => {
        ball.held = [
          clamp(from[0] + dx, -40, this.width - ball.homeX - ball.radius - 6),
          clamp(from[1] + dy, -190, 0),
        ];
      },
      drop: () => {
        ball.held = null;
        ball.scale.target = 1;
        ball.vx = clamp(ball.vx, -520, 520);
        ball.vy = clamp(ball.vy, -620, 500);
      },
    };
    // 紙團和旁邊的字是同一個選項，拖哪個都是在玩紙團
    this.bind(this.el.signal.button, "signal", drag);
    this.bind(this.el.signal.label, "signal", drag);
  }

  /** 光和影子跟著手指，手機傾斜時也跟著偏。 */
  private bindLean() {
    const { signal } = this.abort;
    const { lean } = this;
    window.addEventListener("pointermove", (event) => {
      const [x, y] = this.point(event);
      lean.toX = clamp((x / this.width - 0.5) * 2, -1, 1);
      lean.toY = clamp((y / this.height - 0.5) * 2, -1, 1);
    }, { signal, passive: true });
    for (const type of ["pointerup", "pointercancel"] as const) {
      window.addEventListener(type, () => this.cat?.release(), { signal, passive: true });
    }
    // iPhone 要先跳出詢問視窗才會送傾斜過來。這裡不問，只跟著手指
    window.addEventListener("deviceorientation", ({ gamma, beta }) => {
      if (gamma !== null && beta !== null) {
        const [right, down] = tilt(beta, gamma, screen.orientation?.angle ?? 0);
        lean.toX = clamp(right / 18, -1, 1);
        lean.toY = clamp((down - 45) / 26, -1, 1);
      }
    }, { signal, passive: true });
  }

  // ---- 每一格 ----

  private wake() {
    this.quiet = 0;
    if (!this.raf) {
      this.last = 0;
      this.raf = requestAnimationFrame(this.frame);
    }
  }

  private readonly frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(this.last ? (now - this.last) / 1000 : 1 / 60, 1 / 30);
    this.last = now;
    this.time += dt;
    this.step(dt);
    this.draw();
    const { receipt, ticket, ball } = this.world;
    this.quiet = receipt.still && ticket.still && ball.still ? this.quiet + dt : 0;
    if (this.options.reduced && this.quiet > SETTLE_TIME) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  };

  private step(dt: number) {
    const { light, lean, world, options } = this;
    const { receipt, ticket, ball } = world;
    const follow = Math.min(1, dt * 5);
    lean.x += (lean.toX - lean.x) * follow;
    lean.y += (lean.toY - lean.y) * follow;
    // 關閉動態效果時，光停在原位，紙不晃，拖曳照樣能用
    const time = options.reduced ? 0 : this.time;
    if (!options.reduced) {
      light.step(dt, this.width * LIGHT_X + this.height * LIGHT_Y, lean.x, lean.y);
    }
    if (this.entering) {
      this.stepEnter();
    }
    if (this.picked) {
      this.stepLeave(dt);
    }
    receipt.step(dt, time);
    ticket.step(dt, time);
    ball.step(dt, !options.reduced);
    this.stepLabel(dt);
  }

  private ballStart() {
    const { left } = this.el.stage.getBoundingClientRect();
    return -(this.world.ball.homeX + this.world.ball.radius + 20 + left);
  }

  /** 收據從上面滑下來，車票從右邊推進來，紙團從左邊滾進來。 */
  private stepEnter() {
    const { receipt, ticket, ball } = this.world;
    const { settled, time } = this;
    const [drop, deal, roll] = [expo((time - 0.02) / 0.95), expo((time - 0.12) / 0.9), expo((time - 0.24) / 1.05)];
    receipt.offset = -(this.el.bill.button.offsetHeight + 60) * (1 - drop);
    if (drop > 0.93 && !settled.receipt) {
      settled.receipt = true;
      receipt.flick(2.6);
      receipt.turn.v = 7;
    }
    const right = this.width * 0.62 + this.el.stage.getBoundingClientRect().left;
    ticket.enter = [right * (1 - deal), 10 * (1 - deal), 6 * (1 - deal)];
    if (deal > 0.93 && !settled.ticket) {
      settled.ticket = true;
      ticket.bend.v = 46;
      ticket.backTurn.v = -22;
    }
    if (ball.entering) {
      ball.rollTo(this.ballStart() * (1 - roll));
      ball.entering = roll < 1;
    }
    this.el.signal.label.style.opacity = String(smooth(clamp((time - 0.62) / 0.4, 0, 1)));
    this.push.x = 14 * (1 - expo((time - 0.62) / 0.48));
    this.entering = time < 1.3;
  }

  /** 選到的那張離場，其他兩張淡掉。 */
  private stepLeave(dt: number) {
    const { receipt, ticket, ball } = this.world;
    const t = this.time - this.pickedAt;
    const fade = 1 - smooth(clamp(t / 0.3, 0, 1)) * 0.84;
    if (this.picked !== "bill") {
      receipt.fade = fade;
    } else if (t > 0.12) {
      this.lift += 5200 * dt;
      receipt.offset -= this.lift * dt;
    }
    if (this.picked !== "trip") {
      ticket.fade = fade;
    } else {
      ticket.tear = clamp((t - 0.05) / 0.5, 0.001, 1);
    }
    if (this.picked !== "signal") {
      ball.fade = fade;
      this.el.signal.label.style.opacity = String(fade);
    } else {
      if (t > 0.1) {
        ball.vx = Math.min(640, ball.vx + 2600 * dt);
      }
      this.el.signal.label.style.opacity = String(1 - clamp((t - 0.05) / 0.2, 0, 1));
    }
    if (t > LEAVE_AFTER) {
      this.send();
    }
  }

  /** 紙團滾到「匿名投票」旁邊，字往右讓開。 */
  private stepLabel(dt: number) {
    const { push, pushTurn } = this;
    const { ball } = this.world;
    const touching = ball.y > -60 && !this.picked;
    const overlap = touching ? ball.homeX + ball.x + ball.radius + 9 - this.labelLeft : 0;
    push.target = clamp(overlap, 0, Math.max(0, this.width - this.labelRight - 16));
    push.step(dt);
    pushTurn.target = clamp(push.v * 0.012, -4, 4);
    pushTurn.step(dt);
    this.el.signal.label.style.transform = `translate3d(${push.x}px, 0, 0) rotate(${pushTurn.x}deg)`;
  }

  private draw() {
    const { light, time, drawnAt } = this;
    const { receipt, ticket, ball } = this.world;
    // 停著的時候少畫幾格，手機比較省電
    const busy = light.sweeping || this.picked !== null || time < 2.4 || this.el.cat.style.visibility === "visible";
    const due = (paper: keyof typeof drawnAt, still: boolean) => {
      if (!busy && still && time - drawnAt[paper] < IDLE_REDRAW) {
        return false;
      }
      drawnAt[paper] = time;
      return true;
    };
    if (due("receipt", receipt.still)) {
      receipt.draw(light);
    }
    if (due("ticket", ticket.still)) {
      ticket.draw(light, this.options.reduced ? 0 : time);
    }
    if (due("ball", ball.still)) {
      ball.draw(light);
    }
  }
}
