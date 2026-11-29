/** Local drafts of assignment answers (text + link + uploaded file), kept until submitted. */
import { getJSON, kv, setJSON } from './kv';

export interface AssignmentDraft {
  text: string;
  linkUrl: string;
  fileUrl: string;
  fileName: string;
  updatedAt: number;
}

const key = (assignmentId: string) => `draft.assignment.${assignmentId}`;

export function loadDraft(assignmentId: string): AssignmentDraft | null {
  return getJSON<AssignmentDraft | null>(key(assignmentId), null);
}

export function saveDraft(assignmentId: string, d: Omit<AssignmentDraft, 'updatedAt'>) {
  if (!d.text.trim() && !d.linkUrl.trim() && !d.fileUrl.trim()) {
    kv().remove(key(assignmentId));
    return;
  }
  setJSON(key(assignmentId), { ...d, updatedAt: Date.now() });
}

export function clearDraft(assignmentId: string) {
  kv().remove(key(assignmentId));
}
