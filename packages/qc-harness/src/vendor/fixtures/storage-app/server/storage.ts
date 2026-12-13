import { eq } from "./conditions";
import { db } from "./db";
import {
  drawingComments,
  drawingStrokes,
  type DrawingComment,
  type DrawingStroke,
  type NewDrawingComment,
  type NewDrawingStroke,
} from "../shared/schema";

function withPageGuard<T>(page: number, work: () => Promise<T>): Promise<T> {
  assertValidPage(page);
  return work();
}

function assertValidPage(page: number): void {
  if (!Number.isInteger(page) || page < 1) {
    throw new Error("Invalid page number");
  }
}

async function readThroughStorage(id: number): Promise<DrawingStroke | undefined> {
  return storage.getDrawingStroke(id);
}

export interface IAppStorage {
  listDrawingStrokes(drawingId: number, page: number): Promise<DrawingStroke[]>;
  getDrawingStroke(id: number): Promise<DrawingStroke | undefined>;
  createDrawingStroke(input: NewDrawingStroke): Promise<DrawingStroke>;
  deleteDrawingStroke(id: number): Promise<number>;
  listDrawingComments(drawingId: number, page: number): Promise<DrawingComment[]>;
  createDrawingComment(input: NewDrawingComment): Promise<DrawingComment>;
  deleteDrawingComment(id: number): Promise<number>;
  refreshCachedStroke(id: number): Promise<DrawingStroke | undefined>;
  getStrokeLabel(id: number): Promise<string>;
}

export class AppStorage implements IAppStorage {
  async listDrawingStrokes(drawingId: number, page: number): Promise<DrawingStroke[]> {
    return withPageGuard(page, async () => {
      if (drawingId <= 0) {
        return [];
      }
      const rows = await db.select<DrawingStroke>(
        drawingStrokes,
        eq(drawingStrokes.drawingId, drawingId),
      );
      const visible: DrawingStroke[] = [];
      for (const row of rows) {
        if (row.page === page) {
          visible.push(row);
        }
      }
      return visible;
    });
  }

  async getDrawingStroke(id: number): Promise<DrawingStroke | undefined> {
    if (id <= 0) {
      return undefined;
    }
    const row = await db.selectOne<DrawingStroke>(
      drawingStrokes,
      eq(drawingStrokes.id, id),
    );
    if (!row) {
      return undefined;
    }
    if (row.width <= 0) {
      return { ...row, width: 1 };
    }
    return row;
  }

  async createDrawingStroke(input: NewDrawingStroke): Promise<DrawingStroke> {
    return withPageGuard(input.page, async () => {
      const color = input.color.trim();
      if (color.length === 0) {
        throw new Error("Stroke color is required");
      }
      const width = input.width > 0 ? input.width : 1;
      const payload: NewDrawingStroke = {
        drawingId: input.drawingId,
        page: input.page,
        color,
        width,
      };
      return db.insert<DrawingStroke>(drawingStrokes, payload);
    });
  }

  async deleteDrawingStroke(id: number): Promise<number> {
    if (id <= 0) {
      return 0;
    }
    const existing = await db.selectOne<DrawingStroke>(
      drawingStrokes,
      eq(drawingStrokes.id, id),
    );
    if (!existing) {
      return 0;
    }
    return db.remove(drawingStrokes, eq(drawingStrokes.id, id));
  }

  async listDrawingComments(drawingId: number, page: number): Promise<DrawingComment[]> {
    return withPageGuard(page, async () => {
      const rows = await db.select<DrawingComment>(
        drawingComments,
        eq(drawingComments.drawingId, drawingId),
      );
      return rows.filter((row) => row.page === page);
    });
  }

  async createDrawingComment(input: NewDrawingComment): Promise<DrawingComment> {
    return withPageGuard(input.page, async () => {
      const body = input.body.trim();
      if (body.length === 0) {
        throw new Error("Comment body is required");
      }
      return db.insert<DrawingComment>(drawingComments, { ...input, body });
    });
  }

  async deleteDrawingComment(id: number): Promise<number> {
    if (id <= 0) {
      return 0;
    }
    return db.remove(drawingComments, eq(drawingComments.id, id));
  }

  async refreshCachedStroke(id: number): Promise<DrawingStroke | undefined> {
    return readThroughStorage(id);
  }

  private formatTag(prefix: string, id: number): string {
    return `${prefix}:${id}`;
  }

  async getStrokeLabel(id: number): Promise<string> {
    const stroke = await this.getDrawingStroke(id);
    return stroke ? this.formatTag("stroke", stroke.id) : this.formatTag("missing", id);
  }
}

export const storage = new AppStorage();
