import { Suspense } from "react";
import { PageTransition } from "@/components/page-transition";
import { RoomEditScreen } from "@/components/room-edit-screen";

function EditFallback() {
  return (
    <div className="flex flex-1 flex-col pt-12">
      <div className="skeleton mb-6 h-8 w-44" />
      <div className="skeleton h-28 w-full rounded-[20px]" />
    </div>
  );
}

async function EditParamLoader({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <RoomEditScreen code={code} />;
}

export default function EditPage({ params }: PageProps<"/manage/[code]/edit">) {
  return (
    <PageTransition>
      <Suspense fallback={<EditFallback />}>
        <EditParamLoader params={params} />
      </Suspense>
    </PageTransition>
  );
}
