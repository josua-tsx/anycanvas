type Loose = Record<string, unknown>;

/** Gemini-based clients send items of untyped arrays as JSON strings instead of objects. */
export function parseJsonStringItem(item: unknown): unknown {
  if (typeof item !== 'string' || !item.trim().startsWith('{')) {
    return item;
  }
  try {
    return JSON.parse(item);
  } catch {
    return item;
  }
}

function asObject(item: unknown): Loose | null {
  const parsed = parseJsonStringItem(item);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? { ...(parsed as Loose) }
    : null;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function slug(value: string): string {
  return value
    .replace(/^--|^data-/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function humanize(value: string): string {
  const words = slug(value).replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Accepts `name`/`label` for the screen title. */
export function normalizeAgentScreen(item: unknown): unknown {
  const screen = asObject(item);
  if (!screen) return parseJsonStringItem(item);
  if (text(screen.title) === undefined) {
    screen.title = text(screen.name) ?? text(screen.label) ?? screen.title;
  }
  return screen;
}

function normalizeTarget(control: Loose): Loose | undefined {
  let target = parseJsonStringItem(control.target);
  if (typeof target === 'string') target = { name: target };
  if (target === undefined) {
    const cssVar = text(control.cssVar) ?? text(control.variable) ?? text(control.var);
    const attr = text(control.attribute) ?? text(control.attr) ?? text(control.dataAttr);
    if (cssVar) target = { type: 'css-var', name: cssVar };
    else if (attr) target = { type: 'data-attr', name: attr };
  }
  if (!target || typeof target !== 'object') return undefined;
  const result = { ...(target as Loose) };
  const name = text(result.name);
  if (!name) return result;
  if (result.type === undefined) {
    result.type = name.startsWith('--') ? 'css-var' : 'data-attr';
  }
  if (result.type === 'css-var') {
    result.name = name.startsWith('--') ? name : `--${name}`;
  } else if (result.type === 'data-attr') {
    const lower = name.toLowerCase();
    result.name = lower.startsWith('data-') ? lower : `data-${lower}`;
  }
  return result;
}

function inferKind(control: Loose): string | undefined {
  if (Array.isArray(control.options)) return 'select';
  if (control.onValue !== undefined || control.offValue !== undefined) return 'toggle';
  if (typeof control.min === 'number' && typeof control.max === 'number') return 'slider';
  const sample = String(control.value ?? control.defaultValue ?? '');
  if (/^(#|rgb|hsl|oklch|oklab|lab|lch|color\()/i.test(sample)) return 'color';
  return undefined;
}

/**
 * Fills in fields agents commonly omit or misname (id, label, kind, target
 * prefixes, value/defaultValue) so a near-miss control is stored instead of
 * rejected. Anything still invalid fails the store validator as before.
 */
export function normalizeAgentTweakControl(item: unknown): unknown {
  const control = asObject(item);
  if (!control) return parseJsonStringItem(item);

  const target = normalizeTarget(control);
  if (target) control.target = target;
  const targetName = text(target?.name);

  if (text(control.id) === undefined) {
    const base = text(control.label) ?? targetName ?? text(control.name);
    if (base) control.id = slug(base);
  }
  if (text(control.label) === undefined) {
    const base = text(control.name) ?? text(control.id) ?? targetName;
    if (base) control.label = text(control.name) ?? humanize(base);
  }
  if (control.kind === undefined) control.kind = inferKind(control);

  if (Array.isArray(control.options)) {
    control.options = control.options.map((opt) => {
      if (typeof opt === 'string') return { label: opt, value: opt };
      const o = asObject(opt);
      if (o && text(o.label) === undefined && typeof o.value === 'string') o.label = o.value;
      return o ?? opt;
    });
  }

  if (control.kind === 'slider') {
    if (typeof control.value === 'number') control.value = `${control.value}${control.unit ?? ''}`;
    if (typeof control.defaultValue === 'number') {
      control.defaultValue = `${control.defaultValue}${control.unit ?? ''}`;
    }
    if (
      control.step === undefined &&
      typeof control.min === 'number' &&
      typeof control.max === 'number'
    ) {
      control.step = (control.max - control.min) / 100;
    }
  }
  if (
    control.kind === 'toggle' &&
    control.value === undefined &&
    control.defaultValue === undefined
  ) {
    control.value = control.offValue;
  }
  if (control.value === undefined) control.value = control.defaultValue;
  if (control.defaultValue === undefined) control.defaultValue = control.value;
  return control;
}
