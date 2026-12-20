import { ManageForbiddenScreen } from "@/components/manage-forbidden-screen";
import { PageTransition } from "@/components/page-transition";

export default function Forbidden() {
  return (
    <PageTransition>
      <ManageForbiddenScreen />
    </PageTransition>
  );
}
