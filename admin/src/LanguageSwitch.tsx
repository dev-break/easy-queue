import { Check, Languages } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { changeLocale, LANGUAGES, locale, tr } from "./i18n.ts";

/** Каждый язык назван на нём самом, чтобы свой было легко узнать. */
export function LanguageSwitch({ up = false }: { up?: boolean }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current!.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", close);
    return () => { window.removeEventListener("pointerdown", close); window.removeEventListener("keydown", close); };
  }, [open]);
  const name = LANGUAGES.find(([id]) => id === locale)![1];
  return (
    <div ref={box} className={up ? "language above" : "language"}>
      <button type="button" className={up ? "icon" : "quiet"} aria-label={`${tr("Язык")}: ${name}`} aria-expanded={open} aria-haspopup="true" onClick={() => setOpen(!open)}>
        <Languages size={18} />{!up && name}
      </button>
      {open && (
        <div className="language-menu">
          {LANGUAGES.map(([id, title]) => (
            <button key={id} type="button" lang={id} aria-current={id === locale || undefined} onClick={() => { setOpen(false); changeLocale(id); }}>{title}{id === locale && <Check size={17} />}</button>
          ))}
        </div>
      )}
    </div>
  );
}
