import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');

describe('camera, atmosphere & ArtboardFrame memo hygiene (AC-7)', () => {
  it('removes dead --oc-inv-zoom writes and toggles data-camera-moving imperatively in useCamera', () => {
    const src = readFileSync(join(REPO_ROOT, 'src', 'client', 'hooks', 'useCamera.ts'), 'utf8');
    expect(src).not.toContain('--oc-inv-zoom');
    expect(src).toContain("setAttribute('data-camera-moving', 'true')");
    expect(src).toContain("removeAttribute('data-camera-moving')");
    expect(src).toContain('CAMERA_MOVING_IDLE_MS');
  });

  it('observes data-camera-moving and paused without repainting on pause in CanvasAtmosphere and cloud-mist', () => {
    const mistSrc = readFileSync(join(REPO_ROOT, 'src', 'client', 'lib', 'cloud-mist.ts'), 'utf8');
    expect(mistSrc).toContain('pause: () => void');
    expect(mistSrc).toContain('const pause = () => {');

    const atmoSrc = readFileSync(
      join(REPO_ROOT, 'src', 'client', 'components', 'CanvasAtmosphere.tsx'),
      'utf8',
    );
    expect(atmoSrc).toContain("'data-camera-moving'");
    expect(atmoSrc).toContain('topCtrl.pause()');
    expect(atmoSrc).toContain('bottomCtrl.pause()');
  });

  it('narrows ArtboardFrame srcdoc useMemo deps to content fields and removes --oc-inv-zoom from CanvasStage', () => {
    const frameSrc = readFileSync(
      join(REPO_ROOT, 'src', 'client', 'components', 'ArtboardFrame.tsx'),
      'utf8',
    );
    expect(frameSrc).toContain('artboard.id,');
    expect(frameSrc).toContain('artboard.html,');
    expect(frameSrc).toContain('artboard.tokensCss,');
    expect(frameSrc).toContain('artboard.tweakControls,');
    expect(frameSrc).toContain('precompiledTailwindCss,');

    const stageSrc = readFileSync(
      join(REPO_ROOT, 'src', 'client', 'components', 'CanvasStage.tsx'),
      'utf8',
    );
    expect(stageSrc).not.toContain("'--oc-inv-zoom'");
    expect(stageSrc).toContain('onEndRenameTitle={onEndRenameTitle}');
  });

  it('routes useCanvasDrag callbacks through callbacksRef so memoized beginDrag never freezes stale closures', () => {
    const dragSrc = readFileSync(
      join(REPO_ROOT, 'src', 'client', 'hooks', 'useCanvasDrag.ts'),
      'utf8',
    );
    expect(dragSrc).toContain('callbacksRef.current.createSection(');
    expect(dragSrc).toContain('callbacksRef.current.updateSection(');
    expect(dragSrc).toContain('callbacksRef.current.moveSectionWithChildren(');
    expect(dragSrc).toContain('callbacksRef.current.createPresetArtboard(');
  });
});
