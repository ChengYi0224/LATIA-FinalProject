import Link from "next/link";
import { EmptyState } from "@/components/empty-state";
import { PageTransition } from "@/components/page-transition";

export default function NotFound() {
  return (
    <PageTransition className="justify-center">
      <EmptyState
        title="找不到這個房間"
        action={
          <Link
            href="/"
            transitionTypes={["nav-back"]}
            className="btn-base"
          >
            回首頁
          </Link>
        }
      />
    </PageTransition>
  );
}
