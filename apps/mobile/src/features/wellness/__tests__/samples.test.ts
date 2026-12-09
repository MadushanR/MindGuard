import { rawFixtures, wellnessSampleScenarios } from "@mindguard/fixtures";
import { validateBundle } from "../../../../../../packages/fixtures/validate.cjs";
import {
  classifyWellnessSamples,
  materializeWellnessSamples,
  summarize,
} from "../../../../../../packages/fixtures/wellness-samples.cjs";
import { weekDays } from "../trends";

const scenario = (id: string) => {
  const found = wellnessSampleScenarios.find((s) => s.id === id);
  if (!found) throw new Error(`missing scenario ${id}`);
  return found;
};

test("every synthetic scenario matches its declared accepted, flagged and rejected counts", () => {
  expect(validateBundle(rawFixtures)).toEqual([]);
  for (const s of wellnessSampleScenarios)
    expect(summarize(classifyWellnessSamples(s.samples))).toEqual(s.expect);
});

test("invalid, duplicate and low-quality readings are rejected or flagged with a reason", () => {
  const reasons = (id: string) =>
    classifyWellnessSamples(scenario(id).samples).filter((r) => r.status !== "accepted").map((r) => r.reason).sort();
  expect(reasons("invalid-records")).toEqual(["out-of-range", "out-of-range", "out-of-range", "unit-mismatch", "unknown-metric"]);
  expect(reasons("duplicate-submission")).toEqual(["duplicate", "duplicate"]);
  expect(reasons("noisy-signal")).toEqual(["low-quality", "low-quality"]);
});

test("missing days stay missing rather than becoming zero", () => {
  const steps = scenario("missing-days").samples.filter((s) => s.metric === "steps");
  const days = steps.map((s) => Math.floor(s.offsetMinutes / 1440));
  expect(days).toEqual([0, 1, 2, 5, 6]);
  expect(steps.every((s) => s.value > 0)).toBe(true);
});

test("samples materialize into the selected local week with source-independent timestamps", () => {
  const clock = new Date(2026, 11, 9, 12).getTime(); // Wednesday
  const [monday, , , , , , , nextMonday] = weekDays(clock, "This week");
  const timed = materializeWellnessSamples(scenario("normal-week"), monday);
  expect(timed.every((s) => s.timestamp >= monday && s.timestamp < nextMonday)).toBe(true);
  expect(new Date(timed[0].timestamp).getDay()).toBe(1);
});

test("the elevated cluster holds three close readings and no watch supplies none", () => {
  const cluster = scenario("elevated-cluster").samples.filter((s) => s.id.startsWith("elevated-hr-cluster"));
  expect(cluster).toHaveLength(3);
  expect(cluster[2].offsetMinutes - cluster[0].offsetMinutes).toBe(20);
  expect(scenario("no-watch").samples).toHaveLength(0);
});
