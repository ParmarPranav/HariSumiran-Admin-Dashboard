import { Sabha } from "@/models";
import { isSaturday, youthSabhaCode, YOUTH_SABHA } from "./saturday-sabha-calendar";

type SabhaOverrides = {
  title?: string;
  gujaratiTitle?: string;
  location?: string;
  expectedCount?: number;
};

export async function ensureSaturdaySabha(date: string, overrides: SabhaOverrides = {}) {
  if (!isSaturday(date)) throw new Error("A valid Saturday date is required.");
  const sabhaCode = youthSabhaCode(date);

  // Adopt a pre-existing session at the same time, including a cancelled one.
  const current = await Sabha.findOne({ sabhaCode });
  if (current) return { sabha: current, created: false };
  const legacy = await Sabha.findOne({
    date,
    type: YOUTH_SABHA.type,
    startTime: YOUTH_SABHA.startTime,
  }).sort({ createdAt: 1, _id: 1 });
  if (legacy) return { sabha: legacy, created: false };

  try {
    const result = await Sabha.findOneAndUpdate(
      { sabhaCode },
      { $setOnInsert: { ...YOUTH_SABHA, ...overrides, sabhaCode, date } },
      { upsert: true, new: true, runValidators: true, includeResultMetadata: true },
    );
    if (!result.value) throw new Error("Could not save the Saturday Youth Sabha.");
    return { sabha: result.value, created: result.lastErrorObject?.updatedExisting === false };
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
      const existing = await Sabha.findOne({ sabhaCode });
      if (existing) return { sabha: existing, created: false };
    }
    throw error;
  }
}
