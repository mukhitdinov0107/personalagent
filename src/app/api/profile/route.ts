import { connection } from "next/server";
import { badRequest, isObject, readJson } from "@/lib/http";
import { getAutomation, getDayState, getProfile, saveAutomation, saveDayState, saveProfile, type Automation, type DayState } from "@/lib/profile";
import { isoDate } from "@/lib/time";

export async function GET() {
  await connection();
  return Response.json({ profile: getProfile(), day: getDayState(isoDate()), automation: getAutomation() });
}

export async function PUT(req: Request) {
  const parsed = await readJson(req);
  if (parsed instanceof Response) return parsed;
  if ([parsed.profile, parsed.day, parsed.automation].some((part) => part != null && !isObject(part)))
    return badRequest("Profile, day and automation must each be a JSON object.");
  const body = parsed as { profile?: Record<string, unknown>; day?: Partial<DayState>; automation?: Partial<Automation> };
  if (body.profile) saveProfile(body.profile);
  if (body.automation) saveAutomation(body.automation);
  if (body.day) saveDayState({ ...getDayState(isoDate()), ...body.day, date: isoDate() });
  return Response.json({ profile: getProfile(), day: getDayState(isoDate()), automation: getAutomation() });
}
