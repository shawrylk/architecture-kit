import { buildReport } from "./helpers.mjs";
import { resetWorker, runBatch, summarizeBatch } from "./worker.mjs";

export function runDemo() {
  const batch = runBatch(
    [
      { name: " alpha ", value: 10 },
      { name: "beta", value: -2 },
    ],
    2,
  );
  const summary = summarizeBatch([3, 8, 5], 2);
  const state = resetWorker("init");
  const report = buildReport([
    { label: "Core-One", weight: 5 },
    { label: "Aux", weight: 12 },
  ]);
  return { batch, summary, state, report };
}
