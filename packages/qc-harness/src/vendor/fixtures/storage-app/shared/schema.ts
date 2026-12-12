export interface DrawingStroke {
  id: number;
  drawingId: number;
  page: number;
  color: string;
  width: number;
}

export type NewDrawingStroke = Omit<DrawingStroke, "id">;

export interface DrawingComment {
  id: number;
  drawingId: number;
  page: number;
  body: string;
  author: string;
}

export type NewDrawingComment = Omit<DrawingComment, "id">;

export const drawingStrokes = {
  tableName: "drawing_strokes",
  id: "id",
  drawingId: "drawing_id",
  page: "page",
  color: "color",
  width: "width",
} as const;

export const drawingComments = {
  tableName: "drawing_comments",
  id: "id",
  drawingId: "drawing_id",
  page: "page",
  body: "body",
  author: "author",
} as const;
