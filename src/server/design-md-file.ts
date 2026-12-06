import { constants, promises as fsPromises } from 'node:fs';
import { MAX_DESIGN_MD_BYTES } from '../shared/types.js';

export type DesignMdFileErrorCode =
  | 'INVALID_PATH'
  | 'FILE_NOT_FOUND'
  | 'NOT_REGULAR_FILE'
  | 'FILE_UNREADABLE'
  | 'FILE_TOO_LARGE'
  | 'INVALID_UTF8';

const ERROR_STATUS: Record<DesignMdFileErrorCode, number> = {
  INVALID_PATH: 400,
  FILE_NOT_FOUND: 422,
  NOT_REGULAR_FILE: 422,
  FILE_UNREADABLE: 422,
  FILE_TOO_LARGE: 413,
  INVALID_UTF8: 422,
};

export class DesignMdFileError extends Error {
  readonly code: DesignMdFileErrorCode;
  readonly status: number;

  constructor(code: DesignMdFileErrorCode, message: string) {
    super(message);
    this.name = 'DesignMdFileError';
    this.code = code;
    this.status = ERROR_STATUS[code];
  }
}

function mapOpenError(err: unknown, filePath: string): DesignMdFileError {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  if (code === 'ENOENT' || code === 'ENOTDIR') {
    return new DesignMdFileError('FILE_NOT_FOUND', `DESIGN.md file not found: ${filePath}`);
  }
  if (code === 'EISDIR') {
    return new DesignMdFileError('NOT_REGULAR_FILE', `DESIGN.md path is a directory: ${filePath}`);
  }
  if (code === 'EACCES' || code === 'EPERM') {
    return new DesignMdFileError('FILE_UNREADABLE', `DESIGN.md file is not readable: ${filePath}`);
  }
  const detail = err instanceof Error ? err.message : String(err);
  return new DesignMdFileError(
    'FILE_UNREADABLE',
    `Failed to read DESIGN.md (${filePath}): ${detail}`,
  );
}

/**
 * Reads a linked local UTF-8 text file enforcing regular-file, <= 256 KB, and strict UTF-8 checks (FR-3, AC-2).
 */
export async function readValidatedUtf8TextFile(
  filePath: string,
  label = 'DESIGN.md',
): Promise<string> {
  if (typeof filePath !== 'string' || filePath.trim().length === 0) {
    throw new DesignMdFileError('INVALID_PATH', `${label} path must be a non-empty string`);
  }
  const trimmedPath = filePath.trim();

  let fh: fsPromises.FileHandle;
  try {
    fh = await fsPromises.open(trimmedPath, constants.O_RDONLY | constants.O_NONBLOCK);
  } catch (err) {
    throw mapOpenError(err, trimmedPath);
  }

  try {
    const stats = await fh.stat();
    if (!stats.isFile()) {
      throw new DesignMdFileError(
        'NOT_REGULAR_FILE',
        `${label} path must point to a regular file: ${trimmedPath}`,
      );
    }

    if (stats.size > MAX_DESIGN_MD_BYTES) {
      throw new DesignMdFileError(
        'FILE_TOO_LARGE',
        `${label} exceeds ${MAX_DESIGN_MD_BYTES} bytes (got ${stats.size} bytes)`,
      );
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const chunkSize = 64 * 1024;

    while (true) {
      const buf = Buffer.allocUnsafe(chunkSize);
      const { bytesRead } = await fh.read(buf, 0, chunkSize, null);
      if (bytesRead === 0) {
        break;
      }
      totalBytes += bytesRead;
      if (totalBytes > MAX_DESIGN_MD_BYTES) {
        throw new DesignMdFileError(
          'FILE_TOO_LARGE',
          `${label} exceeds ${MAX_DESIGN_MD_BYTES} bytes`,
        );
      }
      chunks.push(buf.subarray(0, bytesRead));
    }

    const combined = Buffer.concat(chunks, totalBytes);
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(combined);
    } catch {
      throw new DesignMdFileError(
        'INVALID_UTF8',
        `${label} file is not valid UTF-8: ${trimmedPath}`,
      );
    }
  } catch (err) {
    if (err instanceof DesignMdFileError) {
      throw err;
    }
    throw mapOpenError(err, trimmedPath);
  } finally {
    await fh.close();
  }
}

export async function readValidatedDesignMdFile(filePath: string): Promise<string> {
  return readValidatedUtf8TextFile(filePath, 'DESIGN.md');
}
