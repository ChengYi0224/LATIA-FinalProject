import { Suspense } from "react";
import { ManageScreen } from "@/components/manage-screen";
import { PageTransition } from "@/components/page-transition";

function ManageFallback() {
  return (
    <div className="flex flex-1 flex-col pt-12">
      <div className="skeleton mb-6 h-8 w-44" />
      <div className="skeleton h-28 w-full rounded-[20px]" />
    </div>
  );
}

async function ManageParamLoader({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  return <ManageScreen code={code} />;
}

export default function ManagePage({
  params,
}: PageProps<"/manage/[code]">) {
  return (
    <PageTransition>
      <Suspense fallback={<ManageFallback />}>
        <ManageParamLoader params={params} />
      </Suspense>
    </PageTransition>
  );
}
