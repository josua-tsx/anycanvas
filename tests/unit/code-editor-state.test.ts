import { describe, expect, it } from 'vitest';
import {
  beginCodeSave,
  completeCodeSave,
  createCodeBufferState,
  discardCodeDraft,
  editCodeDraft,
  failCodeSave,
  isCodeBufferDirty,
  receiveExternalArtboardUpdate,
  resolveConflictKeepMine,
  resolveConflictReloadExternal,
  utf8ByteLength,
} from '../../src/client/lib/code-editor-state.js';
import { MAX_ARTBOARD_HTML_BYTES } from '../../src/shared/types.js';

describe('Code tab buffer & /ws conflict state machine (AC-7, AC-8)', () => {
  it('tracks clean, dirty-preview, and >512KB oversized states', () => {
    let state = createCodeBufferState('<div>v1</div>', 'v1');
    expect(isCodeBufferDirty(state)).toBe(false);
    expect(state.oversized).toBe(false);
    expect(state.bytes).toBe(utf8ByteLength('<div>v1</div>'));

    state = editCodeDraft(state, '<div>v1 edited</div>');
    expect(isCodeBufferDirty(state)).toBe(true);
    expect(state.oversized).toBe(false);

    const huge = 'a'.repeat(MAX_ARTBOARD_HTML_BYTES + 1);
    state = editCodeDraft(state, huge);
    expect(state.oversized).toBe(true);
    expect(state.bytes).toBe(MAX_ARTBOARD_HTML_BYTES + 1);

    state = editCodeDraft(state, '<div>trimmed</div>');
    expect(state.oversized).toBe(false);
    expect(isCodeBufferDirty(state)).toBe(true);
  });

  it('guards in-flight self-saves and non-HTML updates from false ExternalConflict, while catching real external HTML conflicts', () => {
    let state = createCodeBufferState('<div>v1</div>', 'v1');

    // Clean buffer auto-syncs immediately on external HTML update
    state = receiveExternalArtboardUpdate(state, '<div>v2</div>', 'v2');
    expect(state.draftHtml).toBe('<div>v2</div>');
    expect(state.baseVersionId).toBe('v2');
    expect(state.conflict).toBe(false);
    expect(isCodeBufferDirty(state)).toBe(false);

    // Dirty buffer ignores non-HTML updates (currentVersionId === baseVersionId)
    state = editCodeDraft(state, '<div>local edit</div>');
    state = receiveExternalArtboardUpdate(state, '<div>v2</div>', 'v2');
    expect(state.conflict).toBe(false);
    expect(state.draftHtml).toBe('<div>local edit</div>');

    // Self-save in-flight: WS artboard:changed arrives before PATCH 200 resolves
    state = beginCodeSave(state);
    expect(state.saving).toBe(true);
    state = receiveExternalArtboardUpdate(state, '<div>local edit</div>', 'v3');
    expect(state.conflict).toBe(false);

    // PATCH 200 completes and advances baseVersionId
    state = completeCodeSave(state, '<div>local edit</div>', 'v3');
    expect(state.saving).toBe(false);
    expect(state.baseVersionId).toBe('v3');
    expect(isCodeBufferDirty(state)).toBe(false);

    // External HTML update while dirty enters ExternalConflict
    state = editCodeDraft(state, '<div>my draft</div>');
    state = receiveExternalArtboardUpdate(state, '<div>agent v4</div>', 'v4');
    expect(state.conflict).toBe(true);
    expect(state.latestExternalHtml).toBe('<div>agent v4</div>');
    expect(state.latestExternalVersionId).toBe('v4');
    expect(state.draftHtml).toBe('<div>my draft</div>');

    // Keep Mine advances baseVersionId to v4 and clears conflict so subsequent non-HTML v4 events stay clean
    state = resolveConflictKeepMine(state);
    expect(state.conflict).toBe(false);
    expect(state.baseVersionId).toBe('v4');
    expect(state.draftHtml).toBe('<div>my draft</div>');
    state = receiveExternalArtboardUpdate(state, '<div>agent v4</div>', 'v4');
    expect(state.conflict).toBe(false);

    // Another external HTML update triggers conflict again; Reload External syncs cleanly
    state = receiveExternalArtboardUpdate(state, '<div>agent v5</div>', 'v5');
    expect(state.conflict).toBe(true);
    state = resolveConflictReloadExternal(state);
    expect(state.conflict).toBe(false);
    expect(state.draftHtml).toBe('<div>agent v5</div>');
    expect(state.baseVersionId).toBe('v5');
    expect(isCodeBufferDirty(state)).toBe(false);
  });

  it('handles save errors and discardCodeDraft cleanly', () => {
    let state = createCodeBufferState('<div>v1</div>', 'v1');
    state = editCodeDraft(state, '<div>draft</div>');
    state = beginCodeSave(state);
    state = failCodeSave(state, 'Network failed');
    expect(state.saving).toBe(false);
    expect(state.saveError).toBe('Network failed');
    expect(isCodeBufferDirty(state)).toBe(true);

    state = receiveExternalArtboardUpdate(state, '<div>v2</div>', 'v2');
    expect(state.conflict).toBe(true);

    state = discardCodeDraft(state);
    expect(state.draftHtml).toBe('<div>v2</div>');
    expect(state.baseVersionId).toBe('v2');
    expect(state.conflict).toBe(false);
    expect(state.saveError).toBeNull();
    expect(isCodeBufferDirty(state)).toBe(false);
  });

  it('preserves concurrent keystrokes typed while a save is in flight', () => {
    let state = createCodeBufferState('<div>v1</div>', 'v1');
    state = editCodeDraft(state, '<div>v2</div>');
    const submittedHtml = state.draftHtml;
    state = beginCodeSave(state);

    // User keeps typing before PATCH 200 resolves
    state = editCodeDraft(state, '<div>v2 + extra</div>');
    state = completeCodeSave(state, '<div>v2</div>', 'v2', submittedHtml);

    expect(state.saving).toBe(false);
    expect(state.baseVersionId).toBe('v2');
    expect(state.latestExternalHtml).toBe('<div>v2</div>');
    expect(state.draftHtml).toBe('<div>v2 + extra</div>');
    expect(isCodeBufferDirty(state)).toBe(true);
  });
});
