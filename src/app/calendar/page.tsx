import type { Metadata } from "next";
import { Suspense } from "react";
import { CalendarFallback, CalendarView } from "./_components/CalendarView";

export const metadata: Metadata = { title: "Calendar" };

/** The view and day live in the URL, so the client view reads them under a Suspense boundary. */
export default function CalendarPage() {
  return (
    <Suspense fallback={<CalendarFallback />}>
      <CalendarView />
    </Suspense>
  );
}
