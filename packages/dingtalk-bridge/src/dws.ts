import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface DwsProfileInfo {
  profile: string;
  corpId: string;
  corpName?: string;
  userId: string;
  userName?: string;
  status?: string;
  expiresAt?: string;
  refreshExpAt?: string;
  isCurrent?: boolean;
}

export interface DwsResourceRef {
  resourceId: string;
  type: string;
  download?: {
    ready?: boolean;
    arguments?: Record<string, string>;
  };
}

export interface DwsChatMessage {
  conversationId: string;
  messageId: string;
  createTime?: string;
  messageType?: string;
  sender?: string;
  senderId?: string;
  text?: string;
  quotedMessage?: DwsChatMessage;
  resourceRefs?: DwsResourceRef[];
}

export interface DwsDownloadedAttachment {
  filename: string;
  mimeType?: string;
  contentBase64: string;
}

export interface DwsCommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface DwsClient {
  getProfileInfo(profile?: string): Promise<DwsProfileInfo | null>;
  fetchGroupMessages(chatId: string, limit: number): Promise<DwsChatMessage[]>;
  downloadResource(ref: DwsResourceRef, fallbackMessageId: string, chatId: string): Promise<DwsDownloadedAttachment | null>;
  sendA2uiCard(input: {
    chatId?: string | undefined;
    openDingTalkId?: string | undefined;
    summary: string;
    a2uiMessages: Array<Record<string, unknown>>;
    finishDelta?: Array<Record<string, unknown>> | undefined;
    fallbackMarkdown?: string | undefined;
  }): Promise<{ bizId: string | null; deliveredAs: 'a2ui' | 'text' }>;
  sendText(input: {
    chatId?: string | undefined;
    openDingTalkId?: string | undefined;
    text: string;
  }): Promise<void>;
  spawnEventConsumer(args: string[]): ChildProcess;
}

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

/**
 * Parse JSON from dws stdout while tolerating any stray non-JSON diagnostic lines.
 */
export function parseDwsJson<T = Record<string, unknown>>(raw: string): T {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('Empty dws output.');
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const lines = trimmed.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!.trimStart();
      if (line.startsWith('{') || line.startsWith('[')) {
        try {
          return JSON.parse(lines.slice(i).join('\n')) as T;
        } catch {
          // Keep scanning subsequent lines.
        }
      }
    }
    throw new Error(`Non-JSON dws output: ${trimmed.slice(0, 200)}`);
  }
}

export function serializeA2uiEnvelope(messages: Array<Record<string, unknown>>): string {
  // DWS `send-a2ui-card --content -` expects a JSON array of serialized JSON message strings.
  return JSON.stringify(messages.map((m) => JSON.stringify(m)));
}

export class CliDwsClient implements DwsClient {
  private readonly bin: string;
  private readonly profile: string | undefined;

  constructor(options: { bin?: string | undefined; profile?: string | undefined } = {}) {
    this.bin = options.bin || process.env.DWS_BIN || 'dws';
    this.profile = options.profile?.trim() || undefined;
  }

  private withProfile(args: string[]): string[] {
    return this.profile ? ['--profile', this.profile, ...args] : args;
  }

  private run(
    args: string[],
    options: { stdin?: string; timeoutMs?: number } = {},
  ): Promise<DwsCommandResult> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.bin, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        stdout += chunk;
      });
      child.stderr.on('data', (chunk: string) => {
        stderr += chunk;
      });

      const timeoutMs = options.timeoutMs ?? 30_000;
      const timer = setTimeout(() => {
        child.kill('SIGTERM');
        reject(new Error(`dws command timed out after ${timeoutMs}ms: ${args.slice(0, 4).join(' ')}`));
      }, timeoutMs);

      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ code: code ?? 1, stdout, stderr });
      });

      if (options.stdin !== undefined) {
        child.stdin.write(options.stdin, 'utf8');
      }
      child.stdin.end();
    });
  }

  async getProfileInfo(profile?: string): Promise<DwsProfileInfo | null> {
    const res = await this.run(['profile', 'list', '--format', 'json']);
    if (res.code !== 0) return null;
    const parsed = parseDwsJson<{
      currentProfile?: string;
      profiles?: DwsProfileInfo[];
    }>(res.stdout);
    const profiles = parsed.profiles ?? [];
    const selector = profile?.trim() || this.profile || parsed.currentProfile;
    if (!selector) return profiles.find((p) => p.isCurrent) ?? null;
    return profiles.find((p) => p.profile === selector) ?? null;
  }

  async fetchGroupMessages(chatId: string, limit: number): Promise<DwsChatMessage[]> {
    const res = await this.run(
      this.withProfile([
        'chat',
        '+chat-messages',
        '--group',
        chatId,
        '--limit',
        String(Math.max(1, Math.min(limit, 50))),
        '--no-reactions',
        '--format',
        'json',
      ]),
    );
    if (res.code !== 0) {
      throw new Error(`dws chat +chat-messages failed (exit ${res.code}): ${res.stderr || res.stdout}`);
    }
    const parsed = parseDwsJson<{ messages?: DwsChatMessage[] }>(res.stdout);
    return parsed.messages ?? [];
  }

  async downloadResource(
    ref: DwsResourceRef,
    fallbackMessageId: string,
    chatId: string,
  ): Promise<DwsDownloadedAttachment | null> {
    const argsMap = ref.download?.arguments;
    const messageId = argsMap?.['message-id'] || fallbackMessageId;
    const resourceId = argsMap?.['resource-id'] || ref.resourceId;
    const type = argsMap?.['type'] || ref.type || 'mediaId';
    if (!messageId || !resourceId) return null;

    const dir = await mkdtemp(join(tmpdir(), 'involute-dws-media-'));
    try {
      const res = await this.run(
        this.withProfile([
          'chat',
          '+messages-resource-download',
          '--open-conversation-id',
          argsMap?.['open-conversation-id'] || chatId,
          '--message-id',
          messageId,
          '--resource-id',
          resourceId,
          '--type',
          type,
          '--output-dir',
          dir,
          '--format',
          'json',
        ]),
        { timeoutMs: 45_000 },
      );
      if (res.code !== 0) return null;

      const entries = await readdir(dir);
      for (const name of entries) {
        const fullPath = join(dir, name);
        const info = await stat(fullPath);
        if (!info.isFile() || info.size === 0 || info.size > MAX_ATTACHMENT_BYTES) continue;
        const buf = await readFile(fullPath);
        return {
          filename: name,
          contentBase64: buf.toString('base64'),
        };
      }
      return null;
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  async sendA2uiCard(input: {
    chatId?: string | undefined;
    openDingTalkId?: string | undefined;
    summary: string;
    a2uiMessages: Array<Record<string, unknown>>;
    finishDelta?: Array<Record<string, unknown>> | undefined;
    fallbackMarkdown?: string | undefined;
  }): Promise<{ bizId: string | null; deliveredAs: 'a2ui' | 'text' }> {
    const targetFlags = input.chatId
      ? ['--conversation-id', input.chatId]
      : input.openDingTalkId
        ? ['--open-dingtalk-id', input.openDingTalkId]
        : [];
    if (targetFlags.length === 0) {
      throw new Error('sendA2uiCard requires chatId or openDingTalkId.');
    }

    const createRes = await this.run(
      this.withProfile([
        'chat',
        'message',
        'send-a2ui-card',
        ...targetFlags,
        '--summary',
        input.summary.trim() || 'Involute 更新',
        '--content',
        '-',
        '--format',
        'json',
      ]),
      { stdin: serializeA2uiEnvelope(input.a2uiMessages) },
    );

    if (createRes.code !== 0) {
      if (input.fallbackMarkdown) {
        await this.sendText({
          chatId: input.chatId,
          openDingTalkId: input.openDingTalkId,
          text: input.fallbackMarkdown,
        });
        return { bizId: null, deliveredAs: 'text' };
      }
      throw new Error(
        `dws send-a2ui-card failed (exit ${createRes.code}): ${createRes.stderr || createRes.stdout}`,
      );
    }

    let bizId: string | null = null;
    try {
      const parsed = parseDwsJson<{
        bizId?: string;
        data?: { bizId?: string; cardInstanceId?: string | number };
        result?: { bizId?: string; cardInstanceId?: string | number };
      }>(createRes.stdout);
      bizId = parsed.result?.bizId ?? parsed.data?.bizId ?? parsed.bizId ?? null;
    } catch {
      bizId = null;
    }

    if (bizId && input.finishDelta && input.finishDelta.length > 0) {
      await this.run(
        this.withProfile([
          'chat',
          'message',
          'update-a2ui-card',
          '--biz-id',
          bizId,
          '--flow-status',
          'FINISH',
          '--content',
          '-',
          '--format',
          'json',
        ]),
        { stdin: serializeA2uiEnvelope(input.finishDelta) },
      ).catch(() => undefined);
    }

    return { bizId, deliveredAs: 'a2ui' };
  }

  async sendText(input: {
    chatId?: string | undefined;
    openDingTalkId?: string | undefined;
    text: string;
  }): Promise<void> {
    const args = input.chatId
      ? ['chat', '+messages-send', '--group', input.chatId, '--text', input.text, '--format', 'json']
      : input.openDingTalkId
        ? [
            'chat',
            '+messages-send',
            '--open-dingtalk-id',
            input.openDingTalkId,
            '--text',
            input.text,
            '--format',
            'json',
          ]
        : null;
    if (!args) throw new Error('sendText requires chatId or openDingTalkId.');
    const res = await this.run(this.withProfile(args));
    if (res.code !== 0) {
      throw new Error(`dws chat +messages-send failed (exit ${res.code}): ${res.stderr || res.stdout}`);
    }
  }

  spawnEventConsumer(args: string[]): ChildProcess {
    return spawn(this.bin, this.withProfile(args), {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  }
}
