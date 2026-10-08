// Day, week and month labels shared by /goals and /fitness (docs/DESIGN.md §2.5), from the one date
// module. `shortDay` here is "Fri Oct 2" (weekdayMonthDay); format.ts's own shortDay is "Sat 10".

export { monthDay, monthYear, weekdayMonthDay as shortDay, weekRange } from "@/lib/format";
