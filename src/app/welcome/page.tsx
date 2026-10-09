import type { Metadata } from "next";
import { WelcomeView } from "./_components/WelcomeView";

export const metadata: Metadata = { title: "Setup" };

/** `/welcome` (docs/DESIGN.md §5.15): the setup interview, where the assistant gets to know you. */
export default function WelcomePage() {
  return <WelcomeView />;
}
