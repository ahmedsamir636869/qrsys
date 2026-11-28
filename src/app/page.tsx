import { AppWorkspace } from "@/components/AppWorkspace";
import { storage } from "@/lib/storage";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const events = await storage.listEvents();
  const initialEvent = events[0] ?? null;
  const initialGuests = initialEvent
    ? await storage.listGuests(initialEvent.id)
    : [];

  return (
    <AppWorkspace
      initialEvents={events}
      initialEventId={initialEvent?.id ?? null}
      initialGuests={initialGuests}
    />
  );
}
