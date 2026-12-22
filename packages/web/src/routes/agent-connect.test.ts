import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { AGENT_CLIENTS, ANY_CLIENT_ID, mcpAddress, type AgentClientRecipe } from './agent-connect';

// The table the recipes mirror; a client whose file or key moved in the
// document fails here until the recipe follows.
const setupGuide = readFileSync(join(__dirname, '../../../../docs/agent-setup.md'), 'utf8');

const connection = { url: 'https://involute.example.com/mcp', token: 'inv_agent_test-token' };

function documentedKey(recipe: AgentClientRecipe): string {
  return recipe.file.endsWith('.toml') ? `[${recipe.key}]` : `\`${recipe.key}\``;
}

describe('mcpAddress', () => {
  it('is the page origin with /mcp when the API shares it', () => {
    expect(mcpAddress('/graphql', 'https://involute.example.com')).toBe('https://involute.example.com/mcp');
    expect(mcpAddress('', 'http://localhost:5173')).toBe('http://localhost:5173/mcp');
  });

  it('follows an API that lives on another origin', () => {
    expect(mcpAddress('http://127.0.0.1:4200/graphql', 'http://localhost:5173')).toBe('http://127.0.0.1:4200/mcp');
    expect(mcpAddress('https://involute.example.com/graphql?x=1', 'http://localhost:5173')).toBe('https://involute.example.com/mcp');
  });

  it('stays a usable path when neither address parses', () => {
    expect(mcpAddress('/graphql', '')).toBe('/mcp');
  });
});

describe('agent client recipes', () => {
  it('name each file and key the way docs/agent-setup.md does', () => {
    expect(AGENT_CLIENTS.length).toBeGreaterThan(0);
    for (const recipe of AGENT_CLIENTS) {
      expect(setupGuide, recipe.id).toContain(`\`${recipe.file}\``);
      expect(setupGuide, recipe.id).toContain(documentedKey(recipe));
    }
  });

  it('have unique ids and none reuses the any-client choice', () => {
    const ids = AGENT_CLIENTS.map((recipe) => recipe.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain(ANY_CLIENT_ID);
  });

  it('fill the address and the bearer token into every entry', () => {
    for (const recipe of AGENT_CLIENTS) {
      const entry = recipe.entry(connection);
      expect(entry, recipe.id).toContain(connection.url);
      expect(entry, recipe.id).toContain('"Bearer inv_agent_test-token"');
    }
  });

  it('give JSON clients a parsed entry with the address under their key and the header', () => {
    for (const recipe of AGENT_CLIENTS.filter((candidate) => !candidate.file.endsWith('.toml'))) {
      const entry = JSON.parse(recipe.entry(connection)) as Record<string, unknown>;
      const address = 'serverUrl' in entry ? entry.serverUrl : entry.url;
      expect(address, recipe.id).toBe(connection.url);
      expect(entry.headers, recipe.id).toEqual({ Authorization: 'Bearer inv_agent_test-token' });
    }
  });

  it('give TOML clients the section and header the guide shows', () => {
    const codex = AGENT_CLIENTS.find((recipe) => recipe.id === 'codex')!;
    expect(codex.entry(connection)).toBe(
      '[mcp_servers.involute]\nurl = "https://involute.example.com/mcp"\nhttp_headers = { "Authorization" = "Bearer inv_agent_test-token" }',
    );
    const grok = AGENT_CLIENTS.find((recipe) => recipe.id === 'grok')!;
    expect(grok.entry(connection)).toContain('[mcp_servers.involute.headers]\nAuthorization = "Bearer inv_agent_test-token"');
  });

  it('put the token on every command, or say what the command leaves out', () => {
    for (const recipe of AGENT_CLIENTS) {
      if (!recipe.command) continue;
      if (recipe.command(connection).includes(connection.token)) continue;
      expect(recipe.note, recipe.id).toBeTruthy();
    }
  });

  it('keep the commands the guide prints', () => {
    expect(AGENT_CLIENTS.find((recipe) => recipe.id === 'claude-code')!.command!(connection)).toBe(
      'claude mcp add --scope user --transport http involute https://involute.example.com/mcp --header "Authorization: Bearer inv_agent_test-token"',
    );
    expect(AGENT_CLIENTS.find((recipe) => recipe.id === 'codex')!.command!(connection)).toBe(
      'codex mcp add involute --url https://involute.example.com/mcp',
    );
    expect(AGENT_CLIENTS.find((recipe) => recipe.id === 'grok')!.command!(connection)).toBe(
      'grok mcp add --transport http involute https://involute.example.com/mcp --header "Authorization: Bearer inv_agent_test-token"',
    );
  });
});
