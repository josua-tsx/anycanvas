import {
  defaultTreeAdapter,
  parse,
  parseFragment,
  type DefaultTreeAdapterTypes,
} from 'parse5';
import type { InlineTextPatch } from '../shared/types.js';

type Element = DefaultTreeAdapterTypes.Element;
type ChildNode = DefaultTreeAdapterTypes.ChildNode;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;
type TextNode = DefaultTreeAdapterTypes.TextNode;

export type InlineTextPatchErrorCode = 'INVALID_PATCH' | 'DYNAMIC_NODE' | 'TEXT_MISMATCH';

const ERROR_STATUS: Record<InlineTextPatchErrorCode, number> = {
  INVALID_PATCH: 400,
  DYNAMIC_NODE: 422,
  TEXT_MISMATCH: 422,
};

export class InlineTextPatchError extends Error {
  readonly code: InlineTextPatchErrorCode;
  readonly status: number;

  constructor(code: InlineTextPatchErrorCode, message: string) {
    super(message);
    this.name = 'InlineTextPatchError';
    this.code = code;
    this.status = ERROR_STATUS[code];
  }
}

const FULL_DOC_RE = /^\s*(?:<!doctype\b|<html[\s>])/i;

function isElement(node: ChildNode): node is Element {
  return defaultTreeAdapter.isElementNode(node);
}

function isTextNode(node: ChildNode): node is TextNode {
  return defaultTreeAdapter.isTextNode(node);
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function escapeHtmlText(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function getElementText(node: ParentNode): string {
  let out = '';
  for (const child of node.childNodes) {
    if (isTextNode(child)) {
      out += child.value;
    } else if (isElement(child)) {
      out += getElementText(child);
    }
  }
  return out;
}

function findBodyOrRoot(html: string): {
  root: ParentNode;
  parentMap: Map<Element, Element | null>;
} {
  if (FULL_DOC_RE.test(html)) {
    const doc = parse(html, { sourceCodeLocationInfo: true });
    let body: Element | undefined;
    for (const child of doc.childNodes) {
      if (isElement(child) && child.tagName.toLowerCase() === 'html') {
        for (const htmlChild of child.childNodes) {
          if (isElement(htmlChild) && htmlChild.tagName.toLowerCase() === 'body') {
            body = htmlChild;
            break;
          }
        }
      }
    }
    const root: ParentNode = body ?? doc;
    return { root, parentMap: buildParentMap(root) };
  }

  const fragment = parseFragment(html, { sourceCodeLocationInfo: true });
  return { root: fragment, parentMap: buildParentMap(fragment) };
}

function buildParentMap(root: ParentNode): Map<Element, Element | null> {
  const map = new Map<Element, Element | null>();
  function visit(node: ParentNode, parentEl: Element | null) {
    for (const child of node.childNodes) {
      if (isElement(child)) {
        map.set(child, parentEl);
        visit(child, child);
      }
    }
  }
  visit(root, null);
  return map;
}

function findByNodePath(root: ParentNode, nodePath: number[]): Element | null {
  let current: ParentNode = root;
  let resolved: Element | null = null;

  for (const index of nodePath) {
    if (!Number.isInteger(index) || index < 0) {
      return null;
    }
    const elementChildren = current.childNodes.filter(isElement);
    const next = elementChildren[index];
    if (!next) {
      return null;
    }
    resolved = next;
    current = next;
  }

  return resolved;
}

interface CompoundSelector {
  tag?: string;
  id?: string;
  classes: string[];
  attrs: Array<{ name: string; value?: string }>;
}

interface SelectorPart {
  combinator: ' ' | '>' | null;
  compound: CompoundSelector;
}

function parseCompoundSelector(raw: string): CompoundSelector {
  const compound: CompoundSelector = { classes: [], attrs: [] };
  let rest = raw.trim();

  // Extract attribute selectors
  rest = rest.replace(/\[([^\]]+)\]/g, (_full, inner: string) => {
    const eqIdx = inner.indexOf('=');
    if (eqIdx === -1) {
      compound.attrs.push({ name: inner.trim().toLowerCase() });
    } else {
      const name = inner.slice(0, eqIdx).trim().toLowerCase();
      let val = inner.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      compound.attrs.push({ name, value: val });
    }
    return '';
  });

  // Extract #id and .class tokens
  const tagMatch = /^[a-zA-Z0-9_-]+/.exec(rest);
  if (tagMatch) {
    compound.tag = tagMatch[0].toLowerCase();
    rest = rest.slice(tagMatch[0].length);
  }

  const tokenRe = /([#.])([a-zA-Z0-9_-]+)/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(rest)) !== null) {
    if (m[1] === '#') {
      compound.id = m[2];
    } else if (m[1] === '.') {
      compound.classes.push(m[2]!);
    }
  }

  return compound;
}

function parseComplexSelector(selector: string): SelectorPart[] {
  const normalized = selector.trim().replace(/\s*>\s*/g, ' > ').replace(/\s+/g, ' ');
  const tokens = normalized.split(' ').filter((t) => t.length > 0);
  const parts: SelectorPart[] = [];
  let pendingCombinator: ' ' | '>' | null = null;

  for (const token of tokens) {
    if (token === '>') {
      pendingCombinator = '>';
      continue;
    }
    parts.push({
      combinator: parts.length === 0 ? null : (pendingCombinator ?? ' '),
      compound: parseCompoundSelector(token),
    });
    pendingCombinator = null;
  }
  return parts;
}

function matchesCompound(el: Element, compound: CompoundSelector): boolean {
  if (compound.tag && compound.tag !== '*' && el.tagName.toLowerCase() !== compound.tag) {
    return false;
  }
  if (compound.id !== undefined) {
    const idAttr = el.attrs.find((a) => a.name.toLowerCase() === 'id')?.value;
    if (idAttr !== compound.id) {
      return false;
    }
  }
  if (compound.classes.length > 0) {
    const classAttr = el.attrs.find((a) => a.name.toLowerCase() === 'class')?.value ?? '';
    const classes = new Set(classAttr.split(/\s+/).filter(Boolean));
    for (const cls of compound.classes) {
      if (!classes.has(cls)) {
        return false;
      }
    }
  }
  for (const attr of compound.attrs) {
    const found = el.attrs.find((a) => a.name.toLowerCase() === attr.name);
    if (!found) {
      return false;
    }
    if (attr.value !== undefined && found.value !== attr.value) {
      return false;
    }
  }
  return true;
}

function matchesComplexSelector(
  el: Element,
  parts: SelectorPart[],
  parentMap: Map<Element, Element | null>,
): boolean {
  if (parts.length === 0) {
    return false;
  }
  let idx = parts.length - 1;
  if (!matchesCompound(el, parts[idx]!.compound)) {
    return false;
  }

  let current: Element = el;
  while (idx > 0) {
    const combinator = parts[idx]!.combinator;
    const prevPart = parts[idx - 1]!;
    if (combinator === '>') {
      const parent = parentMap.get(current) ?? null;
      if (!parent || !matchesCompound(parent, prevPart.compound)) {
        return false;
      }
      current = parent;
    } else {
      let ancestor = parentMap.get(current) ?? null;
      while (ancestor && !matchesCompound(ancestor, prevPart.compound)) {
        ancestor = parentMap.get(ancestor) ?? null;
      }
      if (!ancestor) {
        return false;
      }
      current = ancestor;
    }
    idx -= 1;
  }

  return true;
}

function querySelectorAllSimple(
  root: ParentNode,
  selector: string,
  parentMap: Map<Element, Element | null>,
): Element[] {
  const candidates: Element[] = [];
  const groups = selector
    .split(',')
    .map((s) => parseComplexSelector(s))
    .filter((parts) => parts.length > 0);

  if (groups.length === 0) {
    return candidates;
  }

  function visit(node: ParentNode) {
    for (const child of node.childNodes) {
      if (isElement(child)) {
        if (groups.some((parts) => matchesComplexSelector(child, parts, parentMap))) {
          candidates.push(child);
        }
        visit(child);
      }
    }
  }
  visit(root);
  return candidates;
}

function patchStaticElementText(html: string, target: Element, newText: string): string {
  const hasChildElements = target.childNodes.some(isElement);
  const directTextNodes = target.childNodes.filter(isTextNode);

  if (!hasChildElements && directTextNodes.length > 0) {
    const firstLoc = directTextNodes[0]?.sourceCodeLocation;
    const lastLoc = directTextNodes[directTextNodes.length - 1]?.sourceCodeLocation;
    if (firstLoc && lastLoc) {
      return (
        html.slice(0, firstLoc.startOffset) +
        escapeHtmlText(newText) +
        html.slice(lastLoc.endOffset)
      );
    }
  }

  // Empty static element (e.g., <p></p> populated dynamically by JS)
  if (directTextNodes.length === 0 && !hasChildElements) {
    throw new InlineTextPatchError(
      'DYNAMIC_NODE',
      'Target element has no static text in source HTML and appears to be populated dynamically by JS.',
    );
  }

  throw new InlineTextPatchError(
    'DYNAMIC_NODE',
    'Target element contains nested markup or dynamically generated content that cannot be mapped safely to a static text node.',
  );
}

/**
 * Applies a targeted `{ selector, nodePath, oldText, newText }` patch to stored `Artboard.html`
 * using `parse5` source offsets without serializing live iframe DOM (FR-10).
 */
export function applyInlineTextPatch(html: string, patch: InlineTextPatch): string {
  if (typeof patch.oldText !== 'string' || typeof patch.newText !== 'string') {
    throw new InlineTextPatchError(
      'INVALID_PATCH',
      'Inline text patch requires oldText and newText strings',
    );
  }
  const hasNodePath = Array.isArray(patch.nodePath) && patch.nodePath.length > 0;
  const hasSelector = typeof patch.selector === 'string' && patch.selector.trim().length > 0;
  if (!hasNodePath && !hasSelector) {
    throw new InlineTextPatchError(
      'INVALID_PATCH',
      'Inline text patch requires nodePath or selector',
    );
  }

  const expectedOld = normalizeWhitespace(patch.oldText);
  const { root, parentMap } = findBodyOrRoot(html);

  // 1. Prefer nodePath when it resolves to an element whose static text matches oldText.
  if (hasNodePath) {
    const byPath = findByNodePath(root, patch.nodePath!);
    if (byPath) {
      const actualText = normalizeWhitespace(getElementText(byPath));
      if (actualText === expectedOld) {
        return patchStaticElementText(html, byPath, patch.newText);
      }
      if (!hasSelector) {
        if (actualText.length === 0) {
          throw new InlineTextPatchError(
            'DYNAMIC_NODE',
            'Target node has no static text in source HTML; it appears dynamically generated by JS.',
          );
        }
        throw new InlineTextPatchError(
          'TEXT_MISMATCH',
          `Source HTML text "${actualText}" does not match expected "${expectedOld}".`,
        );
      }
    }
  }

  // 2. Fall back to CSS selector matching in static source HTML.
  if (hasSelector) {
    const matches = querySelectorAllSimple(root, patch.selector!, parentMap);
    if (matches.length === 0) {
      throw new InlineTextPatchError(
        'DYNAMIC_NODE',
        `Selector "${patch.selector}" was not found in static source HTML; node was likely generated dynamically by JS.`,
      );
    }

    const exactMatch = matches.find(
      (el) => normalizeWhitespace(getElementText(el)) === expectedOld,
    );
    if (exactMatch) {
      return patchStaticElementText(html, exactMatch, patch.newText);
    }

    const allEmpty = matches.every((el) => normalizeWhitespace(getElementText(el)).length === 0);
    if (allEmpty) {
      throw new InlineTextPatchError(
        'DYNAMIC_NODE',
        `Selector "${patch.selector}" has no static text in source HTML; content appears dynamically generated by JS.`,
      );
    }

    throw new InlineTextPatchError(
      'TEXT_MISMATCH',
      `Static element matching "${patch.selector}" does not match expected text "${expectedOld}".`,
    );
  }

  throw new InlineTextPatchError(
    'DYNAMIC_NODE',
    'Target node could not be mapped to static source HTML.',
  );
}
