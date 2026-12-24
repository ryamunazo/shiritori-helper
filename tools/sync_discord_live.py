from __future__ import annotations

from datetime import datetime, timezone, timedelta
import json
import os
from pathlib import Path
import re
import sys
from typing import Any
import unicodedata

import httpx
import jaconv
from janome.tokenizer import Tokenizer

try:
    import alkana
except ImportError:
    alkana = None

JST = timezone(timedelta(hours=9))
SCRIPT_DIR = Path(__file__).resolve().parent
SHIRITORI_DIR = SCRIPT_DIR.parent
ROOT_DIR = SHIRITORI_DIR.parent
LOCAL_ENV_PATH = SHIRITORI_DIR / ".env"
FALLBACK_ENV_PATH = ROOT_DIR / "discord_archive_viewer" / ".env"

DEFAULT_CH_SHOSHUTSU = "1512810236854014152"
DEFAULT_CH_N_SHOSHUTSU = "1540365435361427486"
DEFAULT_CH_USED = "1512824048399421510"

tokenizer = Tokenizer()

VALID_READING_CHARS = set(
    "あいうえおかきくけこさしすせそたちつてとなにのぬねのはひふへほ"
    "まみむめもやゆよらりるれろわゐゑをん"
    "がぎぐげござじずぜぞだぢづでどばびぶべぼゔ"
    "ぱぴぷぺぽぁぃぅぇぉっゃゅょゎー"
)

LETTER_READINGS = {
    "a": "えー", "b": "びー", "c": "しー", "d": "でぃー", "e": "いー",
    "f": "えふ", "g": "じー", "h": "えいち", "i": "あい", "j": "じぇー",
    "k": "けー", "l": "える", "m": "えむ", "n": "えぬ", "o": "おー",
    "p": "ぴー", "q": "きゅー", "r": "あーる", "s": "えす", "t": "てぃー",
    "u": "ゆー", "v": "ぶい", "w": "だぶりゅー", "x": "えっくす", "y": "わい", "z": "ぜっと",
    "β": "べーた", "α": "あるふぁ", "γ": "がんま", "ω": "おめが",
}

ENGLISH_WORD_DICT = {
    "mv": "えむぶい", "pv": "ぴーぶい", "sns": "えすえぬえす", "bgm": "びーじーえむ",
    "vs": "ぶいえす", "ng": "えぬじー", "ok": "おーけー", "op": "おーぴー", "ed": "いーでぃー",
    "cm": "しーえむ", "tv": "てれび", "cd": "しーでぃー", "dvd": "でぃーぶいでぃー", "bd": "びーでぃー",
    "pc": "ぴーしー", "vr": "ぶいあーる", "ar": "えーあーる", "ai": "えーあい", "ui": "ゆーあい",
    "id": "あいでぃー", "url": "ゆーあーるえる", "hp": "えいちぴー", "mp": "えむぴー",
    "rpg": "あーるぴーじー", "fps": "えふぴーえす", "rta": "あーるてぃーえー", "trpg": "てぃーあーるぴーじー",
    "npc": "えぬぴーしー", "dlc": "でぃーえるしー", "ost": "おーえすてぃー", "dj": "でぃーじぇー",
    "mc": "えむしー", "jk": "じぇーけー", "ntr": "えぬてぃーあーる", "ssr": "えすえすあーる",
    "vtuber": "ぶいちゅーばー", "youtuber": "ゆーちゅーばー", "youtube": "ゆーちゅーぶ",
    "vocaloid": "ぼーかろいど", "miku": "みく", "niconico": "にこにこ",
    "discord": "でぃすこーど", "twitter": "ついったー", "google": "ぐーぐる", "github": "ぎっとはぶ",
    "minecraft": "まいんくらふと", "pokemon": "ぽけもん", "splatoon": "すぷらとぅーん",
    "tiktok": "てぃっくとっく", "instagram": "いんすたぐらむ", "line": "らいん",
    "ver": "ばーじょん", "feat": "ふぃーちゃりんぐ", "remix": "りみっくす", "live": "らいぶ",
    "ice": "あいす", "pitcher": "ぴっちゃー", "yeah": "いえー", "site": "さいと",
    "my": "まい", "telepathy": "てれぱしー", "loser": "るーざー", "bait": "べいと",
    "bottles": "ぼとるず", "of": "おぶ", "beer": "びあ", "kappo": "かっぽ",
    "miko": "みこ", "tendoshi": "てんどし", "at": "あっと", "in": "いん",
    "the": "ざ", "let": "れっと", "me": "みー", "show": "しょー", "you": "ゆー",
}

ROMAJI_TABLE = [
    ("ltsu", "っ"), ("xtsu", "っ"),
    ("kya", "きゃ"), ("kyu", "きゅ"), ("kyo", "きょ"),
    ("sha", "しゃ"), ("shu", "しゅ"), ("sho", "しょ"), ("shi", "し"),
    ("cha", "ちゃ"), ("chu", "ちゅ"), ("cho", "ちょ"), ("chi", "ち"),
    ("tsu", "つ"),
    ("nya", "にゃ"), ("nyu", "にゅ"), ("nyo", "にょ"),
    ("hya", "ひゃ"), ("hyu", "ひゅ"), ("hyo", "ひょ"),
    ("mya", "みゃ"), ("myu", "みゅ"), ("myo", "みょ"),
    ("rya", "りゃ"), ("ryu", "りゅ"), ("ryo", "りょ"),
    ("gya", "ぎゃ"), ("gyu", "ぎゅ"), ("gyo", "ぎょ"),
    ("ja", "じゃ"), ("ju", "じゅ"), ("jo", "じょ"), ("ji", "じ"),
    ("bya", "びゃ"), ("byu", "びゅ"), ("byo", "びょ"),
    ("pya", "ぴゃ"), ("pyu", "ぴゅ"), ("pyo", "ぴょ"),
    ("fa", "ふぁ"), ("fi", "ふぃ"), ("fe", "ふぇ"), ("fo", "ふぉ"), ("fu", "ふ"),
    ("va", "ゔぁ"), ("vi", "ゔぃ"), ("vu", "ゔ"), ("ve", "ゔぇ"), ("vo", "ゔぉ"),
    ("ka", "か"), ("ki", "き"), ("ku", "く"), ("ke", "け"), ("ko", "こ"),
    ("sa", "さ"), ("si", "し"), ("su", "す"), ("se", "せ"), ("so", "そ"),
    ("ta", "た"), ("ti", "ち"), ("tu", "つ"), ("te", "て"), ("to", "と"),
    ("na", "な"), ("ni", "に"), ("nu", "ぬ"), ("ne", "ね"), ("no", "の"),
    ("ha", "は"), ("hi", "ひ"), ("hu", "ふ"), ("he", "へ"), ("ho", "ほ"),
    ("ma", "ま"), ("mi", "み"), ("mu", "む"), ("me", "め"), ("mo", "も"),
    ("ya", "や"), ("yu", "ゆ"), ("yo", "よ"),
    ("ra", "ら"), ("ri", "り"), ("ru", "る"), ("re", "れ"), ("ro", "ろ"),
    ("wa", "わ"), ("wo", "を"),
    ("ga", "が"), ("gi", "ぎ"), ("gu", "ぐ"), ("ge", "げ"), ("go", "ご"),
    ("za", "ざ"), ("zi", "じ"), ("zu", "ず"), ("ze", "ぜ"), ("zo", "ぞ"),
    ("da", "だ"), ("di", "ぢ"), ("du", "づ"), ("de", "で"), ("do", "ど"),
    ("ba", "ば"), ("bi", "び"), ("bu", "ぶ"), ("be", "べ"), ("bo", "ぼ"),
    ("pa", "ぱ"), ("pi", "ぴ"), ("pu", "ぷ"), ("pe", "ぺ"), ("po", "ぽ"),
    ("a", "あ"), ("i", "い"), ("u", "う"), ("e", "え"), ("o", "お"),
]

PHONICS_RULES = [
    ("tion", "しょん"), ("sion", "じょん"), ("ight", "あいと"), ("ough", "おー"),
    ("ious", "あす"), ("eous", "あす"), ("ment", "めんと"), ("ness", "ねす"),
    ("able", "えいぶる"), ("ible", "いぶる"), ("less", "れす"), ("ful", "ふる"),
    ("ing", "いんぐ"), ("tch", "っち"), ("dge", "っじ"), ("sch", "しゅ"),
    ("ph", "ふ"), ("sh", "しゅ"), ("ch", "ち"), ("th", "す"), ("wh", "ほわ"),
    ("ck", "っく"), ("qu", "く"), ("ng", "んぐ"), ("kn", "ぬ"), ("wr", "ら"),
    ("ee", "いー"), ("ea", "いー"), ("oo", "うー"), ("ai", "えい"), ("ay", "えい"),
    ("au", "おー"), ("aw", "おー"), ("ou", "あう"), ("ow", "おう"), ("oi", "おい"),
    ("oy", "おい"), ("ie", "いー"), ("ei", "えい"), ("ar", "あー"), ("er", "あー"),
    ("ir", "あー"), ("or", "おー"), ("ur", "あー"),
    ("a", "あ"), ("b", "ぶ"), ("c", "く"), ("d", "ど"), ("e", "え"),
    ("f", "ふ"), ("g", "ぐ"), ("h", "は"), ("i", "い"), ("j", "じ"),
    ("k", "く"), ("l", "る"), ("m", "む"), ("n", "ん"), ("o", "お"),
    ("p", "ぷ"), ("q", "く"), ("r", "る"), ("s", "す"), ("t", "と"),
    ("u", "う"), ("v", "ぶ"), ("w", "う"), ("x", "くす"), ("y", "い"), ("z", "ず"),
]


def try_romaji_to_hira(word: str) -> str | None:
    s = word.lower()
    if not s or not re.fullmatch(r"[a-z]+", s):
        return None
    out: list[str] = []
    i = 0
    n = len(s)
    while i < n:
        # 促音（同じ子音の連続：kk, pp, tt 等、nn除く）
        if i + 1 < n and s[i] == s[i + 1] and s[i] not in "aeioun":
            out.append("っ")
            i += 1
            continue
        # 撥音 n（次が母音・yでない、または末尾）
        if s[i] == "n":
            if i + 1 == n or (s[i + 1] not in "aeiouy" and s[i + 1] != "n"):
                out.append("ん")
                i += 1
                continue
            if i + 1 < n and s[i + 1] == "n":
                out.append("ん")
                i += 2
                continue
        matched = False
        for rom, kana in ROMAJI_TABLE:
            if s.startswith(rom, i):
                out.append(kana)
                i += len(rom)
                matched = True
                break
        if not matched:
            return None
    return "".join(out)


def approx_english_phonics(word: str) -> str:
    s = word.lower()
    # 語末のサイレントeを軽く処理
    if len(s) >= 4 and s.endswith("e") and s[-2] not in "aeiouy":
        s = s[:-1]
    out: list[str] = []
    i = 0
    n = len(s)
    while i < n:
        matched = False
        for pat, kana in PHONICS_RULES:
            if s.startswith(pat, i):
                out.append(kana)
                i += len(pat)
                matched = True
                break
        if not matched:
            i += 1
    return normalize_kana_string("".join(out))


def split_camel_english(seg: str) -> list[str]:
    if seg.lower() in ENGLISH_WORD_DICT:
        return [seg]
    parts = re.findall(r"[A-Z]+(?=[A-Z][a-z]|$)|[A-Z]?[a-z]+|[A-Z]+", seg)
    return parts if parts else [seg]


def english_token_to_hira(seg: str) -> tuple[str, bool]:
    """英字トークンを自然なひらがな読みへ変換。(reading, needs_review)"""
    parts = split_camel_english(seg)
    readings: list[str] = []
    needs_review = False

    for part in parts:
        low = part.lower()
        if low in ENGLISH_WORD_DICT:
            readings.append(ENGLISH_WORD_DICT[low])
            continue

        # 1. alkana（約13万語のCMU発音ベース英和辞書）
        if alkana is not None:
            kana = alkana.get_kana(low)
            if not kana and len(low) > 3 and low.endswith("s"):
                base = alkana.get_kana(low[:-1])
                if base:
                    kana = base + "ズ"
            if kana:
                readings.append(normalize_kana_string(kana))
                continue

        # 2. 全大文字の短い略語（2〜4文字、例: BGM, CPU, GBA）はアルファベット読み
        if part.isupper() and 1 <= len(part) <= 4:
            readings.append("".join(LETTER_READINGS.get(c, "") for c in low))
            continue

        # 3. 厳密なローマ字日本語（例: hatsune, kappo, tendoshi）
        romaji_hira = try_romaji_to_hira(low)
        if romaji_hira:
            readings.append(romaji_hira)
            continue

        # 4. 英語フォニックス近似（アルファベット1文字読みより遥かに自然）
        approx = approx_english_phonics(low)
        if approx:
            readings.append(approx)
        else:
            readings.append("".join(LETTER_READINGS.get(c, "") for c in low))
        needs_review = True

    return "".join(readings), needs_review

DIGIT_SINGLE = {
    "0": "ぜろ", "1": "いち", "2": "に", "3": "さん", "4": "よん",
    "5": "ご", "6": "ろく", "7": "なな", "8": "はち", "9": "きゅう",
}

CUSTOM_SURFACE_DICT = {
    "伊っ達さ": "いっだてさ",
}


def load_simple_env(path: Path) -> dict[str, str]:
    res: dict[str, str] = {}
    if not path.exists():
        return res
    for line in path.read_text(encoding="utf-8").splitlines():
        s = line.strip()
        if not s or s.startswith("#") or "=" not in s:
            continue
        k, v = s.split("=", 1)
        res[k.strip()] = v.strip()
    return res


def save_simple_env(path: Path, data: dict[str, str]) -> None:
    lines = [f"{k}={v}" for k, v in data.items()]
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def iso_to_jst_str(iso_str: str | None) -> str:
    if not iso_str:
        return datetime.now(JST).strftime("%Y-%m-%d %H:%M:%S")
    try:
        dt = datetime.fromisoformat(iso_str.replace("Z", "+00:00"))
        return dt.astimezone(JST).strftime("%Y-%m-%d %H:%M:%S")
    except Exception:
        return str(iso_str)[:19]


def number_to_japanese_reading(num_str: str) -> str:
    if not num_str.isdigit():
        return ""
    if len(num_str) > 1 and num_str.startswith("0"):
        return "".join(DIGIT_SINGLE[d] for d in num_str)
    n = int(num_str)
    if n == 0:
        return "ぜろ"
    if n > 99999999:
        return "".join(DIGIT_SINGLE[d] for d in num_str)

    def under_10000(val: int) -> str:
        res = []
        th, rem = divmod(val, 1000)
        if th:
            res.append("せん" if th == 1 else "さんぜん" if th == 3 else "はっせん" if th == 8 else DIGIT_SINGLE[str(th)] + "せん")
        hu, rem = divmod(rem, 100)
        if hu:
            res.append("ひゃく" if hu == 1 else "さんびゃく" if hu == 3 else "ろっぴゃく" if hu == 6 else "はっぴゃく" if hu == 8 else DIGIT_SINGLE[str(hu)] + "ひゃく")
        te, on = divmod(rem, 10)
        if te:
            res.append("じゅう" if te == 1 else DIGIT_SINGLE[str(te)] + "じゅう")
        if on:
            res.append(DIGIT_SINGLE[str(on)])
        return "".join(res)

    man, low = divmod(n, 10000)
    return (under_10000(man) + "まん" if man else "") + (under_10000(low) if low else "")


def normalize_kana_string(s: str) -> str:
    if not s:
        return ""
    s = unicodedata.normalize("NFC", s)
    s = jaconv.h2z(s, kana=True, ascii=False, digit=False)
    s = jaconv.kata2hira(s)
    s = re.sub(r"(?<=[ぁ-んゔ])[〜～~]+", "ー", s)
    s = re.sub(r"ー+", "ー", s)
    return "".join(ch for ch in s if ch in VALID_READING_CHARS)


def split_main_and_notes(raw_text: str) -> tuple[str, str, list[str]]:
    lines = raw_text.replace("\r\n", "\n").split("\n")
    main_lines: list[str] = []
    note_lines: list[str] = []
    reading_hints: list[str] = []

    for idx, line in enumerate(lines):
        stripped = line.strip()
        if not stripped:
            continue
        if stripped.startswith("-#"):
            body = stripped[2:].strip()
            if body.startswith("── 掲載:"):
                continue
            m_hint = re.fullmatch(r"[（(]([^)）]+)[)）]", body)
            if m_hint:
                reading_hints.append(m_hint.group(1).strip())
            note_lines.append(body)
        elif idx == 0:
            main_lines.append(stripped)
        else:
            note_lines.append(stripped)

    main_text = main_lines[0] if main_lines else (lines[0].strip() if lines else "")
    return main_text, " / ".join(note_lines), reading_hints


def surface_to_hiragana(text: str) -> tuple[str, bool]:
    s = unicodedata.normalize("NFC", text.strip())
    s = re.sub(r"\[([^\]]+)\]\(https?://[^\s)]+\)", r"\1", s)
    s = re.sub(r"https?://\S+", "", s)

    for k, v in CUSTOM_SURFACE_DICT.items():
        s = s.replace(k, v)

    s = re.sub(r"(?:^|\s)[〜～~]([^〜～~]+)[〜～~](?=\s|$)", r" \1 ", s)
    s = re.sub(r"(?<=[ぁ-んァ-ヶー一-龠々])[〜～~]+", "ー", s)
    s = re.sub(r"[〜～~]", " ", s)

    inline_tail_override = None
    m_tail = re.search(r"[（(][-ー]([ぁ-んァ-ヶー]+)[)）]\s*$", s)
    if m_tail:
        inline_tail_override = normalize_kana_string(m_tail.group(1))
        s = s[: m_tail.start()].rstrip("ー ")

    m_full_paren = re.fullmatch(r"([^\s()（）]+?)[（(]([ぁ-んァ-ヶー\s　]+)[)）]", s)
    if m_full_paren:
        paren_reading = normalize_kana_string(m_full_paren.group(2))
        if paren_reading:
            return paren_reading, False

    s = re.sub(r"[（(][A-Za-z\s]+[)）]", "", s)
    s = jaconv.h2z(s, kana=True, ascii=False, digit=False)
    s = jaconv.z2h(s, kana=False, ascii=True, digit=True)
    s = re.sub(r"0時", "ぜろじ", s)
    s = re.sub(r"(\d+)時(?!代|間)", lambda m: number_to_japanese_reading(m.group(1)) + "じ", s)
    s = re.sub(r"2分", "にふん", s)

    needs_review = False
    token_readings: list[str] = []

    for seg in re.findall(r"[A-Za-z]+|\d+|[α-ωΑ-Ω]|[^A-Za-z\dα-ωΑ-Ω]+", s):
        if re.fullmatch(r"[A-Za-z]+", seg):
            en_rd, en_rev = english_token_to_hira(seg)
            if en_rd:
                token_readings.append(en_rd)
            if en_rev:
                needs_review = True
        elif re.fullmatch(r"\d+", seg):
            token_readings.append(number_to_japanese_reading(seg))
            if len(seg) >= 3:
                needs_review = True
        elif seg.lower() in LETTER_READINGS:
            token_readings.append(LETTER_READINGS[seg.lower()])
        else:
            for tok in tokenizer.tokenize(seg):
                rd = tok.reading
                if rd and rd != "*":
                    norm_rd = normalize_kana_string(jaconv.kata2hira(rd))
                    if norm_rd:
                        token_readings.append(norm_rd)
                else:
                    norm = normalize_kana_string(tok.surface)
                    if norm:
                        token_readings.append(norm)
                    elif re.search(r"[一-龠々가-힣]", tok.surface):
                        needs_review = True

    if inline_tail_override:
        if token_readings:
            token_readings[-1] = inline_tail_override
        else:
            token_readings.append(inline_tail_override)

    return normalize_kana_string("".join(token_readings)), needs_review


def analyze_word_entry(raw_text: str) -> dict[str, Any]:
    main_text, note_text, reading_hints = split_main_and_notes(raw_text)
    clean_main = re.sub(r"\[([^\]]+)\]\(https?://[^\s)]+\)", r"\1", main_text)

    reading = ""
    needs_review = False

    if reading_hints:
        hint_hira = normalize_kana_string(reading_hints[0])
        if hint_hira:
            if re.search(r"[가-힣]", clean_main):
                reading, _ = surface_to_hiragana(re.sub(r"[가-힣]+", hint_hira, clean_main, count=1))
            elif re.match(r"^[A-Za-z]+[一-龠々]", clean_main):
                reading, _ = surface_to_hiragana(re.sub(r"^[A-Za-z]+[一-龠々]", hint_hira, clean_main, count=1))
            elif re.search(r"\d{2,}", clean_main) and not re.search(r"\d", reading_hints[0]):
                reading, _ = surface_to_hiragana(re.sub(r"\d{2,}", hint_hira, clean_main, count=1))
            elif re.search(r"w\(in\)", clean_main, re.IGNORECASE):
                reading, _ = surface_to_hiragana(re.sub(r"w\(in\)", hint_hira, clean_main, flags=re.IGNORECASE))
            else:
                reading = hint_hira

    if not reading:
        reading, needs_review = surface_to_hiragana(main_text)

    chars = list(reading)
    head1 = chars[0] if chars else ""
    head2 = "".join(chars[:2]) if len(chars) >= 2 else head1
    tail1 = chars[-1] if chars else ""
    ends_with_n = tail1 == "ん"
    pre_n_char = chars[-2] if (ends_with_n and len(chars) >= 2) else ""

    return {
        "raw_text": raw_text,
        "main_text": main_text,
        "note": note_text,
        "reading": reading,
        "head1": head1,
        "head2": head2,
        "tail1": tail1,
        "ends_with_n": ends_with_n,
        "pre_n_char": pre_n_char,
        "reading_verified": bool(reading) and not needs_review,
    }


def fetch_channel_all_messages(client: httpx.Client, token: str, channel_id: str) -> list[dict[str, Any]]:
    headers = {
        "Authorization": f"Bot {token}",
        "User-Agent": "DiscordBot (https://github.com/ryamunazo/shiritori-helper, 2.0)",
    }
    all_msgs: list[dict[str, Any]] = []
    before_id: str | None = None

    while True:
        params: dict[str, Any] = {"limit": 100}
        if before_id:
            params["before"] = before_id
        resp = client.get(
            f"https://discord.com/api/v10/channels/{channel_id}/messages",
            headers=headers,
            params=params,
        )
        if resp.status_code != 200:
            raise RuntimeError(f"Discord API Error ({resp.status_code}) on ch={channel_id}: {resp.text[:200]}")
        batch = resp.json()
        if not batch:
            break
        all_msgs.extend(batch)
        before_id = batch[-1]["id"]
        if len(batch) < 100:
            break

    # 古い順に整列
    all_msgs.sort(key=lambda m: int(m["id"]))
    return all_msgs


def extract_live_words(token: str, ch_shoshutsu: str, ch_n: str, ch_used: str) -> list[dict[str, Any]]:
    entries: list[dict[str, Any]] = []
    seen_origin_ids: set[str] = set()

    with httpx.Client(timeout=25.0) as client:
        # 1. 現在残っている未使用メッセージ (#初出用 & #ん終わり初出)
        for cid, label in [(ch_shoshutsu, "初出用"), (ch_n, "ん終わり初出")]:
            if not cid:
                continue
            msgs = fetch_channel_all_messages(client, token, cid)
            print(f"[Discord取得] #{label}: 現在 {len(msgs)} 件のメッセージを検出")
            for m in msgs:
                msg_id = str(m["id"])
                raw_content = (m.get("content") or "").strip()
                posted_at = iso_to_jst_str(m.get("timestamp"))
                origin_msg_id = msg_id

                snaps = m.get("message_snapshots") or []
                if not raw_content and snaps:
                    snap_msg = snaps[0].get("message") or snaps[0]
                    raw_content = (snap_msg.get("content") or "").strip()
                    if snap_msg.get("timestamp"):
                        posted_at = iso_to_jst_str(snap_msg.get("timestamp"))
                    ref = m.get("message_reference") or {}
                    if ref.get("message_id"):
                        origin_msg_id = str(ref["message_id"])

                if not raw_content:
                    continue
                if origin_msg_id in seen_origin_ids:
                    continue
                seen_origin_ids.add(origin_msg_id)

                parsed = analyze_word_entry(raw_content)
                entries.append({
                    "id": f"msg_{msg_id}",
                    "status": "unused",
                    **parsed,
                    "posted_at": posted_at,
                    "used_at": "",
                    "origin_channel_id": cid,
                    "origin_message_id": msg_id,
                    "forwarded_message_id": "",
                })

        # 2. 使用済みメッセージ (#使い終わった初出帳)
        if ch_used:
            used_msgs = fetch_channel_all_messages(client, token, ch_used)
            print(f"[Discord取得] #使い終わった初出帳: 現在 {len(used_msgs)} 件のメッセージを検出")
            for m in used_msgs:
                fwd_msg_id = str(m["id"])
                used_at = iso_to_jst_str(m.get("timestamp"))
                raw_content = (m.get("content") or "").strip()
                posted_at = used_at
                origin_msg_id = fwd_msg_id

                # Webhook自動記録フッター `-# ── 掲載: ...` がある場合は分離して元の全文と掲載時刻を復元
                if "\n-# ── 掲載:" in raw_content:
                    parts = raw_content.split("\n-# ── ", 1)
                    raw_content = parts[0].strip()
                    m_post = re.search(r"掲載:\s*`([^`]+)`", parts[1])
                    m_use = re.search(r"使用:\s*`([^`]+)`", parts[1])
                    if m_post:
                        posted_at = m_post.group(1)
                    if m_use:
                        used_at = m_use.group(1)

                snaps = m.get("message_snapshots") or []
                if snaps:
                    snap_msg = snaps[0].get("message") or snaps[0]
                    snap_text = (snap_msg.get("content") or "").strip()
                    if snap_text:
                        raw_content = snap_text
                    if snap_msg.get("timestamp"):
                        posted_at = iso_to_jst_str(snap_msg.get("timestamp"))
                    ref = m.get("message_reference") or {}
                    if ref.get("message_id"):
                        origin_msg_id = str(ref["message_id"])

                if not raw_content:
                    continue

                parsed = analyze_word_entry(raw_content)
                entries.append({
                    "id": f"used_{fwd_msg_id}",
                    "status": "used",
                    **parsed,
                    "posted_at": posted_at,
                    "used_at": used_at,
                    "origin_channel_id": ch_used,
                    "origin_message_id": origin_msg_id,
                    "forwarded_message_id": fwd_msg_id,
                })

    return entries


def push_to_gas(gas_url: str, passcode: str, entries: list[dict[str, Any]]) -> dict[str, Any]:
    payload = {
        "action": "reconcileDiscord",
        "passcode": passcode,
        "prune_deleted": True,
        "words": entries,
    }
    with httpx.Client(follow_redirects=True, timeout=45.0) as client:
        resp = client.post(
            gas_url,
            content=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            headers={"Content-Type": "text/plain;charset=utf-8"},
        )
        if resp.status_code != 200:
            raise RuntimeError(f"GAS HTTP Error ({resp.status_code}): {resp.text[:250]}")
        data = resp.json()
        if not data.get("ok"):
            raise RuntimeError(f"GAS API Error: {data.get('error')}")
        return data


def main() -> None:
    local_cfg = load_simple_env(LOCAL_ENV_PATH)
    fallback_cfg = load_simple_env(FALLBACK_ENV_PATH)

    token = (
        os.getenv("DISCORD_BOT_TOKEN")
        or local_cfg.get("DISCORD_BOT_TOKEN")
        or fallback_cfg.get("DISCORD_BOT_TOKEN")
        or ""
    ).strip()
    gas_url = (os.getenv("GAS_WEBAPP_URL") or local_cfg.get("GAS_WEBAPP_URL") or "").strip()
    passcode = (os.getenv("API_PASSCODE") or local_cfg.get("API_PASSCODE") or "").strip()

    ch_shoshutsu = os.getenv("SHOSHUTSU_CHANNEL_ID") or local_cfg.get("SHOSHUTSU_CHANNEL_ID") or DEFAULT_CH_SHOSHUTSU
    ch_n = os.getenv("N_SHOSHUTSU_CHANNEL_ID") or local_cfg.get("N_SHOSHUTSU_CHANNEL_ID") or DEFAULT_CH_N_SHOSHUTSU
    ch_used = os.getenv("USED_CHANNEL_ID") or local_cfg.get("USED_CHANNEL_ID") or DEFAULT_CH_USED

    # 対話入力（PCで初回バッチ起動したとき用）
    interactive = sys.stdin.isatty() and not os.getenv("GITHUB_ACTIONS")
    cfg_updated = False

    if not token and interactive:
        token = input("Discord Bot トークンを入力してください: ").strip()
        cfg_updated = True
    if not gas_url and interactive:
        gas_url = input("GAS ウェブアプリ URL (https://script.google.com/.../exec) を入力してください: ").strip()
        cfg_updated = True
    if not passcode and interactive:
        passcode = input("configシートの合言葉 (API_PASSCODE) を入力してください: ").strip()
        cfg_updated = True

    if cfg_updated and interactive:
        local_cfg["DISCORD_BOT_TOKEN"] = token
        local_cfg["GAS_WEBAPP_URL"] = gas_url
        local_cfg["API_PASSCODE"] = passcode
        save_simple_env(LOCAL_ENV_PATH, local_cfg)
        print(f"[設定保存] {LOCAL_ENV_PATH} に接続情報を保存しました（次回から入力不要です）。")

    if not token:
        raise SystemExit("エラー: DISCORD_BOT_TOKEN が設定されていません。")

    print("Discordから現在の最新メッセージを取得して読みを解析しています...")
    entries = extract_live_words(token, ch_shoshutsu, ch_n, ch_used)
    unused_cnt = sum(1 for e in entries if e["status"] == "unused")
    used_cnt = sum(1 for e in entries if e["status"] == "used")
    print(f"解析完了: 合計 {len(entries)} 件 (現在有効な未使用={unused_cnt} 件 / 使用済={used_cnt} 件)")

    # ローカル環境では data/initial_words.json とローカルプレビュー用 seed_words.json も最新化
    if not os.getenv("GITHUB_ACTIONS"):
        for out_p in [SHIRITORI_DIR / "data" / "initial_words.json", SHIRITORI_DIR / "web" / "data" / "seed_words.json"]:
            out_p.parent.mkdir(parents=True, exist_ok=True)
            out_p.write_text(
                json.dumps(
                    {
                        "generated_at": datetime.now(JST).strftime("%Y-%m-%d %H:%M:%S"),
                        "counts": {
                            "total": len(entries),
                            "unused": unused_cnt,
                            "used": used_cnt,
                            "unused_ends_with_n": sum(1 for e in entries if e["status"] == "unused" and e["ends_with_n"]),
                        },
                        "words": entries,
                    },
                    ensure_ascii=False,
                    indent=2,
                ),
                encoding="utf-8",
            )

    if gas_url:
        print("Googleスプレッドシート(GAS)へ最新状態を反映中（削除済み単語の自動除外を含む）...")
        res = push_to_gas(gas_url, passcode, entries)
        s = res.get("summary", {})
        print(
            f"[同期成功] スプレッドシート総数: {s.get('total')} 件 "
            f"(新規追加: {s.get('added')} / 更新: {s.get('updated')} / 削除済みの古い単語を除外: {s.get('pruned_deleted')})"
        )
    else:
        print("※ GAS_WEBAPP_URL が未指定のためローカルJSONの更新のみ完了しました。")


if __name__ == "__main__":
    main()
