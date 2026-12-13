export type RecoveryReason = 'invalid' | 'expired' | 'revoked';

export interface RecoveryCopy {
  title: string;
  explanation: string;
  draftHeading: string;
  draftInstruction: string;
  draftMessage: string;
  showWorkspaceMark: boolean;
}

/**
 * Build user-facing copy and pre-filled message drafts for R07/R08/R09 recovery screens.
 */
export function buildRecoveryCopy(
  reason: RecoveryReason,
  workspaceName?: string | null,
): RecoveryCopy {
  const teamLabel = workspaceName?.trim() || 'this team workspace';

  if (reason === 'invalid') {
    return {
      title: 'This link is invalid',
      explanation:
        'Open the full link from your invitation. If it still doesn’t work, ask the sender for a new link.',
      draftHeading: 'Ask for a new invitation',
      draftInstruction: 'Copy this message and send it to the person who invited you.',
      draftMessage: 'Could you resend the full invitation link? The one I received isn’t working.',
      showWorkspaceMark: false,
    };
  }

  if (reason === 'expired') {
    return {
      title: 'This invitation expired',
      explanation: `Ask the person who invited you to send a new invitation to ${teamLabel}.`,
      draftHeading: 'Ask for a new invitation',
      draftInstruction: 'Copy this message and send it to the person who invited you.',
      draftMessage: `My invitation to ${teamLabel} has expired. Could you send me a new one?`,
      showWorkspaceMark: true,
    };
  }

  return {
    title: 'Your access was removed',
    explanation: `You no longer have access to ${teamLabel}. Ask a workspace owner to invite you again.`,
    draftHeading: 'Ask for a new invitation',
    draftInstruction: 'Copy this message and send it to a workspace owner.',
    draftMessage: `Could you check my access to ${teamLabel} and invite me again?`,
    showWorkspaceMark: true,
  };
}
