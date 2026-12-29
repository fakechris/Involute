import { describe, expect, it } from 'vitest';

import {
  buildCreateWorkModal,
  buildMentionDraftBlocks,
  buildWorkCreatedBlocks,
  encodeModalMetadata,
} from './blocks.js';
import {
  extractWorkDraftFromSlackText,
  extractWorkDraftHeuristically,
  getSlackLlmConfig,
  stripSlackMentionPrefix,
} from './extractor.js';
import {
  extractSlackInputMarkdown,
  slackRichTextToMarkdown,
  textToSlackRichText,
} from './rich-text.js';
import { signSlackDraftToken, verifySlackDraftToken } from './service.js';

describe('Slack Phase 1.5 rich_text <-> Markdown', () => {
  it('converts rich_text sections, inline styles, lists, quotes, and code blocks to Markdown', () => {
    const rich = {
      type: 'rich_text',
      elements: [
        {
          type: 'rich_text_section',
          elements: [
            { type: 'text', text: 'Login fails for ' },
            { type: 'text', text: 'SSO users', style: { bold: true } },
            { type: 'text', text: ' on ' },
            { type: 'text', text: '/auth/callback', style: { code: true } },
            { type: 'text', text: ' — see ' },
            { type: 'link', url: 'https://involute.lumenopen.com/issues/INV-79', text: 'INV-79' },
          ],
        },
        {
          type: 'rich_text_list',
          style: 'ordered',
          elements: [
            { type: 'rich_text_section', elements: [{ type: 'text', text: 'Open login page' }] },
            { type: 'rich_text_section', elements: [{ type: 'text', text: 'Click Sign in' }] },
          ],
        },
        {
          type: 'rich_text_quote',
          elements: [{ type: 'text', text: 'HTTP 502 Bad Gateway' }],
        },
        {
          type: 'rich_text_preformatted',
          elements: [{ type: 'text', text: 'Error: ECONNREFUSED 127.0.0.1:4200' }],
        },
      ],
    };

    const md = slackRichTextToMarkdown(rich);
    expect(md).toContain('Login fails for **SSO users** on `/auth/callback` — see [INV-79](https://involute.lumenopen.com/issues/INV-79)');
    expect(md).toContain('1. Open login page\n2. Click Sign in');
    expect(md).toContain('> HTTP 502 Bad Gateway');
    expect(md).toContain('```\nError: ECONNREFUSED 127.0.0.1:4200\n```');
  });

  it('supports both rich_text_value and legacy plain_text value in extractSlackInputMarkdown', () => {
    const richInit = textToSlackRichText('Hello Slack');
    expect(richInit?.type).toBe('rich_text');
    expect(extractSlackInputMarkdown({ rich_text_value: richInit })).toBe('Hello Slack');
    expect(extractSlackInputMarkdown({ value: '  Fallback plain text  ' })).toBe('Fallback plain text');
  });
});

describe('Slack Phase 1.5 natural language extractor', () => {
  const teams = [
    { id: 't-inv', key: 'INV', name: 'Involute' },
    { id: 't-ops', key: 'OPS', name: 'Operations' },
  ];
  const parents = [
    { id: 'p-79', identifier: 'INV-79', title: 'Involute Core', kind: 'PROJECT', teamId: 't-inv' },
    { id: 'm-3837', identifier: 'INV-3837', title: 'Slack Integration', kind: 'MILESTONE', teamId: 't-inv' },
  ];
  const labels = [
    { id: 'l-bug', name: 'Bug' },
    { id: 'l-slack', name: 'slack' },
  ];

  it('extracts bug intent, priority, parent, and labels deterministically without LLM', () => {
    expect(stripSlackMentionPrefix('<@U0BOT>   hi')).toBe('hi');

    const draft = extractWorkDraftHeuristically({
      messageText: '<@U0BOT> 紧急：INV-3837 slack 上传截图报错 500\n复现步骤：1. 打开弹窗 2. 点击提交',
      attachmentNames: ['screenshot.png'],
      teams,
      parents,
      labels,
    });

    expect(draft.source).toBe('heuristic');
    expect(draft.isBug).toBe(true);
    expect(draft.priority).toBe(1);
    expect(draft.teamId).toBe('t-inv');
    expect(draft.parentId).toBe('m-3837');
    expect(draft.parentIdentifier).toBe('INV-3837');
    expect(draft.labelIds).toContain('l-slack');
    expect(draft.stepsToReproduce).toContain('打开弹窗');
    expect(draft.description).toContain('screenshot.png');
  });

  it('uses OpenAI-compatible API when configured and falls back cleanly on errors', async () => {
    const okFetcher: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  isBug: true,
                  title: 'Slack OAuth redirect loops on mobile',
                  description: 'Users on iOS Slack get redirected back to login.',
                  stepsToReproduce: '1. Tap link in iOS Slack\n2. Sign in',
                  priority: 2,
                  teamKey: 'INV',
                  parentIdentifier: 'INV-3837',
                  labelNames: ['slack'],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );

    const llmDraft = await extractWorkDraftFromSlackText(
      {
        messageText: '<@U0BOT> iOS Slack OAuth loops',
        teams,
        parents,
        labels,
      },
      {
        provider: 'custom',
        baseUrl: 'https://llm.example/v1',
        apiKey: 'sk-test',
        model: 'gpt-4o-mini',
        wire: 'openai',
        auth: 'bearer',
      },
      okFetcher,
    );

    expect(llmDraft.source).toBe('llm');
    expect(llmDraft.isBug).toBe(true);
    expect(llmDraft.title).toBe('Slack OAuth redirect loops on mobile');
    expect(llmDraft.priority).toBe(2);
    expect(llmDraft.parentId).toBe('m-3837');
    expect(llmDraft.labelIds).toEqual(['l-slack']);

    const failingFetcher: typeof fetch = async () => new Response('rate limited', { status: 429 });
    const fallbackDraft = await extractWorkDraftFromSlackText(
      {
        messageText: '<@U0BOT> Feature request: add keyboard shortcut',
        teams,
        parents,
        labels,
      },
      {
        provider: 'custom',
        baseUrl: 'https://llm.example/v1',
        apiKey: 'sk-test',
        model: 'gpt-4o-mini',
        wire: 'openai',
        auth: 'bearer',
      },
      failingFetcher,
    );
    expect(fallbackDraft.source).toBe('heuristic');
    expect(fallbackDraft.isBug).toBe(false);
  });

  it('resolves LumenBox-aligned presets and calls Anthropic Messages wire for minimax/anthropic', async () => {
    const minimaxCfg = getSlackLlmConfig({
      SLACK_LLM_PROVIDER: 'minimax',
      MINIMAX_CODE_CN_API_KEY: 'mm-key',
    });
    expect(minimaxCfg.baseUrl).toBe('https://api.minimaxi.com/anthropic');
    expect(minimaxCfg.wire).toBe('anthropic');
    expect(minimaxCfg.auth).toBe('bearer');
    expect(minimaxCfg.apiKey).toBe('mm-key');
    expect(minimaxCfg.model).toBe('MiniMax-M3');

    const anthropicCfg = getSlackLlmConfig({
      SLACK_LLM_PROVIDER: 'anthropic',
      ANTHROPIC_API_KEY: 'sk-ant-123',
      SLACK_LLM_MODEL: 'claude-sonnet-4-5',
    });
    expect(anthropicCfg.wire).toBe('anthropic');
    expect(anthropicCfg.auth).toBe('x-api-key');
    expect(anthropicCfg.model).toBe('claude-sonnet-4-5');

    let capturedUrl = '';
    let capturedAuthHeader = '';
    const anthropicFetcher: typeof fetch = async (url, init) => {
      capturedUrl = String(url);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      capturedAuthHeader = headers['x-api-key'] ?? headers.authorization ?? '';
      return new Response(
        JSON.stringify({
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                isBug: false,
                title: 'Sync Slack attachments to Involute',
                description: 'Extracted via Anthropic Messages API.',
                stepsToReproduce: null,
                priority: 2,
                teamKey: 'INV',
                parentIdentifier: 'INV-3837',
                labelNames: ['slack'],
              }),
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const draft = await extractWorkDraftFromSlackText(
      { messageText: '<@U0BOT> sync attachments', teams, parents, labels },
      anthropicCfg,
      anthropicFetcher,
    );
    expect(capturedUrl).toBe('https://api.anthropic.com/v1/messages');
    expect(capturedAuthHeader).toBe('sk-ant-123');
    expect(draft.source).toBe('llm');
    expect(draft.title).toBe('Sync Slack attachments to Involute');
  });

  it('deduplicates mutually-exclusive Type labels from LLM output and strips Type labels on bugs', async () => {
    const richLabels = [
      { id: 'l-bug', name: 'Bug' },
      { id: 'l-feat', name: 'Feature' },
      { id: 'l-imp', name: 'Improvement' },
      { id: 'l-fe', name: 'frontend' },
    ];
    const llmCfg = {
      provider: 'openai' as const,
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-test',
      model: 'gpt-5',
      wire: 'openai' as const,
      auth: 'bearer' as const,
    };

    const multiTypeFetcher: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  isBug: false,
                  title: 'Improve burndown milestone selector UX',
                  description: 'Improve selector discoverability.',
                  priority: 3,
                  teamKey: 'INV',
                  parentIdentifier: null,
                  labelNames: ['Improvement', 'Feature', 'frontend'],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );

    const nonBugDraft = await extractWorkDraftFromSlackText(
      { messageText: '<@U0BOT> 看看这个feature如何提升', teams, parents, labels: richLabels },
      llmCfg,
      multiTypeFetcher,
    );
    expect(nonBugDraft.labelNames).toEqual(['Improvement', 'frontend']);

    const bugFetcher: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  isBug: true,
                  title: 'Dropdown crashes on scroll',
                  description: 'Crashes on long milestone list.',
                  stepsToReproduce: '1. Open burndown\n2. Scroll dropdown',
                  priority: 2,
                  teamKey: 'INV',
                  parentIdentifier: null,
                  labelNames: ['Bug', 'Improvement', 'frontend'],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );

    const bugDraft = await extractWorkDraftFromSlackText(
      { messageText: '<@U0BOT> bug dropdown crashes', teams, parents, labels: richLabels },
      llmCfg,
      bugFetcher,
    );
    expect(bugDraft.labelNames).toEqual(['frontend']);
  });
});

describe('Slack Phase 1.5 Block Kit builders and compact tokens', () => {
  it('builds full Rich Modal with rich_text_input, parent, assignee, labels, and sync checkboxes', () => {
    const modal = buildCreateWorkModal({
      teams: [{ id: 't1', key: 'INV', name: 'Involute' }],
      selectedTeamId: 't1',
      parents: [{ id: 'p1', identifier: 'INV-79', title: 'Involute', kind: 'PROJECT' }],
      assignees: [{ id: 'u1', name: 'Alice', email: 'alice@example.com' }],
      labels: [{ id: 'l1', name: 'slack' }],
      isBug: true,
      initialTitle: 'Crash on upload',
      initialDescription: 'Details here',
      initialSteps: '1. Upload\n2. Crash',
      initialPriority: 1,
      initialParentId: 'p1',
      initialAssigneeId: 'u1',
      initialLabelIds: ['l1'],
      channelId: 'C1',
      threadTs: '1700000000.000100',
      sourceFiles: [{ id: 'F1', name: 'shot.png', url_private_download: 'https://files.slack.com/shot.png' }],
      threadTranscript: '- <@U1>: see screenshot',
    });

    const blocks = modal.blocks as Array<{ block_id?: string; dispatch_action?: boolean; element?: { type?: string } }>;
    expect(blocks.find((b) => b.block_id === 'team_block')?.dispatch_action).toBe(true);
    expect(blocks.find((b) => b.block_id === 'description_block')?.element?.type).toBe('rich_text_input');
    expect(blocks.find((b) => b.block_id === 'steps_block')?.element?.type).toBe('rich_text_input');
    expect(blocks.find((b) => b.block_id === 'parent_block')).toBeTruthy();
    expect(blocks.find((b) => b.block_id === 'assignee_block')).toBeTruthy();
    expect(blocks.find((b) => b.block_id === 'labels_block')).toBeTruthy();
    expect(blocks.find((b) => b.block_id === 'sync_block')).toBeTruthy();
  });

  it('keeps modal private_metadata under 3000 chars and draft button token under 2000 chars', () => {
    const oversizedMeta = encodeModalMetadata({
      isBug: false,
      channelId: 'C1',
      threadTs: '1700000000.1',
      threadTranscript: 'x'.repeat(5000),
    });
    expect(oversizedMeta.length).toBeLessThanOrEqual(2900);

    const token = signSlackDraftToken(
      {
        slackTeamId: 'T1',
        slackUserId: 'U1',
        channelId: 'C1',
        threadTs: '1700000000.1',
        messageTs: '1700000000.1',
        isBug: true,
        teamId: 'team-uuid',
        parentId: 'parent-uuid',
        priority: 1,
        labelIds: ['l1', 'l2'],
        title: 'T'.repeat(200),
        description: 'D'.repeat(2000),
        stepsToReproduce: 'S'.repeat(1000),
      },
      'signing-secret-test',
    );
    expect(token.length).toBeLessThan(1950);
    const verified = verifySlackDraftToken(token, 'signing-secret-test');
    expect(verified?.title.length).toBe(140);
    expect(verified?.description.length).toBe(500);

    const draftBlocks = buildMentionDraftBlocks({
      draft: {
        isBug: true,
        title: 'Bug title',
        description: 'Desc',
        stepsToReproduce: 'Steps',
        priority: 1,
        teamId: 't1',
        teamKey: 'INV',
        parentId: 'p1',
        parentIdentifier: 'INV-79',
        labelIds: ['l1'],
        labelNames: ['slack'],
        source: 'llm',
      },
      draftToken: token,
      attachmentsCount: 2,
    });
    expect(draftBlocks.length).toBeGreaterThanOrEqual(3);

    const createdBlocks = buildWorkCreatedBlocks({
      issueId: 'issue-1',
      identifier: 'INV-999',
      title: 'Created bug',
      issueUrl: 'https://involute.lumenopen.com/issues/INV-999',
      isBug: true,
      statusName: 'Ready',
      priority: 1,
      parentIdentifier: 'INV-79',
      assigneeName: 'Alice',
      attachmentsCount: 2,
    });
    expect(createdBlocks.length).toBe(2);
  });
});
