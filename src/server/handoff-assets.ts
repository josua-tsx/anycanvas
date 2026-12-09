import { createHash } from 'node:crypto';
import type { HandoffArtboard, HandoffAsset, HandoffAssetSourceKind } from '../shared/types.js';
import type { AssetStore } from './asset-store.js';
import { decodeImageDataUrl } from './assets.js';

const DATA_IMAGE_URI_RE = /data:image\/[a-z0-9.+-]+(?:;[^"'()\s,>]*)?,[^"'()\s<>]*/gi;
const OC_ASSET_REF_RE =
  /\/oc-assets\/([a-f0-9]{16,64}\.(?:png|jpe?g|webp|gif|svg|woff2|ttf|otf|pdf))/gi;

export interface ExtractHandoffAssetsResult {
  tokensCss: string;
  artboards: HandoffArtboard[];
  assets: HandoffAsset[];
  assetBytes: Map<string, Uint8Array>;
}

/**
 * Extracts and materializes embedded `data:image/*` URIs and resolves `/oc-assets/*`
 * references across board `tokensCss` and scoped artboards, deduplicating by `sha256`.
 */
export async function extractHandoffAssets(input: {
  boardTokensCss: string;
  artboards: HandoffArtboard[];
  assetStore?: AssetStore;
  warnings: string[];
}): Promise<ExtractHandoffAssetsResult> {
  const { assetStore, warnings } = input;
  const bySha = new Map<string, { asset: HandoffAsset; refs: Set<string> }>();
  const assetBytes = new Map<string, Uint8Array>();

  const recordAsset = (params: {
    filename: string;
    mimeType: string;
    sourceKind: HandoffAssetSourceKind;
    url: string;
    filePath?: string;
    bytes: Uint8Array;
    sha256: string;
    refId: string;
  }) => {
    const existing = bySha.get(params.sha256);
    if (existing) {
      existing.refs.add(params.refId);
      return existing.asset;
    }
    const refs = new Set([params.refId]);
    const asset: HandoffAsset = {
      filename: params.filename,
      mimeType: params.mimeType,
      sourceKind: params.sourceKind,
      url: params.url,
      ...(params.filePath !== undefined ? { filePath: params.filePath } : {}),
      bytes: params.bytes.byteLength,
      sha256: params.sha256,
      referencedBy: [params.refId],
    };
    bySha.set(params.sha256, { asset, refs });
    assetBytes.set(params.filename, params.bytes);
    return asset;
  };

  const processText = async (text: string, refId: string): Promise<string> => {
    let nextText = text;
    const dataUris = Array.from(new Set(text.match(DATA_IMAGE_URI_RE) ?? []));
    for (const uri of dataUris) {
      try {
        const decoded = decodeImageDataUrl(uri);
        const sha256 = createHash('sha256').update(decoded.bytes).digest('hex');
        const existing = bySha.get(sha256);
        let url: string;
        if (existing) {
          existing.refs.add(refId);
          url = existing.asset.url;
        } else if (assetStore) {
          const stored = await assetStore.put(decoded.bytes, decoded.mime, decoded.ext);
          const filePath = assetStore.getFilePath?.(stored.assetKey);
          const asset = recordAsset({
            filename: stored.assetKey,
            mimeType: stored.mimeType,
            sourceKind: 'data-uri',
            url: stored.url,
            filePath,
            bytes: decoded.bytes,
            sha256,
            refId,
          });
          url = asset.url;
        } else {
          const filename = `${sha256.slice(0, 24)}.${decoded.ext}`;
          const asset = recordAsset({
            filename,
            mimeType: decoded.mime,
            sourceKind: 'data-uri',
            url: `/oc-assets/${filename}`,
            bytes: decoded.bytes,
            sha256,
            refId,
          });
          url = asset.url;
        }
        nextText = nextText.split(uri).join(url);
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        warnings.push(`Skipped malformed data:image URI in ${refId}: ${reason}`);
      }
    }

    const assetMatches = Array.from(nextText.matchAll(OC_ASSET_REF_RE));
    const seenKeys = new Set<string>();
    for (const m of assetMatches) {
      const assetKey = m[1];
      if (!assetKey || seenKeys.has(assetKey)) {
        continue;
      }
      seenKeys.add(assetKey);
      if (!assetStore) {
        continue;
      }
      const loaded = await assetStore.get(assetKey);
      if (!loaded) {
        warnings.push(`Referenced asset missing on disk: /oc-assets/${assetKey} (${refId})`);
        continue;
      }
      const sha256 = createHash('sha256').update(loaded.bytes).digest('hex');
      recordAsset({
        filename: assetKey,
        mimeType: loaded.mimeType,
        sourceKind: 'upload',
        url: assetStore.getUrl(assetKey),
        filePath: assetStore.getFilePath?.(assetKey),
        bytes: loaded.bytes,
        sha256,
        refId,
      });
    }

    return nextText;
  };

  const tokensCss = await processText(input.boardTokensCss, 'tokensCss');
  const artboards: HandoffArtboard[] = [];
  for (const artboard of input.artboards) {
    const refId = `artboard:${artboard.id}`;
    const html = await processText(artboard.html, refId);
    const artTokens =
      artboard.tokensCss !== null ? await processText(artboard.tokensCss, refId) : null;
    artboards.push({
      ...artboard,
      html,
      tokensCss: artTokens,
    });
  }

  const assets: HandoffAsset[] = Array.from(bySha.values()).map(({ asset, refs }) => ({
    ...asset,
    referencedBy: Array.from(refs),
  }));

  return { tokensCss, artboards, assets, assetBytes };
}
