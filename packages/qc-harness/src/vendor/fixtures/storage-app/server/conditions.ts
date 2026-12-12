export interface Condition {
  op: "eq" | "ne";
  column: string;
  value: unknown;
}

export function eq(column: string, value: unknown): Condition {
  return { op: "eq", column, value };
}

export function ne(column: string, value: unknown): Condition {
  return { op: "ne", column, value };
}
