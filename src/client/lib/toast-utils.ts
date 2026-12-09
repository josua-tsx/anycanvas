export function truncateToastSegment(text: string, maxChars = 20): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) {
    return trimmed;
  }
  if (maxChars <= 1) {
    return trimmed.slice(0, maxChars);
  }
  return `${trimmed.slice(0, maxChars - 1).trimEnd()}…`;
}

export function formatFlowToastText(fromTitle: string, toTitle: string): string {
  return `Connected ${truncateToastSegment(fromTitle, 20)} → ${truncateToastSegment(toTitle, 20)}`;
}
