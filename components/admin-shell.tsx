"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AdminForbiddenScreen } from "@/components/admin-forbidden-screen";
import { AdminRoomsPanel } from "@/components/admin-rooms-panel";
import { AdminStatsPanel } from "@/components/admin-stats-panel";
import { AdminTemplatesPanel } from "@/components/admin-templates-panel";
import { Banner } from "@/components/banner";
import {
  fetchAdminPhrases,
  fetchAdminRooms,
  fetchAdminStats,
  fetchAdminTemplates,
  type AdminPhraseDto,
  type AdminRoomDto,
  type AdminStatsDto,
  type AdminTemplateDto,
} from "@/components/client/admin-api";
import type { ApiResult } from "@/components/client/api";
import { signOutAdmin } from "@/components/client/supabase-browser";
import { MoreIcon } from "@/components/icons";
import { Popover } from "@/components/popover";
import { useToast } from "@/components/toast";

export type AdminTab = "templates" | "rooms" | "stats";

const TABS: Array<{ id: AdminTab; label: string }> = [
  { id: "templates", label: "題目與台詞" },
  { id: "rooms", label: "房間管理" },
  { id: "stats", label: "數據摘要" },
];

interface AdminShellProps {
  initialTab?: AdminTab;
}

export function AdminShell({ initialTab = "templates" }: AdminShellProps) {
  const router = useRouter();
  const { showToast } = useToast();
  const [activeTab, setActiveTab] = useState<AdminTab>(initialTab);
  const [forbidden, setForbidden] = useState(false);

  const [templates, setTemplates] = useState<AdminTemplateDto[] | null>(null);
  const [phrases, setPhrases] = useState<AdminPhraseDto[] | null>(null);
  const [rooms, setRooms] = useState<AdminRoomDto[] | null>(null);
  const [stats, setStats] = useState<AdminStatsDto | null>(null);

  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const handleAuthFailure = useCallback(
    (result: ApiResult<unknown>): boolean => {
      if (result.ok) {
        return false;
      }
      if (result.status === 401) {
        router.replace("/admin/login");
        router.refresh();
        return true;
      }
      if (result.status === 403) {
        setForbidden(true);
        return true;
      }
      return false;
    },
    [router],
  );

  const loadTabData = useCallback(
    async (tab: AdminTab) => {
      setLoading(true);
      setLoadError(null);

      if (tab === "templates") {
        const [tplRes, phrRes] = await Promise.all([
          fetchAdminTemplates(),
          fetchAdminPhrases(),
        ]);
        if (!tplRes.ok && handleAuthFailure(tplRes)) {
          setLoading(false);
          return;
        }
        if (!phrRes.ok && handleAuthFailure(phrRes)) {
          setLoading(false);
          return;
        }
        if (!tplRes.ok) {
          setLoadError(tplRes.message);
        } else {
          setTemplates(tplRes.data.templates);
        }
        if (!phrRes.ok) {
          setLoadError((prev) => prev ?? phrRes.message);
        } else {
          setPhrases(phrRes.data.phrases);
        }
      } else if (tab === "rooms") {
        const roomRes = await fetchAdminRooms();
        if (!roomRes.ok) {
          if (!handleAuthFailure(roomRes)) {
            setLoadError(roomRes.message);
          }
        } else {
          setRooms(roomRes.data.rooms);
        }
      } else {
        const statsRes = await fetchAdminStats();
        if (!statsRes.ok) {
          if (!handleAuthFailure(statsRes)) {
            setLoadError(statsRes.message);
          }
        } else {
          setStats(statsRes.data);
        }
      }

      setLoading(false);
    },
    [handleAuthFailure],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadTabData(activeTab);
    }, 0);
    return () => {
      window.clearTimeout(timer);
    };
  }, [activeTab, loadTabData]);

  const handleSelectTab = (tab: AdminTab) => {
    setActiveTab(tab);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", tab);
      window.history.replaceState(null, "", url.toString());
    }
  };

  const handleSignOut = async (close: () => void) => {
    close();
    const ok = await signOutAdmin();
    if (!ok) {
      showToast("登出失敗");
      return;
    }
    router.replace("/admin/login");
    router.refresh();
  };

  if (forbidden) {
    return <AdminForbiddenScreen />;
  }

  const isCurrentTabLoading =
    loading &&
    ((activeTab === "templates" && (!templates || !phrases)) ||
      (activeTab === "rooms" && !rooms) ||
      (activeTab === "stats" && !stats));

  return (
    <div className="flex flex-1 flex-col gap-5 pb-8">
      <header className="stagger-item flex items-center justify-between gap-3">
        <h1 className="text-[24px] font-semibold tracking-[-0.02em] text-[var(--text)]">
          後台
        </h1>
        <Popover
          trigger={<MoreIcon className="h-5 w-5" />}
          triggerAriaLabel="選單"
          widthClassName="w-[152px]"
        >
          {(close) => (
            <div className="flex flex-col gap-0.5">
              <Link
                href="/"
                role="menuitem"
                onClick={close}
                className="flex h-10 items-center rounded-[var(--r-sm)] px-3 text-[14px] text-[var(--text)] transition-colors hover:bg-[var(--control-hover)]"
              >
                首頁
              </Link>
              <button
                type="button"
                role="menuitem"
                onClick={() => void handleSignOut(close)}
                className="action-link-bad flex h-10 items-center rounded-[var(--r-sm)] px-3 text-left text-[14px] transition-colors hover:bg-[var(--control-hover)]"
              >
                登出
              </button>
            </div>
          )}
        </Popover>
      </header>

      <nav
        role="tablist"
        aria-label="後台功能"
        className="stagger-item flex flex-wrap gap-1.5 rounded-[14px] border border-[var(--line)] bg-[var(--surface)] p-1"
        style={{ "--i": 1 } as React.CSSProperties}
      >
        {TABS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => handleSelectTab(tab.id)}
              className={`flex-1 rounded-[10px] px-3 py-2 text-[14px] font-medium whitespace-nowrap transition-all duration-180 active:scale-[0.98] ${
                active
                  ? "tab-pill-active shadow-sm"
                  : "action-link-muted hover:bg-[var(--control)]"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>

      {loadError ? (
        <Banner
          tone="error"
          action={
            <button
              type="button"
              onClick={() => void loadTabData(activeTab)}
              className="btn-base btn-sm h-[30px] px-3 text-[13px]"
            >
              重試
            </button>
          }
        >
          {loadError}
        </Banner>
      ) : null}

      {isCurrentTabLoading ? (
        <div className="flex flex-col gap-4 pt-1">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="skeleton h-40 w-full rounded-[var(--r-card)]" />
            <div className="skeleton h-40 w-full rounded-[var(--r-card)]" />
          </div>
          <div className="skeleton h-28 w-full rounded-[var(--r-card)]" />
        </div>
      ) : activeTab === "templates" ? (
        templates && phrases ? (
          <AdminTemplatesPanel
            templates={templates}
            phrases={phrases}
            onTemplatesChange={setTemplates}
            onPhrasesChange={setPhrases}
            onAuthFailure={handleAuthFailure}
          />
        ) : null
      ) : activeTab === "rooms" ? (
        rooms ? (
          <AdminRoomsPanel
            rooms={rooms}
            onRoomsChange={setRooms}
            onAuthFailure={handleAuthFailure}
          />
        ) : null
      ) : stats ? (
        <AdminStatsPanel stats={stats} />
      ) : null}
    </div>
  );
}
