import { Search } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { tr } from "./i18n.ts";

export interface Command { id: string; title: string; group: string; icon: ReactNode; run: () => void }

/** Быстрый переход по ⌘K: разделы, организации и действия в одном списке. */
export function Palette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = commands.filter((c) => words.every((w) => `${c.title} ${c.group}`.toLowerCase().includes(w)));
  const active = Math.min(index, found.length - 1);
  useEffect(() => { list.current?.children[active]?.scrollIntoView({ block: "nearest" }); }, [active]);
  const run = (c: Command | undefined) => { if (c) { onClose(); c.run(); } };

  return (
    <dialog ref={dialog} className="palette" aria-label={tr("Быстрый переход")} onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === dialog.current) onClose(); }}>
      <div className="palette-input">
        <Search size={20} />
        <input autoFocus value={query} placeholder={tr("Раздел, организация или действие")} aria-label={tr("Поиск")} role="combobox" aria-expanded aria-controls="palette-list"
          aria-activedescendant={found[active] ? `cmd-${found[active].id}` : undefined}
          onChange={(e) => { setQuery(e.target.value); setIndex(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setIndex((active + 1) % Math.max(1, found.length)); }
            if (e.key === "ArrowUp") { e.preventDefault(); setIndex((active - 1 + found.length) % Math.max(1, found.length)); }
            if (e.key === "Enter") { e.preventDefault(); run(found[active]); }
          }} />
      </div>
      <ul ref={list} id="palette-list" role="listbox">
        {found.length === 0 && <li className="none">{tr("Ничего не нашлось")}</li>}
        {found.map((c, i) => (
          <li key={c.id} id={`cmd-${c.id}`} role="option" aria-selected={i === active} onPointerMove={() => setIndex(i)} onClick={() => run(c)}>
            {c.icon}{c.title}<small>{c.group}</small>
          </li>
        ))}
      </ul>
    </dialog>
  );
}
