export const DEFAULT_SLACK_SCOPES = [
  'commands',
  'chat:write',
  'channels:read',
  'groups:read',
  'links:read',
  'links:write',
  'im:write',
] as const;

export const SLACK_API_BASE = 'https://slack.com/api';

export type SlackFetcher = typeof fetch;

export interface SlackOAuthAccessResult {
  accessToken: string;
  botUserId: string | null;
  scopes: string[];
  teamId: string;
  teamName: string;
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
