import type { Metadata } from "next";
import { GoalsPage } from "./_components/GoalsPage";

export const metadata: Metadata = { title: "Goals & habits" };

export default function Page() {
  return <GoalsPage />;
}
