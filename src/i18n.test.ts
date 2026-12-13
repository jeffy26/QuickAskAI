import { expect, it } from "vitest";
import { firstLanguage, languages, translate, type Language } from "./i18n";
import { loadPreferences } from "./types";
import messages from "./locales.json";

it("uses Chinese for Chinese system locales and English for other first starts", () => {
  for (const locale of ["zh-CN", "zh-Hant-TW", "zh_HK", "ZH"]) {
    expect(firstLanguage(locale)).toBe("zh");
  }
  for (const locale of ["ja-JP", "en-GB", "ru", "ko", "es-ES", "fr-FR", ""]) {
    expect(firstLanguage(locale)).toBe("en");
  }
});

it("keeps old settings and supplies independent background alert defaults", () => {
  const old = loadPreferences({
    theme: "dark",
    language: "fr",
    notifications: false,
  });
  expect(old).toMatchObject({
    language: "fr",
    theme: "dark",
    background: "static",
    notifications: false,
    sound: true,
  });
  expect(loadPreferences({})).toMatchObject({
    theme: "system",
    background: "static",
    notifications: true,
    sound: true,
  });
  expect(
    loadPreferences({ background: "snow" } as unknown as Parameters<
      typeof loadPreferences
    >[0]).background,
  ).toBe("static");
});

it("ships nonempty UI text in every selectable language and keeps placeholders", () => {
  for (const language of Object.keys(languages) as Language[]) {
    for (const [key, translations] of Object.entries(messages)) {
      const value = translate(language, key);
      expect(value.trim()).not.toBe("");
      if (language !== "zh") expect(value).toBe(translations[language]);
      if (key.includes("{provider}")) expect(value).toContain("{provider}");
    }
  }
});
