import { extractText, getDocumentProxy } from 'unpdf';
import { MAX_BINARY_ASSET_BYTES, MAX_BOARD_TEXT_BYTES } from '../shared/types.js';

export type PdfErrorCode = 'INVALID_PDF' | 'ENCRYPTED_PDF' | 'PAYLOAD_TOO_LARGE';

export class PdfError extends Error {
  readonly code: PdfErrorCode;
  readonly status: number;

  constructor(code: PdfErrorCode, message: string) {
    super(message);
    this.name = 'PdfError';
    this.code = code;
    this.status = code === 'PAYLOAD_TOO_LARGE' ? 413 : 422;
  }
}

function truncateUtf8ToMaxBytes(text: string, maxBytes: number): string {
  const buf = Buffer.from(text, 'utf8');
  if (buf.byteLength <= maxBytes) {
    return text;
  }
  // Slice byte buffer and decode cleanly without replacement chars at tail
  let end = maxBytes;
  while (end > 0 && (buf[end]! & 0xc0) === 0x80) {
    end -= 1;
  }
  return buf.subarray(0, end).toString('utf8');
}

/**
 * Extracts readable UTF-8 text (capped at 256 KB) from a PDF binary using pure-JS `unpdf`,
 * rejecting corrupt or password-protected PDFs.
 */
export async function extractPdfText(
  pdfBytes: Uint8Array,
): Promise<{ text: string; pageCount: number }> {
  if (!(pdfBytes instanceof Uint8Array) || pdfBytes.byteLength === 0) {
    throw new PdfError('INVALID_PDF', 'PDF payload is empty');
  }
  if (pdfBytes.byteLength > MAX_BINARY_ASSET_BYTES) {
    throw new PdfError(
      'PAYLOAD_TOO_LARGE',
      `PDF exceeds ${MAX_BINARY_ASSET_BYTES} bytes (got ${pdfBytes.byteLength} bytes)`,
    );
  }

  const header = Buffer.from(pdfBytes.subarray(0, Math.min(pdfBytes.byteLength, 32))).toString(
    'latin1',
  );
  if (!/^\s*%PDF-/.test(header)) {
    throw new PdfError('INVALID_PDF', 'File does not start with a valid %PDF- header');
  }

  // Reject encrypted PDFs up front if /Encrypt is present in the trailer/dictionary
  const latin1Sample = Buffer.from(pdfBytes).toString('latin1');
  if (/\/Encrypt\s+\d+\s+\d+\s+R\b|\/Encrypt\s*<</.test(latin1Sample)) {
    throw new PdfError('ENCRYPTED_PDF', 'Encrypted or password-protected PDFs are not supported');
  }

  let pdf: Awaited<ReturnType<typeof getDocumentProxy>> | null = null;
  try {
    pdf = await getDocumentProxy(new Uint8Array(pdfBytes));
    const { text, totalPages } = await extractText(pdf, { mergePages: true });
    const rawText = Array.isArray(text) ? text.join('\n\n') : String(text ?? '');
    const normalized = rawText.replaceAll('\u0000', '').trim();
    return {
      text: truncateUtf8ToMaxBytes(normalized, MAX_BOARD_TEXT_BYTES),
      pageCount: totalPages,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const name = err instanceof Error ? err.name : '';
    if (/password|encrypt/i.test(name) || /password|encrypt/i.test(msg)) {
      throw new PdfError('ENCRYPTED_PDF', 'Encrypted or password-protected PDFs are not supported');
    }
    throw new PdfError('INVALID_PDF', `Failed to parse PDF: ${msg}`);
  } finally {
    const disposable = pdf as {
      destroy?: () => Promise<void>;
      cleanup?: () => Promise<void>;
    } | null;
    await (disposable?.destroy?.() ?? disposable?.cleanup?.())?.catch(() => {});
  }
}
