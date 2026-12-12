import { describe, it, expect } from "vitest";
import { matchScene, sceneIntent } from "./sceneIntent";

describe("weather and holiday replies", () => {
  it.each([
    ["明天成都天气怎么样？", "今天下雨。明天可能会下雪。", "snow"],
    ["明天要带伞吗", "明天晴朗，基本不会下雨。", "sunny"],
    ["Will it snow tomorrow?", "No snow tomorrow, partly cloudy.", "cloudy"],
    ["What's the weather like?", "Heavy rain is expected.", "downpour"],
    ["今晚天气", "今晚晴空万里。", "night"],
    ["周末适合户外运动吗", "上午多云，下午可能有小雨，夜间不会下雪。", "rain"],
    ["春节天气", "春节期间有雷阵雨。", "storm"],
    ["今天天气", "今天阴天，降雨概率仅 5%。", "overcast"],
    ["今天会下雨吗", "今天有雾，不会有雷阵雨。", "fog"],
    ["weather", "Strong winds tomorrow.", "wind"],
    ["Merry Christmas!", "圣诞快乐！", "christmas"],
    ["新年快乐！", "Happy New Year!", "new-year"],
    ["春节快乐", "也祝你新春快乐！", "spring-festival"],
    ["Happy Lunar New Year", "春节快乐！", "spring-festival"],
    ["平安夜快乐", "也祝你节日快乐。", "christmas"],
    ["今天会下雨吗", "没有明显降雨。", undefined],
    ["weather forecast", "There is a 5% chance of rain.", undefined],
    ["给我写一首关于下雪的诗", "窗外下雪了。", undefined],
    ["用 CSS 实现下雨动画", "下雨。", undefined],
    ["今天天气怎么样", "我无法获取天气数据。", undefined],
    ["Christmas", "I'm here to help.", undefined],
    ["无关问题", "春节快乐！明天会下雪。", undefined],
  ])("%s / %s", (question, answer, expected) => {
    expect(matchScene(sceneIntent(question), answer, true)?.kind).toBe(
      expected,
    );
  });

  it("waits for a complete clause and scales snow density", () => {
    expect(
      matchScene(sceneIntent("weather tonight"), "Clear skies tonight.", false)
        ?.kind,
    ).toBe("night");
    const intent = sceneIntent("明天天气");
    expect(matchScene(intent, "明天下雪", false)).toBeNull();
    expect(matchScene(intent, "明天下雪概率仅有 5%。", false)).toBeNull();
    expect(
      matchScene(intent, "明天有大雪。出行", false)?.strength,
    ).toBeGreaterThan(matchScene(intent, "明天有小雪。", true)!.strength);
  });
});
