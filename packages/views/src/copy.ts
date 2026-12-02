// Copying says "Copied" only when it happened. Pages served over plain http have no clipboard: the older
// way is tried, and failing that the text is selected, ready for ⌘C.
import { useEffect, useRef, useState } from "react";

function select(el: HTMLElement | null | undefined) {
  if (!el) return;
  if (el instanceof HTMLInputElement) {
    el.focus();
    el.select();
    return;
  }
  getSelection()?.selectAllChildren(el);
}

/** For pages without a clipboard: the browser copies what's selected, which then goes back as it was. */
function copyOldWay(text: string): boolean {
  const t = document.createElement("textarea");
  t.value = text;
  t.className = "sr-only";
  const back = document.activeElement as HTMLElement | null;
  document.body.append(t);
  t.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    /* not allowed */
  }
  t.remove();
  back?.focus?.();
  return ok;
}

/** True when it's on the clipboard; else `el`'s text is selected. */
export async function copyText(text: string, el?: HTMLElement | null): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    if (copyOldWay(text)) return true;
    select(el);
    return false;
  }
}

/** For a Copy button: whether it just copied, and copying. */
export function useCopy(): [boolean, (text: string, el?: HTMLElement | null) => void] {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return [
    copied,
    (text, el) =>
      void copyText(text, el).then((ok) => {
        setCopied(ok);
        clearTimeout(timer.current);
        if (ok) timer.current = setTimeout(() => setCopied(false), 1400);
      }),
  ];
}
