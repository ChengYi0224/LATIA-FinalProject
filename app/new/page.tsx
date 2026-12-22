import { Suspense } from "react";
import { NewRoomFlow } from "@/components/new-room-flow";
import { PageTransition } from "@/components/page-transition";

export default function NewRoomPage() {
  return (
    <PageTransition>
      {/* 每一步的版面都不同，載入時不先擺方塊 */}
      <Suspense>
        <NewRoomFlow />
      </Suspense>
    </PageTransition>
  );
}
