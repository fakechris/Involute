import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import type { PrismaClient } from '@prisma/client';

import { isSearchableTextFile } from './attachment-text.js';
import { createNotFoundError, createValidationError } from './errors.js';
import { getUploadsDirectory } from './uploads.js';

const maxChunk = 64 * 1024;
const maxImage = 2 * 1024 * 1024;
const unavailable = () => createNotFoundError('Attachment unavailable on this work.');

// The caller has checked read access to issueId. Never take a filesystem path
// from the request or resolve a deduplicated blob by URL alone.
export async function readWorkFile(prisma: PrismaClient, issueId: string, args: Record<string, unknown>) {
  const { attachment_id: id, offset = 0, limit = maxChunk, format = 'auto' } = args;
  const where = { OR: [{ issueId }, { issueId: null, comment: { issueId } }] };
  const select = { id: true, filename: true, mimeType: true, size: true, sha256: true };
  if (id === undefined) {
    return { attachments: await prisma.attachment.findMany({ where, select, orderBy: { createdAt: 'desc' } }) };
  }
  if (typeof id !== 'string' || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) throw unavailable();
  if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 ||
      typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > maxChunk ||
      (format !== 'auto' && format !== 'base64')) {
    throw createValidationError('Expected a nonnegative byte offset, limit 1–65536 and format auto or base64.');
  }
  const row = await prisma.attachment.findFirst({ where: { ...where, id }, select: { ...select, url: true } });
  if (!row || !/^\/uploads\/[^/\\\0]+$/.test(row.url) || row.url.includes('..')) throw unavailable();
  const { url, ...metadata } = row;
  const file = await open(join(getUploadsDirectory(), url.slice('/uploads/'.length)), constants.O_RDONLY | constants.O_NOFOLLOW)
    .catch(() => { throw unavailable(); });
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size !== row.size) throw unavailable();
    if (offset > row.size) throw createValidationError('Offset exceeds attachment size.');
    const image = format === 'auto' && offset === 0 && args.limit === undefined &&
      row.size <= maxImage && /^image\/(png|jpeg|gif|webp)$/.test(row.mimeType);
    const bytes = Buffer.alloc(Math.min(image ? maxImage : limit, row.size - offset));
    const { bytesRead } = await file.read(bytes, 0, bytes.length, offset);
    if (bytesRead !== bytes.length) throw unavailable();
    let end = offset + bytesRead;
    const meta = () => ({ ...metadata, offset, next_offset: end < row.size ? end : null });
    if (image) {
      return { ...meta(), image: { type: 'image', mimeType: row.mimeType, data: bytes.toString('base64') } };
    }
    if (format === 'auto' && (row.mimeType.startsWith('text/') || isSearchableTextFile(row.filename, row.mimeType))) {
      // Streaming decode holds back a partial final code point. Re-read it
      // with the next chunk. Invalid UTF-8 remains downloadable losslessly.
      const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
      let content: string | undefined;
      try {
        content = decoder.decode(bytes, { stream: end < row.size });
      } catch { /* binary fallback */ }
      if (content || row.size === 0) {
        end = offset + Buffer.byteLength(content ?? '');
        return { ...meta(), encoding: 'utf-8', content: content ?? '' };
      }
    }
    return { ...meta(), encoding: 'base64', content: bytes.toString('base64') };
  } finally {
    await file.close();
  }
}
