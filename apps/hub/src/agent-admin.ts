import { closeSync, openSync, writeFileSync } from 'node:fs';
import { nodeNameSchema } from '@teletron/protocol';
import { z } from 'zod';
import type { AgentRecord } from './agents/agent-record.js';
import { StaleAgentCredentialError, type AgentCredentialExpectation } from './agents/agent-repository.js';
import { createDatabase } from './db/database.js';

type Command =
  | { action: 'list' }
  | { action: 'issue' | 'revoke'; name: string }
  | { action: 'rotate'; name: string; expected?: AgentCredentialExpectation };

const expectationArguments = z.tuple([z.uuid(), z.enum(['active', 'revoked'])]);

function parseCommand(arguments_: string[]): Command | undefined {
  const [action, name, ...expectation] = arguments_;
  if (action === 'list' && arguments_.length === 1) return { action };
  const agentName = nodeNameSchema.safeParse(name);
  if (!agentName.success) return undefined;
  if ((action === 'issue' || action === 'revoke') && expectation.length === 0) {
    return { action, name: agentName.data };
  }
  if (action !== 'rotate') return undefined;
  if (expectation.length === 0) return { action, name: agentName.data };
  const parsed = expectationArguments.safeParse(expectation);
  if (!parsed.success) return undefined;
  const [tokenId, lifecycle] = parsed.data;
  return { action, name: agentName.data, expected: { tokenId, lifecycle } };
}

function audit(
  action: Command['action'],
  outcome: 'ok' | 'failed',
  agent?: Pick<AgentRecord, 'agent_id' | 'token_id'>
) {
  console.error(JSON.stringify({ operation: action, outcome, agent_id: agent?.agent_id, token_id: agent?.token_id }));
}

function openTerminal(command: Command) {
  if (command.action === 'list' || command.action === 'revoke') return undefined;
  if (process.stdin.isTTY && process.stdout.isTTY) {
    try {
      return openSync('/dev/tty', 'w');
    } catch {
      // A redirected or detached invocation cannot issue a credential.
    }
  }
  throw new Error('A private interactive terminal is required');
}

async function run(command: Command, tty: number | undefined) {
  const database = await createDatabase(process.env['DATABASE_URL']);
  try {
    if (command.action === 'list') {
      console.log(JSON.stringify(await database.agents.list()));
      audit(command.action, 'ok');
    } else if (command.action === 'revoke') {
      audit(command.action, 'ok', await database.agents.revoke(command.name));
    } else {
      if (tty === undefined) throw new Error('A private interactive terminal is required');
      const { agent, token } =
        command.action === 'rotate'
          ? await database.agents.rotate(command.name, command.expected)
          : await database.agents.issue(command.name);
      writeFileSync(tty, `${token}\n`);
      audit(command.action, 'ok', agent);
    }
  } finally {
    await database.close();
  }
}

async function main(command: Command) {
  let tty: number | undefined;
  try {
    tty = openTerminal(command);
    await run(command, tty);
  } catch (error) {
    if (error instanceof StaleAgentCredentialError) console.error(error.message);
    audit(command.action, 'failed');
    process.exitCode = 1;
  } finally {
    if (tty !== undefined) closeSync(tty);
  }
}

const command = parseCommand(process.argv.slice(2));
if (command) await main(command);
else {
  console.error('Usage: agent-admin list | issue NAME | rotate NAME [TOKEN_ID active|revoked] | revoke NAME');
  process.exitCode = 1;
}
