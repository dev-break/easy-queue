import "@fontsource-variable/geologica";
import "@fontsource-variable/golos-text";
import {
  Building2, CalendarDays, Check, ChevronsUpDown, Cpu, KeyRound, LayoutDashboard, LogOut, type LucideIcon, Menu, MessagesSquare, Moon, Plug,
  Scissors, Search, Settings, Sun, Users,
} from "lucide-react";
import { type FormEvent, type ReactNode, StrictMode, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { api, type Me } from "./api.ts";
import { Mark, Ornament } from "./Ornament.tsx";
import { type Command, Palette } from "./Palette.tsx";
import { Bookings } from "./pages/Bookings.tsx";
import { Connections } from "./pages/Connections.tsx";
import { Keys } from "./pages/Keys.tsx";
import { Model } from "./pages/Model.tsx";
import { Organization } from "./pages/Organization.tsx";
import { Organizations } from "./pages/Organizations.tsx";
import { Overview } from "./pages/Overview.tsx";
import { Procedure } from "./pages/Procedure.tsx";
import { Services } from "./pages/Services.tsx";
import { StaffPage } from "./pages/Staff.tsx";
import "./styles.css";
import { currentTheme, restoreTheme, toggleTheme, withTransition } from "./theme.ts";
import { Avatar, ErrorBoundary, SubmitButton, TextField, ToastProvider, useSubmit } from "./ui.tsx";

export interface PageProps {
  business: Me["businesses"][number];
  me: Me;
  refreshMe: () => Promise<void>;
}

const ORG_PAGES: Record<string, { title: string; icon: LucideIcon; page: (p: PageProps) => ReactNode }> = {
  overview: { title: "Обзор", icon: LayoutDashboard, page: (p) => <Overview {...p} /> },
  bookings: { title: "Записи", icon: CalendarDays, page: (p) => <Bookings {...p} /> },
  services: { title: "Услуги", icon: Scissors, page: (p) => <Services {...p} /> },
  staff: { title: "Сотрудники", icon: Users, page: (p) => <StaffPage {...p} /> },
  procedure: { title: "Бот и запись", icon: MessagesSquare, page: (p) => <Procedure {...p} /> },
  connections: { title: "Подключения", icon: Plug, page: (p) => <Connections {...p} /> },
  settings: { title: "Организация", icon: Settings, page: (p) => <Organization {...p} /> },
};
const PLATFORM_PAGES: Record<string, { title: string; icon: LucideIcon; page: (p: { me: Me; refreshMe: () => Promise<void> }) => ReactNode }> = {
  organizations: { title: "Организации", icon: Building2, page: (p) => <Organizations {...p} /> },
  model: { title: "Модель", icon: Cpu, page: () => <Model /> },
  keys: { title: "Доступы", icon: KeyRound, page: (p) => <Keys {...p} /> },
};

/** Адрес вида #/b/<организация>/<страница> или #/platform/<страница> */
function useRoute(): string[] {
  const read = () => location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const update = () => withTransition(() => { setRoute(read()); scrollTo(0, 0); });
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  return route;
}

function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const refreshMe = () => api<Me>("/session").then(setMe, () => setMe(null));
  useEffect(() => {
    void refreshMe();
    const signedOut = () => setMe(null);
    window.addEventListener("eq:signed-out", signedOut);
    return () => window.removeEventListener("eq:signed-out", signedOut);
  }, []);
  if (me === undefined) return null;
  return me ? <Shell me={me} refreshMe={refreshMe} signOut={() => setMe(null)} /> : <Login onLogin={(m) => withTransition(() => setMe(m))} />;
}

function Login({ onLogin }: { onLogin: (me: Me) => void }) {
  const [key, setKey] = useState("");
  const { busy, error, submit } = useSubmit();
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit(async () => onLogin(await api<Me>("/session", "POST", { key })));
  };
  return (
    <div className="login">
      <div className="login-art">
        <Ornament columns={4} rows={5} animated accent={6} />
        <div className="brand" style={{ padding: 0 }}><Mark /> EasyQueue</div>
        <div>
          <h1>Запись, которая ведёт себя сама</h1>
          <p>Бот отвечает клиентам на их языке, подбирает время и заполняет расписание. Вам остаётся принимать клиентов.</p>
        </div>
      </div>
      <form onSubmit={onSubmit}>
        <div><h1>Вход</h1><p className="muted" style={{ marginTop: 6 }}>Ключ выдаёт администратор платформы.</p></div>
        <TextField label="Ключ доступа" type="password" autoComplete="current-password" value={key} onChange={setKey} autoFocus error={error ?? undefined} />
        <SubmitButton busy={busy} disabled={!key.trim()}>Войти</SubmitButton>
      </form>
    </div>
  );
}

function Shell({ me, refreshMe, signOut }: { me: Me; refreshMe: () => Promise<void>; signOut: () => void }) {
  const route = useRoute();
  const [menuOpen, setMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [theme, setTheme] = useState(currentTheme);
  // Администратор платформы без адреса попадает на список организаций, организация: на свой обзор.
  const onPlatform = me.platform && (route[0] === "platform" || (route.length === 0 && me.businesses.length !== 1));
  // В разделах платформы помним организацию, с которой работали.
  const [lastId, setLastId] = useState<string | undefined>(undefined);
  const routeId = onPlatform ? lastId : route[1];
  const business = me.businesses.find((b) => b.id === routeId) ?? me.businesses[0];
  useEffect(() => {
    if (!onPlatform) setLastId(business?.id);
  }, [onPlatform, business?.id]);
  useEffect(() => setMenuOpen(false), [route]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // e.code, а не e.key: в русской раскладке на этой клавише буква «л».
      if ((e.metaKey || e.ctrlKey) && e.code === "KeyK") { e.preventDefault(); setPaletteOpen((v) => !v); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const pages = onPlatform ? PLATFORM_PAGES : ORG_PAGES;
  const requested = onPlatform ? route[1] : route[2];
  const name = requested && Object.hasOwn(pages, requested) ? requested : Object.keys(pages)[0]!;
  const go = (hash: string) => { location.hash = hash; };
  const changeTheme = (x: number, y: number) => void toggleTheme({ x, y }, setTheme);
  const leave = () => void api("/session", "DELETE").finally(signOut);

  const commands = useMemo<Command[]>(() => [
    ...(business ? Object.entries(ORG_PAGES).map(([id, p]) => ({ id, title: p.title, group: business.name, icon: <p.icon size={18} />, run: () => go(`#/b/${business.id}/${id}`) })) : []),
    ...(me.platform ? Object.entries(PLATFORM_PAGES).map(([id, p]) => ({ id: `p-${id}`, title: p.title, group: "Платформа", icon: <p.icon size={18} />, run: () => go(`#/platform/${id}`) })) : []),
    ...me.businesses.filter((b) => b.id !== business?.id).map((b) => ({ id: `b-${b.id}`, title: b.name, group: "Перейти к организации", icon: <Avatar id={b.id} name={b.name} size={26} />, run: () => go(`#/b/${b.id}/overview`) })),
    { id: "theme", title: theme === "dark" ? "Светлая тема" : "Тёмная тема", group: "Действие", icon: theme === "dark" ? <Sun size={18} /> : <Moon size={18} />, run: () => changeTheme(innerWidth / 2, innerHeight / 3) },
    { id: "exit", title: "Выйти", group: "Действие", icon: <LogOut size={18} />, run: leave },
  ], [me, business, theme]);

  let content: ReactNode;
  if (onPlatform) content = PLATFORM_PAGES[name]!.page({ me, refreshMe });
  else if (business) content = ORG_PAGES[name]!.page({ business, me, refreshMe });

  const link = (href: string, p: { title: string; icon: LucideIcon }, current: boolean) => (
    <a key={href} href={href} aria-current={current ? "page" : undefined}><p.icon size={19} />{p.title}</a>
  );
  return (
    <div className="shell">
      <div className="topbar">
        <div className="brand" style={{ padding: 0 }}><Mark size={28} /> {(onPlatform ? PLATFORM_PAGES : ORG_PAGES)[name]!.title}</div>
        <div className="day-nav">
          <button type="button" className="icon" aria-label="Быстрый переход" onClick={() => setPaletteOpen(true)}><Search size={20} /></button>
          <button type="button" className="icon" aria-label="Меню" aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}><Menu size={22} /></button>
        </div>
      </div>
      {menuOpen && <button type="button" className="scrim" aria-label="Закрыть меню" onClick={() => setMenuOpen(false)} />}
      <aside className={menuOpen ? "side open" : "side"}>
        <Ornament columns={3} rows={3} />
        <div className="brand"><Mark /> EasyQueue</div>
        {business && <OrgSwitch me={me} business={business} onPick={(id) => go(`#/b/${id}/${onPlatform ? "overview" : name}`)} />}
        <button type="button" className="search-button" onClick={() => setPaletteOpen(true)}><Search size={17} /> Найти <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K"}</kbd></button>
        <nav aria-label="Разделы">
          {business && Object.entries(ORG_PAGES).map(([id, p]) => link(`#/b/${business.id}/${id}`, p, !onPlatform && id === name))}
          {me.platform && <p>Платформа</p>}
          {me.platform && Object.entries(PLATFORM_PAGES).map(([id, p]) => link(`#/platform/${id}`, p, onPlatform && id === name))}
        </nav>
        <div className="who">
          <span>{me.label}</span>
          <button type="button" className="icon" aria-label={theme === "dark" ? "Включить светлую тему" : "Включить тёмную тему"} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); changeTheme(r.x + r.width / 2, r.y + r.height / 2); }}>
            {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <button type="button" className="icon" aria-label="Выйти" onClick={leave}><LogOut size={18} /></button>
        </div>
      </aside>
      {/* key сбрасывает состояние страницы при смене организации */}
      <main key={`${onPlatform ? "" : business?.id}/${name}`}><ErrorBoundary><div className="page">{content}</div></ErrorBoundary></main>
      {paletteOpen && <Palette commands={commands} onClose={() => setPaletteOpen(false)} />}
    </div>
  );
}

function OrgSwitch({ me, business, onPick }: { me: Me; business: Me["businesses"][number]; onPick: (id: string) => void }) {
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
  const single = me.businesses.length === 1;
  return (
    <div ref={box} style={{ position: "relative", zIndex: 2 }}>
      <button type="button" className="org-switch" disabled={single} style={single ? { opacity: 1 } : undefined} aria-expanded={open} aria-haspopup="true" onClick={() => setOpen(!open)}>
        <Avatar id={business.id} name={business.name} size={34} />
        <span><b>{business.name}</b><small>{business.active ? "Организация" : "Отключена"}</small></span>
        {!single && <ChevronsUpDown size={16} />}
      </button>
      {open && (
        <div className="org-menu">
          {me.businesses.map((b) => (
            <button key={b.id} type="button" onClick={() => { setOpen(false); onPick(b.id); }}>
              <Avatar id={b.id} name={b.name} size={30} /><b>{b.name}</b>{b.id === business.id && <Check size={18} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

restoreTheme();
createRoot(document.getElementById("root")!).render(<StrictMode><ToastProvider><App /></ToastProvider></StrictMode>);
