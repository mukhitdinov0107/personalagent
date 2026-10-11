import { connection } from "next/server";
import { removeSampleData, sampleStatus, seed } from "@/lib/seed";

/** { empty, loaded }: whether Load sample data (a truly empty database) or Remove sample data applies. */
export async function GET() {
  await connection();
  return Response.json(sampleStatus());
}

/** Loads sample data. Refused unless the database is truly empty, whatever the page offered. */
export async function POST() {
  if (!seed()) return Response.json({ loaded: false, error: "Sample data only loads into an empty database." }, { status: 409 });
  return Response.json({ loaded: true }, { status: 201 });
}

/** Removes the sample data and nothing added since: { removed, kept }. */
export async function DELETE() {
  return Response.json(removeSampleData());
}
