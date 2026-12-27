/* ==========================================================================
   ボカロしりとりDB — フロントエンドロジック (vocaloid.js)
   ・約6.7万曲の軽量JSONをメモリに一括展開し、0msで五十音集計・検索・並替
   ・スマホでも「画面遷移なし」で上の五十音表と下の曲一覧を同時操作可能
   ・1タップコピー (『[曲名](URL)』\n-# ボカロP) ＋ 使用済(J列) ＋ 初出OK/既出NG(K列)
   ========================================================================== */

const VOCA_KEYS = {
  GAS_URL: "voca_gas_url_v1",
  PASSCODE: "voca_passcode_v1",
  LOCAL_FLAGS: "voca_local_flags_v1",
  COPY_FULL: "voca_copy_full_v1",
  N_FILTER: "voca_n_filter_v1",
  SHOW_PCOLON: "shiritori_show_pcolon_v1",
};

const FLAG_USED = 1;
const FLAG_OK = 2;
const FLAG_NG = 4;

const PAGE_BATCH_SIZE = 60;

const GOJUON_LEFT_HALF_COLS = [
  {
    id: "col-wa",
    groups: [
      { color: "var(--k-wa)", items: ["わ", "ゐ", "ゑ", "を", "ん"] },
      { color: "var(--k-meta)", items: ["__N_END__"] },
    ],
  },
  { id: "col-ra", groups: [{ color: "var(--k-ra)", items: ["ら", "り", "る", "れ", "ろ"] }] },
  { id: "col-ya", groups: [{ color: "var(--k-ya)", items: ["や", null, "ゆ", null, "よ"] }] },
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
  { id: "col-na", groups: [{ color: "var(--k-na)", items: ["な", "に", "ぬ", "ね", "の"] }] },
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
  { id: "col-a", groups: [{ color: "var(--k-a)", items: ["あ", "い", "う", "え", "お"] }] },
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

const vState = {
  gasUrl: localStorage.getItem(VOCA_KEYS.GAS_URL) || "",
  passcode: localStorage.getItem(VOCA_KEYS.PASSCODE) || "",
  songs: [], // [{ wiki, title, prod, reading, head1, tail1, endsN, preN, urlCode, flags, searchHay, rand }]
  songByWiki: new Map(),
  axis: "head1", // head1 | head2 | tail1 | pre_n_char
  selectedHead: null, // 頭文字（1文字目）フィルタ
  selectedHead2: null, // 頭2文字（2文字目）フィルタ
  selectedTail: null, // 終わりの文字フィルタ
  selectedPreN: null, // ん直前の文字フィルタ
  statusFilter: "active", // active | ok | unverified | used | ng
  sortMode: "newest", // newest | longest | random | reading
  nFilter: localStorage.getItem(VOCA_KEYS.N_FILTER) || "all", // all | no_n | only_n
  copyFull: localStorage.getItem(VOCA_KEYS.COPY_FULL) !== "0",
  showPcolonBtn: localStorage.getItem(VOCA_KEYS.SHOW_PCOLON) === "1",
  matrixCollapsed: false,
  searchQuery: "",
  filteredSongs: [],
  renderedCount: 0,
  undoStack: [], // [{ wiki, prevFlags, label, actionText }]
  generatedAt: "",
};

// ============================================================================
// ユーティリティ
// ============================================================================

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function expandUrl(urlCode, wikiNum) {
  if (!urlCode) return `https://w.atwiki.jp/hmiku/pages/${wikiNum}.html`;
  if (urlCode.startsWith("n:")) return `https://www.nicovideo.jp/watch/${urlCode.slice(2)}`;
  if (urlCode.startsWith("y:")) return `https://www.youtube.com/watch?v=${urlCode.slice(2)}`;
  return urlCode;
}

function buildCopyText(song, includeProducer) {
  const url = expandUrl(song.urlCode, song.wiki);
  const line1 = `『[${song.title}](${url})』`;
  if (includeProducer && song.prod) {
    return `${line1}\n-# ${song.prod}`;
  }
  return line1;
}

async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {}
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
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch (_) {}
  document.body.removeChild(ta);
  return ok;
}

function showVNotice(msg) {
  document.getElementById("vNoticeText").textContent = msg;
  document.getElementById("vNoticeStrip").hidden = false;
}

function loadLocalFlagsMap() {
  try {
    const raw = localStorage.getItem(VOCA_KEYS.LOCAL_FLAGS);
    if (!raw) return {};
    const obj = JSON.parse(raw);
    return obj && typeof obj === "object" ? obj : {};
  } catch (_) {
    return {};
  }
}

function saveLocalFlag(wikiNum, flags) {
  try {
    const map = loadLocalFlagsMap();
    if (flags === 0) delete map[String(wikiNum)];
    else map[String(wikiNum)] = flags;
    localStorage.setItem(VOCA_KEYS.LOCAL_FLAGS, JSON.stringify(map));
  } catch (_) {}
}

async function callVocaGas(action, payload = {}) {
  if (!vState.gasUrl) return null;
  const res = await fetch(vState.gasUrl, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ action, passcode: vState.passcode, ...payload }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || "GAS APIエラー");
  return data;
}

function applyPcolonUI() {
  document.body.classList.toggle("show-pcolon-ui", vState.showPcolonBtn);
}

function updateConnectionLabel() {
  const el = document.getElementById("vConnectionModeLabel");
  el.textContent = vState.gasUrl
    ? "ボカロDB: Googleスプレッドシート同期有効 (J/K列)"
    : "ボカロDB: 端末ローカル保存モード（「接続設定」からスプレッドシート同期可能）";
}

// ============================================================================
// データ初期化
// ============================================================================

function parseSongTuple(t, localFlagsMap) {
  const wiki = Number(t[0]);
  const title = String(t[1] || "");
  const prod = String(t[2] || "");
  const reading = String(t[3] || "");
  const urlCode = String(t[4] || "");
  const baseFlags = Number(t[5] || 0);
  const key = String(wiki);
  const flags = Object.prototype.hasOwnProperty.call(localFlagsMap, key)
    ? Number(localFlagsMap[key])
    : baseFlags;

  const chars = Array.from(reading);
  const head1 = chars.length >= 1 ? chars[0] : "";
  const char2 = chars.length >= 2 ? chars[1] : "";
  const tail1 = chars.length >= 1 ? chars[chars.length - 1] : "";
  const endsN = tail1 === "ん";
  const preN = endsN && chars.length >= 2 ? chars[chars.length - 2] : "";

  return {
    wiki,
    title,
    prod,
    reading,
    head1,
    char2,
    tail1,
    endsN,
    preN,
    urlCode,
    flags,
    searchHay: `${title} ${reading} ${prod}`.toLowerCase(),
    rand: Math.random(),
  };
}

async function initVocaloidApp() {
  document.querySelectorAll("[data-vnmode]").forEach((b) => {
    b.classList.toggle("is-active", b.getAttribute("data-vnmode") === vState.nFilter);
  });
  document.getElementById("chkVocaCopyFull").checked = vState.copyFull;
  applyPcolonUI();
  updateConnectionLabel();
  bindVocaEvents();

  try {
    const res = await fetch("./voca_data/vocaloid_db.json");
    if (!res.ok) throw new Error(`HTTP ${res.status} (vocaloid_db.json が見つかりません)`);
    const data = await res.json();
    vState.generatedAt = data.generated_at || "";
    document.getElementById("vDataGeneratedAt").textContent = vState.generatedAt
      ? `データ生成: ${vState.generatedAt}`
      : "";

    const localFlags = loadLocalFlagsMap();
    const rawList = data.songs || [];
    const songs = new Array(rawList.length);
    const byWiki = new Map();
    for (let i = 0; i < rawList.length; i++) {
      const s = parseSongTuple(rawList[i], localFlags);
      songs[i] = s;
      byWiki.set(s.wiki, s);
    }
    vState.songs = songs;
    vState.songByWiki = byWiki;
    renderAllVoca();

    // GAS設定済なら最新のJ/K列差分を取得して反映
    if (vState.gasUrl) {
      syncFlagsFromGas(true);
    }
  } catch (err) {
    document.getElementById("vocaSongList").innerHTML =
      `<div class="empty-state">ボカロデータの読み込みに失敗しました: ${escapeHtml(err.message)}<br>先に sync_vocaloid_data.bat を実行してください。</div>`;
  }
}

async function syncFlagsFromGas(silent = false) {
  if (!vState.gasUrl) {
    if (!silent) openVModal("vSettingsModal");
    return;
  }
  const btn = document.getElementById("btnVocaSync");
  btn.disabled = true;
  btn.textContent = "同期中...";
  try {
    const res = await callVocaGas("listFlags");
    const remoteMap = (res && res.flags) || {};
    for (const s of vState.songs) {
      const rf = remoteMap[String(s.wiki)];
      s.flags = rf !== undefined ? Number(rf) : 0;
    }
    localStorage.setItem(VOCA_KEYS.LOCAL_FLAGS, JSON.stringify(remoteMap));
    renderAllVoca();
    if (!silent) showVNotice("スプレッドシートのJ/K列ステータスを同期しました。");
  } catch (err) {
    showVNotice(`ステータス同期エラー: ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = "ステータス同期";
  }
}

// ============================================================================
// 集計・フィルタ・レンダリング
// ============================================================================

function matchesStatusFilter(s) {
  const isUsed = (s.flags & FLAG_USED) !== 0;
  const isOk = (s.flags & FLAG_OK) !== 0;
  const isNg = (s.flags & FLAG_NG) !== 0;

  switch (vState.statusFilter) {
    case "ok":
      return !isUsed && isOk && !isNg;
    case "unverified":
      return !isUsed && !isOk && !isNg;
    case "used":
      return isUsed;
    case "ng":
      return isNg;
    case "active":
    default:
      return !isUsed && !isNg;
  }
}

function getAxisChar(s) {
  if (vState.axis === "head1") return s.head1;
  if (vState.axis === "head2") {
    return vState.selectedHead ? s.char2 : s.head1;
  }
  if (vState.axis === "tail1") return s.tail1;
  return s.preN;
}

function renderAllVoca() {
  renderVocaMetrics();
  renderVocaMatrices();
  recomputeAndRenderSongList();
}

function getActiveAxisSelection() {
  if (vState.axis === "head1") return vState.selectedHead;
  if (vState.axis === "head2") return vState.selectedHead ? vState.selectedHead2 : null;
  if (vState.axis === "tail1") return vState.selectedTail;
  return vState.selectedPreN;
}

function matchesCharFilter(actualChar, selectedVal) {
  if (!selectedVal) return true;
  if (selectedVal === "__UNSET__") return !actualChar || !ALL_DEFINED_KANA.has(actualChar);
  return actualChar === selectedVal;
}

function matchesNFilter(s) {
  if (vState.axis === "pre_n_char" || vState.selectedPreN) return s.endsN;
  if (vState.nFilter === "no_n") return !s.endsN;
  if (vState.nFilter === "only_n") return s.endsN;
  return true;
}

function matchesCrossAxisFiltersForMatrix(s) {
  // 現在の集計軸「以外」で選択されている文字条件を適用して、組み合わせ可能な件数だけを表に出す
  if (vState.axis === "head2" && vState.selectedHead) {
    // 頭2文字の2文字目を表示中 → 1文字目条件で絞る
    if (!matchesCharFilter(s.head1, vState.selectedHead)) return false;
  } else if (vState.axis !== "head1" && vState.axis !== "head2") {
    if (vState.selectedHead && !matchesCharFilter(s.head1, vState.selectedHead)) return false;
    if (vState.selectedHead2 && !matchesCharFilter(s.char2, vState.selectedHead2)) return false;
  }
  if (vState.axis !== "tail1" && vState.selectedTail) {
    if (!matchesCharFilter(s.tail1, vState.selectedTail)) return false;
  }
  if (vState.axis !== "pre_n_char" && vState.selectedPreN) {
    if (!s.endsN || !matchesCharFilter(s.preN, vState.selectedPreN)) return false;
  }
  return true;
}

function renderVocaMetrics() {
  let ok = 0;
  let used = 0;
  let ng = 0;
  for (const s of vState.songs) {
    if (s.flags & FLAG_USED) used++;
    if (s.flags & FLAG_OK) ok++;
    if (s.flags & FLAG_NG) ng++;
  }
  document.getElementById("vMetricTotal").textContent = vState.songs.length.toLocaleString();
  document.getElementById("vMetricOk").textContent = ok.toLocaleString();
  document.getElementById("vMetricUsed").textContent = used.toLocaleString();
  document.getElementById("vMetricNg").textContent = ng.toLocaleString();
  const nWrap = document.getElementById("vWrapNFilter");
  if (nWrap) nWrap.hidden = vState.axis === "pre_n_char";
}

function createVocaKanaCell(ch, cnt, color) {
  const isNEnd = ch === "__N_END__";
  const isUnset = ch === "__UNSET__";
  const labelChar = isNEnd ? "ん終" : isUnset ? "未" : ch;
  const isCompact = labelChar.length >= 2;
  const currentAxisSel = getActiveAxisSelection();
  const isSelected = isNEnd ? (vState.nFilter === "only_n") : (currentAxisSel === ch);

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
  const cntText = cnt >= 10000 ? `${(cnt / 1000).toFixed(0)}k` : cnt >= 1000 ? `${(cnt / 1000).toFixed(1)}k` : String(cnt);
  btn.innerHTML = `
    <span class="sk-num tabular" title="${cnt.toLocaleString()} 件">${cntText}</span>
    <span class="sk-char">${labelChar}</span>
  `;

  btn.addEventListener("click", () => {
    if (isNEnd) {
      // 「ん終」セルは3状態フィルタの「ん終」トグル＋終わり／ん前の自動解除
      vState.nFilter = vState.nFilter === "only_n" ? "all" : "only_n";
      localStorage.setItem(VOCA_KEYS.N_FILTER, vState.nFilter);
      if (vState.nFilter === "only_n") {
        vState.selectedTail = null;
      } else {
        vState.selectedPreN = null;
      }
      document.querySelectorAll("[data-vnmode]").forEach((b) => {
        b.classList.toggle("is-active", b.getAttribute("data-vnmode") === vState.nFilter);
      });
    } else if (vState.axis === "head1") {
      vState.selectedHead = vState.selectedHead === ch ? null : ch;
      vState.selectedHead2 = null;
    } else if (vState.axis === "head2") {
      if (!vState.selectedHead) {
        // 頭2文字 Step1: 1文字目を確定し、表を2文字目カウントへ切替
        vState.selectedHead = ch;
        vState.selectedHead2 = null;
      } else {
        vState.selectedHead2 = vState.selectedHead2 === ch ? null : ch;
      }
    } else if (vState.axis === "tail1") {
      vState.selectedTail = vState.selectedTail === ch ? null : ch;
      if (vState.selectedTail) {
        vState.selectedPreN = null;
        if (vState.selectedTail !== "ん" && vState.nFilter === "only_n") {
          vState.nFilter = "all";
          localStorage.setItem(VOCA_KEYS.N_FILTER, "all");
          document.querySelectorAll("[data-vnmode]").forEach((b) => {
            b.classList.toggle("is-active", b.getAttribute("data-vnmode") === "all");
          });
        }
      }
    } else {
      vState.selectedPreN = vState.selectedPreN === ch ? null : ch;
      if (vState.selectedPreN) vState.selectedTail = null;
    }
    renderVocaMatrices();
    recomputeAndRenderSongList();
    const listEl = document.getElementById("vocaSongList");
    if (listEl) listEl.scrollTop = 0;
  });
  return btn;
}

function buildVocaHalfBoard(colsDef, counts, nEndTotal, extraClass) {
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
        const cnt = ch === "__N_END__" ? nEndTotal : (counts.get(ch) || 0);
        box.appendChild(createVocaKanaCell(ch, cnt, grp.color));
      }
      colEl.appendChild(box);
    }
    half.appendChild(colEl);
  }
  return half;
}

function renderVocaMatrices() {
  const container = document.getElementById("vMatricesContainer");

  // 頭2文字モードのステップ案内バー更新
  const h2Bar = document.getElementById("vHead2StepBar");
  const h2Text = document.getElementById("vHead2StepText");
  const h2Back = document.getElementById("btnVocaHead2Back");
  if (h2Bar) {
    const showStep2 = vState.axis === "head2" && Boolean(vState.selectedHead);
    h2Bar.hidden = !showStep2;
    if (showStep2) {
      const d1 = vState.selectedHead === "__UNSET__" ? "未登録" : vState.selectedHead;
      h2Text.textContent = `頭二字：${d1}○`;
    }
  }

  const counts = new Map();
  let eligibleTotal = 0;
  let nEndTotal = 0;
  let unsetCount = 0;

  for (const s of vState.songs) {
    if (!matchesStatusFilter(s)) continue;
    if (!matchesCrossAxisFiltersForMatrix(s)) continue;
    if (s.endsN) nEndTotal++;

    if (!matchesNFilter(s)) continue;

    eligibleTotal++;
    const ch = getAxisChar(s);
    if (!ch || !ALL_DEFINED_KANA.has(ch)) {
      unsetCount++;
    } else {
      counts.set(ch, (counts.get(ch) || 0) + 1);
    }
  }

  const totalEl = document.getElementById("vMatrixTotalCount");
  if (totalEl) {
    totalEl.textContent = eligibleTotal >= 10000
      ? `${(eligibleTotal / 1000).toFixed(1)}k`
      : String(eligibleTotal);
    totalEl.title = `${eligibleTotal.toLocaleString()} 件`;
  }

  const pane = document.getElementById("vocaMatrixPane");
  if (pane && !pane.getAttribute("data-mhalf")) {
    pane.setAttribute("data-mhalf", "right");
  }

  const frag = document.createDocumentFragment();
  const mainBoard = document.createElement("div");
  mainBoard.className = "gojuon-main-board";
  mainBoard.appendChild(buildVocaHalfBoard(GOJUON_LEFT_HALF_COLS, counts, nEndTotal, "gojuon-half-left"));
  mainBoard.appendChild(buildVocaHalfBoard(GOJUON_RIGHT_HALF_COLS, counts, nEndTotal, "gojuon-half-right"));
  frag.appendChild(mainBoard);

  const subPanel = document.createElement("div");
  subPanel.className = "sub-phonetic-panel";
  const subGrid = document.createElement("div");
  subGrid.className = "sub-phonetic-grid";
  for (const item of SUB_PHONETIC_ITEMS) {
    subGrid.appendChild(createVocaKanaCell(item.ch, counts.get(item.ch) || 0, item.color));
  }
  if (unsetCount > 0) {
    subGrid.appendChild(createVocaKanaCell("__UNSET__", unsetCount, "var(--k-meta)"));
  } else {
    const slot = document.createElement("div");
    slot.className = "sub-empty-slot";
    subGrid.appendChild(slot);
  }
  subPanel.appendChild(subGrid);
  frag.appendChild(subPanel);

  container.innerHTML = "";
  container.appendChild(frag);
}

function renderActiveChips() {
  const wrap = document.getElementById("vActiveChips");
  if (!wrap) return;
  wrap.innerHTML = "";

  const addChip = (label, onRemove) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "voca-cond-chip";
    btn.innerHTML = `<span>${escapeHtml(label)}</span><span class="chip-x">✕</span>`;
    btn.addEventListener("click", onRemove);
    wrap.appendChild(btn);
  };

  if (vState.selectedHead && vState.selectedHead2) {
    const d1 = vState.selectedHead === "__UNSET__" ? "未" : vState.selectedHead;
    const d2 = vState.selectedHead2 === "__UNSET__" ? "未" : vState.selectedHead2;
    addChip(`頭二字:${d1}${d2}`, () => {
      vState.selectedHead = null;
      vState.selectedHead2 = null;
      renderAllVoca();
    });
  } else if (vState.selectedHead) {
    const d = vState.selectedHead === "__UNSET__" ? "未登録" : vState.selectedHead;
    addChip(`頭:${d}`, () => {
      vState.selectedHead = null;
      vState.selectedHead2 = null;
      renderAllVoca();
    });
  }
  if (vState.selectedTail) {
    const d = vState.selectedTail === "__UNSET__" ? "未登録" : vState.selectedTail;
    addChip(`終:${d}`, () => {
      vState.selectedTail = null;
      renderAllVoca();
    });
  }
  if (vState.selectedPreN) {
    const d = vState.selectedPreN === "__UNSET__" ? "未登録" : vState.selectedPreN;
    addChip(`ん前:${d}`, () => {
      vState.selectedPreN = null;
      renderAllVoca();
    });
  }
  if (vState.nFilter === "only_n" && vState.axis !== "pre_n_char") {
    addChip("ん終のみ", () => {
      vState.nFilter = "all";
      localStorage.setItem(VOCA_KEYS.N_FILTER, "all");
      document.querySelectorAll("[data-vnmode]").forEach((b) => {
        b.classList.toggle("is-active", b.getAttribute("data-vnmode") === "all");
      });
      renderAllVoca();
    });
  }
}

function recomputeAndRenderSongList() {
  const titleEl = document.getElementById("vSelectedKanaTitle");
  const countEl = document.getElementById("vSelectedKanaCount");
  const clearBtn = document.getElementById("btnVocaClearSel");
  const wordsPane = document.getElementById("vocaWordsPane");

  const activeSel = getActiveAxisSelection();
  const activeColor = activeSel
    ? (KANA_COLOR_MAP.get(activeSel) || "var(--accent-primary)")
    : "var(--accent-primary)";
  wordsPane.style.setProperty("--active-row-color", activeColor);

  const hasAnyCond = Boolean(vState.selectedHead || vState.selectedHead2 || vState.selectedTail || vState.selectedPreN);
  titleEl.textContent = hasAnyCond
    ? "絞り込み中"
    : vState.axis === "pre_n_char" || vState.nFilter === "only_n"
    ? "「ん」終わりのボカロ曲"
    : "すべてのボカロ曲";
  clearBtn.hidden = !hasAnyCond;
  renderActiveChips();

  const q = vState.searchQuery.trim().toLowerCase();
  const filtered = [];

  for (const s of vState.songs) {
    if (!matchesStatusFilter(s)) continue;
    if (!matchesNFilter(s)) continue;
    if (vState.selectedHead && !matchesCharFilter(s.head1, vState.selectedHead)) continue;
    if (vState.selectedHead2 && !matchesCharFilter(s.char2, vState.selectedHead2)) continue;
    if (vState.selectedTail && !matchesCharFilter(s.tail1, vState.selectedTail)) continue;
    if (vState.selectedPreN && (!s.endsN || !matchesCharFilter(s.preN, vState.selectedPreN))) continue;
    if (q && !s.searchHay.includes(q)) continue;
    filtered.push(s);
  }

  // 初出OKを常に優先しつつ、選択された並び替えを適用
  filtered.sort((a, b) => {
    if (vState.statusFilter === "active") {
      const aOk = (a.flags & FLAG_OK) ? 1 : 0;
      const bOk = (b.flags & FLAG_OK) ? 1 : 0;
      if (aOk !== bOk) return bOk - aOk;
    }
    if (vState.sortMode === "longest") {
      if (b.title.length !== a.title.length) return b.title.length - a.title.length;
      return b.wiki - a.wiki;
    }
    if (vState.sortMode === "random") {
      return a.rand - b.rand;
    }
    if (vState.sortMode === "reading") {
      return a.reading.localeCompare(b.reading, "ja");
    }
    return b.wiki - a.wiki; // newest
  });

  vState.filteredSongs = filtered;
  vState.renderedCount = 0;
  countEl.textContent = `${filtered.length.toLocaleString()} 件`;

  const listEl = document.getElementById("vocaSongList");
  listEl.innerHTML = "";
  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="empty-state">該当するボカロ曲はありません</div>`;
    return;
  }
  appendNextSongBatch();
}

function appendNextSongBatch() {
  const listEl = document.getElementById("vocaSongList");
  const oldMore = listEl.querySelector(".voca-load-more-wrap");
  if (oldMore) oldMore.remove();

  const start = vState.renderedCount;
  const end = Math.min(start + PAGE_BATCH_SIZE, vState.filteredSongs.length);
  const frag = document.createDocumentFragment();

  for (let i = start; i < end; i++) {
    frag.appendChild(createSongRowElement(vState.filteredSongs[i]));
  }

  vState.renderedCount = end;

  if (end < vState.filteredSongs.length) {
    const rem = vState.filteredSongs.length - end;
    const moreWrap = document.createElement("div");
    moreWrap.className = "voca-load-more-wrap";
    moreWrap.innerHTML = `<button type="button" class="btn">さらに表示（残り ${rem.toLocaleString()} 件）</button>`;
    moreWrap.querySelector("button").addEventListener("click", appendNextSongBatch);
    frag.appendChild(moreWrap);
  }

  listEl.appendChild(frag);
}

function createSongRowElement(s) {
  const row = document.createElement("div");
  row.className = "word-item voca-song-item";
  row.setAttribute("role", "listitem");
  const keyColor = KANA_COLOR_MAP.get(s.head1) || "var(--k-meta)";
  row.style.setProperty("--word-key-color", keyColor);

  const isOk = (s.flags & FLAG_OK) !== 0;
  const isNg = (s.flags & FLAG_NG) !== 0;
  const isUsed = (s.flags & FLAG_USED) !== 0;

  if (isOk) row.classList.add("is-voca-ok");
  if (isUsed) row.classList.add("is-voca-used");

  const url = expandUrl(s.urlCode, s.wiki);
  const urlBadge = s.urlCode.startsWith("n:") || s.urlCode.startsWith("y:") ? "▶" : "📖";
  const endSummary = s.endsN ? `→ ん(前:${s.preN || "-"})` : `→ ${s.tail1 || "-"}`;
  const nTagClass = s.endsN ? "phonetic-tag is-n-end" : "phonetic-tag";
  const okBadge = isOk ? `<span class="voca-ok-badge">初出OK</span>` : "";

  const copyArea = document.createElement("div");
  copyArea.setAttribute("role", "button");
  copyArea.tabIndex = 0;
  copyArea.className = "word-copy-trigger";
  copyArea.title = "タップしてコピー＆使用記録";
  copyArea.innerHTML = `
    <div class="word-row-main">
      <div class="word-title-group">
        <span class="kana-key-chip" style="--chip-color:${keyColor};">${escapeHtml(s.head1 || "?")}</span>
        <span class="word-surface">${escapeHtml(s.title)}<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" class="word-ext-link" title="動画・Wikiを開く">${urlBadge} ↗</a></span>
      </div>
      <div class="word-tail-group tabular">
        ${okBadge}
        <span class="${nTagClass}">${escapeHtml(endSummary)}</span>
      </div>
    </div>
    <div class="word-row-sub">
      <span class="word-reading-text">${escapeHtml(s.reading || "(読み未登録)")}</span>
      ${s.prod ? `<span class="word-note-inline">${escapeHtml(s.prod)}</span>` : ""}
    </div>
  `;

  copyArea.addEventListener("click", (e) => {
    if (e.target.closest(".word-ext-link")) return;
    handleUseSong(s);
  });
  copyArea.addEventListener("keydown", (e) => {
    if (e.target.closest(".word-ext-link")) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      handleUseSong(s);
    }
  });

  const side = document.createElement("div");
  side.className = "voca-judge-actions";

  // 検索用：リンク・記号なしの純粋な曲名だけコピー（使用済みにしない）
  const nameCopyBtn = document.createElement("button");
  nameCopyBtn.type = "button";
  nameCopyBtn.className = "btn-judge btn-name-copy";
  nameCopyBtn.textContent = "名コピー";
  nameCopyBtn.title = "検索用に曲名のみコピー（リンク・記号なし／使用済にしません）";
  nameCopyBtn.addEventListener("click", async (e) => {
    e.stopPropagation();
    await copyText(s.title);
    showVNotice(`曲名のみコピー（検索用）: ${s.title}`);
  });
  side.appendChild(nameCopyBtn);

  // pcolon初出確認（設定ON時のみ表示）
  const pBtn = document.createElement("button");
  pBtn.type = "button";
  pBtn.className = "btn-mini pcolon-ui";
  pBtn.textContent = "初出↗";
  pBtn.title = "曲名をコピーして pcolon.jp で検索";
  pBtn.addEventListener("click", async (e) => {
    e.stopPropagation();
    await copyText(s.title);
    window.open("https://pcolon.jp/satellite/search", "pcolon_search_tab");
    showVNotice(`「${s.title}」をコピーして pcolon.jp を開きました。`);
  });
  side.appendChild(pBtn);

  if (isUsed) {
    // 使用済一覧でいつでも未使用に戻せるボタン（押しミス救済）
    const restoreBtn = document.createElement("button");
    restoreBtn.type = "button";
    restoreBtn.className = "btn-judge btn-judge-restore";
    restoreBtn.textContent = "未使用へ";
    restoreBtn.title = "押しミス等で使用済になった曲を未使用に戻す";
    restoreBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      handleRestoreUsedSong(s);
    });
    side.appendChild(restoreBtn);
  } else {
    const okBtn = document.createElement("button");
    okBtn.type = "button";
    okBtn.className = `btn-judge btn-judge-ok ${isOk ? "is-active" : ""}`;
    okBtn.textContent = "OK";
    okBtn.title = isOk ? "初出OKを解除" : "初出OKとしてマーク";
    okBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      handleToggleJudge(s, isOk ? "" : "OK");
    });

    const ngBtn = document.createElement("button");
    ngBtn.type = "button";
    ngBtn.className = `btn-judge btn-judge-ng ${isNg ? "is-active" : ""}`;
    ngBtn.textContent = isNg ? "NG解除" : "NG";
    ngBtn.title = isNg ? "既出NGを解除して候補に戻す" : "既出NGとして除外";
    ngBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      handleToggleJudge(s, isNg ? "" : "NG");
    });

    side.appendChild(okBtn);
    side.appendChild(ngBtn);
  }

  row.appendChild(copyArea);
  row.appendChild(side);
  return row;
}

// ============================================================================
// アクション（コピー＆使用 / OK・NG判定 / Undo）
// ============================================================================

async function handleUseSong(song) {
  const txt = buildCopyText(song, vState.copyFull);
  const copiedOk = await copyText(txt);
  const prevFlags = song.flags;
  const isAlreadyUsed = (song.flags & FLAG_USED) !== 0;

  if (!isAlreadyUsed) {
    song.flags = song.flags | FLAG_USED;
    saveLocalFlag(song.wiki, song.flags);
    vState.undoStack.push({
      wiki: song.wiki,
      prevFlags,
      label: song.title,
      actionText: copiedOk ? "コピー・使用記録済" : "使用記録済",
    });
    renderUndoBar();
    renderAllVoca();
    syncSingleSongToGas(song);
  } else {
    showVNotice(`再コピーしました: ${song.title}`);
  }
}

function handleRestoreUsedSong(song) {
  const prevFlags = song.flags;
  song.flags = song.flags & ~FLAG_USED;
  saveLocalFlag(song.wiki, song.flags);
  vState.undoStack.push({
    wiki: song.wiki,
    prevFlags,
    label: song.title,
    actionText: "未使用に戻しました",
  });
  renderUndoBar();
  renderAllVoca();
  syncSingleSongToGas(song);
}

function handleToggleJudge(song, nextStatus) {
  const prevFlags = song.flags;
  let f = song.flags & ~(FLAG_OK | FLAG_NG);
  if (nextStatus === "OK") f |= FLAG_OK;
  if (nextStatus === "NG") f |= FLAG_NG;
  song.flags = f;
  saveLocalFlag(song.wiki, song.flags);

  vState.undoStack.push({
    wiki: song.wiki,
    prevFlags,
    label: song.title,
    actionText: nextStatus === "OK" ? "初出OKに設定" : nextStatus === "NG" ? "既出NGで除外" : "判定を解除",
  });
  renderUndoBar();
  renderAllVoca();
  syncSingleSongToGas(song);
}

function syncSingleSongToGas(song) {
  if (!vState.gasUrl) return;
  const used = (song.flags & FLAG_USED) !== 0;
  const status = (song.flags & FLAG_OK) ? "OK" : (song.flags & FLAG_NG) ? "NG" : "";
  callVocaGas("setStatus", { wiki_number: song.wiki, used, status }).catch((err) => {
    showVNotice(`シート同期警告（端末には保存済）: ${err.message}`);
  });
}

function renderUndoBar() {
  const bar = document.getElementById("vUndoBar");
  if (vState.undoStack.length === 0) {
    bar.hidden = true;
    return;
  }
  const latest = vState.undoStack[vState.undoStack.length - 1];
  document.getElementById("vUndoStatusText").textContent = latest.actionText;
  document.getElementById("vUndoWordPreview").textContent = latest.label;
  bar.hidden = false;
}

function handleVocaUndo() {
  if (vState.undoStack.length === 0) return;
  const item = vState.undoStack.pop();
  const song = vState.songByWiki.get(item.wiki);
  if (song) {
    song.flags = item.prevFlags;
    saveLocalFlag(song.wiki, song.flags);
    syncSingleSongToGas(song);
  }
  renderUndoBar();
  renderAllVoca();
}

function openVModal(id) {
  document.getElementById(id).hidden = false;
}
function closeVModal(id) {
  document.getElementById(id).hidden = true;
}

// ============================================================================
// イベント登録
// ============================================================================

function bindVocaEvents() {
  document.querySelectorAll("[data-vaxis]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const prevAxis = vState.axis;
      const nextAxis = btn.getAttribute("data-vaxis");
      vState.axis = nextAxis;

      // 「二字」から「頭文字」へ戻した（二字を解除した）際は2文字目絞り込みを自動解除
      if (prevAxis === "head2" && nextAxis === "head1") {
        vState.selectedHead2 = null;
      }
      // 「ん直前」へ切り替えた際は「終わり」を自動解除
      if (nextAxis === "pre_n_char") {
        vState.selectedTail = null;
      }
      // 「ん直前」から他タブへ戻した際、ん終モードでなければ「ん前」絞り込みを自動解除
      if (prevAxis === "pre_n_char" && nextAxis !== "pre_n_char") {
        if (nextAxis === "tail1" || vState.nFilter !== "only_n") {
          vState.selectedPreN = null;
        }
      }

      document.querySelectorAll("[data-vaxis]").forEach((b) => b.classList.toggle("is-active", b === btn));
      renderAllVoca();
    });
  });

  const btnVocaHead2Back = document.getElementById("btnVocaHead2Back");
  if (btnVocaHead2Back) {
    btnVocaHead2Back.addEventListener("click", () => {
      vState.selectedHead = null;
      vState.selectedHead2 = null;
      renderAllVoca();
    });
  }

  document.getElementById("btnVocaTotalCell").addEventListener("click", () => {
    vState.selectedHead = null;
    vState.selectedHead2 = null;
    vState.selectedTail = null;
    vState.selectedPreN = null;
    renderAllVoca();
  });

  document.getElementById("btnVocaClearSel").addEventListener("click", () => {
    vState.selectedHead = null;
    vState.selectedHead2 = null;
    vState.selectedTail = null;
    vState.selectedPreN = null;
    renderAllVoca();
  });

  document.querySelectorAll("[data-vnmode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      vState.nFilter = btn.getAttribute("data-vnmode");
      localStorage.setItem(VOCA_KEYS.N_FILTER, vState.nFilter);
      // ん終を選んだ際は「終わり」を自動解除／ん終を解除した際は「ん前」を自動解除
      if (vState.nFilter === "only_n") {
        vState.selectedTail = null;
      } else {
        vState.selectedPreN = null;
      }
      document.querySelectorAll("[data-vnmode]").forEach((b) => b.classList.toggle("is-active", b === btn));
      renderAllVoca();
    });
  });

  document.getElementById("chkVocaCopyFull").addEventListener("change", (e) => {
    vState.copyFull = e.target.checked;
    localStorage.setItem(VOCA_KEYS.COPY_FULL, vState.copyFull ? "1" : "0");
  });

  // スマホ用：手動で五十音表をたたむ/開く（タップで勝手に切り替わらない）
  const foldBtn = document.getElementById("btnToggleVocaMatrix");
  foldBtn.addEventListener("click", () => {
    vState.matrixCollapsed = !vState.matrixCollapsed;
    document.getElementById("vocaMatrixBody").hidden = vState.matrixCollapsed;
    foldBtn.textContent = vState.matrixCollapsed ? "表を開く" : "表をたたむ";
    foldBtn.setAttribute("aria-expanded", String(!vState.matrixCollapsed));
  });

  document.querySelectorAll(".mhalf-btn[data-vmhalf]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.getAttribute("data-vmhalf");
      document.getElementById("vocaMatrixPane").setAttribute("data-mhalf", target);
      document.querySelectorAll(".mhalf-btn[data-vmhalf]").forEach((b) => b.classList.toggle("is-active", b === btn));
    });
  });

  document.getElementById("selVocaStatus").addEventListener("change", (e) => {
    vState.statusFilter = e.target.value;
    renderAllVoca();
  });

  document.getElementById("selVocaSort").addEventListener("change", (e) => {
    vState.sortMode = e.target.value;
    document.getElementById("btnVocaReshuffle").hidden = vState.sortMode !== "random";
    recomputeAndRenderSongList();
  });

  document.getElementById("btnVocaReshuffle").addEventListener("click", () => {
    for (const s of vState.songs) s.rand = Math.random();
    recomputeAndRenderSongList();
  });

  let searchTimer = null;
  document.getElementById("inputVocaSearch").addEventListener("input", (e) => {
    clearTimeout(searchTimer);
    const val = e.target.value;
    searchTimer = setTimeout(() => {
      vState.searchQuery = val;
      recomputeAndRenderSongList();
    }, 140);
  });

  // 末尾スクロールで自動追加描画
  const listEl = document.getElementById("vocaSongList");
  listEl.addEventListener("scroll", () => {
    if (vState.renderedCount >= vState.filteredSongs.length) return;
    if (listEl.scrollTop + listEl.clientHeight >= listEl.scrollHeight - 160) {
      appendNextSongBatch();
    }
  });

  document.getElementById("btnVocaUndo").addEventListener("click", handleVocaUndo);
  document.getElementById("btnVocaDismissUndo").addEventListener("click", () => {
    document.getElementById("vUndoBar").hidden = true;
  });
  document.getElementById("btnVocaCloseNotice").addEventListener("click", () => {
    document.getElementById("vNoticeStrip").hidden = true;
  });

  document.getElementById("btnVocaSync").addEventListener("click", () => syncFlagsFromGas(false));
  document.getElementById("btnVocaSettings").addEventListener("click", () => {
    document.getElementById("inputVocaGasUrl").value = vState.gasUrl;
    document.getElementById("inputVocaPasscode").value = vState.passcode;
    document.getElementById("chkVocaShowPcolon").checked = vState.showPcolonBtn;
    openVModal("vSettingsModal");
  });

  document.getElementById("chkVocaShowPcolon").addEventListener("change", (e) => {
    vState.showPcolonBtn = e.target.checked;
    localStorage.setItem(VOCA_KEYS.SHOW_PCOLON, vState.showPcolonBtn ? "1" : "0");
    applyPcolonUI();
  });

  document.querySelectorAll("[data-close-vmodal]").forEach((btn) => {
    btn.addEventListener("click", () => closeVModal(btn.getAttribute("data-close-vmodal")));
  });
  document.querySelectorAll(".modal-backdrop").forEach((bd) => {
    bd.addEventListener("click", (e) => {
      if (e.target === bd) bd.hidden = true;
    });
  });

  document.getElementById("vSettingsForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    vState.gasUrl = document.getElementById("inputVocaGasUrl").value.trim();
    vState.passcode = document.getElementById("inputVocaPasscode").value.trim();
    localStorage.setItem(VOCA_KEYS.GAS_URL, vState.gasUrl);
    localStorage.setItem(VOCA_KEYS.PASSCODE, vState.passcode);
    updateConnectionLabel();
    closeVModal("vSettingsModal");
    if (vState.gasUrl) {
      await syncFlagsFromGas(false);
    }
  });

  document.getElementById("btnVocaResetLocal").addEventListener("click", () => {
    if (!confirm("端末内に保存されたボカロの仮フラグ（使用済/OK/NG）を初期化しますか？")) return;
    localStorage.removeItem(VOCA_KEYS.LOCAL_FLAGS);
    for (const s of vState.songs) s.flags = 0;
    renderAllVoca();
    showVNotice("端末内の仮フラグを初期化しました。");
  });
}

document.addEventListener("DOMContentLoaded", initVocaloidApp);
