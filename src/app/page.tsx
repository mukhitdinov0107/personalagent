import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { markIntakePrompted, needsIntake } from "@/lib/onboarding";
import { Today } from "./_components/Today";

// The root layout's title template only reaches child segments, so Today names itself in full.
export const metadata: Metadata = { title: { absolute: "Today – Personal OS" } };

/** Today (docs/DESIGN.md §5.1). The page is a client view; this wrapper carries the metadata. */
export default function TodayPage() {
  return (
    <>
      <Suspense fallback={null}>
        <FirstRun />
      </Suspense>
      <Today />
    </>
  );
}

/**
 * A brand-new system sends the person to the setup interview once (§5.15): the redirect is
 * recorded, so Today (the sidebar's, or the phone's back arrow on Setup) opens Today afterwards.
 */
async function FirstRun() {
  await connection();
  if (needsIntake()) {
    markIntakePrompted();
    redirect("/welcome");
  }
  return null;
}

