export const YOUTH_SABHA = {
  title: "Saturday Youth Sabha",
  gujaratiTitle: "શનિવાર યુવક સભા",
  type: "Youth Male",
  zone: "All Nadiad",
  targetGender: "Male",
  startTime: "20:30",
  endTime: "22:00",
  location: "Youth Sabha Hall, HariPrabodham",
  expectedCount: 95,
  status: "Scheduled",
  presentCount: 0,
  checklist: [
    { item: "Microphone & Sound System Checked", completed: false },
    { item: "Live QR Scanners Deployed", completed: false },
    { item: "Youth Volunteer Roster Ready", completed: false },
    { item: "Prasadam Distribution Setup", completed: false },
  ],
} as const;

const mandirClock = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function mandirCalendar(now = new Date()) {
  const get = (type: string) => parts.find((part) => part.type === type)?.value;
  const parts = mandirClock.formatToParts(now);
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    time: `${get("hour")}:${get("minute")}`,
  };
}

export function isSaturday(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.valueOf()) &&
    parsed.toISOString().slice(0, 10) === date && parsed.getUTCDay() === 6;
}

export function canScheduleSaturday(date: string, now = new Date()): boolean {
  if (!isSaturday(date)) return false;
  const today = mandirCalendar(now);
  return date > today.date || (date === today.date && today.time < YOUTH_SABHA.startTime);
}

export function upcomingSaturdays(now = new Date(), count = 8): string[] {
  const today = mandirCalendar(now);
  const day = new Date(`${today.date}T00:00:00Z`);
  const daysUntilSaturday = (6 - day.getUTCDay() + 7) % 7;
  day.setUTCDate(day.getUTCDate() + (daysUntilSaturday === 0 &&
    today.time >= YOUTH_SABHA.startTime ? 7 : daysUntilSaturday));
  return Array.from({ length: count }, () => {
    const date = day.toISOString().slice(0, 10);
    day.setUTCDate(day.getUTCDate() + 7);
    return date;
  });
}

export function youthSabhaCode(date: string): string {
  return `SAB-YOUTH-${date.replaceAll("-", "")}`;
}
