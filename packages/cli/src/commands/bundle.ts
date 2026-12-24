import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { Command } from 'commander';
import {
  BUNDLE_FILE_NAMES,
  validateBundlePayload,
  type BundleManifest,
  type InvoluteBundlePayload,
} from '@lumenopen/involute-shared/bundle-format';

export interface BundleConfigReader {
  (): Promise<{ 'server-url'?: string; token?: string }>;
}

export interface BundleExportOptions {
  serverUrl: string;
  token: string;
  team?: string | undefined;
  root?: string | undefined;
  since?: string | undefined;
  includeRuns?: boolean | undefined;
  output: string;
  fetchImpl?: typeof fetch | undefined;
}

export interface BundleExportResult {
  outputDir: string;
  manifest: BundleManifest;
  downloadedAttachments: number;
  skippedAttachments: number;
}

function sha256Hex(content: Buffer | string): string {
  return createHash('sha256').update(content).digest('hex');
}

function normalizeServerOrigin(serverUrl: string): string {
  const trimmed = serverUrl.trim().replace(/\/+$/, '');
  return trimmed.replace(/\/graphql$/i, '');
}

/**
 * Execute a full or incremental InvoluteBundle v1 export from a running Involute server,
 * downloading all referenced `/uploads/*` attachments with SHA-256 verification.
 */
export async function runBundleExport(options: BundleExportOptions): Promise<BundleExportResult> {
  const fetchFn = options.fetchImpl ?? fetch;
  if ((!options.team && !options.root) || (options.team && options.root)) {
    throw new Error('Provide exactly one of --team <KEY> or --root <ID>.');
  }
  const origin = normalizeServerOrigin(options.serverUrl);
  const url = new URL('/api/bundle/export', origin);
  if (options.team) url.searchParams.set('team', options.team);
  if (options.root) url.searchParams.set('root', options.root);
  if (options.since) url.searchParams.set('since', options.since);
  if (options.includeRuns) url.searchParams.set('includeRuns', 'true');

  const headers: Record<string, string> = {
    authorization: `Bearer ${options.token}`,
    accept: 'application/json',
  };

  const response = await fetchFn(url.toString(), { method: 'GET', headers });
  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    throw new Error(`Bundle export failed (${response.status}): ${bodyText || response.statusText}`);
  }

  const payload = (await response.json()) as InvoluteBundlePayload;
  const validation = validateBundlePayload(payload);
  if (!validation.valid) {
    throw new Error(`Server returned an invalid bundle payload: ${validation.errors.join('; ')}`);
  }

  const outputDir = resolve(options.output);
  await mkdir(outputDir, { recursive: true });

  const checksums: Record<string, string> = {};
  const writeJson = async (filename: string, data: unknown) => {
    const text = `${JSON.stringify(data, null, 2)}\n`;
    await writeFile(join(outputDir, filename), text, 'utf8');
    checksums[filename] = sha256Hex(text);
  };

  await writeJson(BUNDLE_FILE_NAMES.teams, payload.teams);
  await writeJson(BUNDLE_FILE_NAMES.states, payload.states);
  await writeJson(BUNDLE_FILE_NAMES.labels, payload.labels);
  await writeJson(BUNDLE_FILE_NAMES.users, payload.users);
  await writeJson(BUNDLE_FILE_NAMES.fieldDefinitions, payload.fieldDefinitions);
  await writeJson(BUNDLE_FILE_NAMES.issues, payload.issues);
  await writeJson(BUNDLE_FILE_NAMES.links, payload.links);
  await writeJson(BUNDLE_FILE_NAMES.comments, payload.comments);
  await writeJson(BUNDLE_FILE_NAMES.attachments, payload.attachments);
  if (payload.runsEvidence) {
    await writeJson(BUNDLE_FILE_NAMES.runsEvidence, payload.runsEvidence);
  }

  let downloadedAttachments = 0;
  let skippedAttachments = 0;

  for (const att of payload.attachments) {
    if (!att.bundlePath || !att.originalUrl.startsWith('/uploads/')) {
      skippedAttachments += 1;
      continue;
    }
    const downloadUrl = new URL(att.originalUrl, origin).toString();
    const attResp = await fetchFn(downloadUrl, {
      method: 'GET',
      headers: { authorization: `Bearer ${options.token}` },
    });
    if (!attResp.ok) {
      throw new Error(
        `Failed to download attachment ${att.id} (${att.filename}) from ${att.originalUrl}: HTTP ${attResp.status}`,
      );
    }
    const bytes = Buffer.from(await attResp.arrayBuffer());
    const digest = sha256Hex(bytes);
    if (att.sha256 && digest !== att.sha256) {
      throw new Error(
        `SHA-256 mismatch for attachment ${att.id} (${att.filename}): expected ${att.sha256}, got ${digest}`,
      );
    }
    const destPath = join(outputDir, att.bundlePath);
    await mkdir(dirname(destPath), { recursive: true });
    await writeFile(destPath, bytes);
    checksums[att.bundlePath] = digest;
    downloadedAttachments += 1;
  }

  const finalManifest: BundleManifest = {
    ...payload.manifest,
    checksums,
  };
  await writeFile(
    join(outputDir, BUNDLE_FILE_NAMES.manifest),
    `${JSON.stringify(finalManifest, null, 2)}\n`,
    'utf8',
  );

  return {
    outputDir,
    manifest: finalManifest,
    downloadedAttachments,
    skippedAttachments,
  };
}


export interface BundleImportCliOptions {
  serverUrl: string;
  token: string;
  file: string;
  targetTeam: string;
  under?: string | undefined;
  userMapFile?: string | undefined;
  mode?: 'full' | 'delta' | undefined;
  preserveNumbers?: boolean | undefined;
  dryRun?: boolean | undefined;
  fetchImpl?: typeof fetch | undefined;
}

export interface BundleRollbackCliOptions {
  serverUrl: string;
  token: string;
  batchId: string;
  fetchImpl?: typeof fetch | undefined;
}

async function readBundleDirectory(bundleDir: string): Promise<{
  bundle: InvoluteBundlePayload;
  attachmentsByPath: Record<string, string>;
}> {
  const dir = resolve(bundleDir);
  const readJson = async <T>(name: string): Promise<T> => {
    const raw = await readFile(join(dir, name), 'utf8');
    return JSON.parse(raw) as T;
  };

  const manifest = await readJson<BundleManifest>(BUNDLE_FILE_NAMES.manifest);
  const [teams, states, labels, users, fieldDefinitions, issues, links, comments, attachments] =
    await Promise.all([
      readJson<InvoluteBundlePayload['teams']>(BUNDLE_FILE_NAMES.teams),
      readJson<InvoluteBundlePayload['states']>(BUNDLE_FILE_NAMES.states),
      readJson<InvoluteBundlePayload['labels']>(BUNDLE_FILE_NAMES.labels),
      readJson<InvoluteBundlePayload['users']>(BUNDLE_FILE_NAMES.users),
      readJson<InvoluteBundlePayload['fieldDefinitions']>(BUNDLE_FILE_NAMES.fieldDefinitions),
      readJson<InvoluteBundlePayload['issues']>(BUNDLE_FILE_NAMES.issues),
      readJson<InvoluteBundlePayload['links']>(BUNDLE_FILE_NAMES.links),
      readJson<InvoluteBundlePayload['comments']>(BUNDLE_FILE_NAMES.comments),
      readJson<InvoluteBundlePayload['attachments']>(BUNDLE_FILE_NAMES.attachments),
    ]);

  let runsEvidence: InvoluteBundlePayload['runsEvidence'] | undefined;
  try {
    runsEvidence = await readJson<NonNullable<InvoluteBundlePayload['runsEvidence']>>(
      BUNDLE_FILE_NAMES.runsEvidence,
    );
  } catch {
    runsEvidence = undefined;
  }

  const bundle: InvoluteBundlePayload = {
    manifest,
    teams,
    states,
    labels,
    users,
    fieldDefinitions,
    issues,
    links,
    comments,
    attachments,
    ...(runsEvidence ? { runsEvidence } : {}),
  };

  const validation = validateBundlePayload(bundle);
  if (!validation.valid) {
    throw new Error(`Invalid bundle directory "${dir}": ${validation.errors.join('; ')}`);
  }

  const attachmentsByPath: Record<string, string> = {};
  for (const att of attachments) {
    if (!att.bundlePath) continue;
    try {
      const bytes = await readFile(join(dir, att.bundlePath));
      attachmentsByPath[att.bundlePath] = bytes.toString('base64');
    } catch {
      // Missing binary will be reported as a warning by the server importer
    }
  }

  return { bundle, attachmentsByPath };
}

export async function runBundleImport(options: BundleImportCliOptions): Promise<Record<string, unknown>> {
  const fetchFn = options.fetchImpl ?? fetch;
  const { bundle, attachmentsByPath } = await readBundleDirectory(options.file);

  let userMap: Record<string, string> | undefined;
  if (options.userMapFile) {
    const raw = await readFile(resolve(options.userMapFile), 'utf8');
    userMap = JSON.parse(raw) as Record<string, string>;
  }

  const origin = normalizeServerOrigin(options.serverUrl);
  const url = new URL('/api/bundle/import', origin).toString();
  const response = await fetchFn(url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${options.token}`,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify({
      bundle,
      attachmentsByPath,
      targetTeam: options.targetTeam,
      under: options.under ?? null,
      userMap,
      mode: options.mode ?? 'full',
      preserveNumbers: Boolean(options.preserveNumbers),
      dryRun: Boolean(options.dryRun),
    }),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Bundle import failed (${response.status}): ${text || response.statusText}`);
  }
  return (await response.json()) as Record<string, unknown>;
}

export async function runBundleRollback(options: BundleRollbackCliOptions): Promise<Record<string, unknown>> {
  const fetchFn = options.fetchImpl ?? fetch;
  const origin = normalizeServerOrigin(options.serverUrl);
  const url = new URL('/api/bundle/rollback', origin).toString();
  const response = await fetchFn(url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${options.token}`,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify({ batchId: options.batchId }),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Bundle rollback failed (${response.status}): ${text || response.statusText}`);
  }
  return (await response.json()) as Record<string, unknown>;
}

export function registerBundleCommand(program: Command, readCliConfig: BundleConfigReader): void {
  const bundleCmd = program
    .command('bundle')
    .description('Export or import native InvoluteBundle v1 archives for cross-instance migration');

  bundleCmd
    .command('export')
    .description('Export a team or rooted CONTAINS subtree as an InvoluteBundle v1 directory')
    .option('--team <key>', 'Team key or UUID to export')
    .option('--root <id>', 'Root work item identifier or UUID to export recursively via CONTAINS')
    .option('--since <iso>', 'Incremental export watermark (ISO-8601 timestamp from prior manifest.exportedAt)')
    .option('--include-runs', 'Include read-only WorkRun and WorkEvidence summaries', false)
    .requiredOption('-o, --output <dir>', 'Output directory for the exported bundle')
    .option('--server-url <url>', 'Override configured Involute server URL')
    .option('--token <token>', 'Override configured Bearer auth token')
    .option('--json', 'Output machine-readable JSON summary', false)
    .action(async (opts: {
      team?: string;
      root?: string;
      since?: string;
      includeRuns?: boolean;
      output: string;
      serverUrl?: string;
      token?: string;
      json?: boolean;
    }) => {
      const config = await readCliConfig();
      const serverUrl = opts.serverUrl?.trim() || process.env.INVOLUTE_SERVER_URL?.trim() || config['server-url'];
      const token = opts.token?.trim() || process.env.INVOLUTE_TOKEN?.trim() || config.token;

      if (!serverUrl) {
        throw new Error('Missing server URL. Run `involute config set server-url <url>` or pass --server-url.');
      }
      if (!token) {
        throw new Error('Missing auth token. Run `involute config set token <token>` or pass --token.');
      }

      const result = await runBundleExport({
        serverUrl,
        token,
        team: opts.team,
        root: opts.root,
        since: opts.since,
        includeRuns: Boolean(opts.includeRuns),
        output: opts.output,
      });

      if (opts.json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        const c = result.manifest.counts;
        console.log(`Exported InvoluteBundle v${result.manifest.schemaVersion} to ${result.outputDir}`);
        console.log(
          `Counts: ${c.issues} issues, ${c.links} links, ${c.comments} comments, ${c.fieldDefinitions} fields, ${result.downloadedAttachments} attachments downloaded`,
        );
        console.log(`Watermark (manifest.exportedAt): ${result.manifest.exportedAt}`);
      }
    });

  bundleCmd
    .command('import')
    .description('Import an InvoluteBundle v1 directory into a target Involute server (Admin only)')
    .requiredOption('-f, --file <dir>', 'Path to the exported InvoluteBundle v1 directory')
    .requiredOption('--target-team <key>', 'Target team key or UUID')
    .option('--under <parentId>', 'Mount imported roots under an existing PROJECT or MILESTONE identifier/UUID')
    .option('--user-map <jsonPath>', 'Path to JSON file mapping source emails/IDs to target emails/IDs')
    .option('--mode <mode>', 'Import mode: full or delta', 'full')
    .option('--preserve-numbers', 'Preserve source issue numbers (empty target team without --under only)', false)
    .option('--dry-run', 'Preview import counts and identifier mapping without writing to DB', false)
    .option('--server-url <url>', 'Override configured Involute server URL')
    .option('--token <token>', 'Override configured Bearer auth token')
    .option('--json', 'Output machine-readable JSON summary', false)
    .action(async (opts: {
      file: string;
      targetTeam: string;
      under?: string;
      userMap?: string;
      mode?: string;
      preserveNumbers?: boolean;
      dryRun?: boolean;
      serverUrl?: string;
      token?: string;
      json?: boolean;
    }) => {
      const config = await readCliConfig();
      const serverUrl = opts.serverUrl?.trim() || process.env.INVOLUTE_SERVER_URL?.trim() || config['server-url'];
      const token = opts.token?.trim() || process.env.INVOLUTE_TOKEN?.trim() || config.token;
      if (!serverUrl) throw new Error('Missing server URL. Pass --server-url or configure server-url.');
      if (!token) throw new Error('Missing auth token. Pass --token or configure token.');

      const mode = opts.mode === 'delta' ? 'delta' : 'full';
      const result = await runBundleImport({
        serverUrl,
        token,
        file: opts.file,
        targetTeam: opts.targetTeam,
        under: opts.under,
        userMapFile: opts.userMap,
        mode,
        preserveNumbers: Boolean(opts.preserveNumbers),
        dryRun: Boolean(opts.dryRun),
      });

      if (opts.json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(
          `${opts.dryRun ? '[DRY RUN] ' : ''}Bundle import (${mode}) -> team ${opts.targetTeam} (batch: ${String(result.batchId ?? 'preview')})`,
        );
        console.log(JSON.stringify(result.counts));
      }
    });

  bundleCmd
    .command('rollback')
    .description('Safely roll back an applied ImportBatch by ID (Admin only)')
    .requiredOption('--batch <batchId>', 'ImportBatch UUID to roll back')
    .option('--server-url <url>', 'Override configured Involute server URL')
    .option('--token <token>', 'Override configured Bearer auth token')
    .option('--json', 'Output machine-readable JSON summary', false)
    .action(async (opts: {
      batch: string;
      serverUrl?: string;
      token?: string;
      json?: boolean;
    }) => {
      const config = await readCliConfig();
      const serverUrl = opts.serverUrl?.trim() || process.env.INVOLUTE_SERVER_URL?.trim() || config['server-url'];
      const token = opts.token?.trim() || process.env.INVOLUTE_TOKEN?.trim() || config.token;
      if (!serverUrl) throw new Error('Missing server URL. Pass --server-url or configure server-url.');
      if (!token) throw new Error('Missing auth token. Pass --token or configure token.');

      const result = await runBundleRollback({
        serverUrl,
        token,
        batchId: opts.batch,
      });

      if (opts.json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(`Rolled back batch ${opts.batch}: ${JSON.stringify(result.deleted)}`);
      }
    });
}
