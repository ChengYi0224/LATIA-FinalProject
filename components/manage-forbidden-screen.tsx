import Link from "next/link";
import { BackButton } from "@/components/back-button";
import { EmptyState } from "@/components/empty-state";

export function ManageForbiddenScreen() {
  return (
    <div className="flex flex-1 flex-col">
      <div className="mb-4 flex items-center">
        <BackButton href="/" preferHistoryBack />
      </div>
      <div className="flex flex-1 flex-col justify-center">
        <EmptyState
          title="沒有權限"
          action={
            <Link href="/" transitionTypes={["nav-back"]} className="btn-base">
              回首頁
            </Link>
          }
        />
      </div>
    </div>
  );
}
