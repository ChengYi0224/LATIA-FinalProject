"use client";

import {
  createContext,
  useContext,
  useId,
  type CSSProperties,
  type ReactNode,
} from "react";
import { CollapsePanel } from "@/components/collapsible";
import { ChevronDownIcon } from "@/components/icons";

/**
 * 全站的清單都用這個。欄位由 List 決定，每一列用 subgrid 套同一組欄線，
 * 所以表頭、每一列和合計一定對齊。不要在別的檔案自己寫清單的列。
 *
 * 欄位由左到右：lead（勾選框、圓點）、名稱、values（金額）、trail（按鈕、圓點、加減）。
 */
interface ListLayout {
  lead: boolean;
  values: number;
  trail: boolean;
  dense: boolean;
}

const ListContext = createContext<ListLayout | null>(null);

function useListLayout(): ListLayout {
  const layout = useContext(ListContext);
  if (!layout) {
    throw new Error("ListRow 要放在 List 裡");
  }
  return layout;
}

interface ListProps {
  /** 表頭，第一個是名稱欄，其他是金額欄。 */
  head?: [string, ...string[]];
  /** 沒有表頭時，有幾個金額欄。 */
  values?: number;
  /** 有任何一列前面有勾選框或圓點時加，沒有的列會留空位。 */
  lead?: boolean;
  /** 有任何一列右邊有按鈕或圓點時加，沒有的列會留空位。 */
  trail?: boolean;
  /** 放在展開區塊或視窗裡的清單，字小一點。 */
  dense?: boolean;
  label?: string;
  role?: "group" | "radiogroup";
  className?: string;
  style?: CSSProperties;
  dataCat?: string;
  /** 每一列自己是一張，中間留空隙，不畫分隔線。結算的車票用。 */
  separate?: boolean;
  children: ReactNode;
}

export function List({
  head,
  values = head ? head.length - 1 : 0,
  lead = false,
  trail = false,
  dense = false,
  label,
  role,
  className = "",
  style,
  dataCat,
  separate = false,
  children,
}: ListProps) {
  const columns = [
    lead ? "minmax(20px, auto)" : "",
    "minmax(0,1fr)",
    values > 0 ? `repeat(${values}, minmax(60px, auto))` : "",
    trail ? "auto" : "",
  ].join(" ");

  const lines = separate
    ? "gap-y-0.5"
    : `divide-y divide-[var(--line)] ${head || dense ? "" : "border-t border-b border-[var(--line)]"}`;

  return (
    <ListContext value={{ lead, values, trail, dense }}>
      <section
        aria-label={label}
        role={role}
        data-cat={dataCat}
        data-list={trail ? "trail" : "plain"}
        className={`grid gap-x-3 ${lines} ${className}`}
        style={{ ...style, gridTemplateColumns: columns }}
      >
        {head ? (
          <div className="col-span-full grid grid-cols-subgrid items-center pb-2 text-[12px] text-[var(--faint)]">
            {/* 表頭的名稱從最左邊開始，和標題同一條線 */}
            <span data-col="head" className={lead ? "col-span-2" : ""}>
              {head[0]}
            </span>
            {head.slice(1).map((title, index) => (
              <span key={title} data-col={`value-${index}`} className="text-right">
                {title}
              </span>
            ))}
          </div>
        ) : null}
        {children}
      </section>
    </ListContext>
  );
}

interface ListFullProps {
  /** 右邊留下按鈕那一欄，裡面的金額才會和其他列對齊。 */
  keepTrail?: boolean;
  children: ReactNode;
}

/** 清單裡不是一般列的內容，例如輸入框。從名稱那一欄開始，和其他列的名稱對齊。 */
export function ListFull({ keepTrail = false, children }: ListFullProps) {
  const { lead, trail } = useListLayout();
  return (
    <div className="col-span-full grid grid-cols-subgrid">
      <div
        className={`min-w-0 ${lead ? "col-start-2" : "col-start-1"} ${
          keepTrail && trail ? "-col-end-2" : "-col-end-1"
        }`}
      >
        {children}
      </div>
    </div>
  );
}

interface ListRowProps {
  name: ReactNode;
  /** 名稱後面的淡色小字，例如「付款」「我」。 */
  tag?: ReactNode;
  tagTone?: "faint" | "ok" | "bad";
  /** 名稱下面的補充。 */
  note?: ReactNode;
  lead?: ReactNode;
  values?: ReactNode[];
  /** 最後一個金額是這一列的重點，用亮色。 */
  strong?: boolean | "bold";
  /** muted 是服務費這種附帶的列，total 是合計。 */
  tone?: "normal" | "muted" | "total";
  /** 已經處理完的列，例如已收到款項的人，整列變淡。 */
  dim?: boolean;
  /** 右邊的圖示，跟著整列一起點。 */
  trail?: ReactNode;
  /** 右邊自己可以點的按鈕，不算在整列的點擊範圍。 */
  actions?: ReactNode;
  onClick?: () => void;
  role?: "checkbox" | "radio";
  checked?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  /** 點開才顯示的內容。箭頭預設在名稱後面，hideArrow 是箭頭另外放在右邊。 */
  expand?: { open: boolean; onToggle: () => void; hideArrow?: boolean; children: ReactNode };
  /** 固定顯示在這列下方的內容，例如結算車票裡的收款帳號和付款按鈕。 */
  footer?: ReactNode;
  id?: string;
  className?: string;
}

export function ListRow({
  name,
  tag,
  tagTone = "faint",
  note,
  lead,
  values = [],
  strong = false,
  tone = "normal",
  dim = false,
  trail,
  actions,
  onClick,
  role,
  checked,
  disabled,
  ariaLabel,
  expand,
  footer,
  id,
  className = "",
}: ListRowProps) {
  const layout = useListLayout();
  const panelId = useId();
  const size =
    tone === "total" ? "text-[16px] font-bold" : tone === "muted" || layout.dense ? "text-[14px]" : "text-[15px]";
  const nameColor = tone === "muted" || dim ? "text-[var(--muted)]" : "text-[var(--text)]";
  const picked = role === "radio" && checked ? "font-semibold" : "";
  const press = expand?.onToggle ?? onClick;

  // 字級設在裡面的字上，全域的 button 樣式會蓋掉按鈕自己的字級
  const cells = (
    <>
      {layout.lead ? <span className="flex items-center">{lead}</span> : null}
      <span className={`min-w-0 ${size} ${nameColor} ${picked}`}>
        <span data-col="name" className="wrap-anywhere">{name}</span>
        {/* 空格給讀螢幕軟體斷開名稱和小字 */}
        {tag ? " " : null}
        {tag ? (
          <span
            data-col="tag"
            // 往上 1px，小字的中心才會和名稱、金額在同一條水平線
            className={`relative -top-px ml-1 text-[12px] font-normal ${
              tagTone === "ok"
                ? "text-[var(--ok)]"
                : tagTone === "bad"
                  ? "text-[var(--bad)]"
                  : "text-[var(--faint)]"
            }`}
          >
            {tag}
          </span>
        ) : null}
        {expand && !expand.hideArrow ? (
          <ChevronDownIcon
            className={`ml-2 inline h-4 w-4 align-[-3px] text-[var(--faint)] transition-transform duration-200 ${
              expand.open ? "rotate-180" : ""
            }`}
          />
        ) : null}
        {note}
      </span>
      {Array.from({ length: layout.values }, (_, index) => (
        <span
          key={index}
          data-col={`value-${index}`}
          className={`text-right tabular-nums ${size} ${
            strong && index === layout.values - 1
              ? `text-[var(--text)] ${strong === "bold" ? "font-semibold" : ""}`
              : dim
                ? "text-[var(--faint)]"
                : "text-[var(--muted)]"
          }`}
        >
          {values[index]}
        </span>
      ))}
    </>
  );

  const rowClass = `grid grid-cols-subgrid items-center ${layout.dense ? "min-h-[44px]" : "min-h-[50px]"} py-2 text-left`;
  // 右邊的按鈕自己可以點，所以放在整列的按鈕外面
  const mainSpan = layout.trail && actions ? "col-start-1 -col-end-2" : "col-span-full";
  const main = press ? (
    <button
      type="button"
      role={role}
      aria-checked={role ? checked : undefined}
      aria-expanded={expand ? expand.open : undefined}
      aria-controls={expand ? panelId : undefined}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={press}
      // 右邊另外有按鈕的列，底色會停在一半，所以不加
      className={`${mainSpan} ${rowClass} transition-colors disabled:opacity-50 ${
        actions ? "" : "hover:bg-[var(--surface)]/70"
      }`}
    >
      {cells}
      {layout.trail && !actions ? (
        <span className="flex items-center justify-end">{trail}</span>
      ) : null}
    </button>
  ) : (
    <div className={`${mainSpan} ${rowClass}`}>
      {cells}
      {layout.trail && !actions ? (
        <span className="flex items-center justify-end">{trail}</span>
      ) : null}
    </div>
  );

  return (
    <div id={id} className={`col-span-full grid grid-cols-subgrid ${className}`}>
      {main}
      {layout.trail && actions ? (
        <div className="flex items-center justify-end gap-1">{actions}</div>
      ) : null}
      {footer ? <div className="col-span-full min-w-0">{footer}</div> : null}
      {expand ? (
        <div className="col-span-full min-w-0">
          <CollapsePanel id={panelId} open={expand.open}>
            {expand.children}
          </CollapsePanel>
        </div>
      ) : null}
    </div>
  );
}

/** 左邊是標題，右邊是一串名字，例如「已收到」和「重新收款」。放在有 trail 的 List 裡。 */
export function NamesRow({ label, names }: { label: string; names: string[] }) {
  return (
    <ListRow
      name={label}
      tone="muted"
      trail={
        // 名字很多時在這個寬度內換行，不能把左邊的字擠掉
        <span className="max-w-[240px] text-right text-[14px] text-[var(--text)] wrap-anywhere">
          {names.join("、")}
        </span>
      }
    />
  );
}
