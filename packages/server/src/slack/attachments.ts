import type { Attachment, PrismaClient } from '@prisma/client';

import { inferMimeType, storeUpload } from '../uploads.js';
import {
  downloadSlackFile,
  MAX_SLACK_FILE_DOWNLOAD_BYTES,
  type SlackFetcher,
  type SlackFileMeta,
} from './client.js';

export interface SlackAttachmentSyncResult {
  uploaded: Attachment[];
  skipped: Array<{ name: string; reason: string }>;
}

const MAX_FILES_PER_SYNC = 10;

export function sanitizeSlackFiles(rawFiles: unknown): SlackFileMeta[] {
  if (!Array.isArray(rawFiles)) return [];
  const seen = new Set<string>();
  const out: SlackFileMeta[] = [];
  for (const item of rawFiles) {
    if (!item || typeof item !== 'object') continue;
    const f = item as SlackFileMeta;
    const url = f.url_private_download || f.url_private;
    if (!url || typeof url !== 'string') continue;
    const key = f.id || url;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: typeof f.id === 'string' ? f.id : undefined,
      name: typeof f.name === 'string' && f.name.trim() ? f.name.trim() : typeof f.title === 'string' && f.title.trim() ? f.title.trim() : 'slack-attachment',
      title: typeof f.title === 'string' ? f.title : undefined,
      mimetype: typeof f.mimetype === 'string' ? f.mimetype : undefined,
      size: typeof f.size === 'number' ? f.size : undefined,
      url_private_download: typeof f.url_private_download === 'string' ? f.url_private_download : undefined,
      url_private: typeof f.url_private === 'string' ? f.url_private : undefined,
    });
    if (out.length >= MAX_FILES_PER_SYNC) break;
  }
  return out;
}

/**
 * Download Slack private files using the workspace bot token and store them
 * through Involute's standard `storeUpload` pipeline (SHA-256 deduplication,
 * team-scoped ACL, and searchable text extraction).
 */
export async function syncSlackFilesToInvolute(
  prisma: PrismaClient,
  input: {
    botToken: string;
    files: SlackFileMeta[];
    uploaderId: string;
    issueId: string;
    teamId: string;
    commentId?: string | null;
  },
  fetcher: SlackFetcher = fetch,
): Promise<SlackAttachmentSyncResult> {
  const uploaded: Attachment[] = [];
  const skipped: Array<{ name: string; reason: string }> = [];

  for (const file of input.files.slice(0, MAX_FILES_PER_SYNC)) {
    const filename = file.name?.trim() || file.title?.trim() || 'slack-attachment';
    const downloadUrl = file.url_private_download || file.url_private;
    if (!downloadUrl) {
      skipped.push({ name: filename, reason: 'No private download URL.' });
      continue;
    }
    if (typeof file.size === 'number' && file.size > MAX_SLACK_FILE_DOWNLOAD_BYTES) {
      skipped.push({ name: filename, reason: 'Exceeds 20 MiB Slack sync limit.' });
      continue;
    }
    try {
      const { buffer, contentType } = await downloadSlackFile(input.botToken, downloadUrl, fetcher);
      const mimeType =
        file.mimetype?.trim() ||
        contentType?.split(';')[0]?.trim() ||
        inferMimeType(filename);
      const attachment = await storeUpload(prisma, {
        filename,
        mimeType,
        content: buffer.toString('base64'),
        encoding: 'base64',
        uploaderId: input.uploaderId,
        issueId: input.issueId,
        commentId: input.commentId ?? null,
        teamId: input.teamId,
      });
      uploaded.push(attachment);
    } catch (error) {
      skipped.push({
        name: filename,
        reason: error instanceof Error ? error.message : 'Download failed.',
      });
    }
  }

  return { uploaded, skipped };
}

/**
 * Format synced attachments as Markdown links/inline images so they appear
 * immediately in the issue description or comment as well as the Files panel.
 */
export function formatAttachmentsMarkdown(attachments: Attachment[]): string {
  if (attachments.length === 0) return '';
  const lines = attachments.map((att) => {
    const isImage = att.mimeType.toLowerCase().startsWith('image/');
    return isImage ? `![${att.filename}](${att.url})` : `- [${att.filename}](${att.url})`;
  });
  return `### Attachments from Slack\n${lines.join('\n')}`;
}
