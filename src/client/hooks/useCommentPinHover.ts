import { useCallback, useEffect, useRef, useState } from 'react';
import type { Comment } from '../../shared/types.js';

/**
 * Coordinates comment-pin hover preview and click-to-persist state.
 * Hovering a pin opens its popover after zero delay and uses a short
 * close grace window so moving from the pin into the popover is seamless;
 * clicking pins/persists the comment open until explicitly dismissed.
 */
export function useCommentPinHover(closeDelayMs = 160) {
  const [pinnedCommentId, setPinnedCommentId] = useState<string | null>(null);
  const [hoveredCommentId, setHoveredCommentId] = useState<string | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const cancelCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  useEffect(() => cancelCloseTimer, [cancelCloseTimer]);

  const handlePinHoverStart = useCallback(
    (comment: Comment) => {
      cancelCloseTimer();
      setHoveredCommentId(comment.id);
    },
    [cancelCloseTimer],
  );

  const handlePinHoverEnd = useCallback(() => {
    cancelCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setHoveredCommentId(null);
    }, closeDelayMs);
  }, [cancelCloseTimer, closeDelayMs]);

  const handlePopoverHoverStart = useCallback(() => {
    cancelCloseTimer();
  }, [cancelCloseTimer]);

  const clearPinHover = useCallback(() => {
    cancelCloseTimer();
    setHoveredCommentId(null);
  }, [cancelCloseTimer]);

  const clearAllPins = useCallback(() => {
    cancelCloseTimer();
    setPinnedCommentId(null);
    setHoveredCommentId(null);
  }, [cancelCloseTimer]);

  return {
    pinnedCommentId,
    setPinnedCommentId,
    hoveredCommentId,
    effectiveCommentId: pinnedCommentId ?? hoveredCommentId,
    handlePinHoverStart,
    handlePinHoverEnd,
    handlePopoverHoverStart,
    clearPinHover,
    clearAllPins,
  };
}
