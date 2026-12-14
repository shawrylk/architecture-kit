function cleanText(value) {
  return String(value ?? "").trim().toLowerCase();
}

function parseRecord(raw) {
  const label = cleanText(raw?.label);
  const weight = Number(raw?.weight ?? 0);
  if (!label || !Number.isFinite(weight)) {
    return { label: "unknown", weight: 0, valid: false };
  }
  if (weight < 0) {
    return { label, weight: 0, valid: true };
  }
  return { label, weight, valid: true };
}

function scoreRecord(entry) {
  const key = cleanText(entry.label);
  if (!entry.valid) {
    return { label: key, score: 0, valid: false };
  }
  const base = entry.weight;
  const bonus = key.startsWith("core") ? 10 : 0;
  const capped = base + bonus > 100 ? 100 : base + bonus;
  return {
    label: key,
    score: capped,
    valid: true,
  };
}

function rankRecords(entries) {
  const sorted = entries.slice().sort((left, right) => {
    if (right.score !== left.score) {
      return right.score - left.score;
    }
    const leftName = cleanText(left.label);
    const rightName = cleanText(right.label);
    if (leftName < rightName) {
      return -1;
    }
    if (leftName > rightName) {
      return 1;
    }
    return 0;
  });
  return sorted.map((entry, index) => ({
    ...entry,
    rank: index + 1,
  }));
}

function renderSummary(ranked) {
  const lines = [];
  for (const item of ranked) {
    const label = cleanText(item.label);
    const tag = item.valid ? "ok" : "skip";
    const line = `${item.rank}:${label}=${item.score}(${tag})`;
    lines.push(line);
  }
  const top = ranked.length > 0 ? ranked[0].label : null;
  return {
    count: ranked.length,
    top,
    lines,
  };
}

export function buildReport(records) {
  const list = Array.isArray(records) ? records : [];
  const parsed = list.map((raw) => parseRecord(raw));
  const scored = parsed.map((entry) => scoreRecord(entry));
  const ranked = rankRecords(scored);
  const summary = renderSummary(ranked);
  const valid = parsed.filter((entry) => entry.valid).length;
  return {
    total: list.length,
    valid,
    summary,
  };
}
