import { useEffect, useState } from 'react';
import type { PublicRuntimeConfig } from '../../shared/types.js';
import * as api from '../lib/api.js';

export const DEFAULT_LOCAL_RUNTIME_CONFIG: PublicRuntimeConfig = {
  mode: 'local',
  assetBaseUrl: null,
  capabilities: {
    localFs: true,
    chromiumVision: true,
    liveLocalhostSnapshot: true,
    cloudCsp: false,
  },
  auth: {
    required: false,
    providers: [],
    guestEnabled: false,
    guestMode: 'standard',
  },
  plans: {
    proUpgradeUrl: null,
  },
  invites: {
    emailEnabled: false,
  },
  supportEmail: null,
  teams: {
    maxTeamsPerOwner: 5,
  },
};

export interface RuntimeConfigState {
  config: PublicRuntimeConfig;
  ready: boolean;
}

/**
 * Fetches public runtime capabilities and assetBaseUrl once on boot,
 * falling back safely to local defaults when unavailable.
 */
export function useRuntimeConfig(): RuntimeConfigState {
  const [config, setConfig] = useState<PublicRuntimeConfig>(DEFAULT_LOCAL_RUNTIME_CONFIG);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void api
      .getRuntimeConfig()
      .then((next) => {
        if (!cancelled) {
          setConfig(next);
        }
      })
      .catch(() => {
        // Keep safe local defaults when /api/runtime is unavailable in isolated component tests.
      })
      .finally(() => {
        if (!cancelled) {
          setReady(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return { config, ready };
}
