import type { Repository } from 'supersave';
import { nodeSchema, tokenSchema, type NodeRecord, type TokenRecord } from './node-record.js';

export class NodeWriteError extends Error {
  constructor(
    readonly code: 'unavailable' | 'conflict' | 'outcome_unknown',
    message: string = code
  ) {
    super(message);
  }
}

export class NodeRepository {
  private pendingAuthentications = 0;
  private queue: Promise<void> = Promise.resolve();
  constructor(private readonly repository: Repository<NodeRecord>) {}

  run<T>(command: () => Promise<T>): Promise<T> {
    const result = this.queue.then(command);
    this.queue = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }

  async read(): Promise<NodeRecord[]> {
    const rows = await this.repository.getAll();
    return rows.map((row) => {
      const parsed = nodeSchema.safeParse(row);
      if (!parsed.success) throw new Error('Invalid stored node');
      return parsed.data;
    });
  }

  async save(node: NodeRecord): Promise<void> {
    await this.repository.update(nodeSchema.parse(node));
  }

  // Called within the authentication command queue, using its current node record.
  async rememberDisplayLimits(node: NodeRecord, instances: string[], maxJsonBytes: number): Promise<NodeRecord> {
    const limits = node.display_limits ?? [];
    const changed = instances.filter(
      (instance) => limits.find((limit) => limit.instance === instance)?.max_json_bytes !== maxJsonBytes
    );
    if (changed.length === 0) return node;
    const updated = {
      ...node,
      display_limits: [
        ...limits.filter((limit) => !changed.includes(limit.instance)),
        ...changed.map((instance) => ({ instance, max_json_bytes: maxJsonBytes })),
      ],
    };
    await this.save(updated);
    return updated;
  }

  async findByHash(
    hash: string
  ): Promise<{ status: 'unauthorized' } | { status: 'found'; node: NodeRecord; token: TokenRecord }> {
    try {
      const rows = await this.read();
      const matches = rows.flatMap((node) =>
        node.tokens.filter((token) => token.token_hash === hash).map((token) => ({ node, token }))
      );
      const match = matches[0];
      if (matches.length !== 1 || !match || match.token.revoked_at !== null) return { status: 'unauthorized' };
      return { status: 'found', ...match };
    } catch {
      return { status: 'unauthorized' };
    }
  }

  authenticate(
    hash: string,
    accept: (record: { node: NodeRecord; token: TokenRecord }) => void | Promise<void>
  ): Promise<void> {
    if (this.pendingAuthentications >= 16) return Promise.reject(new Error('Authentication busy'));
    this.pendingAuthentications++;
    return this.run(async () => {
      const record = await this.findByHash(hash);
      if (record.status !== 'found') throw new Error('Unauthorized');
      await accept(record);
    }).finally(() => {
      this.pendingAuthentications--;
    });
  }

  create(input: NodeRecord): Promise<void> {
    return this.run(async () => {
      const node = nodeSchema.parse(input);
      if (node.id || node.tokens.length !== 1 || node.tokens[0]?.revoked_at !== null) throw new Error('Invalid node');
      const rows = await this.read();
      const hashes = new Set(node.tokens.map((token) => token.token_hash));
      if (
        rows.some(
          (row) =>
            row.name === node.name ||
            row.node_id === node.node_id ||
            row.tokens.some((token) => hashes.has(token.token_hash))
        )
      )
        throw new NodeWriteError('conflict', 'Node conflict');
      try {
        await this.repository.create(node);
      } catch {
        throw new NodeWriteError('outcome_unknown');
      }
    });
  }

  revoke(nodeId: string, tokenId: string, timestamp: string): Promise<void> {
    return this.run(async () => {
      const rows = await this.read();
      const node = rows.find((row) => row.node_id === nodeId);
      const token = node?.tokens.find((entry) => entry.id === tokenId);
      if (!node || !token || token.revoked_at !== null) throw new NodeWriteError('unavailable', 'Token unavailable');
      token.revoked_at = timestamp;
      try {
        await this.save(node);
      } catch {
        const saved = await this.read().catch(() => undefined);
        const exact = saved?.find((row) => row.node_id === nodeId)?.tokens.find((entry) => entry.id === tokenId);
        if (!exact) throw new NodeWriteError('outcome_unknown');
        if (exact.revoked_at === null) throw new Error('Revocation did not commit');
      }
    });
  }

  issue(nodeId: string, input: TokenRecord): Promise<string> {
    return this.run(async () => {
      const token = tokenSchema.parse(input);
      const rows = await this.read();
      const node = rows.find((row) => row.node_id === nodeId);
      if (!node) throw new NodeWriteError('unavailable');
      if (
        token.revoked_at !== null ||
        node.tokens.some((entry) => entry.revoked_at === null) ||
        rows.some((row) => row.tokens.some((entry) => entry.token_hash === token.token_hash || entry.id === token.id))
      )
        throw new NodeWriteError('conflict', 'Token conflict');
      try {
        await this.save({ ...node, tokens: [...node.tokens, token] });
      } catch {
        throw new NodeWriteError('outcome_unknown');
      }
      return node.name;
    });
  }
}
