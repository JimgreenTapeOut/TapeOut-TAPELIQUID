import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useExchange, type Locale } from "@/lib/exchange-store";
import type { NumStyle } from "@/lib/format";

const NUMS: { id: NumStyle; label: string }[] = [
  { id: "us", label: "1,234.56" },
  { id: "eu", label: "1.234,56" },
  { id: "plain", label: "1234,56" },
  { id: "space", label: "1 234,56" },
];

const LANGS: { id: Locale; mark: string; label: string }[] = [
  { id: "zh", mark: "中文", label: "简体中文" },
  { id: "en", mark: "EN", label: "English" },
  { id: "fr", mark: "FR", label: "Français" },
  { id: "ko", mark: "한국", label: "한국어" },
  { id: "es", mark: "ES", label: "Español" },
];

const WORD = {
  num: {
    zh: "数字格式",
    en: "Number format",
    fr: "Format des nombres",
    ko: "숫자 형식",
    es: "Formato numérico",
  },
  lang: { zh: "语言", en: "Language", fr: "Langue", ko: "언어", es: "Idioma" },
  reset: { zh: "重置", en: "Reset", fr: "Réinitialiser", ko: "재설정", es: "Restablecer" },
} as const;

export function LocaleMenu({ embedded = false }: { embedded?: boolean } = {}) {
  const locale = useExchange((s) => s.locale);
  const num = useExchange((s) => s.num);
  const setLocale = useExchange((s) => s.setLocale);
  const setNum = useExchange((s) => s.setNum);
  const [open, setOpen] = useState(false);
  const [box, setBox] = useState<{ top?: number; bottom?: number; right: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const current = LANGS.find((row) => row.id === locale) ?? LANGS[0];

  useEffect(() => {
    if (!open || !btn.current) return;
    const place = () => {
      const rect = btn.current?.getBoundingClientRect();
      if (!rect) return;
      const width = 220;
      const margin = 8;
      let right = window.innerWidth - rect.right;
      if (window.innerWidth - right - width < margin) right = window.innerWidth - margin - width;
      if (right < margin) right = margin;
      const below = window.innerHeight - rect.bottom;
      const above = rect.top;
      const up = below < 280 && above > below;
      setBox(
        up
          ? { bottom: Math.max(margin, window.innerHeight - rect.top + 8), right }
          : { top: rect.bottom + 8, right },
      );
    };
    place();
    const close = (event: PointerEvent) => {
      const node = event.target;
      if (node instanceof Node && (btn.current?.contains(node) || panel.current?.contains(node)))
        return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const id = window.setTimeout(() => document.addEventListener("pointerdown", close), 0);
    window.addEventListener("resize", place);
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener("pointerdown", close);
      window.removeEventListener("resize", place);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (embedded) {
    return (
      <div className="px-4 py-3">
        <p className="text-[11px] tracking-[0.16em] text-ink/45">{WORD.lang[locale]}</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {LANGS.map((row) => (
            <button
              key={row.id}
              type="button"
              className={`lang-chip ${locale === row.id ? "lang-chip-on" : ""}`}
              onClick={() => setLocale(row.id)}
            >
              {row.label}
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-label={WORD.lang[locale]}
        aria-expanded={open}
        aria-haspopup="listbox"
        className="lang-switch"
        onClick={() => setOpen((on) => !on)}
      >
        <svg
          viewBox="0 0 24 24"
          className="size-3.5 shrink-0"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          aria-hidden
        >
          <circle cx="12" cy="12" r="8" />
          <path d="M4 12h16M12 4c2.2 2.4 2.2 13.6 0 16M12 4c-2.2 2.4-2.2 13.6 0 16" />
        </svg>
        <span>{current.mark}</span>
        <svg
          viewBox="0 0 12 12"
          className={`size-2.5 shrink-0 opacity-60 transition-transform ${open ? "rotate-180" : ""}`}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          aria-hidden
        >
          <path d="M2.5 4.5 6 8l3.5-3.5" />
        </svg>
      </button>
      {open && box
        ? createPortal(
            <div
              ref={panel}
              role="listbox"
              aria-label={WORD.lang[locale]}
              className="lang-panel fixed z-[90] w-[13.75rem] overflow-hidden rounded-xl border border-gold bg-card text-sm text-ink shadow-plate"
              style={{ top: box.top, bottom: box.bottom, right: box.right }}
            >
              <p className="px-3 pb-1 pt-2.5 text-[10px] tracking-[0.16em] text-ink/40">
                {WORD.lang[locale]}
              </p>
              {LANGS.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  role="option"
                  aria-selected={locale === row.id}
                  className="lang-row"
                  data-on={locale === row.id ? "true" : "false"}
                  onClick={() => {
                    setLocale(row.id);
                    setOpen(false);
                  }}
                >
                  <span>{row.label}</span>
                  {locale === row.id ? (
                    <svg viewBox="0 0 16 16" className="size-3.5 text-up" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
                      <path d="M3.5 8.2 6.4 11l6.1-6" />
                    </svg>
                  ) : (
                    <span className="lang-code">{row.mark}</span>
                  )}
                </button>
              ))}
              <div className="mx-3 my-1 border-t border-gold/40" />
              <p className="px-3 py-1 text-[10px] tracking-[0.16em] text-ink/40">{WORD.num[locale]}</p>
              {NUMS.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  className="lang-row font-mono text-[12px]"
                  data-on={num === row.id ? "true" : "false"}
                  onClick={() => setNum(row.id)}
                >
                  <span>{row.label}</span>
                  {num === row.id ? (
                    <svg viewBox="0 0 16 16" className="size-3.5 text-up" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
                      <path d="M3.5 8.2 6.4 11l6.1-6" />
                    </svg>
                  ) : (
                    <span className="lang-code" />
                  )}
                </button>
              ))}
              <div className="mx-3 my-1 border-t border-gold/40" />
              <button
                type="button"
                className="lang-row text-ink/70"
                onClick={() => {
                  setNum("us");
                  setLocale("zh");
                  setOpen(false);
                }}
              >
                {WORD.reset[locale]}
              </button>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
