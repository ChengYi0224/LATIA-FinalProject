import { Suspense } from "react";
import { NewRoomFlow } from "@/components/new-room-flow";
import { PageTransition } from "@/components/page-transition";

function NewRoomFallback() {
  return (
    <div className="flex flex-1 flex-col gap-4 pt-12">
      <div className="skeleton h-[46%] w-full rounded-[20px]" />
      <div className="skeleton h-[46%] w-full rounded-[20px]" />
    </div>
  );
}

export default function NewRoomPage() {
  return (
    <PageTransition>
      <Suspense fallback={<NewRoomFallback />}>
        <NewRoomFlow />
      </Suspense>
    </PageTransition>
  );
}
