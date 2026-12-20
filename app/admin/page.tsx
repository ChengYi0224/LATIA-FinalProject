import { Suspense } from "react";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AdminForbiddenScreen } from "@/components/admin-forbidden-screen";
import { AdminShell, type AdminTab } from "@/components/admin-shell";
import { Banner } from "@/components/banner";
import { PageTransition } from "@/components/page-transition";
import { openAdminSession } from "@/lib/db/admin";

function AdminFallback() {
  return (
    <div className="flex flex-1 flex-col gap-5 pt-2">
      <div className="skeleton h-9 w-24" />
      <div className="skeleton h-11 w-full rounded-[14px]" />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-[320px_1fr]">
        <div className="skeleton h-64 w-full rounded-[20px]" />
        <div className="skeleton h-64 w-full rounded-[20px]" />
      </div>
    </div>
  );
}

function parseInitialTab(value: string | string[] | undefined): AdminTab {
  if (value === "rooms" || value === "stats" || value === "templates") {
    return value;
  }
  return "templates";
}

async function AdminGate({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const cookieStore = await cookies();
  const cookieHeader = cookieStore
    .getAll()
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join("; ");

  let sessionResult: Awaited<ReturnType<typeof openAdminSession>> | null = null;
  let configError = false;

  try {
    sessionResult = await openAdminSession(
      new Request("http://local/admin", {
        headers: cookieHeader ? { cookie: cookieHeader } : {},
      }),
    );
  } catch {
    configError = true;
  }

  if (configError || !sessionResult) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 py-12">
        <Banner tone="error" className="w-full max-w-[380px]">
          後台暫時無法使用
        </Banner>
        <Link href="/admin/login" className="btn-base btn-sm">
          登入頁
        </Link>
      </div>
    );
  }

  if (!sessionResult.ok) {
    if (sessionResult.reason === "unauthorized") {
      redirect("/admin/login");
    }
    if (sessionResult.reason === "forbidden") {
      return <AdminForbiddenScreen />;
    }
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 py-12">
        <Banner tone="error" className="w-full max-w-[380px]">
          暫時連不上，晚點再試
        </Banner>
        <Link href="/admin/login" className="btn-base btn-sm">
          登入頁
        </Link>
      </div>
    );
  }

  const resolvedParams = await searchParams;
  const initialTab = parseInitialTab(resolvedParams.tab);
  return <AdminShell initialTab={initialTab} />;
}

export default function AdminPage({ searchParams }: PageProps<"/admin">) {
  return (
    <PageTransition wide>
      <Suspense fallback={<AdminFallback />}>
        <AdminGate searchParams={searchParams} />
      </Suspense>
    </PageTransition>
  );
}
