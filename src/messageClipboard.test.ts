import { expect, it } from "vitest";
import { messageTime } from "./messageClipboard";

it("formats message times in a two-digit 24-hour clock, including midnight", () => {
  expect(messageTime(new Date(2026, 10, 4, 0, 5).getTime())).toBe("00:05");
  expect(messageTime(new Date(2026, 10, 4, 16, 9).getTime())).toBe("16:09");
});
it("keeps unavailable or invalid legacy timestamps explicit", () => {
  expect(messageTime()).toBe("--:--");
  expect(messageTime(NaN)).toBe("--:--");
  expect(messageTime(Infinity)).toBe("--:--");
  expect(messageTime(1e20)).toBe("--:--");
});
