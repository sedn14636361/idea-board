// ウィジェット表示（6.29.0）
// - どちらの画面で開くか・ウィジェットの位置と大きさ・固定の仕方を覚える（widget-config.json）
// - 固定の仕方: "top"（最前面）/ "desktop"（デスクトップ固定。Windows だけ）/ "none"（固定なし）
//
// デスクトップ固定は Windows の命令を koffi から呼ぶ（electget と同じ3つ。electget は Electron 21 以降で動かない
// ffi-napi に依存し、64ビットで WINDOWPOS の読み書きの位置もずれているので使わない）
//   1. ウィンドウの持ち主をデスクトップ（SHELLDLL_DefView）にする → Win+D でも消えない
//   2. 最背面へ送る（SetWindowPos の HWND_BOTTOM）
//   3. 前に出ようとする動き（WM_WINDOWPOSCHANGING）に SWP_NOZORDER を足して止める
// 参考: SetWindowPos / WINDOWPOS / WM_WINDOWPOSCHANGING / 所有されるウィンドウ（learn.microsoft.com）
const fs = require("fs");

const PINS = ["top", "desktop", "none"];
const KINDS = ["normal", "widget"];
const WIDGET_W = 520;
const WIDGET_H = 480;
const WIDGET_MIN_W = 240;
const WIDGET_MIN_H = 160;
const MARGIN = 24;

// ---- 設定（純粋な関数。単体試験あり） ----
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null);
function cleanBounds(b) {
  if (!b || typeof b !== "object") return null;
  const x = num(b.x), y = num(b.y), width = num(b.width), height = num(b.height);
  if (x === null || y === null || width === null || height === null || width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}

// 読んだ設定を、使える値だけにする（壊れていたら初めの値）
function sanitizeConf(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  return {
    kind: KINDS.includes(r.kind) ? r.kind : "normal",
    pin: PINS.includes(r.pin) ? r.pin : "top",
    widgetBounds: cleanBounds(r.widgetBounds),
    normalBounds: cleanBounds(r.normalBounds),
    normalMaximized: r.normalMaximized === true,
  };
}

// 覚えておいた位置が、いまの画面のどれかに十分見えていればそのまま（大きさは画面に収まるまで縮める）。
// 見えていなければ（モニターを外した・解像度を変えた）、主の画面に置き直す。
//   workAreas: [{x,y,width,height}]（先頭が主の画面）、fallback: (area) => 置き直す位置
//   「十分見えている」= 上の帯（つかむ所）が、幅 80px・高さ 24px 以上どこかの画面に入っている
function fitBounds(bounds, workAreas, fallback, min = { width: WIDGET_MIN_W, height: WIDGET_MIN_H }) {
  const areas = (workAreas || []).map(cleanBounds).filter(Boolean);
  const primary = areas[0] || { x: 0, y: 0, width: 1280, height: 800 };
  const b = cleanBounds(bounds);
  if (b) {
    for (const a of areas) {
      const w = Math.max(min.width, Math.min(b.width, a.width));
      const h = Math.max(min.height, Math.min(b.height, a.height));
      const visW = Math.min(b.x + w, a.x + a.width) - Math.max(b.x, a.x);
      const visH = Math.min(b.y + 24, a.y + a.height) - Math.max(b.y, a.y);
      if (visW >= 80 && visH >= 24) return { x: b.x, y: b.y, width: w, height: h };
    }
  }
  return fallback(primary);
}

// 初めて開くウィジェットの位置: 主の画面の右上
const defaultWidgetBounds = (a) => {
  const width = Math.min(WIDGET_W, a.width), height = Math.min(WIDGET_H, a.height);
  return { x: a.x + Math.max(0, a.width - width - MARGIN), y: a.y + Math.min(MARGIN, a.height - height), width, height };
};

function loadConf(file) {
  try {
    return sanitizeConf(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch (e) {
    return sanitizeConf(null);
  }
}
function saveConf(file, conf) {
  try {
    fs.writeFileSync(file, JSON.stringify(sanitizeConf(conf)));
    return true;
  } catch (e) {
    return false; // 保存できなくても動作は続ける
  }
}

// ---- Windows の命令（デスクトップ固定） ----
const GWLP_HWNDPARENT = -8;
const HWND_BOTTOM = 1;
const SWP_NOSIZE = 0x0001, SWP_NOMOVE = 0x0002, SWP_NOZORDER = 0x0004, SWP_NOACTIVATE = 0x0010;
const WM_WINDOWPOSCHANGING = 0x0046;
const WM_NCLBUTTONDBLCLK = 0x00a3;

let w32 = null;
function win32() {
  if (w32) return w32;
  const koffi = require("koffi");
  const user32 = koffi.load("user32.dll");
  const kernel32 = koffi.load("kernel32.dll");
  const WINDOWPOS = koffi.struct("IB_WINDOWPOS", {
    hwnd: "void *", hwndInsertAfter: "void *", x: "int", y: "int", cx: "int", cy: "int", flags: "uint32",
  });
  w32 = {
    flagsOffset: koffi.offsetof(WINDOWPOS, "flags"), // x64 は 32、x86 は 24
    FindWindowExW: user32.func("intptr_t __stdcall FindWindowExW(intptr_t parent, intptr_t after, const char16_t *cls, const char16_t *title)"),
    SetWindowLongPtrW: process.arch === "ia32"
      ? user32.func("intptr_t __stdcall SetWindowLongW(intptr_t hwnd, int index, intptr_t value)")
      : user32.func("intptr_t __stdcall SetWindowLongPtrW(intptr_t hwnd, int index, intptr_t value)"),
    SetWindowPos: user32.func("bool __stdcall SetWindowPos(intptr_t hwnd, intptr_t after, int x, int y, int cx, int cy, uint32_t flags)"),
    // lParam が指す WINDOWPOS の flags を読み書きする（アドレスから直接）
    readAt: kernel32.func("void __stdcall RtlMoveMemory(void *dst, uintptr_t src, size_t n)"),
    writeAt: kernel32.func("void __stdcall RtlMoveMemory(uintptr_t dst, const void *src, size_t n)"),
  };
  return w32;
}

const ptrOf = (buf) => (buf.length >= 8 ? buf.readBigUInt64LE(0) : BigInt(buf.readUInt32LE(0)));
const hwndOf = (win) => ptrOf(win.getNativeWindowHandle());

// デスクトップのアイコンを描いているウィンドウ（Progman の中、無ければ WorkerW の中）
function desktopView(k) {
  const progman = k.FindWindowExW(0, 0, "Progman", null);
  let view = progman ? k.FindWindowExW(progman, 0, "SHELLDLL_DefView", null) : 0;
  let worker = 0;
  while (!view) {
    worker = k.FindWindowExW(0, worker, "WorkerW", null);
    if (!worker) break;
    view = k.FindWindowExW(worker, 0, "SHELLDLL_DefView", null);
  }
  return view || 0;
}

function pinDesktop(win) {
  const k = win32();
  const view = desktopView(k);
  if (!view) throw new Error("デスクトップが見つかりません");
  const hwnd = hwndOf(win);
  k.SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, view);
  k.SetWindowPos(hwnd, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
  const flag = Buffer.alloc(4);
  win.hookWindowMessage(WM_WINDOWPOSCHANGING, (_w, lParam) => {
    try {
      const at = ptrOf(lParam) + BigInt(k.flagsOffset);
      k.readAt(flag, at, 4);
      flag.writeUInt32LE((flag.readUInt32LE(0) | SWP_NOZORDER) >>> 0, 0);
      k.writeAt(at, flag, 4);
    } catch (e) { /* 書けなくても動作は続ける */ }
  });
}

function unpinDesktop(win) {
  if (win.isDestroyed()) return;
  try { win.unhookWindowMessage(WM_WINDOWPOSCHANGING); } catch (e) { /* 付けていない */ }
  try { win32().SetWindowLongPtrW(hwndOf(win), GWLP_HWNDPARENT, 0); } catch (e) { /* 付けていない */ }
}

// 固定の仕方を当てる。当てられた方を返す（デスクトップ固定に失敗したら "none" と理由）
function applyPin(win, pin, state) {
  if (state.desktop) { unpinDesktop(win); state.desktop = false; }
  win.setAlwaysOnTop(false);
  if (pin === "top") {
    win.setAlwaysOnTop(true, "floating");
    return { pin: "top" };
  }
  if (pin === "desktop") {
    if (process.platform !== "win32") return { pin: "none", error: "デスクトップ固定は Windows だけで使えます" };
    try {
      pinDesktop(win);
      state.desktop = true;
      return { pin: "desktop" };
    } catch (e) {
      return { pin: "none", error: "デスクトップに固定できませんでした（" + (e && e.message ? e.message : e) + "）" };
    }
  }
  return { pin: "none" };
}

// Windows: 帯（つかんで動かす所）のダブルクリック。ページにはクリックが届かないので、ウィンドウへの知らせで受ける
function onCaptionDoubleClick(win, fn) {
  if (process.platform !== "win32") return;
  win.hookWindowMessage(WM_NCLBUTTONDBLCLK, () => fn());
}

module.exports = {
  PINS, WIDGET_MIN_W, WIDGET_MIN_H,
  sanitizeConf, fitBounds, defaultWidgetBounds, loadConf, saveConf,
  applyPin, onCaptionDoubleClick,
  canDesktop: process.platform === "win32",
};
