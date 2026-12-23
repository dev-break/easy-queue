import { describe, expect, it } from "vitest";
import { STRINGS } from "../../admin/src/strings.ts";
import { pickLocale, pluralForm, serverText } from "../../admin/src/translate.ts";
import api from "../../src/admin/api.ts?raw";
import auth from "../../src/admin/auth.ts?raw";
import schemas from "../../src/admin/schemas.ts?raw";
import config from "../../src/domain/config.ts?raw";
import connection from "../../src/telegram/connection.ts?raw";

describe("язык админки", () => {
  it("берётся выбор человека, потом язык компьютера, иначе казахский", () => {
    expect(pickLocale("uz", ["ru-RU"])).toBe("uz");
    expect(pickLocale(null, ["en-GB", "ru"])).toBe("en");
    expect(pickLocale(null, ["ky-KG", "ru-RU"])).toBe("ru");
    expect(pickLocale(null, ["kk_KZ"])).toBe("kk");
    expect(pickLocale(null, ["uz-Cyrl-UZ"])).toBe("uz");
    for (const unknown of [[], ["de-DE", "fr"], [""]]) expect(pickLocale(null, unknown)).toBe("kk");
    expect(pickLocale("xx", ["de"])).toBe("kk");
  });

  it("в переводах те же подстановки, что в оригинале, и ничего не пропущено", () => {
    const marks = (s: string) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort();
    for (const [ru, translations] of Object.entries(STRINGS)) {
      for (const text of translations) {
        expect(text.trim(), ru).not.toBe("");
        for (const form of text.split("|")) expect(marks(form), ru).toEqual(marks(ru));
      }
      expect(translations[2], ru).not.toMatch(/[а-яё]/i);
      expect(translations[1], ru).not.toMatch(/[а-яё]/i);
      if (ru.includes("|")) expect(ru.split("|"), ru).toHaveLength(3);
    }
  });

  it("слова согласуются с числом", () => {
    const forms = (locale: "ru" | "en" | "kk") => [1, 3, 5, 21].map((n) => pluralForm("запись|записи|записей", n, locale));
    expect(forms("ru")).toEqual(["запись", "записи", "записей", "запись"]);
    expect(forms("en")).toEqual(["booking", "bookings", "bookings", "bookings"]);
    expect(forms("kk")).toEqual(["жазылу", "жазылу", "жазылу", "жазылу"]);
  });

  it("каждое сообщение сервера переводится", () => {
    const source = [api, auth, schemas, config, connection].join("\n").replace(/^\s*(\/\/|\/?\*).*$/gm, "").replace(/const COMMANDS[^]*?\n};/, "");
    const literals = [...source.matchAll(/"([^"\n]*[а-яё][^"\n]*)"/gi)].map((m) => m[1]!);
    expect(literals.length).toBeGreaterThan(35);
    for (const text of literals) expect(serverText(text, "en"), text).not.toMatch(/[а-яё]/i);
    expect(serverText("Не длиннее 80 символов", "en")).toBe("No longer than 80 characters");
    expect(serverText("Не больше 20160", "kk")).toBe("Ең көбі 20160");
    expect(serverText("Токен верный, но Telegram не принял адрес http://x: bad webhook. Нужен публичный адрес с https; на своём сервере его задаёт PUBLIC_URL.", "en")).toContain("http://x: bad webhook");
    expect(serverText("Организация не найдена", "ru")).toBe("Организация не найдена");
  });
});
