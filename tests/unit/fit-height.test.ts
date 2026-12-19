import { describe, expect, it } from 'vitest';
import { buildIframeBridgeScript } from '../../src/client/lib/iframe-bridge.js';

interface MockStyle {
  overflowY?: string;
  display?: string;
  visibility?: string;
  position?: string;
  opacity?: string;
  pointerEvents?: string;
  backgroundColor?: string;
  backgroundImage?: string;
  borderTopWidth?: string;
  borderBottomWidth?: string;
  borderLeftWidth?: string;
  borderRightWidth?: string;
  paddingBottom?: string;
}

interface MockElement {
  nodeType: 1;
  tagName: string;
  children: MockElement[];
  childNodes: Array<MockElement | { nodeType: 3; nodeValue: string }>;
  attrs: Record<string, string>;
  style: MockStyle;
  rect: { width: number; height: number; bottom: number };
  getAttribute: (name: string) => string | null;
  hasAttribute: (name: string) => boolean;
  getBoundingClientRect: () => { width: number; height: number; bottom: number };
}

function el(
  tagName: string,
  opts: {
    bottom: number;
    height?: number;
    width?: number;
    text?: string;
    attrs?: Record<string, string>;
    style?: MockStyle;
    children?: MockElement[];
  },
): MockElement {
  const children = opts.children ?? [];
  const childNodes: MockElement['childNodes'] = [...children];
  if (opts.text) {
    childNodes.push({ nodeType: 3, nodeValue: opts.text });
  }
  const attrs = opts.attrs ?? {};
  return {
    nodeType: 1,
    tagName: tagName.toUpperCase(),
    children,
    childNodes,
    attrs,
    style: opts.style ?? {},
    rect: {
      width: opts.width ?? 390,
      height: opts.height ?? opts.bottom,
      bottom: opts.bottom,
    },
    getAttribute: (name) => attrs[name] ?? null,
    hasAttribute: (name) => name in attrs,
    getBoundingClientRect: function () {
      return this.rect;
    },
  };
}

function loadHeightReporter(options: {
  viewH: number;
  docStyle?: MockStyle;
  bodyStyle?: MockStyle;
  children: MockElement[];
}) {
  const script = buildIframeBridgeScript('art-1');
  const start = script.indexOf("var lastReportedSig = '';");
  const end = script.indexOf('function scheduleContentHeightReport');
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  const snippet = script.slice(start, end);

  const posted: Array<{ type: string; scrollHeight: number; viewportHeight: number }> = [];
  const state = { viewH: options.viewH, scrollY: 0 };
  const docEl = el('html', { bottom: options.viewH, style: options.docStyle ?? {} });
  const body = el('body', {
    bottom: options.viewH,
    style: options.bodyStyle ?? {},
    children: options.children,
  });

  const mockWindow = {
    get innerHeight() {
      return state.viewH;
    },
    get scrollY() {
      return state.scrollY;
    },
    pageYOffset: 0,
    getComputedStyle: (node: MockElement) => ({
      overflowY: 'visible',
      display: 'block',
      visibility: 'visible',
      position: 'static',
      opacity: '1',
      pointerEvents: 'auto',
      backgroundColor: 'rgba(0, 0, 0, 0)',
      backgroundImage: 'none',
      borderTopWidth: '0px',
      borderBottomWidth: '0px',
      borderLeftWidth: '0px',
      borderRightWidth: '0px',
      paddingBottom: '0px',
      ...node.style,
    }),
  };

  const mockDoc = { documentElement: docEl, body };
  const run = new Function(
    'window',
    'document',
    'artboardId',
    'post',
    `${snippet}\nreturn { measureContentHeight, reportContentHeight };`,
  ) as (
    win: typeof mockWindow,
    doc: typeof mockDoc,
    id: string,
    postFn: (msg: { type: string; scrollHeight: number; viewportHeight: number }) => void,
  ) => {
    measureContentHeight: (v: number) => number;
    reportContentHeight: () => void;
  };

  const api = run(mockWindow, mockDoc, 'art-1', (msg) => posted.push(msg));
  return { api, posted, state };
}

describe('Fit height measurement (iframe-bridge)', () => {
  it('detects tall in-flow decorated sections accurately', () => {
    const { api } = loadHeightReporter({
      viewH: 800,
      children: [
        el('main', {
          bottom: 1850,
          children: [
            el('section', {
              bottom: 1850,
              style: { backgroundColor: 'rgb(250, 249, 246)' },
              children: [el('h1', { bottom: 60, text: 'Tall Storefront' })],
            }),
          ],
        }),
      ],
    });
    expect(api.measureContentHeight(800)).toBe(1850);
  });

  it('ignores content-box 100% + padding wrapper overhang to prevent infinite growth', () => {
    const { api } = loadHeightReporter({
      viewH: 844,
      bodyStyle: { paddingBottom: '32px' },
      children: [
        el('div', {
          bottom: 884, // 844px + 40px padding
          style: { backgroundColor: 'rgb(11, 13, 18)', paddingBottom: '40px' },
          children: [el('h1', { bottom: 260, text: '102.5 kg' })],
        }),
      ],
    });
    expect(api.measureContentHeight(844)).toBe(260);
  });

  it('ignores decorative aria-hidden and pointer-events:none absolute glows', () => {
    const { api } = loadHeightReporter({
      viewH: 844,
      children: [
        el('div', {
          bottom: 844,
          children: [
            el('div', {
              bottom: 1300,
              attrs: { 'aria-hidden': 'true' },
              style: {
                position: 'absolute',
                backgroundImage: 'radial-gradient(#0ea5e9, transparent)',
              },
            }),
            el('div', {
              bottom: 1150,
              style: {
                position: 'absolute',
                pointerEvents: 'none',
                backgroundColor: 'rgba(14,165,233,0.1)',
              },
            }),
            el('h1', { bottom: 180, text: 'Clean screen' }),
          ],
        }),
      ],
    });
    expect(api.measureContentHeight(844)).toBe(180);
  });

  it('clamps internal overflow-y:auto scrollers and ignores overflow:hidden locked app shells', () => {
    const scroller = loadHeightReporter({
      viewH: 844,
      children: [
        el('div', {
          bottom: 844,
          children: [
            el('div', {
              bottom: 780,
              style: { overflowY: 'auto' },
              children: [el('div', { bottom: 1600, text: 'Long list' })],
            }),
            el('nav', { bottom: 844, text: 'Tab bar' }),
          ],
        }),
      ],
    });
    expect(scroller.api.measureContentHeight(844)).toBe(844);

    const lockedShell = loadHeightReporter({
      viewH: 844,
      bodyStyle: { overflowY: 'hidden' },
      children: [el('div', { bottom: 1200, text: 'Cue for rep 4' })],
    });
    expect(lockedShell.api.measureContentHeight(844)).toBe(844);
  });

  it('re-reports when viewportHeight changes even if scrollHeight stays identical', () => {
    const { api, posted, state } = loadHeightReporter({
      viewH: 844,
      children: [
        el('main', {
          bottom: 1004,
          children: [el('p', { bottom: 1004, text: 'Hold at 102.5 kg' })],
        }),
      ],
    });
    api.reportContentHeight();
    expect(posted).toEqual([
      { type: 'oc:content-height', artboardId: 'art-1', scrollHeight: 1004, viewportHeight: 844 },
    ]);

    // Same height & viewport -> deduplicated
    api.reportContentHeight();
    expect(posted).toHaveLength(1);

    // After Fit height expands iframe to 1004 -> MUST re-report new viewportHeight so pill hides
    state.viewH = 1004;
    api.reportContentHeight();
    expect(posted).toHaveLength(2);
    expect(posted[1]).toEqual({
      type: 'oc:content-height',
      artboardId: 'art-1',
      scrollHeight: 1004,
      viewportHeight: 1004,
    });
  });
});
