import { useEffect, useState } from "react";
import { readOpenBook } from "@/lib/tape-open-candles";

const KEY = "tl-tape-px";
const EVENT = "tl-tape-px";

let last = 0;
let timer = 0;
let listeners = 0;
let flight = false;

function cached(): number {
  try {
    const n = Number(sessionStorage.getItem(KEY));
    if (n > 0) last = n;
  } catch {
    /* ignore */
  }
  return last;
}

function publish(n: number) {
  if (!(n > 0) || n === last) return;
  last = n;
  try {
    sessionStorage.setItem(KEY, String(n));
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: n }));
}

function pull() {
  if (flight || document.hidden) return;
  flight = true;
  readOpenBook()
    .then((book) => publish(book.price))
    .catch(() => undefined)
    .finally(() => {
      flight = false;
    });
}

function watch() {
  listeners += 1;
  if (listeners === 1) {
    pull();
    timer = window.setInterval(pull, 4000);
  }
  return () => {
    listeners -= 1;
    if (listeners <= 0) {
      if (timer) window.clearInterval(timer);
      timer = 0;
      listeners = 0;
    }
  };
}

/** TAPE/USDT0 pool mid. Same number the spot ticker stores. */
export function useLiveTapePx(): number | null {
  const [px, setPx] = useState<number | null>(null);
  useEffect(() => {
    const have = cached();
    if (have > 0) setPx(have);
    const on = (event: Event) => {
      const n = (event as CustomEvent<number>).detail;
      if (typeof n === "number" && n > 0) setPx(n);
    };
    window.addEventListener(EVENT, on);
    const stop = watch();
    return () => {
      window.removeEventListener(EVENT, on);
      stop();
    };
  }, []);
  return px;
}
