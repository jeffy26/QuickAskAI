type Holiday = "christmas" | "new-year" | "spring-festival";
type Weather =
  | "sunny"
  | "night"
  | "cloudy"
  | "overcast"
  | "fog"
  | "wind"
  | "rain"
  | "downpour"
  | "storm"
  | "snow";
export type Scene = { kind: Weather | Holiday; strength: number };

const holidays: [Holiday, RegExp][] = [
  [
    "spring-festival",
    /春节|除夕|大年(?:初[一二三四五六七八九十]|三十)|农历新年|过年|新春|拜年|[鼠牛虎兔龙蛇马羊猴鸡狗猪]年大吉|\b(?:chinese new year|lunar new year|spring festival)\b/i,
  ],
  ["christmas", /圣诞|平安夜|\b(?:christmas|x-?mas)\b/i],
  ["new-year", /元旦|跨年|新年|\bnew year(?:['’]s)?\b/i],
];
const days = [
  /今天|今日|今晚|今早|\b(?:today|tonight)\b/i,
  /明天|明日|明早|明晚|\btomorrow\b/i,
  /后天|\bday after tomorrow\b/i,
];
function day(text: string) {
  if (days[2].test(text)) return 2;
  return days.findIndex((pattern) => pattern.test(text));
}
const night =
  /夜间|夜里|晚上|今晚|明晚|夜晚|今夜|\b(?:tonight|night|overnight|evening)\b/i;
const weatherWords =
  /天气|气象|气温|温度|降水|降雨|预报|\b(?:weather|forecast|temperature)\b/i;
const conditions =
  /下[雨雪]|[小中大暴阵雷][雨雪]|雨天|雪天|有[雨雪雾]|晴天|晴朗|阴天|多云|刮风|大风|台风|雷暴|冷不冷|热不热|多少度|\b(?:rain(?:y|fall|ing|s)?|snow(?:y|fall|ing|s)?|sunny|cloudy|foggy|windy|storms?|cold|hot)\b/i;
const outdoor =
  /带伞|拿伞|穿什么|适合.{0,4}(?:户外|出门)|\b(?:umbrella|what to wear)\b/i;
const time =
  /周[末一二三四五六日天]|这几天|最近|现在|未来|下周|这周|下午|早上|\b(?:week|weekend|now|morning|afternoon)\b/i;
const technical =
  /代码|编程|调试|实现.{0,8}(?:效果|动画|特效)|接口|正则|翻译|英文怎么说|\b(?:css|python|javascript|code|api|translate)\b/i;
const creative =
  /写.{0,6}(?:诗|小说|故事|歌|文案)|画一|绘制|生成.{0,5}(?:图|动画)|\b(?:poem|draw|paint|story|lyrics|animation)\b/i;

export function sceneIntent(question: string) {
  const text = question.trim();
  if (!text || technical.test(text)) return null;
  const date = day(text);
  const direct = weatherWords.test(text);
  const condition = conditions.test(text);
  const activity = outdoor.test(text);
  const score =
    (direct ? 5 : 0) +
    (condition ? 3 : 0) +
    (activity ? 3 : 0) +
    (date >= 0 || time.test(text) || night.test(text) ? 2 : 0) +
    (/吗|么|怎么|如何|会不会|是否|要不要|[?？]|\b(?:will|is|do|should|what)\b/i.test(
      text,
    )
      ? 2
      : 0);
  if (score >= 5 && !creative.test(text))
    return { kind: "weather" as const, date, night: night.test(text) };
  const holiday = holidays.find(([, pattern]) => pattern.test(text));
  return holiday ? { kind: holiday[0] } : null;
}

// Prefer the requested period, then the most distinctive forecast in that period.
const forecasts: [Weather, RegExp, number][] = [
  [
    "storm",
    /雷阵雨|雷暴|雷电|雷雨|闪电|\b(?:thunderstorms?|thunder|lightning)\b/gi,
    9,
  ],
  [
    "snow",
    /降雪|下雪|飘雪|雨夹雪|雪花|阵雪|[小中大暴]雪|有雪|雪天|转雪|^雪$|\b(?:snow(?:y|fall|ing|s)?|blizzard|flurries|sleet)\b/gi,
    8,
  ],
  [
    "downpour",
    /大雨|暴雨|强降雨|倾盆|\b(?:heavy rain(?:fall)?|downpours?|torrential rain)\b/gi,
    7,
  ],
  [
    "rain",
    /阵雨|小雨|中雨|下雨|有雨|降雨|毛毛雨|雨天|细雨|转雨|^雨$|\b(?:rain(?:y|ing|fall|s)?|drizzl\w*|showers?)\b/gi,
    6,
  ],
  [
    "fog",
    /有雾|大雾|浓雾|薄雾|雾霾|起雾|\b(?:mist|misty|fog|foggy|haze|hazy)\b/gi,
    5,
  ],
  [
    "wind",
    /大风|强风|刮风|狂风|阵风|台风|\b(?:windy|strong winds?|gales?|gusty)\b/gi,
    4,
  ],
  [
    "cloudy",
    /多云|少云|晴间多云|晴转多云|\b(?:partly cloudy|partly sunny|scattered clouds?|cloudy)\b/gi,
    3,
  ],
  [
    "overcast",
    /阴天|转阴|阴间多云|(?:^|以|为|天|：)阴(?:$|为主)|\bovercast\b/gi,
    3,
  ],
  [
    "sunny",
    /晴(?:天|朗|好|空|间)?|阳光充足|阳光明媚|\b(?:sunny|sunshine|clear(?: skies)?)\b/gi,
    2,
  ],
];
const negative =
  /(?:没有|不会|不太可能|不易|无|并非|(?<!不)排除|极少|难以|不下|未见|无需担心|不|避免)(?:明显|出现|持续|任何|再|有|会|的|发生|大范围|强|降|下|雷|明显的)*$|\b(?:no|not|without|unlikely|won['’]t|isn['’]t|zero)(?:\s+(?:chance|signs?|of|likely|be|to|any|expected|heavy|light|a|will))*\s*$/i;
const unlikely =
  /(?:概率|可能性|几率)(?:非常|较|极|很|偏)?(?:低|小|不大)|\b(?:unlikely|low chance|little chance|not expected)\b/i;

function weatherScene(
  text: string,
  intent: { date: number; night: boolean },
): Scene | null {
  let best: Scene | null = null;
  let bestScore = -Infinity;
  let date = -1;
  let atNight = intent.night;
  for (const clause of text.split(/[。！；，、,;!\n]|[.](?=\s|$)/)) {
    const period = day(clause);
    if (period !== -1) date = period;
    if (night.test(clause)) atNight = true;
    else if (
      /白天|上午|中午|下午|\b(?:daytime|morning|afternoon)\b/i.test(clause) ||
      period !== -1
    )
      atNight = intent.night;
    if (intent.date !== -1 && date !== -1 && date !== intent.date) continue;
    if (
      /[?？]|无法(?:查询|获取|提供)|没有.{0,6}数据|could not (?:find|get)/i.test(
        clause,
      )
    )
      continue;
    const chance = clause.match(/(\d{1,3}(?:\.\d+)?)\s*[%％]/);
    for (const [kind, pattern, weight] of forecasts) {
      for (const match of clause.matchAll(pattern)) {
        const prefix = clause.slice(0, match.index);
        const suffix = clause.slice(match.index + match[0].length);
        if (
          negative.test(prefix.slice(-48).trimEnd()) ||
          (kind === "rain" && /雷$/.test(prefix)) ||
          /^(?:不会出现|不会发生|不大可能|\s+is unlikely|\s+is not expected)/i.test(
            suffix,
          )
        )
          continue;
        const precipitation = ["rain", "storm", "downpour", "snow"].includes(
          kind,
        );
        if (
          precipitation &&
          (unlikely.test(clause) || (chance && Number(chance[1]) <= 10))
        )
          continue;
        const score =
          weight +
          (date === intent.date && date !== -1 ? 12 : 0) +
          (/转\s*$/.test(prefix) || match[0].startsWith("转") ? 3 : 0) -
          (/可能|或有|\b(?:may|possible|might)\b/i.test(clause) ? 1 : 0);
        if (score <= bestScore) continue;
        bestScore = score;
        const strength = /暴雪|大雪|暴雨|blizzard|heavy snow/i.test(clause)
          ? 1.6
          : /零星|小雪|毛毛雨|小雨|light (?:snow|rain)/i.test(clause)
            ? 0.65
            : 1;
        best = { kind: kind === "sunny" && atNight ? "night" : kind, strength };
      }
    }
  }
  return best;
}

export function matchScene(
  intent: ReturnType<typeof sceneIntent>,
  answer: string,
  complete: boolean,
): Scene | null {
  if (!intent || !answer) return null;
  // Wait for a full sentence so later negation and probability qualifiers can arrive.
  const body = answer
    .slice(0, 4096)
    .replace(
      /\x60\x60\x60[\s\S]*?(?:\x60\x60\x60|$)|\x60[^\x60]*\x60|https?:\/\/\S+/g,
      "",
    )
    .replace(/[*_#]/g, "");
  const text =
    complete || /[a-z]\.$/i.test(body)
      ? body
      : body.slice(
          0,
          Math.max(
            ...["。", "！", "!", "\n", "？", "?", ". "].map((stop) =>
              body.lastIndexOf(stop),
            ),
          ) + 1,
        );
  if (!text.trim()) return null;
  if (intent.kind === "weather") return weatherScene(text, intent);
  const holiday = holidays.find(([kind]) => kind === intent.kind);
  if (
    holiday?.[1].test(text) ||
    /节日快乐|也祝你|同乐|万事如意|阖家幸福|\b(?:you too|same to you|happy holidays)\b/i.test(
      text,
    )
  )
    return { kind: intent.kind, strength: 1 };
  return null;
}
