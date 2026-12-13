import type { DrawingComment, NewDrawingComment } from "../../shared/schema";
import { storage } from "../storage";

export function handleListComments(drawingId: number, page: number): Promise<DrawingComment[]> {
  return storage.listDrawingComments(drawingId, page);
}

export function handleCreateComment(input: NewDrawingComment): Promise<DrawingComment> {
  return storage.createDrawingComment(input);
}

export function handleDeleteComment(id: number): Promise<number> {
  return storage.deleteDrawingComment(id);
}
