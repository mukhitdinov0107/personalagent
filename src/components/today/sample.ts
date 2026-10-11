"use client";

import { toast } from "@/components/ui/Toast";
import { ApiError, mutate } from "@/lib/client";
import { pluralize } from "@/lib/format";
import type { SampleRemoval } from "@/lib/seed";

/*
 * Load and Remove sample data, shared by Today's first run and Settings › Data. The server only
 * loads it into a truly empty database (GET /api/seed says when), and removing it takes back the
 * sample rows and nothing added since.
 */

const reason = (e: unknown) => (e instanceof Error ? e.message : undefined);

/** Loads sample data. The toast's Undo removes it again at once. Resolves true once loaded. */
export async function loadSample(): Promise<boolean> {
  try {
    await mutate("/api/seed", "POST", undefined, { toast: false });
  } catch (e) {
    // Refused because the database isn't empty: retrying can't help, so the toast only says why.
    const refused = e instanceof ApiError && e.status === 409;
    toast.error("Couldn't load sample data.", {
      detail: reason(e),
      actions: refused ? [] : [{ label: "Retry", onClick: () => void loadSample() }],
    });
    return false;
  }
  toast("Loaded sample data", {
    detail: "Remove it any time in Settings.",
    actions: [{ label: "Undo", onClick: () => void undoLoad() }],
  });
  return true;
}

/**
 * Removes the sample data. Rejects on failure without a toast, so a dialog can say what failed;
 * on success the toast says what stayed because the person built on it.
 */
export async function removeSample(): Promise<SampleRemoval> {
  const result = await mutate<SampleRemoval>("/api/seed", "DELETE", undefined, { toast: false });
  toast("Removed sample data", {
    detail: result.kept ? `Kept ${pluralize(result.kept, "sample item")} you added to.` : undefined,
  });
  return result;
}

function undoLoad() {
  return removeSample().catch((e: unknown) =>
    toast.error("Couldn't remove the sample data.", { detail: reason(e), actions: [{ label: "Retry", onClick: () => void undoLoad() }] }),
  );
}
