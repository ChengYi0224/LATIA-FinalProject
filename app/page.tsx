import { EntryScreen } from "@/components/entry-screen";
import { PageTransition } from "@/components/page-transition";

export default function HomePage() {
  return (
    <PageTransition>
      <EntryScreen />
    </PageTransition>
  );
}
