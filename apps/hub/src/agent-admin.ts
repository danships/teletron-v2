import { closeSync, openSync, writeFileSync } from 'node:fs';
import { nodeNameSchema } from '@teletron/protocol';
import { z } from 'zod';
import type { AgentRecord } from './agents/agent-record.js';
import { StaleAgentCredentialError, type AgentCredentialExpectation } from './agents/agent-repository.js';
import { createDatabase } from './db/database.js';

type Command =
  | { action: 'list' }
  | { action: 'issue'; name: string }
  | { action: 'revoke'; name: string; tokenId?: string }
  | { action: 'rotate'; name: string; expected?: AgentCredentialExpectation };

const actionArguments = z.union([
  z.tuple([z.enum(['issue', 'revoke', 'rotate'])]),
  z.tuple([z.literal('revoke'), z.uuid()]),
  z.tuple([z.literal('rotate'), z.uuid(), z.enum(['active', 'revoked'])]),
]);

function parseCommand(arguments_: string[]): Command | undefined {
  const [action, name, ...expectation] = arguments_;
  if (action === 'list' && arguments_.length === 1) return { action };
  const agentName = nodeNameSchema.safeParse(name);
  const parsed = actionArguments.safeParse([action, ...expectation]);
  if (!agentName.success || !parsed.success) return undefined;
  const [operation, tokenId, lifecycle] = parsed.data;
  if (operation === 'revoke' && tokenId) return { action: operation, name: agentName.data, tokenId };
  if (operation === 'rotate' && tokenId && lifecycle) {
    return { action: operation, name: agentName.data, expected: { tokenId, lifecycle } };
  }
  return { action: operation, name: agentName.data };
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
      audit(command.action, 'ok', await database.agents.revoke(command.name, command.tokenId));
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
  console.error(
    'Usage: agent-admin list | issue NAME | rotate NAME [TOKEN_ID active|revoked] | revoke NAME [TOKEN_ID]'
  );
  process.exitCode = 1;
}
