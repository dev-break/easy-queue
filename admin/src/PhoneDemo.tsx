import { ArrowUp, CheckCheck, ChevronLeft, EllipsisVertical, Mic, Paperclip, Smile, Sparkles } from "lucide-react";
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import { messages } from "../../src/bot/texts.ts";
import { money } from "./format.ts";
import { type Locale, locale, tr } from "./i18n.ts";

interface Words { org: string; hello: string; say: string; phrase: string; service: string }
interface Scene extends Words { emoji: string; tint: string; client: string; person: string; price: string; slots: string[]; until: string; pick: number }

const INPUT = { ru: ["Сообщение", "печатает"], kk: ["Хабарлама", "жазып жатыр"], uz: ["Xabar", "yozmoqda"], en: ["Message", "typing"] } as const;

/** Четыре записи на языке админки. Остальные слова берутся из текстов самого бота. */
const SCENES: Scene[] = ([
  {
    emoji: "💈", tint: "#c8553d", client: { ru: "Данияр", kk: "Данияр", uz: "Daniyar", en: "Daniyar" }, person: { ru: "Нурлан", kk: "Нұрлан", uz: "Nurlan", en: "Nurlan" },
    price: 6000, slots: ["14:00", "14:30", "15:00", "16:00", "16:30", "17:30"], pick: 3, until: "16:45",
    words: {
      ru: { org: "Барбершоп «Жігіт»", hello: "Барбершоп «Жігіт» — мужские стрижки и уход за бородой.\n\nПросто напишите, что нужно, например: «Хочу стрижку и бороду».", say: "хочу подстричься завтра после обеда", phrase: "Отлично, подберём время для стрижки.", service: "Мужская стрижка" },
      kk: { org: "Барбершоп «Жігіт»", hello: "Барбершоп «Жігіт» — ерлер шаш қиюы және сақал күтімі.\n\nНе керек екенін жаза беріңіз, мысалы: «Шаш қидырғым келеді».", say: "ертең түстен кейін шаш қидырғым келеді", phrase: "Жақсы, шаш қиюға уақыт таңдайық.", service: "Ерлер шаш қиюы" },
      uz: { org: "«Jigit» barbershopi", hello: "«Jigit» barbershopi — erkaklar soch turmagi va soqol parvarishi.\n\nNima kerakligini yozing, masalan: «Soch oldirmoqchiman».", say: "ertaga tushdan keyin soch oldirmoqchiman", phrase: "Yaxshi, soch olish uchun vaqt tanlaymiz.", service: "Erkaklar soch turmagi" },
      en: { org: "Zhigit Barbershop", hello: "Zhigit Barbershop: men’s haircuts and beard care.\n\nJust write what you need, for example: “I’d like a haircut and a beard trim”.", say: "I’d like a haircut tomorrow afternoon", phrase: "Great, let’s find a time for your haircut.", service: "Men’s haircut" },
    },
  },
  {
    emoji: "🦷", tint: "#2d8fc4", client: { ru: "Айгерим", kk: "Айгерім", uz: "Aygerim", en: "Aigerim" }, person: { ru: "Даулет", kk: "Дәулет", uz: "Davlat", en: "Daulet" },
    price: 18000, slots: ["09:00", "09:30", "10:30", "11:00", "11:30", "12:00"], pick: 2, until: "11:15",
    words: {
      ru: { org: "Клиника «Ақ тіс»", hello: "Клиника «Ақ тіс» — лечение, чистка зубов и консультации.\n\nОпишите своими словами, что вас беспокоит.", say: "хочу почистить зубы завтра утром", phrase: "Хорошо, подберём время для чистки.", service: "Чистка зубов" },
      kk: { org: "«Ақ тіс» клиникасы", hello: "«Ақ тіс» клиникасы — тіс емдеу, тазалау және кеңес.\n\nНе мазалайтынын өз сөзіңізбен жаза беріңіз.", say: "ертең таңертең тіс тазалатқым келеді", phrase: "Жақсы, тіс тазалауға уақыт таңдайық.", service: "Тіс тазалау" },
      uz: { org: "«Oq tish» klinikasi", hello: "«Oq tish» klinikasi — tish davolash, tozalash va maslahat.\n\nNima bezovta qilayotganini o‘z so‘zlaringiz bilan yozing.", say: "ertaga ertalab tish tozalatmoqchiman", phrase: "Yaxshi, tish tozalash uchun vaqt tanlaymiz.", service: "Tish tozalash" },
      en: { org: "Aq Tis Dental", hello: "Aq Tis Dental: treatment, cleaning and check-ups.\n\nTell us in your own words what’s bothering you.", say: "can I get my teeth cleaned tomorrow morning?", phrase: "Of course, let’s find a time for your cleaning.", service: "Teeth cleaning" },
    },
  },
  {
    emoji: "🔧", tint: "#5b6b9a", client: { ru: "Азиз", kk: "Әзиз", uz: "Aziz", en: "Aziz" }, person: { ru: "Руслан", kk: "Руслан", uz: "Ruslan", en: "Ruslan" },
    price: 8000, slots: ["10:00", "11:00", "12:30", "14:00", "15:30", "17:00"], pick: 1, until: "11:40",
    words: {
      ru: { org: "СТО «Темірқазық»", hello: "СТО «Темірқазық» — диагностика, замена масла и шиномонтаж.\n\nНапишите, что нужно вашей машине.", say: "нужно поменять масло завтра", phrase: "Хорошо, подберём время для замены масла.", service: "Замена масла" },
      kk: { org: "«Темірқазық» СТО", hello: "«Темірқазық» СТО — диагностика, май және шина ауыстыру.\n\nКөлігіңізге не керек екенін жазыңыз.", say: "ертең май ауыстыру керек еді", phrase: "Жақсы, май ауыстыруға уақыт таңдайық.", service: "Май ауыстыру" },
      uz: { org: "«Temirqoziq» servisi", hello: "«Temirqoziq» servisi — diagnostika, moy va shina almashtirish.\n\nMashinangizga nima kerakligini yozing.", say: "ertaga moy almashtirmoqchiman", phrase: "Yaxshi, moy almashtirish uchun vaqt tanlaymiz.", service: "Moy almashtirish" },
      en: { org: "Temirqazyq Garage", hello: "Temirqazyq Garage: diagnostics, oil changes and tyres.\n\nTell us what your car needs.", say: "I need an oil change tomorrow", phrase: "Sure, let’s find a time for your oil change.", service: "Oil change" },
    },
  },
  {
    emoji: "📚", tint: "#3f9470", client: { ru: "Камила", kk: "Камила", uz: "Kamila", en: "Kamila" }, person: { ru: "Алия", kk: "Әлия", uz: "Aliya", en: "Aliya" },
    price: 4000, slots: ["17:00", "17:30", "18:00", "18:30", "19:00", "19:30"], pick: 3, until: "19:30",
    words: {
      ru: { org: "Школа «Білім»", hello: "Языковая школа «Білім» — пробные уроки, группы и занятия один на один.\n\nПросто напишите, что вам нужно.", say: "можно на пробный урок английского завтра вечером?", phrase: "Конечно, подберём время для пробного урока.", service: "Пробный урок" },
      kk: { org: "«Білім» мектебі", hello: "«Білім» тіл мектебі — сынақ сабақтар, топтар және жеке сабақтар.\n\nНе керек екенін жаза беріңіз.", say: "ертең кешке ағылшыннан сынақ сабаққа бола ма?", phrase: "Әрине, сынақ сабаққа уақыт таңдайық.", service: "Сынақ сабақ" },
      uz: { org: "«Bilim» maktabi", hello: "«Bilim» til maktabi — sinov darslari, guruhlar va yakka darslar.\n\nNima kerakligini yozavering.", say: "ertaga kechqurun ingliz tilidan sinov darsi bo‘ladimi?", phrase: "Albatta, sinov darsi uchun vaqt tanlaymiz.", service: "Sinov darsi" },
      en: { org: "Bilim School", hello: "Bilim language school: trial classes, groups and private lessons.\n\nJust write what you need.", say: "can I try an English class tomorrow evening?", phrase: "Of course, let’s find a time for your trial class.", service: "Trial class" },
    },
  },
] satisfies { words: Record<Locale, Words>; client: Record<Locale, string>; person: Record<Locale, string>; [key: string]: unknown }[])
  .map(({ words, client, person, price, ...rest }) => ({ ...rest, ...words[locale], client: client[locale], person: person[locale], price: money(price, "KZT") }));

interface Key { text: string; style?: "success" }
interface Message { id: number; me?: boolean; thinking?: boolean; leaving?: boolean; read?: boolean; body: ReactNode; keys?: Key[][] }
interface State { scene: number; messages: Message[]; input: string; pressed: string | null; party: number }

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const rows = (slots: string[]): Key[][] => [slots.slice(0, 3), slots.slice(3)].map((row) => row.map((text) => ({ text })));

function script(scene: Scene) {
  const t = messages[locale];
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const day = t.longDate(t.weekdaysLong[(tomorrow.getDay() + 6) % 7]!, tomorrow.getDate(), t.months[tomorrow.getMonth()]!);
  const time = scene.slots[scene.pick]!;
  const card = <blockquote><b>{scene.service}</b>{`\n📅 ${day}\n🕒 `}<b>{time}</b>{`–${scene.until}\n👤 ${scene.person}\n💳 ${scene.price}`}</blockquote>;
  return {
    time, thinking: t.thinking, yes: t.yes,
    hello: { body: <>👋 <b>{t.greet(scene.client)}</b>{`\n\n${scene.hello}`}</>, keys: [[{ text: t.toMenu }]] },
    slots: { body: <><i>{scene.phrase}</i>{"\n\n"}🕒 <b>{t.chooseTime(day)}</b></>, keys: rows(scene.slots) },
    confirm: { body: <><b>{t.confirmCreate}</b>{card}</>, keys: [[{ text: t.yes, style: "success" as const }], [{ text: t.otherTime }, { text: t.no }]] },
    done: { body: <>🎉 <b>{t.created}</b>{card}</>, keys: [[{ text: t.my }, { text: t.toMenu }]] },
  };
}

/** Проигрывает записи по кругу. Лишние сообщения бота исчезают, как и в настоящем чате. */
function usePlayback(): State {
  const [state, setState] = useState<State>({ scene: 0, messages: [], input: "", pressed: null, party: 0 });
  useEffect(() => {
    if (reduced()) {
      const s = script(SCENES[0]!);
      setState({ scene: 0, input: "", pressed: null, party: 0, messages: [{ id: 1, me: true, read: true, body: SCENES[0]!.say }, { id: 2, ...s.confirm }] });
      return;
    }
    let timer = 0;
    let stopped = false;
    let id = 0;
    // После остановки обещание не выполняется, и сценарий просто не продолжается.
    const wait = (ms: number) => new Promise<void>((next) => { timer = window.setTimeout(() => { if (!stopped) next(); }, ms); });
    const patch = (change: (s: State) => Partial<State>) => setState((s) => ({ ...s, ...change(s) }));
    const add = (m: Omit<Message, "id">) => { const key = ++id; patch((s) => ({ messages: [...s.messages, { ...m, id: key }] })); return key; };
    const change = (key: number, m: Partial<Message>) => patch((s) => ({ messages: s.messages.map((x) => (x.id === key ? { ...x, ...m } : x)) }));
    const replace = async (old: number, m: Omit<Message, "id">) => {
      change(old, { leaving: true });
      const key = add(m);
      await wait(420);
      patch((s) => ({ messages: s.messages.filter((x) => x.id !== old) }));
      return key;
    };
    const press = async (text: string) => { patch(() => ({ pressed: text })); await wait(520); patch(() => ({ pressed: null })); };

    const play = async (index: number) => {
      const scene = SCENES[index]!;
      const s = script(scene);
      patch(() => ({ scene: index, messages: [], input: "", pressed: null }));
      await wait(500);
      const hello = add(s.hello);
      await wait(1900);
      for (let i = 1; i <= scene.say.length; i++) {
        patch(() => ({ input: scene.say.slice(0, i) }));
        await wait(scene.say[i - 1] === " " ? 85 : 32 + ((i * 37) % 40));
      }
      await wait(350);
      patch(() => ({ input: "" }));
      const said = add({ me: true, body: scene.say });
      await wait(450);
      change(said, { read: true });
      let current = await replace(hello, { thinking: true, body: s.thinking[0] });
      await wait(900);
      change(current, { body: s.thinking[1] ?? s.thinking[0] });
      await wait(1100);
      current = await replace(current, s.slots);
      await wait(1500);
      await press(s.time);
      current = await replace(current, s.confirm);
      await wait(1900);
      await press(s.yes);
      await replace(current, s.done);
      patch((x) => ({ party: x.party + 1 }));
      await wait(4200);
      patch((x) => ({ messages: x.messages.map((m) => ({ ...m, leaving: true })) }));
      await wait(450);
      return play((index + 1) % SCENES.length);
    };
    void play(0);
    return () => { stopped = true; clearTimeout(timer); };
  }, []);
  return state;
}

export function PhoneDemo() {
  const { scene: index, messages: list, input, pressed, party } = usePlayback();
  const scene = SCENES[index]!;
  const busy = list.some((m) => m.thinking && !m.leaving);
  const stage = useRef<HTMLDivElement>(null);
  // Телефон слегка поворачивается вслед за курсором.
  useEffect(() => {
    if (reduced()) return;
    const onMove = (e: PointerEvent) => {
      stage.current?.style.setProperty("--mx", (e.clientX / innerWidth - 0.5).toFixed(3));
      stage.current?.style.setProperty("--my", (e.clientY / innerHeight - 0.5).toFixed(3));
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, []);

  return (
    <div className="stage" ref={stage} role="img" aria-label={tr("Пример переписки: клиент пишет боту, выбирает время и получает подтверждение записи")}>
      <div className="handset" aria-hidden>
        <div className="handset-shadow" />
        {Array.from({ length: LAYERS }, (_, i) => <i key={i} className="slab" style={slab(i)} />)}
        <i className="side-key" />
        <div className="handset-screen">
          <div className="tg-status"><b>9:41</b><i /><span><svg viewBox="0 0 44 12" fill="currentColor"><path d="M0 8h3v4H0zM5 6h3v6H5zM10 3h3v9h-3zM15 0h3v12h-3z" /><rect x="24.5" y=".5" width="16" height="11" rx="3" fill="none" stroke="currentColor" opacity=".5" /><rect x="26" y="2" width="13" height="8" rx="1.8" /><path d="M42 4v4c1.4-.5 1.4-3.5 0-4z" opacity=".5" /></svg></span></div>
          <div className="tg-head" key={scene.org}>
            <ChevronLeft />
            <span className="tg-avatar" style={{ background: scene.tint }}>{scene.emoji}</span>
            <div><b>{scene.org}</b><small className={busy ? "busy" : undefined}>{busy ? <>{INPUT[locale][1]}<Dots /></> : "@easyqueue_bot"}</small></div>
            <EllipsisVertical />
          </div>
          <div className="tg-chat">
            {list.map((m) => (
              <div key={m.id} className={`tg-row${m.me ? " me" : ""}${m.leaving ? " leaving" : ""}`}>
                <div>
                  <div className={`tg-bubble${m.thinking ? " thinking" : ""}`}>
                    {m.thinking ? <><Sparkles /><span key={String(m.body)}>{m.body}</span></> : m.body}
                    {!m.thinking && <small>9:41{m.me && <CheckCheck className={m.read ? "read" : undefined} />}</small>}
                  </div>
                  {m.keys?.map((row, r) => (
                    <div className="tg-keys" key={r}>
                      {row.map((k) => <span key={k.text} className={`${k.style ?? ""}${pressed === k.text && !m.leaving ? " pressed" : ""}`}>{k.text}</span>)}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
          {party > 0 && <Confetti key={party} />}
          <div className="tg-input">
            <Paperclip />
            <div className="tg-field"><span>{input ? <>{input}<i /></> : <em>{INPUT[locale][0]}</em>}</span><Smile /></div>
            <span className={`tg-send${input ? " on" : ""}`}>{input ? <ArrowUp /> : <Mic />}</span>
          </div>
          <div className="glare" />
        </div>
      </div>
    </div>
  );
}

const LAYERS = 22;
/** Корпус собран из тонких слоёв по глубине: у краёв они чуть меньше и светлее, поэтому грань выглядит скруглённой. */
function slab(i: number): CSSProperties {
  const edge = Math.abs((i / (LAYERS - 1)) * 2 - 1); // 1 у стекла и у задней крышки, 0 посередине
  const inset = 0.34 * (1 - Math.sqrt(1 - Math.min(edge, 1) ** 4));
  const light = 30 + 38 * edge ** 3 + (i > 2 && i < 6 ? 14 : 0);
  return { inset: `${inset.toFixed(3)}em`, transform: `translateZ(${(-i * 0.115).toFixed(3)}em)`, "--l": `${light.toFixed(0)}%` } as CSSProperties;
}

const Dots = () => <span className="dots"><i /><i /><i /></span>;

const COLORS = ["#f2b33d", "#35c3da", "#ef6f5e", "#6fcf8e", "#8f7bea"];
function Confetti() {
  return (
    <div className="confetti">
      {Array.from({ length: 26 }, (_, i) => (
        <i key={i} style={{ "--x": `${((i * 47) % 100) / 5 - 10}em`, "--y": `${-8 - ((i * 31) % 12)}em`, "--r": `${(i * 97) % 720}deg`, background: COLORS[i % COLORS.length], animationDelay: `${(i % 5) * 35}ms` } as CSSProperties} />
      ))}
    </div>
  );
}
