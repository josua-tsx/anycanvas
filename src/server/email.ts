export interface SendWorkspaceInviteEmailInput {
  apiKey: string;
  from: string;
  to: string;
  workspaceName: string;
  inviteUrl: string;
  endpointUrl: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface SendWorkspaceInviteEmailResult {
  sent: boolean;
  reason?: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * Sends one workspace invite through Resend's transactional email API.
 * Failures resolve to `{ sent: false }` so the invite link stays usable.
 */
export async function sendWorkspaceInviteEmail(
  input: SendWorkspaceInviteEmailInput,
): Promise<SendWorkspaceInviteEmailResult> {
  const subject = `Join ${input.workspaceName} on Open Canvas`;
  const text = `You're invited to ${input.workspaceName} on Open Canvas.\n\nOpen this link to join:\n${input.inviteUrl}\n`;
  const html = `<p>You're invited to ${escapeHtml(input.workspaceName)} on Open Canvas.</p><p><a href="${escapeHtml(input.inviteUrl)}">Join workspace</a></p>`;
  const fetchImpl = input.fetchImpl ?? fetch;

  try {
    const response = await fetchImpl(input.endpointUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: input.from,
        to: input.to,
        subject,
        html,
        text,
      }),
      signal: AbortSignal.timeout(input.timeoutMs ?? 10_000),
    });
    if (response.ok) {
      return { sent: true };
    }
    if (response.status === 429) {
      return { sent: false, reason: 'rate_limited' };
    }
    return { sent: false, reason: `http_${response.status}` };
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name === 'TimeoutError' || name === 'AbortError') {
      return { sent: false, reason: 'timeout' };
    }
    console.error('[invite-email] Resend request failed');
    return { sent: false, reason: 'network' };
  }
}
