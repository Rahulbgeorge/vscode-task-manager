import * as fs from 'fs';
import * as path from 'path';
import type { QuestionResponse, ReplyAttachment } from '../types';

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

function sanitizeFileName(raw: string): string {
  const base = raw
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return base || 'screenshot';
}

/**
 * Persists base64 dataUrl image attachments sent from the Web UI/phone into
 * `<workspace>/workdoc/inbox/attachments/` and returns their local file paths.
 */
export function saveAttachmentsToInbox(
  workspacePath: string,
  attachments?: ReplyAttachment[]
): ReplyAttachment[] {
  if (!attachments || attachments.length === 0) return [];
  const attachDir = path.join(workspacePath, 'workdoc', 'inbox', 'attachments');
  fs.mkdirSync(attachDir, { recursive: true });

  const saved: ReplyAttachment[] = [];
  for (const att of attachments) {
    if (!att || typeof att.dataUrl !== 'string') {
      if (att?.localPath) saved.push(att);
      continue;
    }

    const match = att.dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!match) continue;

    const mimeType = match[1].toLowerCase();
    const base64Body = match[2];
    const ext = MIME_TO_EXT[mimeType] || 'png';
    const safeId = (att.id || `img_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '');
    const safeName = sanitizeFileName(att.name || 'screenshot');
    const fileName = `${safeId}_${safeName}.${ext}`;
    const targetPath = path.join(attachDir, fileName);

    if (!fs.existsSync(targetPath)) {
      const buffer = Buffer.from(base64Body, 'base64');
      fs.writeFileSync(targetPath, buffer);
    }

    saved.push({
      id: att.id || safeId,
      name: att.name || fileName,
      mimeType,
      sizeBytes: att.sizeBytes ?? Math.floor((base64Body.length * 3) / 4),
      localPath: targetPath,
    });
  }

  return saved;
}

/**
 * Produces a lightweight copy of a QuestionResponse safe to write to disk for
 * AI agents: replaces inline base64 dataUrls with saved local file paths.
 */
export function materializeResponseAttachments(
  workspacePath: string | undefined,
  response: QuestionResponse | undefined
): QuestionResponse | undefined {
  if (!response) return undefined;
  if (!workspacePath || !response.attachments || response.attachments.length === 0) {
    return response;
  }

  const saved = saveAttachmentsToInbox(workspacePath, response.attachments);
  const paths = saved.map((s) => s.localPath).filter((p): p is string => Boolean(p));

  return {
    ...response,
    attachments: saved,
    ...(paths.length > 0 ? { attachmentPaths: paths } : {}),
  };
}
