import type { EntityDefinition } from 'supersave';

export const nodeEntity: EntityDefinition = {
  name: 'nodes',
  // Schedules are optional embedded history, with no new filter fields or backfill.
  template: {},
  relations: [],
  filterSortFields: { node_id: 'string', name: 'string' },
};
