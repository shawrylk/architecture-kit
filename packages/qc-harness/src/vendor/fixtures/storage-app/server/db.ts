import type { Condition } from "./conditions";

export interface TableRef {
  readonly tableName: string;
}

export const db = {
  select<T>(_table: TableRef, _where?: Condition): Promise<T[]> {
    return Promise.resolve([]);
  },
  selectOne<T>(_table: TableRef, _where?: Condition): Promise<T | undefined> {
    return Promise.resolve(undefined);
  },
  insert<T>(_table: TableRef, value: Omit<T, "id">): Promise<T> {
    return Promise.resolve({ id: 1, ...value } as T);
  },
  remove(_table: TableRef, _where: Condition): Promise<number> {
    return Promise.resolve(0);
  },
};
