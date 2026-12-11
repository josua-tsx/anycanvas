import type { PurgeExpiredGuestWorkspacesResult, SqliteAuthStore } from './auth-store.js';

export const DEFAULT_GUEST_SWEEP_INTERVAL_MS = 15 * 60 * 1000;

export interface GuestSweeperHandle {
  runSweep: () => PurgeExpiredGuestWorkspacesResult;
  stop: () => void;
}

export interface StartGuestSweeperOptions {
  authStore: SqliteAuthStore;
  onSessionRevoked?: (sessionId: string) => void;
  intervalMs?: number;
}

/**
 * Starts a periodic background sweeper that purges expired guest workspaces
 * and closes any lingering WebSocket connections for their revoked sessions.
 */
export function startGuestSweeper(options: StartGuestSweeperOptions): GuestSweeperHandle {
  const intervalMs = options.intervalMs ?? DEFAULT_GUEST_SWEEP_INTERVAL_MS;

  const runSweep = (): PurgeExpiredGuestWorkspacesResult => {
    const result = options.authStore.purgeExpiredGuestWorkspaces();
    if (options.onSessionRevoked) {
      for (const sessionId of result.revokedSessionIds) {
        options.onSessionRevoked(sessionId);
      }
    }
    return result;
  };

  const timer = setInterval(() => {
    runSweep();
  }, intervalMs);
  timer.unref?.();

  return {
    runSweep,
    stop: () => {
      clearInterval(timer);
    },
  };
}
