import type { EntityDefinition } from 'supersave';

export const agentEntity: EntityDefinition = {
  name: 'agents',
  template: {},
  relations: [],
  filterSortFields: { name: 'string', token_hash: 'string' },
};
