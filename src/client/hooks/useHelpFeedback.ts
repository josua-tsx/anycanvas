import { useCallback, useState } from 'react';
import type { SupportFeedbackCategory } from '../../shared/types.js';
import { ApiError, submitSupportFeedback } from '../lib/api.js';

export const MAX_FEEDBACK_MESSAGE_LENGTH = 4000;
export const MAX_FEEDBACK_SCREENSHOT_BYTES = 5 * 1024 * 1024;
export const ALLOWED_SCREENSHOT_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

export interface FeedbackScreenshotDraft {
  name: string;
  sizeBytes: number;
  mimeType: string;
  dataUrl: string;
}

export interface FeedbackSubmittedSummary {
  id: string;
  category: SupportFeedbackCategory;
  createdAt: string;
}

export interface UseHelpFeedbackOptions {
  activeBoardId: string | null;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read the selected image.'));
      }
    };
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.readAsDataURL(file);
  });
}

export function formatFeedbackFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function useHelpFeedback({ activeBoardId }: UseHelpFeedbackOptions) {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<SupportFeedbackCategory>('bug');
  const [message, setMessage] = useState('');
  const [screenshot, setScreenshot] = useState<FeedbackScreenshotDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState<FeedbackSubmittedSummary | null>(null);

  const openModal = useCallback((initialCategory?: SupportFeedbackCategory) => {
    setError(null);
    setSubmitted(null);
    if (initialCategory) {
      setCategory(initialCategory);
    }
    setOpen(true);
  }, []);

  const closeModal = useCallback(() => {
    setOpen(false);
    setError(null);
    if (submitted) {
      setMessage('');
      setScreenshot(null);
      setCategory('bug');
      setSubmitted(null);
    }
  }, [submitted]);

  const handleMessageChange = useCallback((next: string) => {
    setMessage(next);
    setError(null);
  }, []);

  const handleSelectScreenshot = useCallback(async (file: File | null) => {
    if (!file) {
      return;
    }
    setError(null);
    if (!ALLOWED_SCREENSHOT_TYPES.has(file.type)) {
      setError('Screenshot must be a PNG, JPEG, or WebP image.');
      return;
    }
    if (file.size > MAX_FEEDBACK_SCREENSHOT_BYTES) {
      setError('Screenshot must be 5 MB or smaller.');
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setScreenshot({
        name: file.name,
        sizeBytes: file.size,
        mimeType: file.type,
        dataUrl,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read the selected image.');
    }
  }, []);

  const handleRemoveScreenshot = useCallback(() => {
    setScreenshot(null);
    setError(null);
  }, []);

  const handleSubmit = useCallback(async () => {
    if (submitting) {
      return;
    }
    const trimmed = message.trim();
    if (trimmed.length === 0) {
      setError('Please enter a message describing your bug, feature idea, or question.');
      return;
    }
    if (trimmed.length > MAX_FEEDBACK_MESSAGE_LENGTH) {
      setError(`Message must be ${MAX_FEEDBACK_MESSAGE_LENGTH} characters or fewer.`);
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const pageUrl = typeof window !== 'undefined' ? window.location.href : null;
      const result = await submitSupportFeedback({
        category,
        message: trimmed,
        boardId: activeBoardId,
        pageUrl,
        screenshotDataUrl: screenshot?.dataUrl ?? null,
      });
      setSubmitted({
        id: result.report.id,
        category: result.report.category,
        createdAt: result.report.createdAt,
      });
      setCategory('bug');
      setMessage('');
      setScreenshot(null);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 429) {
          setError('Too many feedback submissions. Please wait a few minutes before retrying.');
        } else {
          setError(err.message);
        }
      } else {
        setError('Could not send feedback right now. Please try again or email support.');
      }
    } finally {
      setSubmitting(false);
    }
  }, [activeBoardId, category, message, screenshot, submitting]);

  return {
    open,
    category,
    setCategory,
    message,
    setMessage: handleMessageChange,
    screenshot,
    error,
    submitting,
    submitted,
    openModal,
    closeModal,
    handleSelectScreenshot,
    handleRemoveScreenshot,
    handleSubmit,
  };
}
