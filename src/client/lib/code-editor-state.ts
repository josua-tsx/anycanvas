import { MAX_ARTBOARD_HTML_BYTES } from '../../shared/types.js';

export interface CodeBufferState {
  baseVersionId: string;
  draftHtml: string;
  latestExternalHtml: string;
  latestExternalVersionId: string;
  bytes: number;
  oversized: boolean;
  saving: boolean;
  conflict: boolean;
  saveError: string | null;
}

const textEncoder = new TextEncoder();

export function utf8ByteLength(text: string): number {
  return textEncoder.encode(text).byteLength;
}

export function isCodeBufferDirty(state: CodeBufferState): boolean {
  return state.draftHtml !== state.latestExternalHtml;
}

export function createCodeBufferState(html: string, versionId: string): CodeBufferState {
  const bytes = utf8ByteLength(html);
  return {
    baseVersionId: versionId,
    draftHtml: html,
    latestExternalHtml: html,
    latestExternalVersionId: versionId,
    bytes,
    oversized: bytes > MAX_ARTBOARD_HTML_BYTES,
    saving: false,
    conflict: false,
    saveError: null,
  };
}

export function editCodeDraft(state: CodeBufferState, nextHtml: string): CodeBufferState {
  const bytes = utf8ByteLength(nextHtml);
  return {
    ...state,
    draftHtml: nextHtml,
    bytes,
    oversized: bytes > MAX_ARTBOARD_HTML_BYTES,
    saveError: null,
  };
}

export function beginCodeSave(state: CodeBufferState): CodeBufferState {
  return {
    ...state,
    saving: true,
    saveError: null,
  };
}

export function completeCodeSave(
  state: CodeBufferState,
  savedHtml: string,
  newVersionId: string,
  submittedHtml?: string,
): CodeBufferState {
  if (submittedHtml !== undefined && state.draftHtml !== submittedHtml) {
    // User kept typing while save was in flight: advance baseVersionId without clobbering newer draftHtml.
    return {
      ...state,
      baseVersionId: newVersionId,
      latestExternalHtml: savedHtml,
      latestExternalVersionId: newVersionId,
      saving: false,
      conflict: false,
      saveError: null,
    };
  }
  const bytes = utf8ByteLength(savedHtml);
  return {
    ...state,
    baseVersionId: newVersionId,
    draftHtml: savedHtml,
    latestExternalHtml: savedHtml,
    latestExternalVersionId: newVersionId,
    bytes,
    oversized: bytes > MAX_ARTBOARD_HTML_BYTES,
    saving: false,
    conflict: false,
    saveError: null,
  };
}

export function failCodeSave(state: CodeBufferState, message: string): CodeBufferState {
  return {
    ...state,
    saving: false,
    saveError: message,
  };
}

export function receiveExternalArtboardUpdate(
  state: CodeBufferState,
  externalHtml: string,
  externalVersionId: string,
): CodeBufferState {
  const dirty = isCodeBufferDirty(state);

  // Clean buffer auto-syncs immediately.
  if (!dirty) {
    if (
      externalHtml === state.latestExternalHtml &&
      externalVersionId === state.latestExternalVersionId
    ) {
      return state;
    }
    return createCodeBufferState(externalHtml, externalVersionId);
  }

  // Always track latest external snapshot, but guard dirty buffer against self-saves
  // and non-HTML artboard:changed events (where versionId === baseVersionId).
  const isNewExternalHtmlVersion =
    !state.saving && externalVersionId !== state.baseVersionId && externalHtml !== state.draftHtml;

  return {
    ...state,
    latestExternalHtml: externalHtml,
    latestExternalVersionId: externalVersionId,
    conflict: state.conflict || isNewExternalHtmlVersion,
  };
}

export function resolveConflictReloadExternal(state: CodeBufferState): CodeBufferState {
  return createCodeBufferState(state.latestExternalHtml, state.latestExternalVersionId);
}

export function resolveConflictKeepMine(state: CodeBufferState): CodeBufferState {
  return {
    ...state,
    baseVersionId: state.latestExternalVersionId,
    conflict: false,
  };
}

export function discardCodeDraft(state: CodeBufferState): CodeBufferState {
  return createCodeBufferState(state.latestExternalHtml, state.latestExternalVersionId);
}
