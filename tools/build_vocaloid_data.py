"""
ボカロしりとり用 Googleスプレッドシート（約6.7万行）から、
Webアプリ（vocaloid.html）用の超軽量 JSON データベースを生成するスクリプト。

・元データ管理パイプライン（A〜J列）のヘッダーや既存セルは一切変更しません。
・K列「shoshutsu_status」（OK / NG）が存在すればそれも読み取ります。
・初音ミクWiki由来の清音化（濁点・半濁点落ち）を「タイトル＋Janome」の清音一致アライメントで自動復元し、
  読み空欄／英語タイトルも alkana（約13万語）＋ローマ字／フォニックスで自動付与します。
・URLは短縮コード（n:sm... / y:... / 空=atwiki）に圧縮し、6.7万曲でもスマホで高速読込可能にします。
"""
from __future__ import annotations

from datetime import datetime, timezone, timedelta
from difflib import SequenceMatcher
import gzip
import json
import os
from pathlib import Path
import re
import sys
import unicodedata

import jaconv

SCRIPT_DIR = Path(__file__).resolve().parent
SHIRITORI_DIR = SCRIPT_DIR.parent
OUT_PATH = Path(os.getenv("VOCALOID_OUT_PATH") or str(SHIRITORI_DIR / "web" / "voca_data" / "vocaloid_db.json"))

sys.path.insert(0, str(SCRIPT_DIR))
import sync_discord_live as sdl  # noqa: E402

JST = timezone(timedelta(hours=9))
DEFAULT_SPREADSHEET_ID = "1rfOhrvH53PW35Gups_gkRG9ffyYIncaW7RaLq0FxSOE"
DEFAULT_CRED_CANDIDATES = [
    Path(r"C:\Users\ryamu\program\10_Vocaloid_Music\初出しりとりボカロ計画\first-vocalloid-8c2d66d876ef.json"),
    Path(r"C:\Users\ryamu\program\10_Vocaloid_Music\first-vocalloid-8c2d66d876ef.json"),
]

VALID_KANA = set(
    "あいうえおかきくけこさしすせそたちつてとなにのぬねのはひふへほ"
    "まみむめもやゆよらりるれろわゐゑをん"
    "がぎぐげござじずぜぞだぢづでどばびぶべぼゔ"
    "ぱぴぷぺぽぁぃぅぇぉっゃゅょゎー"
)

DAKUTEN_TO_SEION = str.maketrans({
    "が": "か", "ぎ": "き", "ぐ": "く", "げ": "け", "ご": "こ",
    "ざ": "さ", "じ": "し", "ず": "す", "ぜ": "せ", "ぞ": "そ",
    "だ": "た", "ぢ": "ち", "づ": "つ", "で": "て", "ど": "と",
    "ば": "は", "び": "ひ", "ぶ": "ふ", "べ": "へ", "ぼ": "ほ",
    "ぱ": "は", "ぴ": "ひ", "ぷ": "ふ", "ぺ": "へ", "ぽ": "ほ",
    "ゔ": "う",
})

VOICED_CHARS = set("がぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽゔ")
RE_HAS_KANJI = re.compile(r"[一-龠々]")
RE_HAS_ASCII_WORD = re.compile(r"[A-Za-z]")


def find_credentials_path() -> Path:
    env_path = os.getenv("VOCALOID_CREDENTIALS_PATH") or os.getenv("GOOGLE_CREDENTIALS_PATH")
    if env_path and Path(env_path).exists():
        return Path(env_path)
    for p in DEFAULT_CRED_CANDIDATES:
        if p.exists():
            return p
    raise FileNotFoundError(
        "サービスアカウント認証JSONが見つかりません。"
        "VOCALOID_CREDENTIALS_PATH 環境変数を設定するか、既定パスを確認してください。"
    )


def normalize_reading(raw: str) -> str:
    if not raw:
        return ""
    s = unicodedata.normalize("NFC", raw.strip())
    s = jaconv.h2z(s, kana=True, ascii=False, digit=False)
    s = jaconv.kata2hira(s)
    s = re.sub(r"(?<=[ぁ-んゔ])[〜～~]+", "ー", s)
    s = re.sub(r"ー+", "ー", s)
    return "".join(ch for ch in s if ch in VALID_KANA)


def to_seion(hira: str) -> str:
    return hira.translate(DAKUTEN_TO_SEION)


def apply_voiced_alignment(base_hira: str, voiced_candidate: str) -> str:
    """base_hira の清音骨格を維持したまま、voiced_candidate と清音一致する位置の濁音・半濁音だけを安全に復元する"""
    if not base_hira or not voiced_candidate:
        return base_hira
    if not any(ch in VOICED_CHARS for ch in voiced_candidate):
        return base_hira

    b_seion = to_seion(base_hira)
    c_seion = to_seion(voiced_candidate)
    if b_seion == c_seion:
        return voiced_candidate

    out = list(base_hira)
    sm = SequenceMatcher(None, b_seion, c_seion, autojunk=False)
    for b_idx, c_idx, size in sm.get_matching_blocks():
        if size <= 0:
            continue
        for k in range(size):
            cand_ch = voiced_candidate[c_idx + k]
            if cand_ch in VOICED_CHARS and out[b_idx + k] not in VOICED_CHARS:
                out[b_idx + k] = cand_ch
    return "".join(out)


def restore_vocaloid_reading(title: str, raw_sheet_reading: str) -> str:
    """
    初音ミクWiki由来の清音化読み＆英語タイトルを復元：
    1. かな主体の曲名 → 曲名自体の濁点・半濁点をそのまま採用
    2. 漢字混じりの曲名 → Janome読みと清音一致する箇所の濁点・半濁点を安全に復元
    3. 英語曲・読み空欄 → alkana（約13万語）＋ローマ字／フォニックス＋Janomeで自動付与
    """
    sheet_hira = normalize_reading(raw_sheet_reading)
    has_kanji = bool(RE_HAS_KANJI.search(title))
    has_ascii = bool(RE_HAS_ASCII_WORD.search(title))

    # 1. かな・記号のみの曲名（高速パス：Janome不要）
    if not has_kanji and not has_ascii:
        title_hira = normalize_reading(title)
        if title_hira:
            if not sheet_hira or to_seion(title_hira) == to_seion(sheet_hira):
                return title_hira
            return apply_voiced_alignment(sheet_hira, title_hira)
        return sheet_hira

    # 2. 読みが空欄（英語曲・未登録曲など）→ 英語辞書(alkana)＋Janomeで全面生成
    if not sheet_hira:
        gen, _ = sdl.surface_to_hiragana(title)
        return gen

    # 3. 既にシート側の読みに濁点があり漢字・英字もない場合はそのまま
    #    漢字や英字がある場合は Janome+alkana の読みを清音アライメントして濁点・半濁点を復元
    gen, _ = sdl.surface_to_hiragana(title)
    if not gen:
        return sheet_hira
    return apply_voiced_alignment(sheet_hira, gen)


def compress_url(nico_url: str, yt_url: str) -> str:
    url = (nico_url or "").strip() or (yt_url or "").strip()
    if not url:
        return ""
    m_nico = re.match(r"^https?://(?:www\.|sp\.)?nicovideo\.jp/watch/([a-z]{0,3}\d+)(?:\?.*)?$", url)
    if m_nico:
        return "n:" + m_nico.group(1)
    m_yt = re.match(r"^https?://(?:www\.|m\.)?youtube\.com/watch\?v=([A-Za-z0-9_-]{11})(?:&.*)?$", url)
    if m_yt:
        return "y:" + m_yt.group(1)
    m_yt2 = re.match(r"^https?://youtu\.be/([A-Za-z0-9_-]{11})(?:\?.*)?$", url)
    if m_yt2:
        return "y:" + m_yt2.group(1)
    return url


def write_output(rows_out: list[list], used_cnt: int, ok_cnt: int, ng_cnt: int) -> None:
    payload = {
        "generated_at": datetime.now(JST).strftime("%Y-%m-%d %H:%M:%S"),
        "total": len(rows_out),
        "counts": {"used": used_cnt, "ok": ok_cnt, "ng": ng_cnt},
        "songs": rows_out,
    }
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    raw_bytes = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    OUT_PATH.write_bytes(raw_bytes)
    gz_size = len(gzip.compress(raw_bytes, compresslevel=6))

    empty_cnt = sum(1 for r in rows_out if not r[3])
    voiced_cnt = sum(1 for r in rows_out if any(ch in VOICED_CHARS for ch in r[3]))
    print(
        f"[完了] {len(rows_out):,} 曲を書き出しました -> {OUT_PATH}\n"
        f"       サイズ: 生 {len(raw_bytes) / 1024 / 1024:.2f} MB / gzip換算 {gz_size / 1024 / 1024:.2f} MB\n"
        f"       読み統計: 濁音・半濁音あり={voiced_cnt:,} 曲 / 読み空欄={empty_cnt:,} 曲\n"
        f"       フラグ内訳: 使用済={used_cnt} / 初出OK={ok_cnt} / 既出NG={ng_cnt}"
    )


def reprocess_local_json() -> None:
    """既存の vocaloid_db.json をローカルで高速再処理（読み復元ロジックの反映・検証用）"""
    data = json.loads(OUT_PATH.read_text(encoding="utf-8"))
    songs = data.get("songs", [])
    print(f"[再処理] ローカルJSON ({len(songs):,} 曲) の濁点復元・英語読み補完を実行中...")
    rows_out: list[list] = []
    used_cnt = ok_cnt = ng_cnt = 0
    for r in songs:
        wiki_num, title, prod, old_read, url_code, flags = r
        new_read = restore_vocaloid_reading(title, old_read)
        rows_out.append([wiki_num, title, prod, new_read, url_code, flags])
        if flags & 1:
            used_cnt += 1
        if flags & 2:
            ok_cnt += 1
        if flags & 4:
            ng_cnt += 1
    write_output(rows_out, used_cnt, ok_cnt, ng_cnt)


def main() -> None:
    if "--reprocess-local" in sys.argv and OUT_PATH.exists():
        reprocess_local_json()
        return

    import gspread
    from google.oauth2.service_account import Credentials

    sheet_id = os.getenv("VOCALOID_SPREADSHEET_ID", DEFAULT_SPREADSHEET_ID)
    sa_json_env = os.getenv("VOCALOID_SA_JSON", "").strip()
    if sa_json_env:
        print("[読込] 環境変数 VOCALOID_SA_JSON からサービスアカウント認証情報を読み込みます")
        creds = Credentials.from_service_account_info(
            json.loads(sa_json_env),
            scopes=["https://www.googleapis.com/auth/spreadsheets.readonly"],
        )
    else:
        cred_path = find_credentials_path()
        print(f"[読込] 認証鍵: {cred_path}")
        creds = Credentials.from_service_account_file(
            str(cred_path),
            scopes=["https://www.googleapis.com/auth/spreadsheets.readonly"],
        )
    print(f"[読込] スプレッドシート ({sheet_id}) の1枚目シートを取得中...")
    client = gspread.authorize(creds)
    ws = client.open_by_key(sheet_id).get_worksheet(0)
    all_values = ws.get_all_values()
    if not all_values:
        raise RuntimeError("シートが空です。")

    header = [h.strip() for h in all_values[0]]

    def col_idx(name: str) -> int | None:
        try:
            return header.index(name)
        except ValueError:
            return None

    i_wiki = col_idx("wiki_number")
    i_title = col_idx("タイトル")
    i_prod = col_idx("ボカロP")
    i_read = col_idx("平仮名タイトル")
    i_nico = col_idx("niconico_url")
    i_yt = col_idx("youtube_url")
    i_used = col_idx("used")
    i_status = col_idx("shoshutsu_status")

    if i_wiki is None or i_title is None:
        raise RuntimeError(f"必須列 (wiki_number / タイトル) が見つかりません: {header}")

    print(f"[解析] {len(all_values) - 1:,} 曲の濁点復元・英語読み付与を実行中...")
    rows_out: list[list] = []
    used_cnt = ok_cnt = ng_cnt = 0

    for row in all_values[1:]:
        def get_cell(idx: int | None) -> str:
            if idx is None or idx >= len(row):
                return ""
            return row[idx].strip()

        wiki_s = get_cell(i_wiki)
        if not wiki_s.isdigit():
            continue
        wiki_num = int(wiki_s)
        title = unicodedata.normalize("NFC", get_cell(i_title))
        if not title:
            continue

        prod = unicodedata.normalize("NFC", get_cell(i_prod))
        if prod == "不明":
            prod = ""

        reading = restore_vocaloid_reading(title, get_cell(i_read))
        url_code = compress_url(get_cell(i_nico), get_cell(i_yt))

        used_raw = get_cell(i_used).lower()
        is_used = used_raw in ("1", "true", "yes", "○", "済")
        st_raw = get_cell(i_status).upper()
        is_ok = st_raw in ("OK", "初出OK", "1")
        is_ng = st_raw in ("NG", "既出", "既出NG", "0")

        flags = (1 if is_used else 0) | (2 if is_ok else 0) | (4 if is_ng else 0)
        if is_used:
            used_cnt += 1
        if is_ok:
            ok_cnt += 1
        if is_ng:
            ng_cnt += 1

        rows_out.append([wiki_num, title, prod, reading, url_code, flags])

    write_output(rows_out, used_cnt, ok_cnt, ng_cnt)


if __name__ == "__main__":
    main()
