import type { ArtboardAuditReport, BoardReference } from '../../shared/types.js';
import type { AssetStore } from '../asset-store.js';
import {
  decodeImage,
  encodeJpeg,
  extractPalette,
  paletteDrift,
  sideBySide,
} from '../image-pixels.js';
import { loadReferenceVisualBinary } from './helpers.js';

const COMPARE_BOX = { width: 480, height: 640 };

type CompareContent = Array<
  { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
>;

/**
 * One image with the reference (left) beside the artboard (right), plus reference colors the
 * artboard is missing. Undecodable formats fall back to returning both images separately.
 */
export async function compareWithReference(
  assetStore: AssetStore,
  reference: BoardReference,
  artboardId: string,
  audit: ArtboardAuditReport,
  artboardBytes: Uint8Array,
  artboardMime: string,
): Promise<{ content: CompareContent }> {
  const refBinary = await loadReferenceVisualBinary(assetStore, reference);
  const refImg = refBinary ? decodeImage(refBinary.bytes, refBinary.mimeType) : null;
  const artImg = decodeImage(artboardBytes, artboardMime);

  if (!refImg || !artImg) {
    const content: CompareContent = [
      {
        type: 'text',
        text: JSON.stringify({
          artboardId,
          audit,
          compare: {
            referenceId: reference.id,
            note: 'Images returned separately: reference first, then artboard.',
          },
        }),
      },
    ];
    if (refBinary) {
      content.push({
        type: 'image',
        data: Buffer.from(refBinary.bytes).toString('base64'),
        mimeType: refBinary.mimeType,
      });
    }
    content.push({
      type: 'image',
      data: Buffer.from(artboardBytes).toString('base64'),
      mimeType: artboardMime,
    });
    return { content };
  }

  const refPalette = extractPalette(refImg);
  const artPalette = extractPalette(artImg);
  const combined = sideBySide([refImg, artImg], COMPARE_BOX);
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify({
          artboardId,
          audit,
          compare: {
            referenceId: reference.id,
            layout: 'reference left, artboard right',
            missingReferenceColors: paletteDrift(refPalette, artPalette),
            referenceBands: refPalette.bands,
            artboardBands: artPalette.bands,
          },
        }),
      },
      {
        type: 'image',
        data: Buffer.from(encodeJpeg(combined, 82)).toString('base64'),
        mimeType: 'image/jpeg',
      },
    ],
  };
}
