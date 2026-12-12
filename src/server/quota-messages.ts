/**
 * Quota-exceeded message text, shared by the board, artboard, PAT, and asset ceilings.
 *
 * A workspace can sit *above* a ceiling without any data being removed: plan limits are
 * enforced only when something new is created, so an owner's Pro -> Free downgrade leaves a
 * team's existing boards, artboards, assets, and active PATs fully usable. Reporting
 * "limit reached (3 boards max)" to a workspace holding 10 boards reads like data loss, so
 * the already-over-ceiling case gets its own wording.
 */
export function quotaLimitMessage(input: {
  /** e.g. `'Workspace board'` — the subject of the sentence. */
  subject: string;
  /** Plural unit, e.g. `'boards'`. */
  unit: string;
  /** How many already exist. */
  current: number;
  /** The ceiling for the active plan. */
  limit: number;
  /** How to get back under the ceiling. Defaults to `remove some <unit>`. */
  remedy?: string;
}): string {
  if (input.current > input.limit) {
    const remedy = input.remedy ?? `remove some ${input.unit}`;
    return (
      `${input.subject} limit is ${input.limit} ${input.unit} on this plan, ` +
      `and this workspace already has ${input.current}. Existing content stays editable; ` +
      `${remedy} or raise the plan limit to add more.`
    );
  }
  return `${input.subject} limit reached (${input.limit} ${input.unit} max).`;
}
