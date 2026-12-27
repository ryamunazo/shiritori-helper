/* ==========================================================================
   初出しりとり索引台帳 — フロントエンドロジック (app.js)
   ・ブラウザメモリ＋localStorageによる 0ms 即時フィルタ・全文コピー・使用記録・バック(Undo)
   ・Google Apps Script (GAS) + スプレッドシート + Discord REST API 非同期連携
   ・新規漢字単語の遅延 kuromoji.js 形態素解析フォローアップ
   ========================================================================== */

const STORAGE_KEYS = {
  GAS_URL: "shiritori_gas_url",
  PASSCODE: "shiritori_passcode",
  WORDS_CACHE: "shiritori_words_cache_v1",
  LAST_SYNC: "shiritori_last_sync_v1",
  COPY_FULL: "shiritori_copy_full_v1",
  N_FILTER: "shiritori_n_filter_v1",
  SHOW_PCOLON: "shiritori_show_pcolon_v1",
};

// 参照画像準拠の五十音カラム構成（右→左：PCでは [LEFT_HALF (わ〜は)] + [RIGHT_HALF (な〜あ)] の10列一体、スマホでは上下2段に自動分割）
const GOJUON_LEFT_HALF_COLS = [
  {
    id: "col-wa",
    groups: [
      { color: "var(--k-wa)", items: ["わ", "ゐ", "ゑ", "を", "ん"] },
      { color: "var(--k-meta)", items: ["__N_END__"] },
    ],
  },
  {
    id: "col-ra",
    groups: [
      { color: "var(--k-ra)", items: ["ら", "り", "る", "れ", "ろ"] },
    ],
  },
  {
    id: "col-ya",
    groups: [
      { color: "var(--k-ya)", items: ["や", null, "ゆ", null, "よ"] },
    ],
  },
  {
    id: "col-ma-pa",
    groups: [
      { color: "var(--k-ma)", items: ["ま", "み", "む", "め", "も"] },
      { color: "var(--k-pa)", items: ["ぱ", "ぴ", "ぷ", "ぺ", "ぽ"] },
    ],
  },
  {
    id: "col-ha-ba",
    groups: [
      { color: "var(--k-ha)", items: ["は", "ひ", "ふ", "へ", "ほ"] },
      { color: "var(--k-ba)", items: ["ば", "び", "ぶ", "べ", "ぼ", "ゔ"] },
    ],
  },
];

const GOJUON_RIGHT_HALF_COLS = [
  {
    id: "col-na",
    groups: [
      { color: "var(--k-na)", items: ["な", "に", "ぬ", "ね", "の"] },
    ],
  },
  {
    id: "col-ta-da",
    groups: [
      { color: "var(--k-ta)", items: ["た", "ち", "つ", "て", "と"] },
      { color: "var(--k-da)", items: ["だ", "ぢ", "づ", "で", "ど"] },
    ],
  },
  {
    id: "col-sa-za",
    groups: [
      { color: "var(--k-sa)", items: ["さ", "し", "す", "せ", "そ"] },
      { color: "var(--k-za)", items: ["ざ", "じ", "ず", "ぜ", "ぞ"] },
    ],
  },
  {
    id: "col-ka-ga",
    groups: [
      { color: "var(--k-ka)", items: ["か", "き", "く", "け", "こ"] },
      { color: "var(--k-ga)", items: ["が", "ぎ", "ぐ", "げ", "ご"] },
    ],
  },
  {
    id: "col-a",
    groups: [
      { color: "var(--k-a)", items: ["あ", "い", "う", "え", "お"] },
    ],
  },
];

const SUB_PHONETIC_ITEMS = [
  { ch: "ー", color: "var(--k-sub)" },
  { ch: "っ", color: "var(--k-ta)" },
  { ch: "ゃ", color: "var(--k-ya)" },
  { ch: "ゅ", color: "var(--k-ya)" },
  { ch: "ょ", color: "var(--k-ya)" },
  { ch: "ぁ", color: "var(--k-a)" },
  { ch: "ぃ", color: "var(--k-a)" },
  { ch: "ぅ", color: "var(--k-a)" },
  { ch: "ぇ", color: "var(--k-a)" },
  { ch: "ぉ", color: "var(--k-a)" },
  { ch: "ゎ", color: "var(--k-wa)" },
];

const KANA_COLOR_MAP = (() => {
  const m = new Map();
  [...GOJUON_LEFT_HALF_COLS, ...GOJUON_RIGHT_HALF_COLS].forEach((col) => {
    col.groups.forEach((g) => {
      g.items.forEach((ch) => {
        if (ch) m.set(ch, g.color);
      });
    });
  });
  SUB_PHONETIC_ITEMS.forEach((item) => m.set(item.ch, item.color));
  m.set("__UNSET__", "var(--k-meta)");
  return m;
})();

const ALL_DEFINED_KANA = new Set(
  Array.from(KANA_COLOR_MAP.keys()).filter((k) => !k.startsWith("__"))
);

const VALID_KANA_SET = new Set(
  Array.from(
    "あいうえおかきくけこさしすせそたちつてとなにのぬねのはひふへほ" +
    "まみむめもやゆよらりるれろわゐゑをん" +
    "がぎぐげござじずぜぞだぢづでどばびぶべぼゔ" +
    "ぱぴぷぺぽぁぃぅぇぉっゃゅょゎー"
  )
);

const ENGLISH_DICT = {
  mv: "えむぶい", pv: "ぴーぶい", sns: "えすえぬえす", bgm: "びーじーえむ",
  vs: "ぶいえす", ng: "えぬじー", ok: "おーけー", op: "おーぴー", ed: "いーでぃー",
  cm: "しーえむ", tv: "てれび", cd: "しーでぃー", dvd: "でぃーぶいでぃー", bd: "びーでぃー",
  pc: "ぴーしー", vr: "ぶいあーる", ar: "えーあーる", ai: "えーあい", ui: "ゆーあい",
  id: "あいでぃー", url: "ゆーあーるえる", hp: "えいちぴー", mp: "えむぴー",
  rpg: "あーるぴーじー", fps: "えふぴーえす", rta: "あーるてぃーえー", trpg: "てぃーあーるぴーじー",
  npc: "えぬぴーしー", dlc: "でぃーえるしー", ost: "おーえすてぃー", dj: "でぃーじぇー",
  mc: "えむしー", jk: "じぇーけー", ntr: "えぬてぃーあーる", ssr: "えすえすあーる",
  vtuber: "ぶいちゅーばー", youtuber: "ゆーちゅーばー", youtube: "ゆーちゅーぶ",
  vocaloid: "ぼーかろいど", miku: "みく", niconico: "にこにこ",
  discord: "でぃすこーど", twitter: "ついったー", google: "ぐーぐる", github: "ぎっとはぶ",
  minecraft: "まいんくらふと", pokemon: "ぽけもん", splatoon: "すぷらとぅーん",
  tiktok: "てぃっくとっく", instagram: "いんすたぐらむ", line: "らいん",
  apple: "あっぷる", bit: "びっと", atmosphere: "あともすふぃあ",
  ver: "ばーじょん", feat: "ふぃーちゃりんぐ", remix: "りみっくす", live: "らいぶ",
  music: "みゅーじっく", song: "そんぐ", video: "びでお", game: "げーむ",
  world: "わーるど", star: "すたー", moon: "むーん", night: "ないと", day: "でい",
  love: "らぶ", heart: "はーと", dream: "どりーむ", sky: "すかい", blue: "ぶるー",
  red: "れっど", black: "ぶらっく", white: "ほわいと", dark: "だーく", light: "らいと",
  time: "たいむ", life: "らいふ", dead: "でっど", girl: "がーる", boy: "ぼーい",
  king: "きんぐ", queen: "くいーん", hero: "ひーろー", magic: "まじっく",
  ice: "あいす", pitcher: "ぴっちゃー", yeah: "いえー", site: "さいと",
  my: "まい", telepathy: "てれぱしー", loser: "るーざー", bait: "べいと",
  bottles: "ぼとるず", of: "おぶ", beer: "びあ", kappo: "かっぽ",
  miko: "みこ", tendoshi: "てんどし", at: "あっと", in: "いん",
  the: "ざ", and: "あんど", for: "ふぉー", you: "ゆー", me: "みー",
  let: "れっと", show: "しょー", with: "うぃず", from: "ふろむ",
};

const ROMAJI_TABLE = [
  ["ltsu", "っ"], ["xtsu", "っ"],
  ["kya", "きゃ"], ["kyu", "きゅ"], ["kyo", "きょ"],
  ["sha", "しゃ"], ["shu", "しゅ"], ["sho", "しょ"], ["shi", "し"],
  ["cha", "ちゃ"], ["chu", "ちゅ"], ["cho", "ちょ"], ["chi", "ち"],
  ["tsu", "つ"],
  ["nya", "にゃ"], ["nyu", "にゅ"], ["nyo", "にょ"],
  ["hya", "ひゃ"], ["hyu", "ひゅ"], ["hyo", "ひょ"],
  ["mya", "みゃ"], ["myu", "みゅ"], ["myo", "みょ"],
  ["rya", "りゃ"], ["ryu", "りゅ"], ["ryo", "りょ"],
  ["gya", "ぎゃ"], ["gyu", "ぎゅ"], ["gyo", "ぎょ"],
  ["ja", "じゃ"], ["ju", "じゅ"], ["jo", "じょ"], ["ji", "じ"],
  ["bya", "びゃ"], ["byu", "びゅ"], ["byo", "びょ"],
  ["pya", "ぴゃ"], ["pyu", "ぴゅ"], ["pyo", "ぴょ"],
  ["fa", "ふぁ"], ["fi", "ふぃ"], ["fe", "ふぇ"], ["fo", "ふぉ"], ["fu", "ふ"],
  ["va", "ゔぁ"], ["vi", "ゔぃ"], ["vu", "ゔ"], ["ve", "ゔぇ"], ["vo", "ゔぉ"],
  ["ka", "か"], ["ki", "き"], ["ku", "く"], ["ke", "け"], ["ko", "こ"],
  ["sa", "さ"], ["si", "し"], ["su", "す"], ["se", "せ"], ["so", "そ"],
  ["ta", "た"], ["ti", "ち"], ["tu", "つ"], ["te", "て"], ["to", "と"],
  ["na", "な"], ["ni", "に"], ["nu", "ぬ"], ["ne", "ね"], ["no", "の"],
  ["ha", "は"], ["hi", "ひ"], ["hu", "ふ"], ["he", "へ"], ["ho", "ほ"],
  ["ma", "ま"], ["mi", "み"], ["mu", "む"], ["me", "め"], ["mo", "も"],
  ["ya", "や"], ["yu", "ゆ"], ["yo", "よ"],
  ["ra", "ら"], ["ri", "り"], ["ru", "る"], ["re", "れ"], ["ro", "ろ"],
  ["wa", "わ"], ["wo", "を"],
  ["ga", "が"], ["gi", "ぎ"], ["gu", "ぐ"], ["ge", "げ"], ["go", "ご"],
  ["za", "ざ"], ["zi", "じ"], ["zu", "ず"], ["ze", "ぜ"], ["zo", "ぞ"],
  ["da", "だ"], ["di", "ぢ"], ["du", "づ"], ["de", "で"], ["do", "ど"],
  ["ba", "ば"], ["bi", "び"], ["bu", "ぶ"], ["be", "べ"], ["bo", "ぼ"],
  ["pa", "ぱ"], ["pi", "ぴ"], ["pu", "ぷ"], ["pe", "ぺ"], ["po", "ぽ"],
  ["a", "あ"], ["i", "い"], ["u", "う"], ["e", "え"], ["o", "お"],
];

const PHONICS_RULES = [
  ["tion", "しょん"], ["sion", "じょん"], ["ight", "あいと"], ["ough", "おー"],
  ["ious", "あす"], ["eous", "あす"], ["ment", "めんと"], ["ness", "ねす"],
  ["able", "えいぶる"], ["ible", "いぶる"], ["less", "れす"], ["ful", "ふる"],
  ["ing", "いんぐ"], ["tch", "っち"], ["dge", "っじ"], ["sch", "しゅ"],
  ["ph", "ふ"], ["sh", "しゅ"], ["ch", "ち"], ["th", "す"], ["wh", "ほわ"],
  ["ck", "っく"], ["qu", "く"], ["ng", "んぐ"], ["kn", "ぬ"], ["wr", "ら"],
  ["ee", "いー"], ["ea", "いー"], ["oo", "うー"], ["ai", "えい"], ["ay", "えい"],
  ["au", "おー"], ["aw", "おー"], ["ou", "あう"], ["ow", "おう"], ["oi", "おい"],
  ["oy", "おい"], ["ie", "いー"], ["ei", "えい"], ["ar", "あー"], ["er", "あー"],
  ["ir", "あー"], ["or", "おー"], ["ur", "あー"],
  ["a", "あ"], ["b", "ぶ"], ["c", "く"], ["d", "ど"], ["e", "え"],
  ["f", "ふ"], ["g", "ぐ"], ["h", "は"], ["i", "い"], ["j", "じ"],
  ["k", "く"], ["l", "る"], ["m", "む"], ["n", "ん"], ["o", "お"],
  ["p", "ぷ"], ["q", "く"], ["r", "る"], ["s", "す"], ["t", "と"],
  ["u", "う"], ["v", "ぶ"], ["w", "う"], ["x", "くす"], ["y", "い"], ["z", "ず"],
];

function tryRomajiToHira(word) {
  const s = word.toLowerCase();
  if (!/^[a-z]+$/.test(s)) return null;
  const out = [];
  let i = 0;
  while (i < s.length) {
    if (i + 1 < s.length && s[i] === s[i + 1] && !"aeioun".includes(s[i])) {
      out.push("っ");
      i++;
      continue;
    }
    if (s[i] === "n") {
      if (i + 1 === s.length || (!"aeiouy".includes(s[i + 1]) && s[i + 1] !== "n")) {
        out.push("ん");
        i++;
        continue;
      }
      if (i + 1 < s.length && s[i + 1] === "n") {
        out.push("ん");
        i += 2;
        continue;
      }
    }
    let matched = false;
    for (const [rom, kana] of ROMAJI_TABLE) {
      if (s.startsWith(rom, i)) {
        out.push(kana);
        i += rom.length;
        matched = true;
        break;
      }
    }
    if (!matched) return null;
  }
  return out.join("");
}

function approxEnglishPhonics(word) {
  let s = word.toLowerCase();
  if (s.length >= 4 && s.endsWith("e") && !"aeiouy".includes(s[s.length - 2])) {
    s = s.slice(0, -1);
  }
  const out = [];
  let i = 0;
  while (i < s.length) {
    let matched = false;
    for (const [pat, kana] of PHONICS_RULES) {
      if (s.startsWith(pat, i)) {
        out.push(kana);
        i += pat.length;
        matched = true;
        break;
      }
    }
    if (!matched) i++;
  }
  return normalizeReading(out.join(""));
}

function englishSegmentToHira(seg) {
  const lowWhole = seg.toLowerCase();
  if (ENGLISH_DICT[lowWhole]) return ENGLISH_DICT[lowWhole];
  const parts = seg.match(/[A-Z]+(?=[A-Z][a-z]|$)|[A-Z]?[a-z]+|[A-Z]+/g) || [seg];
  return parts
    .map((part) => {
      const low = part.toLowerCase();
      if (ENGLISH_DICT[low]) return ENGLISH_DICT[low];
      if (part === part.toUpperCase() && part.length >= 1 && part.length <= 4) {
        return Array.from(low).map((c) => LETTER_MAP[c] || "").join("");
      }
      const rom = tryRomajiToHira(low);
      if (rom) return rom;
      const ph = approxEnglishPhonics(low);
      return ph || Array.from(low).map((c) => LETTER_MAP[c] || "").join("");
    })
    .join("");
}

const LETTER_MAP = {
  a: "えー", b: "びー", c: "しー", d: "でぃー", e: "いー", f: "えふ",
  g: "じー", h: "えいち", i: "あい", j: "じぇー", k: "けー", l: "える",
  m: "えむ", n: "えぬ", o: "おー", p: "ぴー", q: "きゅー", r: "あーる",
  s: "えす", t: "てぃー", u: "ゆー", v: "ぶい", w: "だぶりゅー",
  x: "えっくす", y: "わい", z: "ぜっと", "β": "べーた", "α": "あるふぁ",
};

const DIGIT_MAP = ["ぜろ", "いち", "に", "さん", "よん", "ご", "ろく", "なな", "はち", "きゅう"];

const state = {
  gasUrl: localStorage.getItem(STORAGE_KEYS.GAS_URL) || "",
  passcode: localStorage.getItem(STORAGE_KEYS.PASSCODE) || "",
  words: [],
  lastSyncedAt: localStorage.getItem(STORAGE_KEYS.LAST_SYNC) || "",
  activeView: "index", // "index" | "used"
  axis: "head1", // "head1" | "head2" | "tail1" | "pre_n_char"
  kanaGroup: "all", // "all" | "seion" | "dakuon" | "special"
  head2First: null, // 頭2文字モードで選択中の1文字目
  selectedKana: null, // null = 全件, string = 特定文字（head2時は2文字目）, "__UNSET__" = 未設定
  nFilter: localStorage.getItem(STORAGE_KEYS.N_FILTER) || "all", // "all" | "no_n" | "only_n"
  copyFull: localStorage.getItem(STORAGE_KEYS.COPY_FULL) !== "0",
  pinMatrix: localStorage.getItem("shiritori_pin_matrix_v1") === "1",
  showPcolonBtn: localStorage.getItem(STORAGE_KEYS.SHOW_PCOLON) === "1",
  wordFocusOpen: false,
  bulkDrafts: [], // 一括登録プレビュー行配列
  quickSearch: "",
  usedSearch: "",
  usedSort: "used_desc",
  undoStack: [], // [{ id, prevUsedAt, label }]
  pendingRequests: 0,
  kuromojiTokenizer: null,
  kuromojiLoadingPromise: null,
};

// ============================================================================
// かな正規化・読み算出ユーティリティ
// ============================================================================

function halfwidthKanaToFull(str) {
  const kanaMap = {
    "ｶﾞ": "ガ", "ｷﾞ": "ギ", "ｸﾞ": "グ", "ｹﾞ": "ゲ", "ｺﾞ": "ゴ",
    "ｻﾞ": "ザ", "ｼﾞ": "ジ", "ｽﾞ": "ズ", "ｾﾞ": "ゼ", "ｿﾞ": "ゾ",
    "ﾀﾞ": "ダ", "ﾁﾞ": "ヂ", "ﾂﾞ": "ヅ", "ﾃﾞ": "デ", "ﾄﾞ": "ド",
    "ﾊﾞ": "バ", "ﾋﾞ": "ビ", "ﾌﾞ": "ブ", "ﾍﾞ": "ベ", "ﾎﾞ": "ボ",
    "ﾊﾟ": "パ", "ﾋﾟ": "ピ", "ﾌﾟ": "プ", "ﾍﾟ": "ペ", "ﾎﾟ": "ポ",
    "ｳﾞ": "ヴ", "ﾜﾞ": "ヷ", "ｦﾞ": "ヺ",
    "ｱ": "ア", "ｲ": "イ", "ｳ": "ウ", "ｴ": "エ", "ｵ": "オ",
    "ｶ": "カ", "ｷ": "キ", "ｸ": "ク", "ｹ": "ケ", "ｺ": "コ",
    "ｻ": "サ", "ｼ": "シ", "ｽ": "ス", "ｾ": "セ", "ｿ": "ソ",
    "ﾀ": "タ", "ﾁ": "チ", "ﾂ": "ツ", "ﾃ": "テ", "ﾄ": "ト",
    "ﾅ": "ナ", "ﾆ": "ニ", "ﾇ": "ヌ", "ﾈ": "ネ", "ﾉ": "ノ",
    "ﾊ": "ハ", "ﾋ": "ヒ", "ﾌ": "フ", "ﾍ": "ヘ", "ﾎ": "ホ",
    "ﾏ": "マ", "ﾐ": "ミ", "ﾑ": "ム", "ﾒ": "メ", "ﾓ": "モ",
    "ﾔ": "ヤ", "ﾕ": "ユ", "ﾖ": "ヨ",
    "ﾗ": "ラ", "ﾘ": "リ", "ﾙ": "ル", "ﾚ": "レ", "ﾛ": "ロ",
    "ﾜ": "ワ", "ｦ": "ヲ", "ﾝ": "ン",
    "ｧ": "ァ", "ｨ": "ィ", "ｩ": "ゥ", "ｪ": "ェ", "ｫ": "ォ",
    "ｯ": "ッ", "ｬ": "ャ", "ｭ": "ュ", "ｮ": "ョ", "ｰ": "ー",
  };
  const reg = new RegExp("(" + Object.keys(kanaMap).join("|") + ")", "g");
  return String(str || "").replace(reg, (m) => kanaMap[m] || m);
}

function kataToHira(str) {
  return halfwidthKanaToFull(str)
    .replace(/ヴ/g, "ゔ")
    .replace(/[\u30a1-\u30f6]/g, (m) => String.fromCharCode(m.charCodeAt(0) - 0x60));
}

function normalizeReading(str) {
  let s = kataToHira(String(str || "").normalize("NFC"));
  s = s.replace(/([ぁ-んゔ])[〜～~]+/g, "$1ー");
  s = s.replace(/ー+/g, "ー");
  return Array.from(s)
    .filter((ch) => VALID_KANA_SET.has(ch))
    .join("");
}

function computeReadingMetrics(readingStr) {
  const reading = normalizeReading(readingStr);
  const chars = Array.from(reading);
  const head1 = chars.length >= 1 ? chars[0] : "";
  const head2 = chars.length >= 2 ? chars[0] + chars[1] : head1;
  const tail1 = chars.length >= 1 ? chars[chars.length - 1] : "";
  const ends_with_n = tail1 === "ん";
  const pre_n_char = ends_with_n && chars.length >= 2 ? chars[chars.length - 2] : "";
  return { reading, head1, head2, tail1, ends_with_n, pre_n_char };
}

function numberToHiragana(numStr) {
  if (!/^\d+$/.test(numStr)) return "";
  if (numStr.length > 1 && numStr.startsWith("0")) {
    return Array.from(numStr).map((d) => DIGIT_MAP[Number(d)]).join("");
  }
  const n = Number(numStr);
  if (n === 0) return "ぜろ";
  if (n > 99999999) {
    return Array.from(numStr).map((d) => DIGIT_MAP[Number(d)]).join("");
  }
  const under10000 = (v) => {
    let out = "";
    const th = Math.floor(v / 1000);
    let rem = v % 1000;
    if (th) {
      out += th === 1 ? "せん" : th === 3 ? "さんぜん" : th === 8 ? "はっせん" : DIGIT_MAP[th] + "せん";
    }
    const hu = Math.floor(rem / 100);
    rem %= 100;
    if (hu) {
      out += hu === 1 ? "ひゃく" : hu === 3 ? "さんびゃく" : hu === 6 ? "ろっぴゃく" : hu === 8 ? "はっぴゃく" : DIGIT_MAP[hu] + "ひゃく";
    }
    const te = Math.floor(rem / 10);
    const on = rem % 10;
    if (te) out += te === 1 ? "じゅう" : DIGIT_MAP[te] + "じゅう";
    if (on) out += DIGIT_MAP[on];
    return out;
  };
  const man = Math.floor(n / 10000);
  const low = n % 10000;
  return (man ? under10000(man) + "まん" : "") + (low ? under10000(low) : "");
}

function splitMainAndNotes(rawText) {
  const lines = String(rawText || "").replace(/\r\n/g, "\n").split("\n");
  const mainLines = [];
  const noteLines = [];
  const hints = [];

  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    if (trimmed.startsWith("-#")) {
      const body = trimmed.slice(2).trim();
      const m = body.match(/^[（(]([^)）]+)[)）]$/);
      if (m) hints.push(m[1].trim());
      noteLines.push(body);
    } else if (idx === 0) {
      mainLines.push(trimmed);
    } else {
      noteLines.push(trimmed);
    }
  });

  const main_text = mainLines[0] || (lines[0] || "").trim();
  return { main_text, note: noteLines.join(" / "), hints };
}

function loadKuromojiTokenizer() {
  if (state.kuromojiTokenizer) return Promise.resolve(state.kuromojiTokenizer);
  if (state.kuromojiLoadingPromise) return state.kuromojiLoadingPromise;

  state.kuromojiLoadingPromise = new Promise((resolve, reject) => {
    const build = () => {
      if (!window.kuromoji) {
        reject(new Error("kuromoji.js が読み込めませんでした"));
        return;
      }
      window.kuromoji
        .builder({ dicPath: "https://cdn.jsdelivr.net/npm/kuromoji@0.1.2/dict/" })
        .build((err, tokenizer) => {
          if (err) {
            state.kuromojiLoadingPromise = null;
            reject(err);
          } else {
            state.kuromojiTokenizer = tokenizer;
            resolve(tokenizer);
          }
        });
    };

    if (window.kuromoji) {
      build();
      return;
    }
    const script = document.createElement("script");
    script.src = "https://cdn.jsdelivr.net/npm/kuromoji@0.1.2/build/kuromoji.js";
    script.onload = build;
    script.onerror = () => {
      state.kuromojiLoadingPromise = null;
      reject(new Error("kuromoji CDN 接続失敗"));
    };
    document.head.appendChild(script);
  });

  return state.kuromojiLoadingPromise;
}

async function analyzeRawTextReadingAsync(rawText, useKuromojiIfNeeded = true) {
  const { main_text, note, hints } = splitMainAndNotes(rawText);
  let s = main_text
    .normalize("NFC")
    .replace(/\[([^\]]+)\]\(https?:\/\/[^\s)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/伊っ達さ/g, "いっだてさ");

  if (hints.length > 0) {
    const hintHira = normalizeReading(hints[0]);
    if (hintHira && !/[가-힣]/.test(s) && !/^[A-Za-z]+[一-龠々]/.test(s) && !/\d{2,}/.test(s)) {
      return { main_text, note, ...computeReadingMetrics(hintHira), reading_verified: true };
    }
    if (hintHira && /[가-힣]/.test(s)) s = s.replace(/[가-힣]+/, hintHira);
    else if (hintHira && /^[A-Za-z]+[一-龠々]/.test(s)) s = s.replace(/^[A-Za-z]+[一-龠々]/, hintHira);
    else if (hintHira && /\d{2,}/.test(s)) s = s.replace(/\d{2,}/, hintHira);
  }

  s = s.replace(/(?:^|\s)[〜～~]([^〜～~]+)[〜～~](?=\s|$)/g, " $1 ");
  s = halfwidthKanaToFull(s);
  s = s.replace(/([ぁ-んァ-ヶー一-龠々])[〜～~]+/g, "$1ー");

  let tailOverride = "";
  const mTail = s.match(/[（(][-ー]([ぁ-んァ-ヶー]+)[)）]\s*$/);
  if (mTail) {
    tailOverride = normalizeReading(mTail[1]);
    s = s.slice(0, mTail.index).replace(/[ー\s]+$/, "");
  }

  const mParen = s.match(/^([^\s()（）]+?)[（(]([ぁ-んァ-ヶー\s　]+)[)）]$/);
  if (mParen) {
    const pRead = normalizeReading(mParen[2]);
    if (pRead) {
      return { main_text, note, ...computeReadingMetrics(pRead), reading_verified: true };
    }
  }

  s = s.replace(/[（(][A-Za-z\s]+[)）]/g, "");
  s = s.replace(/[Ａ-Ｚａ-ｚ０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));

  const hasKanji = /[一-龠々]/.test(s);
  let tokenizer = null;
  if (hasKanji && useKuromojiIfNeeded) {
    try {
      tokenizer = await loadKuromojiTokenizer();
    } catch (_) {
      tokenizer = null;
    }
  }

  const segments = s.match(/[A-Za-z]+|\d+|[α-ωΑ-Ω]|[^A-Za-z\dα-ωΑ-Ω]+/g) || [];
  const tokenReadings = [];

  for (const seg of segments) {
    if (/^[A-Za-z]+$/.test(seg)) {
      tokenReadings.push(englishSegmentToHira(seg));
    } else if (/^\d+$/.test(seg)) {
      tokenReadings.push(numberToHiragana(seg));
    } else if (LETTER_MAP[seg.toLowerCase()]) {
      tokenReadings.push(LETTER_MAP[seg.toLowerCase()]);
    } else if (tokenizer) {
      const toks = tokenizer.tokenize(seg);
      toks.forEach((t) => {
        if (t.reading && t.reading !== "*") {
          const r = normalizeReading(t.reading);
          if (r) tokenReadings.push(r);
        } else {
          const r = normalizeReading(t.surface_form);
          if (r) tokenReadings.push(r);
        }
      });
    } else {
      const r = normalizeReading(seg);
      if (r) tokenReadings.push(r);
    }
  }

  if (tailOverride) {
    if (tokenReadings.length > 0) tokenReadings[tokenReadings.length - 1] = tailOverride;
    else tokenReadings.push(tailOverride);
  }

  const metrics = computeReadingMetrics(tokenReadings.join(""));
  return {
    main_text,
    note,
    ...metrics,
    reading_verified: metrics.reading.length > 0 && (!hasKanji || Boolean(tokenizer)),
  };
}

// ============================================================================
// 時刻・クリップボード・ストレージ・GAS通信
// ============================================================================

function formatNowJst() {
  const now = new Date();
  const jst = new Date(now.getTime() + (now.getTimezoneOffset() + 540) * 60000);
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${jst.getFullYear()}-${pad(jst.getMonth() + 1)}-${pad(jst.getDate())} ` +
    `${pad(jst.getHours())}:${pad(jst.getMinutes())}:${pad(jst.getSeconds())}`
  );
}

async function copyTextToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {
      // フォールバックへ
    }
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.top = "-9999px";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  ta.setSelectionRange(0, text.length);
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch (_) {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}

function saveWordsCache() {
  try {
    localStorage.setItem(STORAGE_KEYS.WORDS_CACHE, JSON.stringify(state.words));
    if (state.lastSyncedAt) {
      localStorage.setItem(STORAGE_KEYS.LAST_SYNC, state.lastSyncedAt);
    }
  } catch (_) {}
}

function loadWordsCache() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.WORDS_CACHE);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch (_) {
    return null;
  }
}

function updatePendingBadge(delta) {
  state.pendingRequests = Math.max(0, state.pendingRequests + delta);
  const el = document.getElementById("syncQueueStatus");
  if (el) {
    el.textContent = state.pendingRequests > 0
      ? `通信中: ${state.pendingRequests}`
      : "同期状態: 待機中";
  }
}

function showNotice(msg) {
  const strip = document.getElementById("noticeStrip");
  const text = document.getElementById("noticeText");
  text.textContent = msg;
  strip.hidden = false;
}

async function callGasApi(action, payload = {}) {
  if (!state.gasUrl) {
    throw new Error("GAS ウェブアプリURLが未設定です。「接続設定」から登録してください。");
  }
  updatePendingBadge(1);
  try {
    // text/plain で送信することで CORS プリフライト (OPTIONS) を発生させずに GAS へ到達させる
    const res = await fetch(state.gasUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action,
        passcode: state.passcode,
        ...payload,
      }),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    if (!data.ok) {
      throw new Error(data.error || "GAS API エラー");
    }
    return data;
  } finally {
    updatePendingBadge(-1);
  }
}

// ============================================================================
// 初期化・データロード
// ============================================================================

function normalizeWordRecord(w) {
  const m = computeReadingMetrics(w.reading || "");
  return {
    id: String(w.id || ""),
    status: w.status === "used" ? "used" : "unused",
    raw_text: String(w.raw_text || ""),
    main_text: String(w.main_text || splitMainAndNotes(w.raw_text || "").main_text),
    note: String(w.note !== undefined ? w.note : splitMainAndNotes(w.raw_text || "").note),
    reading: m.reading,
    head1: m.head1,
    head2: m.head2,
    tail1: m.tail1,
    ends_with_n: m.ends_with_n,
    pre_n_char: m.pre_n_char,
    posted_at: String(w.posted_at || ""),
    used_at: String(w.used_at || ""),
    origin_channel_id: String(w.origin_channel_id || ""),
    origin_message_id: String(w.origin_message_id || ""),
    forwarded_message_id: String(w.forwarded_message_id || ""),
    reading_verified: w.reading_verified !== false,
  };
}

async function initApp() {
  document.getElementById("chkCopyFull").checked = state.copyFull;
  document.querySelectorAll("[data-nmode]").forEach((b) => {
    b.classList.toggle("is-active", b.getAttribute("data-nmode") === state.nFilter);
  });
  const pinChk = document.getElementById("chkPinMatrix");
  if (pinChk) pinChk.checked = state.pinMatrix;
  document.body.classList.toggle("is-pin-matrix", state.pinMatrix);
  applyPcolonVisibilityUI();
  bindEvents();

  // 1. まず localStorage キャッシュがあれば 0ms で即時描画
  const cached = loadWordsCache();
  if (cached && cached.length > 0) {
    state.words = cached.map(normalizeWordRecord);
    renderAll();
  }

  updateConnectionFooter();

  // 2. GAS 設定済ならバックグラウンドで最新リストを取得
  if (state.gasUrl) {
    try {
      const data = await callGasApi("list");
      state.words = (data.words || []).map(normalizeWordRecord);
      if (data.last_synced_at) state.lastSyncedAt = data.last_synced_at;
      saveWordsCache();
      renderAll();
    } catch (err) {
      showNotice(`スプレッドシート接続エラー: ${err.message}`);
    }
    return;
  }

  // 3. GAS 未設定かつローカルプレビュー環境なら seed_words.json を自動読込
  const isLocalHost = ["localhost", "127.0.0.1", ""].includes(window.location.hostname);
  if ((!cached || cached.length === 0) && isLocalHost) {
    try {
      const res = await fetch("./data/seed_words.json");
      if (res.ok) {
        const seed = await res.json();
        state.words = (seed.words || []).map(normalizeWordRecord);
        saveWordsCache();
        renderAll();
        return;
      }
    } catch (_) {}
  }

  renderAll();
  if (!state.gasUrl && !isLocalHost) {
    openModal("settingsModal");
  }
}

function updateConnectionFooter() {
  const el = document.getElementById("connectionModeLabel");
  if (state.gasUrl) {
    el.textContent = "接続先: Googleスプレッドシート (GAS連携有効)";
  } else {
    el.textContent = "接続先: 端末ローカルモード（「接続設定」からスプレッドシート連携を有効化できます）";
  }
}

// ============================================================================
// 集計・画面レンダリング（0ms メモリ処理）
// ============================================================================

function getEligibleUnusedWordsForMatrix() {
  return state.words.filter((w) => {
    if (w.status !== "unused") return false;
    if (state.axis === "pre_n_char") {
      return w.ends_with_n;
    }
    if (state.nFilter === "no_n" && w.ends_with_n) return false;
    if (state.nFilter === "only_n" && !w.ends_with_n) return false;
    return true;
  });
}

function getAxisCharOfWord(word) {
  if (state.axis === "head1") return word.head1 || "";
  if (state.axis === "head2") {
    if (!state.head2First) return word.head1 || "";
    const chars = Array.from(word.reading || "");
    return chars.length >= 2 ? chars[1] : "";
  }
  if (state.axis === "tail1") return word.tail1 || "";
  if (state.axis === "pre_n_char") return word.pre_n_char || "";
  return "";
}

function renderAll() {
  renderHeaderMetrics();
  if (state.activeView === "index") {
    renderMatrices();
    renderUnusedWordList();
  } else {
    renderUsedLedger();
  }
}

function renderHeaderMetrics() {
  let unusedCount = 0;
  let unusedNCount = 0;
  let usedCount = 0;

  for (const w of state.words) {
    if (w.status === "used") {
      usedCount++;
    } else {
      unusedCount++;
      if (w.ends_with_n) unusedNCount++;
    }
  }

  document.getElementById("metricUnused").textContent = String(unusedCount);
  document.getElementById("metricUnusedN").textContent = String(unusedNCount);
  document.getElementById("metricUsed").textContent = String(usedCount);

  const syncWrap = document.getElementById("metricSyncTime");
  const syncSep = document.getElementById("syncTimeSep");
  if (state.lastSyncedAt) {
    document.getElementById("lastSyncLabel").textContent = state.lastSyncedAt.slice(5, 16);
    syncWrap.hidden = false;
    syncSep.hidden = false;
  } else {
    syncWrap.hidden = true;
    syncSep.hidden = true;
  }

  const nWrap = document.getElementById("wrapNFilter");
  if (nWrap) nWrap.hidden = state.axis === "pre_n_char";
}

function createSplitKanaCell(ch, cnt, color) {
  const isNEnd = ch === "__N_END__";
  const isUnset = ch === "__UNSET__";
  const labelChar = isNEnd ? "ん終" : isUnset ? "未" : ch;
  const isCompact = labelChar.length >= 2;
  const isSelected = state.selectedKana === ch;

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = [
    "split-kana-cell",
    cnt > 0 ? "has-stock" : "is-zero",
    isCompact ? "is-compact-lbl" : "",
    isSelected ? "is-selected" : "",
  ]
    .filter(Boolean)
    .join(" ");
  btn.style.setProperty("--cell-color", color);
  btn.innerHTML = `
    <span class="sk-num tabular">${cnt}</span>
    <span class="sk-char">${labelChar}</span>
  `;

  btn.addEventListener("click", () => {
    if (isNEnd) {
      // 「ん終」セルは 3状態フィルタの「ん終」トグル＋終わり絞り込み自動解除
      state.nFilter = state.nFilter === "only_n" ? "all" : "only_n";
      localStorage.setItem(STORAGE_KEYS.N_FILTER, state.nFilter);
      if (state.nFilter === "only_n" && state.axis === "tail1" && state.selectedKana && state.selectedKana !== "ん") {
        state.selectedKana = null;
      }
      document.querySelectorAll("[data-nmode]").forEach((b) => {
        b.classList.toggle("is-active", b.getAttribute("data-nmode") === state.nFilter);
      });
    } else if (state.axis === "head2" && !state.head2First) {
      // 頭2文字モード Step1: 1文字目を確定し、表を2文字目カウントへ切り替え
      state.head2First = ch;
      state.selectedKana = null;
      state.wordFocusOpen = false;
    } else if (state.selectedKana === ch) {
      state.selectedKana = null;
      state.wordFocusOpen = false;
    } else {
      state.selectedKana = ch;
      if (state.axis === "tail1" && ch !== "ん" && state.nFilter === "only_n") {
        state.nFilter = "all";
        localStorage.setItem(STORAGE_KEYS.N_FILTER, "all");
        document.querySelectorAll("[data-nmode]").forEach((b) => {
          b.classList.toggle("is-active", b.getAttribute("data-nmode") === "all");
        });
      }
      if (cnt > 0 && !state.pinMatrix && window.innerWidth < 780) {
        state.wordFocusOpen = true;
      }
    }
    syncFocusModeUI();
    renderMatrices();
    renderUnusedWordList();
    const listEl = document.getElementById("unusedWordList");
    if (listEl) listEl.scrollTop = 0;
  });
  return btn;
}

function syncFocusModeUI() {
  const ws = document.getElementById("viewIndex");
  const reopenBtn = document.getElementById("btnReopenMatrix");
  const active = Boolean(state.wordFocusOpen && !state.pinMatrix && state.selectedKana);
  if (ws) ws.classList.toggle("is-word-focused", active);
  if (reopenBtn) reopenBtn.hidden = !active;
}

function buildHalfBoardElement(colsDef, counts, unusedNTotal, extraClass = "") {
  const half = document.createElement("div");
  half.className = ("gojuon-half " + extraClass).trim();

  for (const colDef of colsDef) {
    const colEl = document.createElement("div");
    colEl.className = "gojuon-col";

    for (const grp of colDef.groups) {
      const box = document.createElement("div");
      box.className = "kana-box-group";

      for (const ch of grp.items) {
        if (!ch) {
          const blank = document.createElement("div");
          blank.className = "kana-blank-cell";
          blank.setAttribute("aria-hidden", "true");
          box.appendChild(blank);
          continue;
        }
        const cnt = ch === "__N_END__" ? unusedNTotal : (counts.get(ch) || 0);
        box.appendChild(createSplitKanaCell(ch, cnt, grp.color));
      }

      colEl.appendChild(box);
    }

    half.appendChild(colEl);
  }

  return half;
}

function renderMatrices() {
  const container = document.getElementById("matricesContainer");
  let eligible = getEligibleUnusedWordsForMatrix();

  // 頭2文字モードのステップ案内バー更新
  const h2Bar = document.getElementById("head2StepBar");
  const h2Text = document.getElementById("head2StepText");
  const h2Back = document.getElementById("btnHead2Back");
  if (h2Bar) {
    const showStep2 = state.axis === "head2" && Boolean(state.head2First);
    h2Bar.hidden = !showStep2;
    if (showStep2) {
      const d1 = state.head2First === "__UNSET__" ? "未確定" : state.head2First;
      h2Text.textContent = `頭二字：${d1}○`;
      eligible = eligible.filter((w) =>
        state.head2First === "__UNSET__"
          ? !w.head1 || !ALL_DEFINED_KANA.has(w.head1)
          : w.head1 === state.head2First
      );
    }
  }

  const unusedNTotal = state.words.filter((w) => w.status === "unused" && w.ends_with_n).length;

  const counts = new Map();
  let unsetCount = 0;

  for (const w of eligible) {
    const ch = getAxisCharOfWord(w);
    if (!ch || !ALL_DEFINED_KANA.has(ch)) {
      unsetCount++;
    } else {
      counts.set(ch, (counts.get(ch) || 0) + 1);
    }
  }

  const totalEl = document.getElementById("matrixTotalCount");
  if (totalEl) {
    totalEl.textContent = String(eligible.length);
  }

  // 細幅2タブの件数更新＆初期属性セット
  const matrixPane = document.getElementById("matrixPane");
  if (matrixPane && !matrixPane.getAttribute("data-mhalf")) {
    matrixPane.setAttribute("data-mhalf", "right");
  }
  const sumCols = (colsDef) => {
    let s = 0;
    colsDef.forEach((c) => c.groups.forEach((g) => g.items.forEach((ch) => {
      if (ch && ch !== "__N_END__") s += counts.get(ch) || 0;
    })));
    return s;
  };
  const rightSum = sumCols(GOJUON_RIGHT_HALF_COLS);
  const leftSum = sumCols(GOJUON_LEFT_HALF_COLS);
  const tabRight = document.querySelector('.mhalf-btn[data-mhalf="right"]');
  const tabLeft = document.querySelector('.mhalf-btn[data-mhalf="left"]');
  if (tabRight) tabRight.textContent = `あ〜な・濁音 (${rightSum})`;
  if (tabLeft) tabLeft.textContent = `は〜わ・半濁・ん終 (${leftSum})`;

  const frag = document.createDocumentFragment();

  // 1. メイン五十音表
  const mainBoard = document.createElement("div");
  mainBoard.className = "gojuon-main-board";
  mainBoard.appendChild(buildHalfBoardElement(GOJUON_LEFT_HALF_COLS, counts, unusedNTotal, "gojuon-half-left"));
  mainBoard.appendChild(buildHalfBoardElement(GOJUON_RIGHT_HALF_COLS, counts, unusedNTotal, "gojuon-half-right"));
  frag.appendChild(mainBoard);

  // 2. 補助バー：長音・促音・拗音（必ず 6列×2段 = 12枠 に揃えて余り改行を防ぐ）
  const subPanel = document.createElement("div");
  subPanel.className = "sub-phonetic-panel";
  const subGrid = document.createElement("div");
  subGrid.className = "sub-phonetic-grid";

  for (const item of SUB_PHONETIC_ITEMS) {
    const cnt = counts.get(item.ch) || 0;
    subGrid.appendChild(createSplitKanaCell(item.ch, cnt, item.color));
  }
  if (unsetCount > 0) {
    subGrid.appendChild(createSplitKanaCell("__UNSET__", unsetCount, "var(--k-meta)"));
  } else {
    const slot = document.createElement("div");
    slot.className = "sub-empty-slot";
    slot.setAttribute("aria-hidden", "true");
    subGrid.appendChild(slot);
  }
  subPanel.appendChild(subGrid);
  frag.appendChild(subPanel);

  container.innerHTML = "";
  container.appendChild(frag);
}

function renderUnusedWordList() {
  const listEl = document.getElementById("unusedWordList");
  const titleEl = document.getElementById("selectedKanaTitle");
  const countEl = document.getElementById("selectedKanaCount");
  const clearBtn = document.getElementById("btnClearSelection");
  const wordsPane = document.getElementById("wordsPane");

  const axisName =
    state.axis === "head1"
      ? "頭文字"
      : state.axis === "head2"
      ? "頭二字"
      : state.axis === "tail1"
      ? "終わりの文字"
      : "ん直前の文字";

  const activeColor = state.selectedKana
    ? (KANA_COLOR_MAP.get(state.selectedKana) || "var(--accent-primary)")
    : state.axis === "head2" && state.head2First
    ? (KANA_COLOR_MAP.get(state.head2First) || "var(--accent-primary)")
    : "var(--accent-primary)";
  wordsPane.style.setProperty("--active-row-color", activeColor);

  if (state.selectedKana === "__N_END__") {
    titleEl.textContent = "「ん」終わりの保有単語（ん終）";
    clearBtn.hidden = false;
  } else if (state.axis === "head2" && state.head2First) {
    const d1 = state.head2First === "__UNSET__" ? "未" : state.head2First;
    const d2 = state.selectedKana ? (state.selectedKana === "__UNSET__" ? "未" : state.selectedKana) : "○";
    titleEl.textContent = `頭二字: 「${d1}${d2}」`;
    clearBtn.hidden = false;
  } else if (state.selectedKana) {
    const disp = state.selectedKana === "__UNSET__" ? "読み未確定" : `「${state.selectedKana}」`;
    titleEl.textContent = `${axisName}: ${disp}`;
    clearBtn.hidden = false;
  } else {
    titleEl.textContent =
      state.axis === "pre_n_char" || state.nFilter === "only_n"
        ? "「ん」終わりの保有単語"
        : "すべての保有単語";
    clearBtn.hidden = true;
  }

  const q = state.quickSearch.trim().toLowerCase();
  const qHira = normalizeReading(q);

  // 「ん終」セル直接選択時は「『ん』終わりを除く」チェックに関わらず全ん終わり未使用語を表示
  const basePool =
    state.selectedKana === "__N_END__"
      ? state.words.filter((w) => w.status === "unused" && w.ends_with_n)
      : getEligibleUnusedWordsForMatrix();

  const filtered = basePool
    .filter((w) => {
      if (state.axis === "head2" && state.head2First) {
        if (state.head2First === "__UNSET__") {
          if (w.head1 && ALL_DEFINED_KANA.has(w.head1)) return false;
        } else if (w.head1 !== state.head2First) {
          return false;
        }
      }
      if (state.selectedKana && state.selectedKana !== "__N_END__") {
        const ch = getAxisCharOfWord(w);
        if (state.selectedKana === "__UNSET__") {
          if (ch && ALL_DEFINED_KANA.has(ch)) return false;
        } else if (ch !== state.selectedKana) {
          return false;
        }
      }
      if (q) {
        const hay = `${w.raw_text} ${w.reading} ${w.head2} ${w.note}`.toLowerCase();
        if (!hay.includes(q) && (!qHira || !w.reading.includes(qHira))) {
          return false;
        }
      }
      return true;
    })
    .sort((a, b) => {
      if (a.reading !== b.reading) return a.reading.localeCompare(b.reading, "ja");
      return b.posted_at.localeCompare(a.posted_at);
    });

  countEl.textContent = `${filtered.length} 件`;

  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="empty-state">該当する保有単語はありません</div>`;
    return;
  }

  const frag = document.createDocumentFragment();

  for (const w of filtered) {
    const row = document.createElement("div");
    row.className = "word-item";
    row.setAttribute("role", "listitem");
    const wordKeyColor = KANA_COLOR_MAP.get(w.head1) || "var(--k-meta)";
    row.style.setProperty("--word-key-color", wordKeyColor);

    const endSummary = w.ends_with_n
      ? `→ ん (前:${w.pre_n_char || "-"})`
      : `→ ${w.tail1 || "-"}`;

    const verifyTagHtml = !w.reading_verified
      ? `<span class="phonetic-tag needs-check">読み確認</span>`
      : "";

    const nTagClass = w.ends_with_n ? "phonetic-tag is-n-end" : "phonetic-tag";

    const copyBtn = document.createElement("div");
    copyBtn.setAttribute("role", "button");
    copyBtn.tabIndex = 0;
    copyBtn.className = "word-copy-trigger";
    copyBtn.title = "クリックしてクリップボードへコピー＆使用記録";
    copyBtn.innerHTML = `
      <div class="word-row-main">
        <div class="word-title-group">
          <span class="kana-key-chip" style="--chip-color:${wordKeyColor};">${escapeHtml(w.head1 || "?")}</span>
          <span class="word-surface">${formatWordSurfaceHtml(w.main_text || w.raw_text)}</span>
        </div>
        <div class="word-tail-group tabular">
          ${verifyTagHtml}
          <span class="${nTagClass}">${escapeHtml(endSummary)}</span>
        </div>
      </div>
      <div class="word-row-sub">
        <span class="word-reading-text">${escapeHtml(w.reading || "(読み未設定)")}</span>
        ${w.note ? `<span class="word-note-inline">${escapeHtml(w.note)}</span>` : ""}
      </div>
    `;
    copyBtn.addEventListener("click", (e) => {
      if (e.target.closest(".word-ext-link")) return;
      handleUseWord(w.id);
    });
    copyBtn.addEventListener("keydown", (e) => {
      if (e.target.closest(".word-ext-link")) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        handleUseWord(w.id);
      }
    });

    const side = document.createElement("div");
    side.className = "word-side-actions";
    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "btn-text";
    editBtn.textContent = "編集";
    editBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openEditWordModal(w);
    });
    side.appendChild(editBtn);

    row.appendChild(copyBtn);
    row.appendChild(side);
    frag.appendChild(row);
  }

  listEl.innerHTML = "";
  listEl.appendChild(frag);
}

function renderUsedLedger() {
  const tbody = document.getElementById("usedTableBody");
  const q = state.usedSearch.trim().toLowerCase();
  const qHira = normalizeReading(q);

  const usedWords = state.words
    .filter((w) => {
      if (w.status !== "used") return false;
      if (q) {
        const hay = `${w.raw_text} ${w.reading} ${w.note}`.toLowerCase();
        if (!hay.includes(q) && (!qHira || !w.reading.includes(qHira))) {
          return false;
        }
      }
      return true;
    })
    .sort((a, b) => {
      if (state.usedSort === "posted_desc") {
        return (b.posted_at || "").localeCompare(a.posted_at || "");
      }
      if (state.usedSort === "reading_asc") {
        return (a.reading || "").localeCompare(b.reading || "", "ja");
      }
      return (b.used_at || "").localeCompare(a.used_at || "");
    });

  if (usedWords.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="empty-state">該当する使用済単語はありません</td></tr>`;
    return;
  }

  const frag = document.createDocumentFragment();

  for (const w of usedWords) {
    const tr = document.createElement("tr");
    const tailDesc = w.ends_with_n ? `ん (前:${w.pre_n_char || "-"})` : (w.tail1 || "-");

    tr.innerHTML = `
      <td>
        <div class="word-surface">${formatWordSurfaceHtml(w.main_text || w.raw_text)}</div>
        ${w.note ? `<div class="word-note-line">${escapeHtml(w.note)}</div>` : ""}
      </td>
      <td>
        <div class="tabular"><span class="phonetic-tag">${escapeHtml(w.head1 || "-")} (${escapeHtml(w.head2 || "-")}) → ${escapeHtml(tailDesc)}</span></div>
        <div class="word-reading-line">${escapeHtml(w.reading)}</div>
      </td>
      <td class="time-cell tabular"><time>${escapeHtml(w.posted_at || "-")}</time></td>
      <td class="time-cell tabular"><time>${escapeHtml(w.used_at || "-")}</time></td>
      <td style="white-space:nowrap;">
        <button type="button" class="btn" data-restore-id="${escapeHtml(w.id)}">未使用に戻す</button>
        <button type="button" class="btn-text" data-copy-again-id="${escapeHtml(w.id)}">再コピー</button>
      </td>
    `;

    tr.querySelector("[data-restore-id]").addEventListener("click", () => {
      handleUndoSpecificWord(w.id);
    });
    tr.querySelector("[data-copy-again-id]").addEventListener("click", async () => {
      const textToCopy = state.copyFull ? w.raw_text : w.main_text;
      await copyTextToClipboard(textToCopy);
      showNotice(`再コピーしました: ${w.main_text}`);
    });

    frag.appendChild(tr);
  }

  tbody.innerHTML = "";
  tbody.appendChild(frag);
}

// ============================================================================
// アクション（即時コピー＆使用記録 / バック取消 / Discord同期 / 編集）
// ============================================================================

async function handleUseWord(wordId) {
  const word = state.words.find((w) => w.id === wordId);
  if (!word) return;

  const textToCopy = state.copyFull ? word.raw_text : (word.main_text || word.raw_text);
  const copiedOk = await copyTextToClipboard(textToCopy);

  const usedAt = formatNowJst();
  const prevUsedAt = word.used_at;
  word.status = "used";
  word.used_at = usedAt;

  state.undoStack.push({
    id: word.id,
    prevUsedAt,
    label: word.main_text || word.raw_text.split("\n")[0],
  });

  // 細窓・スマホで自動フォーカス中だった場合、コピー完了と同時に五十音表へ自動で戻して次ターンに備える
  if (state.wordFocusOpen) {
    state.wordFocusOpen = false;
    state.selectedKana = null;
    syncFocusModeUI();
  }

  saveWordsCache();
  renderAll();
  renderUndoBar(copiedOk);

  if (state.gasUrl) {
    callGasApi("useWord", { id: word.id, used_at: usedAt })
      .then((res) => {
        if (res.word) {
          Object.assign(word, normalizeWordRecord(res.word));
          saveWordsCache();
        }
      })
      .catch((err) => {
        showNotice(`クラウド保存警告（ローカルには記録済）: ${err.message}`);
      });
  }
}

function renderUndoBar(copiedOk = true) {
  const bar = document.getElementById("undoBar");
  if (state.undoStack.length === 0) {
    bar.hidden = true;
    return;
  }
  const latest = state.undoStack[state.undoStack.length - 1];
  document.getElementById("undoStatusText").textContent = copiedOk
    ? "コピー・使用記録済"
    : "使用記録済（クリップボード権限を確認してください）";
  document.getElementById("undoWordPreview").textContent = latest.label;
  bar.hidden = false;
}

async function handleUndoLatest() {
  if (state.undoStack.length === 0) return;
  const item = state.undoStack.pop();
  await handleUndoSpecificWord(item.id, false);
  renderUndoBar(true);
}

async function handleUndoSpecificWord(wordId, removeFromStack = true) {
  const word = state.words.find((w) => w.id === wordId);
  if (!word) return;

  word.status = "unused";
  word.used_at = "";

  if (removeFromStack) {
    state.undoStack = state.undoStack.filter((x) => x.id !== wordId);
    renderUndoBar(true);
  }

  saveWordsCache();
  renderAll();

  if (state.gasUrl) {
    callGasApi("undoWord", { id: word.id }).catch((err) => {
      showNotice(`取り消しのクラウド同期エラー: ${err.message}`);
    });
  }
}

async function handleDiscordSync() {
  if (!state.gasUrl) {
    openModal("settingsModal");
    showNotice("Discord同期を使うには「接続設定」でGASウェブアプリURLを設定してください。");
    return;
  }

  const btn = document.getElementById("btnSyncDiscord");
  const origLabel = btn.textContent;
  btn.disabled = true;
  btn.textContent = "同期中...";

  try {
    const data = await callGasApi("syncDiscord");
    state.words = (data.words || []).map(normalizeWordRecord);
    if (data.last_synced_at) state.lastSyncedAt = data.last_synced_at;

    // 新規取得された単語のうち漢字を含む未確定読みがあればブラウザ kuromoji.js で自動補完して書き戻す
    const addedUnverified = (data.added_words || []).filter((w) => !w.reading_verified);
    if (addedUnverified.length > 0) {
      btn.textContent = "読み解析中...";
      const updates = [];
      for (const item of addedUnverified) {
        const analyzed = await analyzeRawTextReadingAsync(item.raw_text, true);
        if (analyzed.reading) {
          updates.push({ id: item.id, reading: analyzed.reading });
        }
      }
      if (updates.length > 0) {
        const batchRes = await callGasApi("updateReadingsBatch", { items: updates });
        if (batchRes.words) {
          state.words = batchRes.words.map(normalizeWordRecord);
        }
      }
    }

    saveWordsCache();
    renderAll();

    if (data.dispatched) {
      showNotice(data.message || "GitHub Actions でDiscord最新同期を起動しました。約20秒後に自動再読込します...");
      for (const delayMs of [18000, 32000]) {
        setTimeout(async () => {
          try {
            const refreshed = await callGasApi("list");
            state.words = (refreshed.words || []).map(normalizeWordRecord);
            if (refreshed.last_synced_at) state.lastSyncedAt = refreshed.last_synced_at;
            saveWordsCache();
            renderAll();
          } catch (_) {}
        }, delayMs);
      }
    } else if (data.message) {
      showNotice(data.message);
    } else {
      showNotice(
        data.added_count > 0
          ? `Discordから新しく ${data.added_count} 件の単語を取り込みました。`
          : "スプレッドシートの最新データを読み込みました。"
      );
    }
  } catch (err) {
    showNotice(`Discord同期エラー: ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = origLabel;
  }
}

// ============================================================================
// モーダル（追加・編集・設定・一括インポート）
// ============================================================================

function openModal(id) {
  document.getElementById(id).hidden = false;
}

function closeModal(id) {
  document.getElementById(id).hidden = true;
}

function updateModalReadingPreview() {
  const r = document.getElementById("editReading").value;
  const m = computeReadingMetrics(r);
  const nDesc = m.ends_with_n ? `はい (ん直前: ${m.pre_n_char || "-"})` : "いいえ";
  document.getElementById("readingMetricsPreview").textContent =
    `始: ${m.head1 || "-"} / 頭2文字: ${m.head2 || "-"} / 終: ${m.tail1 || "-"} / ん終: ${nDesc}`;
}

function openAddWordModal() {
  document.getElementById("wordModalTitle").textContent = "単語を追加";
  document.getElementById("addModeTabs").hidden = false;
  switchAddModalMode("single");
  document.getElementById("editWordId").value = "";
  document.getElementById("editRawText").value = "";
  document.getElementById("editReading").value = "";
  document.getElementById("editNote").value = "";
  const urlInp = document.getElementById("inputSingleLinkUrl");
  if (urlInp) urlInp.value = "";
  document.getElementById("wrapPostToDiscord").hidden = !state.gasUrl;
  document.getElementById("btnDeleteWord").hidden = true;
  updateModalReadingPreview();
  openModal("wordModal");
  document.getElementById("editRawText").focus();
}

function openEditWordModal(word) {
  document.getElementById("wordModalTitle").textContent = "単語と読みの編集";
  document.getElementById("addModeTabs").hidden = true;
  switchAddModalMode("single");
  document.getElementById("editWordId").value = word.id;
  document.getElementById("editRawText").value = word.raw_text;
  document.getElementById("editReading").value = word.reading;
  document.getElementById("editNote").value = word.note || "";
  const urlInp = document.getElementById("inputSingleLinkUrl");
  if (urlInp) urlInp.value = "";
  document.getElementById("wrapPostToDiscord").hidden = true;
  document.getElementById("btnDeleteWord").hidden = false;
  updateModalReadingPreview();
  openModal("wordModal");
  document.getElementById("editReading").focus();
}

function switchAddModalMode(mode) {
  const isBulk = mode === "bulk";
  document.getElementById("wordForm").hidden = isBulk;
  document.getElementById("bulkAddPanel").hidden = !isBulk;
  document.getElementById("wordModalDialog").classList.toggle("is-bulk-wide", isBulk);
  document.querySelectorAll("[data-add-mode]").forEach((b) => {
    b.classList.toggle("is-active", b.getAttribute("data-add-mode") === mode);
  });
}

// ============================================================================
// pcolon.jp 初出確認補助・埋め込みリンク整形・複数単語一括登録（テキスト / .txt）
// ============================================================================

function applyPcolonVisibilityUI() {
  document.body.classList.toggle("show-pcolon-ui", state.showPcolonBtn);
  const hint = document.getElementById("bulkPreviewHint");
  if (hint) {
    hint.textContent = state.showPcolonBtn
      ? "「初出確認 ↗」で検索語をコピーして pcolon.jp を開けます。登録する行にチェックを入れ、必要に応じて読みや補足を調整してください。"
      : "登録する行にチェックを入れ、必要に応じて読みや補足を個別に調整してください。";
  }
}

function wrapLineWithMarkdownLink(lineText, url, useDoubleBracket) {
  let label = String(lineText || "").trim();
  // 既に [タイトル](旧URL) 形式ならタイトル部分だけ取り出して差し替え
  const existingMd = label.match(/^(?:『)?\[([^\]]+)\]\(https?:\/\/[^\s)]+\)(?:』)?$/);
  if (existingMd) {
    label = existingMd[1].trim();
  }
  if (useDoubleBracket) {
    label = label.replace(/^『+|』+$/g, "").trim();
    return `『[${label}](${url})』`;
  }
  return `[${label}](${url})`;
}

function formatWordSurfaceHtml(text) {
  const src = String(text || "");
  const mdLinkRe = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
  let result = "";
  let lastIdx = 0;
  let m;
  while ((m = mdLinkRe.exec(src)) !== null) {
    result += escapeHtml(src.slice(lastIdx, m.index));
    const label = m[1];
    const url = m[2];
    const isVideo = /(?:youtube\.com|youtu\.be|nicovideo\.jp|nico\.ms|bilibili\.com|vimeo\.com)/i.test(url);
    const badge = isVideo ? "▶" : "🔗";
    result +=
      `${escapeHtml(label)}` +
      `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" ` +
      `class="word-ext-link" title="リンクを開く (${escapeHtml(url)})">${badge} ↗</a>`;
    lastIdx = mdLinkRe.lastIndex;
  }
  result += escapeHtml(src.slice(lastIdx));
  return result;
}

function extractPcolonSearchTerm(rawText) {
  const { main_text } = splitMainAndNotes(rawText);
  let term = main_text
    .replace(/\[([^\]]+)\]\(https?:\/\/[^\s)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[（(][-ー]?[ぁ-んァ-ヶー\s　]+[)）]\s*$/g, "")
    .replace(/^[『「【]+|[』」】]+$/g, "")
    .trim();
  return term || main_text || rawText;
}

async function openPcolonSearchWithCopy(rawText) {
  const term = extractPcolonSearchTerm(rawText);
  await copyTextToClipboard(term);
  window.open("https://pcolon.jp/satellite/search", "pcolon_search_tab");
  showNotice(`「${term}」をコピーして pcolon.jp 検索タブを開きました（Ctrl+V で検索できます）。`);
}

async function handleAnalyzeBulkInput() {
  const rawInput = document.getElementById("bulkTextInput").value;
  const commonNote = document.getElementById("bulkCommonNote").value.trim();
  const statusEl = document.getElementById("bulkStatusMsg");
  const btn = document.getElementById("btnAnalyzeBulk");

  const lines = rawInput.replace(/\r\n/g, "\n").split("\n");
  const parsedQueue = [];
  let activeGroupNote = commonNote;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // `# 補足` 行でそれ以降のグループ補足を切り替え（`#` 単体なら空欄リセット）
    if (trimmed.startsWith("#")) {
      activeGroupNote = trimmed.slice(1).trim();
      continue;
    }

    let wordPart = trimmed;
    let explicitReading = "";

    // `単語 / よみ` または タブ区切り `単語\tよみ` に対応
    if (trimmed.includes("\t")) {
      const parts = trimmed.split("\t");
      wordPart = parts[0].trim();
      explicitReading = (parts[1] || "").trim();
    } else if (/\s+\/\s+/.test(trimmed)) {
      const parts = trimmed.split(/\s+\/\s+/);
      wordPart = parts[0].trim();
      explicitReading = (parts[1] || "").trim();
    }

    if (!wordPart) continue;

    // 「単語 https://...」形式の行を自動で『[単語](URL)』に整形（ON時）
    const autoWrapBulkLinks = document.getElementById("chkBulkLinkBracket")?.checked !== false;
    if (autoWrapBulkLinks && !/\[[^\]]+\]\(https?:\/\//.test(wordPart)) {
      const mUrl = wordPart.match(/^(.+?)\s+(https?:\/\/\S+)$/);
      if (mUrl) {
        wordPart = wrapLineWithMarkdownLink(mUrl[1].trim(), mUrl[2].trim(), true);
      }
    }

    parsedQueue.push({
      main_text: wordPart,
      explicitReading,
      note: activeGroupNote,
    });
  }

  if (parsedQueue.length === 0) {
    statusEl.textContent = "登録する単語を1行以上入力してください。";
    return;
  }

  btn.disabled = true;
  btn.textContent = "読み解析中...";
  statusEl.textContent = `${parsedQueue.length} 件の読みを解析しています...`;

  const existingMainSet = new Set(
    state.words.map((w) => (w.main_text || w.raw_text || "").trim().toLowerCase())
  );

  try {
    const drafts = [];
    for (let i = 0; i < parsedQueue.length; i++) {
      const q = parsedQueue[i];
      let metrics;
      let verified = true;
      if (q.explicitReading) {
        metrics = computeReadingMetrics(q.explicitReading);
      } else {
        const res = await analyzeRawTextReadingAsync(q.main_text, true);
        metrics = computeReadingMetrics(res.reading);
        verified = res.reading_verified;
      }
      const isDuplicate = existingMainSet.has(q.main_text.toLowerCase());
      drafts.push({
        uid: i,
        selected: !isDuplicate,
        isDuplicate,
        checkedPcolon: false,
        main_text: q.main_text,
        note: q.note,
        reading: metrics.reading,
        head1: metrics.head1,
        tail1: metrics.tail1,
        ends_with_n: metrics.ends_with_n,
        pre_n_char: metrics.pre_n_char,
        reading_verified: verified,
      });
    }

    state.bulkDrafts = drafts;
    document.getElementById("bulkPreviewSection").hidden = false;
    renderBulkPreviewTable();
    statusEl.textContent = `${drafts.length} 件を解析しました。必要に応じて初出確認・補足の個別調整を行ってください。`;
  } finally {
    btn.disabled = false;
    btn.textContent = "読みを解析して確認";
  }
}

function updateBulkSelectionSummary() {
  const selectedCount = state.bulkDrafts.filter((d) => d.selected).length;
  document.getElementById("bulkSelectedCountLabel").textContent = `${selectedCount} / ${state.bulkDrafts.length} 件選択中`;
  const commitBtn = document.getElementById("btnCommitBulk");
  commitBtn.disabled = selectedCount === 0;
  commitBtn.textContent = selectedCount > 0 ? `選択した ${selectedCount} 件を一括登録` : "選択した単語を一括登録";
}

function renderBulkPreviewTable() {
  const tbody = document.getElementById("bulkPreviewBody");
  const frag = document.createDocumentFragment();

  state.bulkDrafts.forEach((draft) => {
    const tr = document.createElement("tr");
    if (!draft.selected) tr.className = "is-unchecked";

    const endLabel = draft.ends_with_n
      ? `${draft.head1 || "-"}→ん(${draft.pre_n_char || "-"})`
      : `${draft.head1 || "-"}→${draft.tail1 || "-"}`;

    tr.innerHTML = `
      <td><input type="checkbox" class="bulk-row-chk" ${draft.selected ? "checked" : ""}></td>
      <td>
        <strong>${formatWordSurfaceHtml(draft.main_text)}</strong>
        ${draft.isDuplicate ? `<span class="phonetic-tag needs-check">重複候補</span>` : ""}
      </td>
      <td><input type="text" class="bulk-cell-input bulk-inp-reading" value="${escapeHtml(draft.reading)}" placeholder="ひらがな"></td>
      <td><input type="text" class="bulk-cell-input bulk-inp-note" value="${escapeHtml(draft.note)}" placeholder="補足なし"></td>
      <td class="tabular bulk-cell-metrics">${escapeHtml(endLabel)}</td>
      <td class="pcolon-col">
        <button type="button" class="btn-pcolon ${draft.checkedPcolon ? "is-checked" : ""}">
          ${draft.checkedPcolon ? "確認済 ✓" : "初出確認 ↗"}
        </button>
      </td>
    `;

    tr.querySelector(".bulk-row-chk").addEventListener("change", (e) => {
      draft.selected = e.target.checked;
      tr.classList.toggle("is-unchecked", !draft.selected);
      updateBulkSelectionSummary();
    });

    tr.querySelector(".bulk-inp-reading").addEventListener("input", (e) => {
      const m = computeReadingMetrics(e.target.value);
      draft.reading = m.reading;
      draft.head1 = m.head1;
      draft.tail1 = m.tail1;
      draft.ends_with_n = m.ends_with_n;
      draft.pre_n_char = m.pre_n_char;
      draft.reading_verified = true;
      tr.querySelector(".bulk-cell-metrics").textContent = m.ends_with_n
        ? `${m.head1 || "-"}→ん(${m.pre_n_char || "-"})`
        : `${m.head1 || "-"}→${m.tail1 || "-"}`;
    });

    tr.querySelector(".bulk-inp-note").addEventListener("input", (e) => {
      draft.note = e.target.value.trim();
    });

    const pBtn = tr.querySelector(".btn-pcolon");
    pBtn.addEventListener("click", async () => {
      draft.checkedPcolon = true;
      pBtn.classList.add("is-checked");
      pBtn.textContent = "確認済 ✓";
      await openPcolonSearchWithCopy(draft.main_text);
    });

    frag.appendChild(tr);
  });

  tbody.innerHTML = "";
  tbody.appendChild(frag);
  updateBulkSelectionSummary();
}

async function handleCommitBulkWords() {
  const chosen = state.bulkDrafts.filter((d) => d.selected && d.main_text);
  if (chosen.length === 0) return;

  const appendNoteToRaw = document.getElementById("chkBulkAppendNoteToRaw").checked;
  const nowStr = formatNowJst();
  const baseTs = Date.now();
  const newRecords = chosen.map((d, i) => {
    const rawText = appendNoteToRaw && d.note ? `${d.main_text}\n-# ${d.note}` : d.main_text;
    const m = computeReadingMetrics(d.reading);
    return normalizeWordRecord({
      id: `manual_${baseTs}_${i}`,
      status: "unused",
      raw_text: rawText,
      main_text: d.main_text,
      note: d.note,
      ...m,
      posted_at: nowStr,
      used_at: "",
      origin_channel_id: "",
      origin_message_id: "",
      forwarded_message_id: "",
      reading_verified: d.reading_verified,
    });
  });

  const btn = document.getElementById("btnCommitBulk");
  const statusEl = document.getElementById("bulkStatusMsg");
  btn.disabled = true;
  btn.textContent = "登録中...";

  try {
    if (state.gasUrl) {
      const res = await callGasApi("importBulk", { words: newRecords });
      if (res.words) {
        state.words = res.words.map(normalizeWordRecord);
      } else {
        state.words.push(...newRecords);
      }
      showNotice(`${newRecords.length} 件の単語をスプレッドシートへ一括登録しました。`);
    } else {
      state.words.push(...newRecords);
      showNotice(`${newRecords.length} 件の単語を一括登録しました（ローカル保存）。`);
    }

    saveWordsCache();
    renderAll();

    // 入力欄をクリアしてモーダルを閉じる
    state.bulkDrafts = [];
    document.getElementById("bulkTextInput").value = "";
    document.getElementById("bulkPreviewSection").hidden = true;
    statusEl.textContent = "";
    closeModal("wordModal");
  } catch (err) {
    statusEl.textContent = `一括登録エラー: ${err.message}`;
  } finally {
    btn.disabled = false;
    updateBulkSelectionSummary();
  }
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function bindEvents() {
  // メインタブ切替（五十音索引 / 使用済一覧）
  document.querySelectorAll("[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activeView = btn.getAttribute("data-view");
      document.querySelectorAll("[data-view]").forEach((b) => b.classList.toggle("is-active", b === btn));
      document.getElementById("viewIndex").hidden = state.activeView !== "index";
      document.getElementById("viewUsed").hidden = state.activeView !== "used";
      renderAll();
    });
  });

  // 集計軸切替（頭文字 / 頭2文字 / 終わりの文字 / ん直前の文字）
  document.querySelectorAll("[data-axis]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const prevAxis = state.axis;
      const nextAxis = btn.getAttribute("data-axis");
      state.axis = nextAxis;
      if (nextAxis === "head2" && prevAxis === "head1" && state.selectedKana && state.selectedKana !== "__N_END__") {
        // 頭文字で選んだ文字をそのまま頭2文字の1文字目に引き継ぐ
        state.head2First = state.selectedKana;
        state.selectedKana = null;
      } else {
        state.head2First = null;
        state.selectedKana = null;
      }
      document.querySelectorAll("[data-axis]").forEach((b) => b.classList.toggle("is-active", b === btn));
      renderAll();
    });
  });

  const btnHead2Back = document.getElementById("btnHead2Back");
  if (btnHead2Back) {
    btnHead2Back.addEventListener("click", () => {
      state.head2First = null;
      state.selectedKana = null;
      state.wordFocusOpen = false;
      syncFocusModeUI();
      renderAll();
    });
  }

  // 「計」セルボタンクリックで全件表示へリセット
  const btnTotalCell = document.getElementById("btnTotalCell");
  if (btnTotalCell) {
    btnTotalCell.addEventListener("click", () => {
      state.head2First = null;
      state.selectedKana = null;
      state.wordFocusOpen = false;
      syncFocusModeUI();
      renderMatrices();
      renderUnusedWordList();
    });
  }

  // 細窓・スマホでフォーカスされた単語リストから「◀ 五十音表を開く」で戻る
  const btnReopen = document.getElementById("btnReopenMatrix");
  if (btnReopen) {
    btnReopen.addEventListener("click", () => {
      state.wordFocusOpen = false;
      syncFocusModeUI();
    });
  }

  // 「表を常時表示」ピン留めチェック（ヘッダー ＆ 設定モーダル双方向同期）
  const applyPinMatrix = (checked) => {
    state.pinMatrix = Boolean(checked);
    localStorage.setItem("shiritori_pin_matrix_v1", state.pinMatrix ? "1" : "0");
    document.body.classList.toggle("is-pin-matrix", state.pinMatrix);
    const c1 = document.getElementById("chkPinMatrix");
    const c2 = document.getElementById("chkSettingsPinMatrix");
    if (c1) c1.checked = state.pinMatrix;
    if (c2) c2.checked = state.pinMatrix;
    if (state.pinMatrix) state.wordFocusOpen = false;
    syncFocusModeUI();
  };

  const chkPin = document.getElementById("chkPinMatrix");
  if (chkPin) {
    chkPin.addEventListener("change", (e) => applyPinMatrix(e.target.checked));
  }
  const chkSettingsPin = document.getElementById("chkSettingsPinMatrix");
  if (chkSettingsPin) {
    chkSettingsPin.addEventListener("change", (e) => applyPinMatrix(e.target.checked));
  }

  // 細幅用2ブロック切替タブ
  document.querySelectorAll(".mhalf-btn[data-mhalf]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.getAttribute("data-mhalf");
      const pane = document.getElementById("matrixPane");
      if (pane) pane.setAttribute("data-mhalf", target);
      document.querySelectorAll(".mhalf-btn[data-mhalf]").forEach((b) => b.classList.toggle("is-active", b === btn));
    });
  });

  document.querySelectorAll("[data-nmode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.nFilter = btn.getAttribute("data-nmode");
      localStorage.setItem(STORAGE_KEYS.N_FILTER, state.nFilter);
      // ん終を選んだ際は「終わり」の文字絞り込みを自動解除
      if (state.nFilter === "only_n" && state.axis === "tail1" && state.selectedKana && state.selectedKana !== "ん") {
        state.selectedKana = null;
      }
      document.querySelectorAll("[data-nmode]").forEach((b) => b.classList.toggle("is-active", b === btn));
      renderAll();
    });
  });

  document.getElementById("chkCopyFull").addEventListener("change", (e) => {
    state.copyFull = e.target.checked;
    localStorage.setItem(STORAGE_KEYS.COPY_FULL, state.copyFull ? "1" : "0");
  });

  document.getElementById("inputQuickSearch").addEventListener("input", (e) => {
    state.quickSearch = e.target.value;
    renderUnusedWordList();
  });

  document.getElementById("btnClearSelection").addEventListener("click", () => {
    state.head2First = null;
    state.selectedKana = null;
    state.wordFocusOpen = false;
    syncFocusModeUI();
    renderMatrices();
    renderUnusedWordList();
  });

  document.getElementById("inputUsedSearch").addEventListener("input", (e) => {
    state.usedSearch = e.target.value;
    renderUsedLedger();
  });

  document.getElementById("selectUsedSort").addEventListener("change", (e) => {
    state.usedSort = e.target.value;
    renderUsedLedger();
  });

  // Undo & Notice
  document.getElementById("btnUndoAction").addEventListener("click", handleUndoLatest);
  document.getElementById("btnDismissUndo").addEventListener("click", () => {
    document.getElementById("undoBar").hidden = true;
  });
  document.getElementById("btnCloseNotice").addEventListener("click", () => {
    document.getElementById("noticeStrip").hidden = true;
  });

  // ヘッダーアクション
  document.getElementById("btnSyncDiscord").addEventListener("click", handleDiscordSync);
  document.getElementById("btnOpenAdd").addEventListener("click", openAddWordModal);
  document.getElementById("btnOpenSettings").addEventListener("click", () => {
    document.getElementById("inputGasUrl").value = state.gasUrl;
    document.getElementById("inputPasscode").value = state.passcode;
    const pinSettingChk = document.getElementById("chkSettingsPinMatrix");
    if (pinSettingChk) pinSettingChk.checked = state.pinMatrix;
    const pcolonChk = document.getElementById("chkShowPcolonBtn");
    if (pcolonChk) pcolonChk.checked = state.showPcolonBtn;
    document.getElementById("importStatusMsg").textContent = "";
    openModal("settingsModal");
  });

  const pcolonChkEl = document.getElementById("chkShowPcolonBtn");
  if (pcolonChkEl) {
    pcolonChkEl.addEventListener("change", (e) => {
      state.showPcolonBtn = e.target.checked;
      localStorage.setItem(STORAGE_KEYS.SHOW_PCOLON, state.showPcolonBtn ? "1" : "0");
      applyPcolonVisibilityUI();
    });
  }

  // モーダル閉じる
  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.getAttribute("data-close-modal")));
  });
  document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) backdrop.hidden = true;
    });
  });

  // 追加モーダル：単体 / 一括タブ切替 & pcolon初出確認 & .txt読込
  document.querySelectorAll("[data-add-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      switchAddModalMode(btn.getAttribute("data-add-mode"));
    });
  });

  document.getElementById("btnCheckSinglePcolon").addEventListener("click", async () => {
    const raw = document.getElementById("editRawText").value.trim();
    if (!raw) return;
    await openPcolonSearchWithCopy(raw);
  });

  const btnApplySingleLink = document.getElementById("btnApplySingleLink");
  if (btnApplySingleLink) {
    btnApplySingleLink.addEventListener("click", async () => {
      const urlInput = document.getElementById("inputSingleLinkUrl");
      const rawTa = document.getElementById("editRawText");
      const url = urlInput.value.trim();
      if (!/^https?:\/\/\S+$/i.test(url)) {
        showNotice("http:// または https:// から始まるURLを入力してください。");
        urlInput.focus();
        return;
      }
      const lines = rawTa.value.replace(/\r\n/g, "\n").split("\n");
      const firstIdx = lines.findIndex((l) => l.trim().length > 0);
      if (firstIdx === -1) {
        showNotice("先に1行目へ曲名や単語名を入力してください。");
        rawTa.focus();
        return;
      }
      const useDoubleBracket = document.getElementById("chkWrapDoubleBracket")?.checked !== false;
      lines[firstIdx] = wrapLineWithMarkdownLink(lines[firstIdx], url, useDoubleBracket);
      rawTa.value = lines.join("\n");
      urlInput.value = "";

      if (!document.getElementById("editReading").value.trim()) {
        const analyzed = await analyzeRawTextReadingAsync(rawTa.value, true);
        document.getElementById("editReading").value = analyzed.reading;
        updateModalReadingPreview();
      }
    });
  }

  document.getElementById("inputBulkTxtFile").addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const text = await file.text();
    const ta = document.getElementById("bulkTextInput");
    ta.value = ta.value.trim() ? `${ta.value.trim()}\n${text}` : text;
    e.target.value = "";
    document.getElementById("bulkStatusMsg").textContent = `ファイル「${file.name}」を読み込みました。`;
  });

  document.getElementById("btnAnalyzeBulk").addEventListener("click", handleAnalyzeBulkInput);

  document.getElementById("chkBulkToggleAll").addEventListener("change", (e) => {
    const checked = e.target.checked;
    state.bulkDrafts.forEach((d) => { d.selected = checked; });
    renderBulkPreviewTable();
  });

  document.getElementById("btnCommitBulk").addEventListener("click", handleCommitBulkWords);

  // 単語追加・編集フォーム
  let autoParseTimer = null;
  document.getElementById("editRawText").addEventListener("input", (e) => {
    const id = document.getElementById("editWordId").value;
    if (id) return; // 既存編集時は勝手に上書きしない
    clearTimeout(autoParseTimer);
    const val = e.target.value;
    autoParseTimer = setTimeout(async () => {
      if (!val.trim()) return;
      const analyzed = await analyzeRawTextReadingAsync(val, true);
      document.getElementById("editReading").value = analyzed.reading;
      if (!document.getElementById("editNote").value && analyzed.note) {
        document.getElementById("editNote").value = analyzed.note;
      }
      updateModalReadingPreview();
    }, 220);
  });

  document.getElementById("btnAutoAnalyzeReading").addEventListener("click", async () => {
    const raw = document.getElementById("editRawText").value;
    if (!raw.trim()) return;
    const btn = document.getElementById("btnAutoAnalyzeReading");
    btn.textContent = "解析中...";
    try {
      const analyzed = await analyzeRawTextReadingAsync(raw, true);
      document.getElementById("editReading").value = analyzed.reading;
      if (analyzed.note) document.getElementById("editNote").value = analyzed.note;
      updateModalReadingPreview();
    } finally {
      btn.textContent = "本文から読みを再解析";
    }
  });

  document.getElementById("editReading").addEventListener("input", updateModalReadingPreview);

  document.getElementById("wordForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = document.getElementById("editWordId").value;
    const raw_text = document.getElementById("editRawText").value.trim();
    const readingInput = document.getElementById("editReading").value.trim();
    const note = document.getElementById("editNote").value.trim();
    const metrics = computeReadingMetrics(readingInput);
    if (!raw_text || !metrics.reading) {
      alert("送信テキストと有効なひらがな読みを入力してください。");
      return;
    }

    const saveBtn = document.getElementById("btnSaveWord");
    saveBtn.disabled = true;
    try {
      if (id) {
        const target = state.words.find((w) => w.id === id);
        if (target) {
          target.raw_text = raw_text;
          target.main_text = splitMainAndNotes(raw_text).main_text;
          target.note = note;
          Object.assign(target, metrics, { reading_verified: true });
        }
        saveWordsCache();
        renderAll();
        closeModal("wordModal");
        if (state.gasUrl) {
          await callGasApi("updateWord", { id, raw_text, reading: metrics.reading, note });
        }
      } else {
        const post_to_discord = document.getElementById("chkPostToDiscord").checked;
        if (state.gasUrl) {
          const res = await callGasApi("addWord", {
            raw_text,
            reading: metrics.reading,
            note,
            post_to_discord,
          });
          if (res.word) {
            state.words.push(normalizeWordRecord(res.word));
          }
        } else {
          state.words.push(
            normalizeWordRecord({
              id: "local_" + Date.now(),
              status: "unused",
              raw_text,
              main_text: splitMainAndNotes(raw_text).main_text,
              note,
              ...metrics,
              posted_at: formatNowJst(),
              used_at: "",
              reading_verified: true,
            })
          );
        }
        saveWordsCache();
        renderAll();
        closeModal("wordModal");
      }
    } catch (err) {
      showNotice(`保存エラー: ${err.message}`);
    } finally {
      saveBtn.disabled = false;
    }
  });

  document.getElementById("btnDeleteWord").addEventListener("click", async () => {
    const id = document.getElementById("editWordId").value;
    if (!id) return;
    if (!confirm("この単語を台帳から削除しますか？")) return;
    state.words = state.words.filter((w) => w.id !== id);
    saveWordsCache();
    renderAll();
    closeModal("wordModal");
    if (state.gasUrl) {
      callGasApi("deleteWord", { id }).catch((err) => showNotice(`削除同期エラー: ${err.message}`));
    }
  });

  // 接続設定フォーム
  document.getElementById("settingsForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    state.gasUrl = document.getElementById("inputGasUrl").value.trim();
    state.passcode = document.getElementById("inputPasscode").value.trim();
    const pcolonChk = document.getElementById("chkShowPcolonBtn");
    if (pcolonChk) {
      state.showPcolonBtn = pcolonChk.checked;
      localStorage.setItem(STORAGE_KEYS.SHOW_PCOLON, state.showPcolonBtn ? "1" : "0");
      applyPcolonVisibilityUI();
    }
    localStorage.setItem(STORAGE_KEYS.GAS_URL, state.gasUrl);
    localStorage.setItem(STORAGE_KEYS.PASSCODE, state.passcode);
    updateConnectionFooter();

    if (state.gasUrl) {
      try {
        const data = await callGasApi("list");
        state.words = (data.words || []).map(normalizeWordRecord);
        if (data.last_synced_at) state.lastSyncedAt = data.last_synced_at;
        saveWordsCache();
        renderAll();
        closeModal("settingsModal");
        showNotice(`スプレッドシートと接続しました（登録単語: ${state.words.length} 件）。`);
      } catch (err) {
        alert(`接続確認エラー: ${err.message}`);
      }
    } else {
      closeModal("settingsModal");
    }
  });

  document.getElementById("btnClearLocalCache").addEventListener("click", async () => {
    localStorage.removeItem(STORAGE_KEYS.WORDS_CACHE);
    if (state.gasUrl) {
      try {
        const data = await callGasApi("list");
        state.words = (data.words || []).map(normalizeWordRecord);
        saveWordsCache();
        renderAll();
        showNotice("スプレッドシートから全件を再取得しました。");
      } catch (err) {
        showNotice(`再取得エラー: ${err.message}`);
      }
    }
  });

  // JSON初期データ一括インポート
  document.getElementById("btnRunImport").addEventListener("click", async () => {
    const fileInput = document.getElementById("inputImportFile");
    const msgEl = document.getElementById("importStatusMsg");
    if (!fileInput.files || fileInput.files.length === 0) {
      msgEl.textContent = "先に initial_words.json ファイルを選択してください。";
      return;
    }

    const gasUrlVal = document.getElementById("inputGasUrl").value.trim();
    const passVal = document.getElementById("inputPasscode").value.trim();
    if (gasUrlVal) {
      state.gasUrl = gasUrlVal;
      state.passcode = passVal;
      localStorage.setItem(STORAGE_KEYS.GAS_URL, state.gasUrl);
      localStorage.setItem(STORAGE_KEYS.PASSCODE, state.passcode);
      updateConnectionFooter();
    }

    try {
      const text = await fileInput.files[0].text();
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed) ? parsed : (parsed.words || []);
      if (!list.length) {
        msgEl.textContent = "JSON内に単語データが見つかりません。";
        return;
      }

      if (state.gasUrl) {
        msgEl.textContent = `${list.length} 件をスプレッドシートへ送信中...`;
        const res = await callGasApi("importBulk", { words: list });
        state.words = (res.words || []).map(normalizeWordRecord);
        saveWordsCache();
        renderAll();
        msgEl.textContent = `完了: ${res.imported_count} 件を新規登録しました（総数 ${state.words.length} 件）。`;
      } else {
        state.words = list.map(normalizeWordRecord);
        saveWordsCache();
        renderAll();
        msgEl.textContent = `ローカルキャッシュに ${state.words.length} 件を読み込みました。`;
      }
    } catch (err) {
      msgEl.textContent = `インポート失敗: ${err.message}`;
    }
  });
}

document.addEventListener("DOMContentLoaded", initApp);
