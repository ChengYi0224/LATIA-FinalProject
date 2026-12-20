import { Suspense } from "react";
import { PageTransition } from "@/components/page-transition";
import { RoomScreen } from "@/components/room-screen";

function RoomFallback() {
  return (
    <div className="flex flex-1 flex-col pt-12">
      <div className="skeleton mb-6 h-8 w-44" />
      <div className="skeleton h-40 w-full rounded-[20px]" />
    </div>
  );
}

async function RoomParamLoader({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  return <RoomScreen code={code} />;
}

export default function RoomPage({ params }: PageProps<"/r/[code]">) {
  return (
    <PageTransition>
      <Suspense fallback={<RoomFallback />}>
        <RoomParamLoader params={params} />
      </Suspense>
    </PageTransition>
  );
}
