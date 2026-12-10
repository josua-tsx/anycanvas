import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import type { StoreChangeEvent } from '../../shared/types.js';

export interface SqliteStoreContext {
  readonly db: DatabaseSyncType;
  withTransaction<T>(fn: () => T): T;
  emit(
    type: StoreChangeEvent['type'],
    boardId: string,
    entityId: string,
    timestamp?: string,
    extra?: Pick<StoreChangeEvent, 'layout' | 'workspaceId'>,
  ): void;
  nowIso(): string;
}
