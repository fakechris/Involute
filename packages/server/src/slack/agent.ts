/**
 * Compatibility facade re-exporting the channel-neutral shared IM Agent Loop
 * (`packages/server/src/im-agent/agent.ts`, INV-3893) under the historical
 * `runSlackAgent` exports so existing callers and tests stay seamless.
 */
export {
  IM_AGENT_TOOLS as SLACK_AGENT_TOOLS,
  runImAgent as runSlackAgent,
  type ImAgentChannel,
  type ImAgentCreatedWork as SlackAgentCreatedWork,
  type ImAgentCreateWorkArgs as SlackAgentCreateWorkArgs,
  type RunImAgentInput as RunSlackAgentInput,
  type RunImAgentResult as RunSlackAgentResult,
} from '../im-agent/agent.js';
