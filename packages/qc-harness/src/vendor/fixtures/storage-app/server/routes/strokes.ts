import type { DrawingStroke, NewDrawingStroke } from "../../shared/schema";
import { storage } from "../storage";

export function handleListStrokes(drawingId: number, page: number): Promise<DrawingStroke[]> {
  return storage.listDrawingStrokes(drawingId, page);
}

export function handleGetStroke(id: number): Promise<DrawingStroke | undefined> {
  return storage.getDrawingStroke(id);
}

export function handleCreateStroke(input: NewDrawingStroke): Promise<DrawingStroke> {
  return storage.createDrawingStroke(input);
}

export function handleDeleteStroke(id: number): Promise<number> {
  return storage.deleteDrawingStroke(id);
}
