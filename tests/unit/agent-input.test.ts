import { describe, expect, it } from 'vitest';
import { AgentActivityTracker } from '../../src/server/agent-activity.js';
import {
  normalizeAgentScreen,
  normalizeAgentTweakControl,
} from '../../src/server/mcp/agent-input.js';
import { validateTweakControls } from '../../src/server/store/store-validators.js';

describe('agent input normalization', () => {
  it('turns near-miss tweak controls from real agent runs into valid ones', () => {
    const controls = validateTweakControls(
      [
        // No id; data-attr target without the data- prefix (Antigravity).
        {
          label: 'Lighting',
          kind: 'select',
          target: { type: 'data-attr', name: 'lighting' },
          options: ['warm', 'cool'],
          value: 'warm',
        },
        // JSON string, target as a bare css var name, kind inferred from the color.
        JSON.stringify({ label: 'Accent color', target: '--accent', defaultValue: '#c2381c' }),
        // Numeric slider values with no step or label.
        {
          id: 'radius',
          kind: 'slider',
          target: { type: 'css-var', name: 'radius' },
          min: 0,
          max: 24,
          unit: 'px',
          value: 12,
        },
        { name: 'Dense', target: { name: 'data-density' }, onValue: 'compact', offValue: 'cozy' },
      ].map(normalizeAgentTweakControl),
    );

    expect(controls.map((c) => [c.id, c.label, c.kind, c.target.name])).toEqual([
      ['lighting', 'Lighting', 'select', 'data-lighting'],
      ['accent-color', 'Accent color', 'color', '--accent'],
      ['radius', 'Radius', 'slider', '--radius'],
      ['density', 'Dense', 'toggle', 'data-density'],
    ]);
    expect(controls[0]).toMatchObject({ defaultValue: 'warm' });
    expect(controls[2]).toMatchObject({ value: '12px', defaultValue: '12px', step: 0.24 });
    expect(controls[3]).toMatchObject({ value: 'cozy', defaultValue: 'cozy' });
  });

  it('reads the screen title from name or label', () => {
    expect(normalizeAgentScreen({ name: 'Home', html: '<main/>' })).toMatchObject({
      title: 'Home',
    });
    expect(normalizeAgentScreen(JSON.stringify({ label: 'Cart' }))).toMatchObject({
      title: 'Cart',
    });
    expect(normalizeAgentScreen('plain text')).toBe('plain text');
  });

  it('records isError results as errors even when uploadUrl is present, and non-error handoffs as ok (AC-8)', async () => {
    const tracker = new AgentActivityTracker();
    try {
      await tracker.track({ toolName: 'board_references' }, async () => ({
        isError: true,
        content: [
          { type: 'text', text: JSON.stringify({ code: 'CORRUPT_IMAGE', uploadUrl: 'http://u' }) },
        ],
      }));
      const errSnapshot = tracker.getSnapshot();
      expect(errSnapshot.lastError).toContain('CORRUPT_IMAGE');
      expect(errSnapshot.recentEvents[0]).toMatchObject({
        status: 'error',
        summary: 'board_references error',
      });

      await tracker.track({ toolName: 'board_references' }, async () => ({
        content: [{ type: 'text', text: JSON.stringify({ uploadUrl: 'http://u' }) }],
      }));
      const okSnapshot = tracker.getSnapshot();
      expect(okSnapshot.lastError).toBeNull();
      expect(okSnapshot.recentEvents[0]).toMatchObject({
        status: 'ok',
        summary: 'Completed board_references',
      });
    } finally {
      tracker.dispose();
    }
  });
});
