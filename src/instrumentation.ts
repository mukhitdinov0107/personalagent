export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  // The Mac app's key (lib/app-token), made before the first request so the app finds it as soon as
  // the server is up. Without it the web app works as before, so a failure is only reported.
  try {
    const { appToken } = await import("./lib/app-token");
    appToken();
  } catch (e) {
    console.warn(`Couldn't make the Mac app's token: ${(e as Error).message}`);
  }
  // Background jobs (calendar sync, morning plan, weekly review, nudges) — Node runtime only.
  if (process.env.PERSONAL_OS_SCHEDULER !== "off") {
    const { startScheduler } = await import("./lib/scheduler");
    startScheduler();
  }
}
