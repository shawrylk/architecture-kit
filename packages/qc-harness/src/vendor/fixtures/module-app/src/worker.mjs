import { clamp, scale } from "./lib/math.mjs";
import { formatTag } from "./lib/tags.mjs";

const workerState = { runs: 0, lastLabel: "" };

function roundValue(value) {
  return Math.round(value * 100) / 100;
}

function formatMetric(label, raw) {
  const bounded = clamp(raw, 0, 1000);
  const rounded = roundValue(bounded);
  return `${label}=${rounded}`;
}

function normalizeBatchItem(item, factor) {
  const base = item.value > 0 ? item.value : 0;
  const scaled = scale(base, factor);
  const label = item.name.trim();
  const score = roundItemScore(scaled);
  return {
    name: label,
    score,
    formatted: formatMetric(label, scaled),
  };
}

function roundItemScore(value) {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.floor(value);
}

function computeSpread(entries) {
  let low = Infinity;
  let high = -Infinity;
  for (const entry of entries) {
    if (entry < low) {
      low = entry;
    }
    if (entry > high) {
      high = entry;
    }
  }
  if (entries.length === 0) {
    return 0;
  }
  return high - low;
}

function touchWorkerState(label) {
  workerState.runs += 1;
  workerState.lastLabel = formatTag("worker", label);
  return { ...workerState };
}

function formatBatchSummary(results) {
  let total = 0;
  for (const entry of results) {
    total += entry.score;
  }
  return formatMetric("batch", total);
}

export function runBatch(items, factor) {
  const results = [];
  for (const item of items) {
    if (!item || typeof item.name !== "string") {
      continue;
    }
    results.push(normalizeBatchItem(item, factor));
  }
  return {
    count: results.length,
    summary: formatBatchSummary(results),
    results,
  };
}

export function summarizeBatch(entries, factor) {
  const scaled = [];
  for (const entry of entries) {
    if (!Number.isFinite(entry)) {
      continue;
    }
    scaled.push(scale(entry, factor));
  }
  const spread = computeSpread(scaled);
  return {
    count: scaled.length,
    spread,
    label: formatMetric("spread", spread),
  };
}

export function resetWorker(label) {
  const clean = typeof label === "string" ? label.trim() : "";
  const limit = clamp(clean.length, 1, 32);
  const next = clean.slice(0, limit) || "idle";
  const snapshot = touchWorkerState(next);
  return {
    runs: snapshot.runs,
    lastLabel: snapshot.lastLabel,
    ready: true,
  };
}
