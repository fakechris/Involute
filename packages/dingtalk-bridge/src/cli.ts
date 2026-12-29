#!/usr/bin/env node
import { DingTalkBridgeRunner, sendBridgeHeartbeat, type BridgeConfig } from './bridge.js';
import { CliDwsClient } from './dws.js';

function parseArgs(argv: string[]) {
  const flags = new Set<string>();
  const values = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--check' || arg === '--self-test-poll') {
      flags.add(arg);
    } else if (arg === '--test-card' && argv[i + 1]) {
      values.set('--test-card', argv[i + 1]!);
      i += 1;
    }
  }
  return { flags, values };
}

function loadConfig(flags: Set<string>): BridgeConfig {
  const apiOrigin = process.env.INVOLUTE_API_ORIGIN?.trim() || 'http://127.0.0.1:4200';
  const corpId = process.env.DINGTALK_CORP_ID?.trim() || '';
  const bridgeSecret = process.env.DINGTALK_BRIDGE_SECRET?.trim() || '';
  const botName = process.env.DINGTALK_BOT_NAME?.trim() || '旺财';
  const dwsProfile = process.env.DWS_PROFILE?.trim() || undefined;
  const allowedChatIds = (process.env.DINGTALK_ALLOWED_CHATS || '')
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const historyLimit = Number(process.env.DINGTALK_HISTORY_LIMIT || 15);
  const heartbeatIntervalMs = Number(process.env.DINGTALK_HEARTBEAT_MS || 60_000);
  const selfTestPoll =
    flags.has('--self-test-poll') || process.env.DINGTALK_SELF_TEST_POLL === 'true';
  const selfTestPollIntervalMs = Number(process.env.DINGTALK_POLL_INTERVAL_MS || 4_000);

  return {
    apiOrigin,
    corpId,
    bridgeSecret,
    botName,
    dwsProfile,
    allowedChatIds,
    historyLimit: Number.isFinite(historyLimit) ? historyLimit : 15,
    heartbeatIntervalMs: Number.isFinite(heartbeatIntervalMs) ? heartbeatIntervalMs : 60_000,
    selfTestPoll,
    selfTestPollIntervalMs: Number.isFinite(selfTestPollIntervalMs)
      ? selfTestPollIntervalMs
      : 4_000,
  };
}

async function main() {
  const { flags, values } = parseArgs(process.argv.slice(2));
  const config = loadConfig(flags);
  const dws = new CliDwsClient({ profile: config.dwsProfile });

  const testCardChatId = values.get('--test-card');
  if (testCardChatId) {
    const surfaceId = `inv-smoke-${Date.now().toString(36)}`;
    const body = [
      `### ${config.botName} · Involute 联调测试卡片`,
      '',
      '✅ **群聊历史上下文 + 动态 A2UI 卡片通道已连通**',
      '',
      '- 当前身份：支持单人测试群开发联调，后续可直接切换数字员工 Profile（零代码改动）。',
    ].join('\n');
    const result = await dws.sendA2uiCard({
      chatId: testCardChatId,
      summary: `${config.botName} 联调测试卡片`,
      a2uiMessages: [
        {
          version: 'v1.0',
          createSurface: {
            surfaceId,
            catalogId: 'https://dingtalk.com/card/a2ui/catalogs/public/catalog.json',
          },
        },
        {
          version: 'v1.0',
          updateDataModel: { surfaceId, path: '/', value: { body } },
        },
        {
          version: 'v1.0',
          updateComponents: {
            surfaceId,
            components: [
              { id: 'root', component: 'Column', children: ['main_markdown'] },
              { id: 'main_markdown', component: 'Markdown', content: { path: '/body' } },
            ],
          },
        },
      ],
      finishDelta: [
        {
          version: 'v1.0',
          updateDataModel: { surfaceId, path: '/body', value: body },
        },
      ],
      fallbackMarkdown: body,
    });
    console.log(JSON.stringify({ ok: true, chatId: testCardChatId, ...result }, null, 2));
    return;
  }

  if (!config.corpId || !config.bridgeSecret) {
    console.error(
      'Missing DINGTALK_CORP_ID or DINGTALK_BRIDGE_SECRET. Configure a DingTalk bridge in Settings -> DingTalk first.',
    );
    process.exit(1);
  }

  if (flags.has('--check')) {
    const res = await sendBridgeHeartbeat(config, dws);
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  const runner = new DingTalkBridgeRunner(config, dws);
  const shutdown = () => {
    runner.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await runner.start();
}

void main().catch((err) => {
  console.error('[dingtalk-bridge] Fatal error:', err);
  process.exit(1);
});
