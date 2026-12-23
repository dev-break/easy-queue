import { type FormEvent, type ReactNode, StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api, type Me } from "./api.ts";
import { Bookings } from "./pages/Bookings.tsx";
import { Connections } from "./pages/Connections.tsx";
import { Keys } from "./pages/Keys.tsx";
import { Model } from "./pages/Model.tsx";
import { Overview } from "./pages/Overview.tsx";
import { Organization } from "./pages/Organization.tsx";
import { Organizations } from "./pages/Organizations.tsx";
import { Procedure } from "./pages/Procedure.tsx";
import { Services } from "./pages/Services.tsx";
import { StaffPage } from "./pages/Staff.tsx";
import "./styles.css";
import { ErrorBoundary, SelectField, TextField, ToastProvider, useSubmit } from "./ui.tsx";

export interface PageProps {
  business: Me["businesses"][number];
  me: Me;
  refreshMe: () => Promise<void>;
}

const ORG_PAGES: Record<string, { title: string; page: (p: PageProps) => ReactNode }> = {
  overview: { title: "Аналитика", page: (p) => <Overview {...p} /> },
  bookings: { title: "Записи", page: (p) => <Bookings {...p} /> },
  services: { title: "Услуги", page: (p) => <Services {...p} /> },
  staff: { title: "Сотрудники", page: (p) => <StaffPage {...p} /> },
  procedure: { title: "Бот и запись", page: (p) => <Procedure {...p} /> },
  connections: { title: "Подключения", page: (p) => <Connections {...p} /> },
  settings: { title: "Организация", page: (p) => <Organization {...p} /> },
};
const PLATFORM_PAGES: Record<string, { title: string; page: (p: { me: Me; refreshMe: () => Promise<void> }) => ReactNode }> = {
  model: { title: "Модель", page: () => <Model /> },
  organizations: { title: "Организации", page: (p) => <Organizations {...p} /> },
  keys: { title: "Доступы", page: (p) => <Keys {...p} /> },
};

/** Адрес вида #/b/<организация>/<страница> или #/platform/<страница> */
function useRoute(): string[] {
  const read = () => location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const update = () => setRoute(read());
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
  return me ? <Shell me={me} refreshMe={refreshMe} signOut={() => setMe(null)} /> : <Login onLogin={setMe} />;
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
      <form className="card" onSubmit={onSubmit}>
        <h1>EasyQueue</h1>
        <TextField label="Ключ доступа" type="password" autoComplete="current-password" value={key} onChange={setKey} autoFocus
          error={error ?? undefined} hint="Ключ выдаёт администратор платформы." />
        <button className="primary" disabled={busy || !key.trim()}>Войти</button>
      </form>
    </div>
  );
}

function Shell({ me, refreshMe, signOut }: { me: Me; refreshMe: () => Promise<void>; signOut: () => void }) {
  const route = useRoute();
  const onPlatform = route[0] === "platform" && me.platform;
  // В разделах платформы помним организацию, с которой работали.
  const [lastId, setLastId] = useState<string | undefined>(undefined);
  const routeId = onPlatform ? lastId : route[1];
  const business = me.businesses.find((b) => b.id === routeId) ?? me.businesses[0];
  useEffect(() => {
    if (!onPlatform) setLastId(business?.id);
  }, [onPlatform, business?.id]);
  const pages = onPlatform ? PLATFORM_PAGES : ORG_PAGES;
  const name = pages[(onPlatform ? route[1] : route[2]) ?? ""] ? (onPlatform ? route[1] : route[2])! : Object.keys(pages)[0]!;

  let content: ReactNode;
  if (onPlatform) content = PLATFORM_PAGES[name]!.page({ me, refreshMe });
  else if (business) content = ORG_PAGES[name]!.page({ business, me, refreshMe });
  else content = <p className="muted">Организаций пока нет. Создайте первую в разделе «Организации».</p>;

  const link = (href: string, title: string, current: boolean) => <a key={href} href={href} aria-current={current ? "page" : undefined}>{title}</a>;
  return (
    <div className="shell">
      <aside className="side">
        <div className="brand">{me.platform ? "EasyQueue" : business?.name}</div>
        {me.platform && me.businesses.length > 0 && (
          <SelectField label="Организация" value={business!.id} options={me.businesses.map((b) => [b.id, b.active ? b.name : `${b.name} (отключена)`])}
            onChange={(id) => { location.hash = `#/b/${id}/${onPlatform ? "overview" : name}`; }} />
        )}
        <nav aria-label="Разделы">
          {business && Object.entries(ORG_PAGES).map(([id, p]) => link(`#/b/${business.id}/${id}`, p.title, !onPlatform && id === name))}
          {me.platform && <p>Платформа</p>}
          {me.platform && Object.entries(PLATFORM_PAGES).map(([id, p]) => link(`#/platform/${id}`, p.title, onPlatform && id === name))}
        </nav>
        <div className="who">
          <span>{me.label}</span>
          <button type="button" className="quiet" onClick={() => void api("/session", "DELETE").finally(signOut)}>Выйти</button>
        </div>
      </aside>
      {/* key сбрасывает состояние страницы при смене организации */}
      <main key={`${onPlatform ? "" : business?.id}/${name}`}><ErrorBoundary>{content}</ErrorBoundary></main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><ToastProvider><App /></ToastProvider></StrictMode>);
