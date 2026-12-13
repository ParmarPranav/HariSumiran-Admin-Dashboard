import assert from "node:assert/strict";
import test from "node:test";
import {
  canScheduleSaturday,
  isSaturday,
  upcomingSaturdays,
  youthSabhaCode,
} from "../src/lib/saturday-sabha-calendar.ts";

test("selects only the next Saturday in India time", () => {
  assert.deepEqual(upcomingSaturdays(new Date("2026-12-13T11:00:00Z")), ["2026-12-19"]);
  assert.deepEqual(upcomingSaturdays(new Date("2026-12-22T11:00:00Z")), ["2026-12-26"]);
  assert.deepEqual(upcomingSaturdays(new Date("2026-12-31T22:30:00Z")), ["2027-01-02"]);
  assert.equal(youthSabhaCode("2027-01-02"), "SAB-YOUTH-20270102");
});

test("includes today before Sabha starts and skips it at 8:30 PM IST", () => {
  const before = new Date("2026-12-19T14:59:59Z");
  const start = new Date("2026-12-19T15:00:00Z");
  assert.equal(upcomingSaturdays(before)[0], "2026-12-19");
  assert.equal(upcomingSaturdays(start)[0], "2026-12-26");
  assert(canScheduleSaturday("2026-12-19", before));
  assert(!canScheduleSaturday("2026-12-19", start));
  assert(!canScheduleSaturday("2026-12-20", before));
  assert(!isSaturday("2026-02-30"));
});
