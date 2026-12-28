export const DEFAULT_SLACK_SCOPES = [
  'commands',
  'chat:write',
  'channels:read',
  'channels:history',
  'groups:read',
  'groups:history',
  'files:read',
  'app_mentions:read',
  'links:read',
  'links:write',
  'im:write',
] as const;

export const SLACK_API_BASE = 'https://slack.com/api';
export const MAX_SLACK_FILE_DOWNLOAD_BYTES = 20 * 1024 * 1024;

export type SlackFetcher = typeof fetch;

export interface SlackOAuthAccessResult {
  accessToken: string;
  botUserId: string | null;
  scopes: string[];
  teamId: string;
  teamName: string;
}

export interface SlackFileMeta {
  id?: string | undefined;
  name?: string | undefined;
  title?: string | undefined;
  mimetype?: string | undefined;
  size?: number | undefined;
  url_private_download?: string | undefined;
  url_private?: string | undefined;
}

export interface SlackMessageRecord {
  ts?: string | undefined;
  thread_ts?: string | undefined;
  user?: string | undefined;
  bot_id?: string | undefined;
  text?: string | undefined;
  blocks?: unknown[] | undefined;
  files?: SlackFileMeta[] | undefined;
}

export function buildSlackAuthorizeUrl(input: {
  clientId: string;
  redirectUri: string;
  scopes: readonly string[];
  state: string;
}): string {
  const params = new URLSearchParams({
    client_id: input.clientId,
    scope: input.scopes.join(','),
    redirect_uri: input.redirectUri,
    state: input.state,
  });
  return `https://slack.com/oauth/v2/authorize?${params.toString()}`;
}

export async function exchangeSlackOAuthCode(
  input: {
    clientId: string;
    clientSecret: string;
    code: string;
    redirectUri: string;
  },
  fetcher: SlackFetcher = fetch,
): Promise<SlackOAuthAccessResult> {
  const body = new URLSearchParams({
    client_id: input.clientId,
    client_secret: input.clientSecret,
    code: input.code,
    redirect_uri: input.redirectUri,
  });
  const response = await fetcher(`${SLACK_API_BASE}/oauth.v2.access`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const data = (await response.json()) as {
    ok?: boolean;
    error?: string;
    access_token?: string;
    bot_user_id?: string;
    scope?: string;
    team?: { id?: string; name?: string };
  };
  if (!response.ok || !data.ok || !data.access_token || !data.team?.id) {
    throw new Error(`Slack OAuth exchange failed: ${data.error ?? `HTTP ${response.status}`}`);
  }
  return {
    accessToken: data.access_token,
    botUserId: data.bot_user_id ?? null,
    scopes: (data.scope ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    teamId: data.team.id,
    teamName: data.team.name?.trim() || data.team.id,
  };
}

async function slackApiPost<T>(
  method: string,
  botToken: string,
  payload: Record<string, unknown>,
  fetcher: SlackFetcher = fetch,
): Promise<T> {
  const response = await fetcher(`${SLACK_API_BASE}/${method}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${botToken}`,
      'content-type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify(payload),
  });
  const data = (await response.json()) as { ok?: boolean; error?: string } & T;
  if (!response.ok || !data.ok) {
    throw new Error(`Slack API ${method} failed: ${data.error ?? `HTTP ${response.status}`}`);
  }
  return data;
}

async function slackApiGet<T>(
  method: string,
  botToken: string,
  params: Record<string, string>,
  fetcher: SlackFetcher = fetch,
): Promise<T> {
  const query = new URLSearchParams(params);
  const response = await fetcher(`${SLACK_API_BASE}/${method}?${query.toString()}`, {
    method: 'GET',
    headers: {
      authorization: `Bearer ${botToken}`,
    },
  });
  const data = (await response.json()) as { ok?: boolean; error?: string } & T;
  if (!response.ok || !data.ok) {
    throw new Error(`Slack API ${method} failed: ${data.error ?? `HTTP ${response.status}`}`);
  }
  return data;
}

export async function postSlackMessage(
  botToken: string,
  input: {
    channel: string;
    text: string;
    threadTs?: string | undefined;
    blocks?: unknown[] | undefined;
  },
  fetcher: SlackFetcher = fetch,
): Promise<{ ts?: string; channel?: string }> {
  return slackApiPost(
    'chat.postMessage',
    botToken,
    {
      channel: input.channel,
      text: input.text,
      ...(input.threadTs ? { thread_ts: input.threadTs } : {}),
      ...(input.blocks ? { blocks: input.blocks } : {}),
    },
    fetcher,
  );
}

export async function updateSlackMessage(
  botToken: string,
  input: {
    channel: string;
    ts: string;
    text: string;
    blocks?: unknown[] | undefined;
  },
  fetcher: SlackFetcher = fetch,
): Promise<{ ts?: string; channel?: string }> {
  return slackApiPost(
    'chat.update',
    botToken,
    {
      channel: input.channel,
      ts: input.ts,
      text: input.text,
      ...(input.blocks ? { blocks: input.blocks } : {}),
    },
    fetcher,
  );
}

export async function openSlackModal(
  botToken: string,
  input: { triggerId: string; view: Record<string, unknown> },
  fetcher: SlackFetcher = fetch,
): Promise<void> {
  await slackApiPost(
    'views.open',
    botToken,
    {
      trigger_id: input.triggerId,
      view: input.view,
    },
    fetcher,
  );
}

export async function updateSlackModal(
  botToken: string,
  input: { viewId: string; hash?: string | undefined; view: Record<string, unknown> },
  fetcher: SlackFetcher = fetch,
): Promise<void> {
  await slackApiPost(
    'views.update',
    botToken,
    {
      view_id: input.viewId,
      ...(input.hash ? { hash: input.hash } : {}),
      view: input.view,
    },
    fetcher,
  );
}

export async function unfurlSlackLinks(
  botToken: string,
  input: {
    channel: string;
    ts: string;
    unfurls: Record<string, unknown>;
  },
  fetcher: SlackFetcher = fetch,
): Promise<void> {
  await slackApiPost(
    'chat.unfurl',
    botToken,
    {
      channel: input.channel,
      ts: input.ts,
      unfurls: input.unfurls,
    },
    fetcher,
  );
}

export async function getSlackThreadReplies(
  botToken: string,
  input: { channel: string; ts: string; limit?: number },
  fetcher: SlackFetcher = fetch,
): Promise<SlackMessageRecord[]> {
  const data = await slackApiGet<{ messages?: SlackMessageRecord[] }>(
    'conversations.replies',
    botToken,
    {
      channel: input.channel,
      ts: input.ts,
      limit: String(input.limit ?? 30),
    },
    fetcher,
  );
  return Array.isArray(data.messages) ? data.messages : [];
}

export async function getSlackPermalink(
  botToken: string,
  input: { channel: string; messageTs: string },
  fetcher: SlackFetcher = fetch,
): Promise<string | null> {
  try {
    const data = await slackApiGet<{ permalink?: string }>(
      'chat.getPermalink',
      botToken,
      {
        channel: input.channel,
        message_ts: input.messageTs,
      },
      fetcher,
    );
    return typeof data.permalink === 'string' && data.permalink.trim() ? data.permalink.trim() : null;
  } catch {
    return null;
  }
}

export async function downloadSlackFile(
  botToken: string,
  downloadUrl: string,
  fetcher: SlackFetcher = fetch,
): Promise<{ buffer: Buffer; contentType: string | null }> {
  const response = await fetcher(downloadUrl, {
    method: 'GET',
    headers: {
      authorization: `Bearer ${botToken}`,
    },
  });
  if (!response.ok) {
    throw new Error(`Slack file download failed: HTTP ${response.status}`);
  }
  const contentType = response.headers.get('content-type');
  // Slack returns an HTML login page with 200 OK if the bot token lacks `files:read`.
  if (contentType && contentType.toLowerCase().includes('text/html') && !downloadUrl.toLowerCase().endsWith('.html')) {
    throw new Error('Slack returned an HTML login page instead of the file. Ensure the Slack app has the files:read scope.');
  }
  const arrayBuffer = await response.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  if (buffer.length > MAX_SLACK_FILE_DOWNLOAD_BYTES) {
    throw new Error(`Slack file exceeds the ${Math.round(MAX_SLACK_FILE_DOWNLOAD_BYTES / (1024 * 1024))} MiB sync limit.`);
  }
  return { buffer, contentType };
}
