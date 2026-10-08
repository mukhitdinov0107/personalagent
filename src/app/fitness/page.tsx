import type { Metadata } from "next";
import { FitnessPage } from "./_components/FitnessPage";

export const metadata: Metadata = { title: "Fitness" };

export default function Page() {
  return <FitnessPage />;
}
