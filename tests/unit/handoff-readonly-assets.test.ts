import { describe, expect, it } from 'vitest';
import type { AssetStore } from '../../src/server/asset-store.js';
import { extractHandoffAssets } from '../../src/server/handoff-assets.js';
import type { HandoffArtboard } from '../../src/shared/types.js';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const DATA_URL = `data:image/png;base64,${Buffer.from(PNG).toString('base64')}`;

describe('viewer handoff asset extraction', () => {
  it('keeps data URIs and existing files in memory without writing or warning', async () => {
    const puts: string[] = [];
    const gets: string[] = [];
    const existingKey = 'abcdefabcdefabcdefabcdef.png';
    const assetStore: AssetStore = {
      async put() {
        puts.push('put');
        throw new Error('viewer handoff must not write assets');
      },
      async get(assetKey) {
        gets.push(assetKey);
        if (assetKey !== existingKey) {
          return null;
        }
        return { bytes: PNG, mimeType: 'image/png' };
      },
      async delete() {
        return false;
      },
      getUrl(assetKey) {
        return `/oc-assets/${assetKey}`;
      },
    };
    const artboard: HandoffArtboard = {
      id: 'art-1',
      title: 'Home',
      status: 'draft',
      html: `<img src="${DATA_URL}"><img src="/oc-assets/${existingKey}">`,
      tokensCss: null,
      tweakControls: [],
      source: {},
      versionNumber: 1,
      versionId: 'ver-1',
      width: 1280,
      height: 800,
      viewportPreset: 'desktop',
      role: 'target',
      referenceFor: [],
    };
    const warnings: string[] = [];
    const extracted = await extractHandoffAssets({
      boardTokensCss: '',
      artboards: [artboard],
      assetStore,
      warnings,
      readOnlyAssets: true,
    });

    expect(puts).toEqual([]);
    expect(warnings).toEqual([]);
    expect(gets).toEqual([existingKey]);
    expect(extracted.assetBytes.size).toBe(1);
  });
});
