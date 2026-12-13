import assert from "node:assert/strict";
import test from "node:test";
import {
  canScheduleSaturday,
  isSaturday,
  upcomingSaturdays,
  youthSabhaCode,
} from "../src/lib/saturday-sabha-calendar.ts";

test("keeps eight Saturdays across the year boundary in India time", () => {
  const dates = upcomingSaturdays(new Date("2026-12-31T22:30:00Z"));
  assert.equal(dates.length, 8);
  assert.deepEqual(dates.slice(0, 2), ["2027-01-02", "2027-01-09"]);
  assert.equal(dates[7], "2027-02-20");
  assert(dates.every(isSaturday));
  assert.equal(new Set(dates.map(youthSabhaCode)).size, 8);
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
