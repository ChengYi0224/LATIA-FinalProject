"use client";

import type { AdminStatsDto } from "@/components/client/admin-api";
import {
  formatDurationSeconds,
  formatPassRate,
} from "@/components/client/admin-form";
import { EmptyState } from "@/components/empty-state";

interface AdminStatsPanelProps {
  stats: AdminStatsDto;
}

export function AdminStatsPanel({ stats }: AdminStatsPanelProps) {
  const totalRooms = stats.billRooms + stats.signalRooms + stats.tripRooms;
  const totalQuestionUses = stats.questions.reduce(
    (sum, item) => sum + item.uses,
    0,
  );

  return (
    <div className="flex flex-col gap-6">
      {/* 非對稱摘要格 */}
      <section className="grid grid-cols-2 gap-3 md:grid-cols-[1.35fr_1fr_1fr_1fr_1fr]">
        <div
          className="glow-frame stagger-item col-span-2 rounded-[var(--r-card)] bg-[var(--surface)] p-5 md:col-span-1"
          style={{ "--i": 1 } as React.CSSProperties}
        >
          <p className="text-[13px] font-medium text-[var(--muted)]">
            分帳房間
          </p>
          <p className="mt-2 text-[34px] leading-none font-semibold tracking-[-0.03em] text-[var(--text)]">
            {stats.billRooms}
          </p>
        </div>

        <div
          className="stagger-item rounded-[var(--r-card)] border border-[var(--line)] bg-[var(--surface)] p-4 md:p-5"
          style={{ "--i": 2 } as React.CSSProperties}
        >
          <p className="text-[13px] font-medium text-[var(--muted)]">
            匿名投票
          </p>
          <p className="mt-2 text-[28px] leading-none font-semibold tracking-[-0.02em] text-[var(--text)]">
            {stats.signalRooms}
          </p>
        </div>

        <div
          className="stagger-item rounded-[var(--r-card)] border border-[var(--line)] bg-[var(--surface)] p-4 md:p-5"
          style={{ "--i": 3 } as React.CSSProperties}
        >
          <p className="text-[13px] font-medium text-[var(--muted)]">
            旅行
          </p>
          <p className="mt-2 text-[28px] leading-none font-semibold tracking-[-0.02em] text-[var(--text)]">
            {stats.tripRooms}
          </p>
        </div>

        <div
          className="stagger-item rounded-[var(--r-card)] border border-[var(--line)] bg-[var(--surface)] p-4 md:p-5"
          style={{ "--i": 4 } as React.CSSProperties}
        >
          <p className="text-[13px] font-medium text-[var(--muted)]">
            房間總數
          </p>
          <p className="mt-2 text-[28px] leading-none font-semibold tracking-[-0.02em] text-[var(--text)]">
            {totalRooms}
          </p>
        </div>

        <div
          className="stagger-item rounded-[var(--r-card)] border border-[var(--line)] bg-[var(--surface)] p-4 md:p-5"
          style={{ "--i": 5 } as React.CSSProperties}
        >
          <p className="text-[13px] font-medium text-[var(--muted)]">
            題目使用
          </p>
          <p className="mt-2 text-[28px] leading-none font-semibold tracking-[-0.02em] text-[var(--text)]">
            {totalQuestionUses}
          </p>
        </div>
      </section>

      {/* 題目統計 */}
      <section
        className="stagger-item flex flex-col gap-3"
        style={{ "--i": 6 } as React.CSSProperties}
      >
        <h2 className="text-[17px] font-semibold text-[var(--text)]">
          題目統計
        </h2>

        {stats.questions.length === 0 ? (
          <EmptyState title="尚無統計" />
        ) : (
          <div className="glow-frame glow-frame--subtle overflow-hidden rounded-[var(--r-card)] bg-[var(--surface)]">
            {/* 桌面版表頭 */}
            <div className="hidden grid-cols-[minmax(0,1.6fr)_72px_72px_168px_112px] items-center gap-4 border-b border-[var(--line)] px-5 py-3 text-[12px] font-medium text-[var(--faint)] md:grid">
              <span>題目</span>
              <span className="text-right">使用</span>
              <span className="text-right">已揭曉</span>
              <span>成立率</span>
              <span className="text-right">平均揭曉</span>
            </div>

            <ul className="divide-y divide-[var(--line)]">
              {stats.questions.map((item, idx) => {
                const pct =
                  item.passRate !== null && Number.isFinite(item.passRate)
                    ? Math.round(Math.max(0, Math.min(1, item.passRate)) * 100)
                    : null;
                return (
                  <li
                    key={`${item.templateId ?? "custom"}-${idx}`}
                    className="px-4 py-4 md:px-5"
                  >
                    {/* 桌面版單列 */}
                    <div className="hidden grid-cols-[minmax(0,1.6fr)_72px_72px_168px_112px] items-center gap-4 md:grid">
                      <span className="truncate text-[15px] font-medium text-[var(--text)]">
                        {item.text}
                      </span>
                      <span className="text-right text-[14px] text-[var(--muted)]">
                        {item.uses}
                      </span>
                      <span className="text-right text-[14px] text-[var(--muted)]">
                        {item.revealed}
                      </span>
                      <div className="flex items-center gap-2.5">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--control)]">
                          {pct !== null ? (
                            <div
                              className="stat-bar-fill h-full rounded-full bg-[var(--ok)]"
                              style={{ width: `${pct}%` }}
                            />
                          ) : null}
                        </div>
                        <span className="w-[38px] text-right text-[13px] font-medium text-[var(--text)]">
                          {formatPassRate(item.passRate)}
                        </span>
                      </div>
                      <span className="text-right text-[14px] text-[var(--muted)]">
                        {formatDurationSeconds(item.avgSecondsToReveal)}
                      </span>
                    </div>

                    {/* 手機版雙排格 */}
                    <div className="flex flex-col gap-3 md:hidden">
                      <div className="text-[15px] font-medium text-[var(--text)] wrap-anywhere">
                        {item.text}
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-[13px]">
                        <div>
                          <div className="text-[11px] text-[var(--faint)]">
                            使用
                          </div>
                          <div className="mt-0.5 font-medium text-[var(--text)]">
                            {item.uses}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-[var(--faint)]">
                            已揭曉
                          </div>
                          <div className="mt-0.5 font-medium text-[var(--text)]">
                            {item.revealed}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-[var(--faint)]">
                            平均揭曉
                          </div>
                          <div className="mt-0.5 font-medium text-[var(--text)]">
                            {formatDurationSeconds(item.avgSecondsToReveal)}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <span className="text-[12px] text-[var(--faint)]">
                          成立率
                        </span>
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--control)]">
                          {pct !== null ? (
                            <div
                              className="stat-bar-fill h-full rounded-full bg-[var(--ok)]"
                              style={{ width: `${pct}%` }}
                            />
                          ) : null}
                        </div>
                        <span className="text-[13px] font-medium text-[var(--text)]">
                          {formatPassRate(item.passRate)}
                        </span>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}
