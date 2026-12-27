import { useCallback, useEffect, useRef, useState } from "react";

/**
 * How long the confirm button of an approval stays disabled after the
 * request appears, changes, or the window regains focus.
 */
export const APPROVAL_ARMING_DELAY_MS = 1000;

/**
 * Keeps the confirm button of an approval disabled for a moment after the
 * request appears or changes and after the window regains focus, so a click
 * that was aimed at whatever was on screen before cannot confirm a request
 * the user has not seen. CIPH-QRLWEXT-16.
 *
 * `isArmed` drives the button's disabled state. `isArmedNow` reads the same
 * state without waiting for a render, for the click handler itself.
 */
export const useApprovalArming = (requestId?: string) => {
  const [isArmed, setIsArmed] = useState(false);
  const isArmedRef = useRef(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const setArmed = (armed: boolean) => {
      isArmedRef.current = armed;
      setIsArmed(armed);
    };
    const disarm = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      setArmed(false);
    };
    // The wait only runs, and only ends, in a document the user can see and
    // that has the focus: a request that appears or changes behind another
    // window stays disarmed until the focus or the page comes back.
    const isDocumentActive = () =>
      document.visibilityState === "visible" && document.hasFocus();
    const rearm = () => {
      disarm();
      if (!isDocumentActive()) return;
      timer = setTimeout(() => {
        timer = undefined;
        if (isDocumentActive()) setArmed(true);
      }, APPROVAL_ARMING_DELAY_MS);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        rearm();
      } else {
        disarm();
      }
    };

    rearm();
    window.addEventListener("focus", rearm);
    window.addEventListener("blur", disarm);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      disarm();
      window.removeEventListener("focus", rearm);
      window.removeEventListener("blur", disarm);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [requestId]);

  const isArmedNow = useCallback(() => isArmedRef.current, []);

  return { isArmed, isArmedNow };
};
