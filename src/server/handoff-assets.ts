import { createHash } from 'node:crypto';
import {
  type HandoffArtboard,
  type HandoffAsset,
  type HandoffAssetSourceKind,
  StoreError,
} from '../shared/types.js';
import type { AssetStore, SupportedBinaryExt } from './asset-store.js';
import { decodeImageDataUrl } from './assets.js';
import {
  assertWorkspaceAssetBatchQuota,
  putWorkspaceAsset,
  type WorkspaceAssetQuotaContext,
} from './workspace-quota.js';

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
  quota?: WorkspaceAssetQuotaContext;
  readOnlyAssets?: boolean;
}): Promise<ExtractHandoffAssetsResult> {
  const { assetStore, warnings, quota } = input;
  const readOnlyAssets = input.readOnlyAssets === true;
  const bySha = new Map<string, { asset: HandoffAsset; refs: Set<string> }>();
  const assetBytes = new Map<string, Uint8Array>();

  if (assetStore && quota && !readOnlyAssets) {
    const texts: string[] = [input.boardTokensCss];
    for (const artboard of input.artboards) {
      texts.push(artboard.html);
      if (artboard.tokensCss !== null) {
        texts.push(artboard.tokensCss);
      }
    }
    const pendingItems: Array<{ bytes: Uint8Array; ext: SupportedBinaryExt }> = [];
    const seenUris = new Set<string>();
    for (const t of texts) {
      for (const uri of t.match(DATA_IMAGE_URI_RE) ?? []) {
        if (seenUris.has(uri)) {
          continue;
        }
        seenUris.add(uri);
        try {
          const decoded = decodeImageDataUrl(uri);
          pendingItems.push({ bytes: decoded.bytes, ext: decoded.ext });
        } catch {
          // Malformed URIs are handled with warnings in processText below.
        }
      }
    }
    assertWorkspaceAssetBatchQuota(quota, pendingItems);
  }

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
        } else if (assetStore && !readOnlyAssets) {
          const stored = await putWorkspaceAsset(
            assetStore,
            decoded.bytes,
            decoded.mime,
            decoded.ext,
            quota,
          );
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
        if (err instanceof StoreError && err.code === 'QUOTA_EXCEEDED') {
          throw err;
        }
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
      if (readOnlyAssets && assetBytes.has(assetKey)) {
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
