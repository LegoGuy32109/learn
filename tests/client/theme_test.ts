import { expect, test } from "bun:test";
import { readTheme, saveTheme } from "../../src/client/ui/theme.js";
import { parseTheme, THEME_KEY } from "../../src/shared/theme.js";

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    values,
  };
}

test("a stored theme keeps known names and falls back per field on anything else", () => {
  expect(parseTheme({ accent: "olive", mode: "light" })).toStrictEqual({
    accent: "olive",
    mode: "light",
  });
  expect(parseTheme({ accent: "sand", mode: "dark" })).toStrictEqual({
    accent: "bronze",
    mode: "dark",
  });
  expect(parseTheme({ accent: "ink", mode: "sepia" })).toStrictEqual({
    accent: "ink",
    mode: "device",
  });
  for (const junk of [null, 3, "olive", [], { accent: ["olive"] }]) {
    expect(parseTheme(junk)).toStrictEqual({
      accent: "bronze",
      mode: "device",
    });
  }
});

test("the theme round-trips through storage, and unreadable or blocked storage reads as the default", () => {
  const storage = memoryStorage();
  expect(readTheme(storage)).toStrictEqual({
    accent: "bronze",
    mode: "device",
  });
  saveTheme({ accent: "olive", mode: "light" }, storage);
  expect(readTheme(storage)).toStrictEqual({ accent: "olive", mode: "light" });

  expect(readTheme(memoryStorage({ [THEME_KEY]: "{not json" }))).toStrictEqual({
    accent: "bronze",
    mode: "device",
  });
  const blocked = {
    getItem(): string | null {
      throw new DOMException("denied", "SecurityError");
    },
    setItem(): void {
      throw new DOMException("denied", "SecurityError");
    },
  };
  expect(readTheme(blocked)).toStrictEqual({
    accent: "bronze",
    mode: "device",
  });
  saveTheme({ accent: "ink", mode: "dark" }, blocked);
});
