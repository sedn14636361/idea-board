// ウィジェット表示の設定（electron/widget.cjs。6.29.0）
// 位置の直し方・壊れた設定・固定の仕方（Windows 以外で）
import { createRequire } from "module";
import fs from "fs";
import os from "os";
import path from "path";
const require = createRequire(import.meta.url);
const W = require("../../electron/widget.cjs");
let ng = 0;
const eq = (l, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { console.error(`NG ${l}\n   得: ${a}\n   期: ${b}`); ng++; } else console.log(`ok ${l}`); };

// ---- 設定を読む ----
const DEF = { kind: "normal", pin: "top", widgetBounds: null, normalBounds: null, normalMaximized: false };
eq("何も無ければ初めの値", W.sanitizeConf(null), DEF);
eq("壊れた値は使わない", W.sanitizeConf({ kind: "big", pin: "floor", widgetBounds: { x: "1", y: 2, width: 3, height: 4 }, normalMaximized: "yes" }), DEF);
eq("大きさが 0 以下は使わない", W.sanitizeConf({ widgetBounds: { x: 0, y: 0, width: 0, height: 100 } }).widgetBounds, null);
eq("使える値はそのまま（小数は丸める）",
  W.sanitizeConf({ kind: "widget", pin: "desktop", widgetBounds: { x: 10.4, y: -20, width: 520, height: 480.6 }, normalBounds: { x: 0, y: 0, width: 1280, height: 820 }, normalMaximized: true }),
  { kind: "widget", pin: "desktop", widgetBounds: { x: 10, y: -20, width: 520, height: 481 }, normalBounds: { x: 0, y: 0, width: 1280, height: 820 }, normalMaximized: true });

// ---- 位置を画面に合わせる ----
// 試験データ: 主の画面 1920×1040（タスクバーの分を除いた広さ）、右にもう1枚 1280×1000
const A1 = { x: 0, y: 0, width: 1920, height: 1040 };
const A2 = { x: 1920, y: 0, width: 1280, height: 1000 };
const fit = (b, areas = [A1, A2]) => W.fitBounds(b, areas, W.defaultWidgetBounds);
const RIGHT_TOP = { x: 1920 - 520 - 24, y: 24, width: 520, height: 480 };
eq("初めて（覚えていない）→ 主の画面の右上", fit(null), RIGHT_TOP);
eq("画面の中ならそのまま", fit({ x: 100, y: 100, width: 520, height: 480 }), { x: 100, y: 100, width: 520, height: 480 });
eq("2枚目の画面の上でもそのまま", fit({ x: 2000, y: 50, width: 600, height: 400 }), { x: 2000, y: 50, width: 600, height: 400 });
eq("2枚目の画面を外した → 主の画面の右上", fit({ x: 2000, y: 50, width: 600, height: 400 }, [A1]), RIGHT_TOP);
eq("どの画面の外（x=5000）→ 主の画面の右上", fit({ x: 5000, y: 100, width: 520, height: 480 }), RIGHT_TOP);
eq("左へはみ出して 40px しか見えない → 置き直す", fit({ x: -480, y: 100, width: 520, height: 480 }), RIGHT_TOP);
eq("左へはみ出しても 120px 見えていればそのまま", fit({ x: -400, y: 100, width: 520, height: 480 }), { x: -400, y: 100, width: 520, height: 480 });
eq("上の帯が画面の上に隠れた（y=-30）→ 置き直す（つかめないため）", fit({ x: 100, y: -30, width: 520, height: 480 }), RIGHT_TOP);
eq("画面より大きい → 画面の大きさまで縮める", fit({ x: 0, y: 0, width: 3000, height: 2000 }), { x: 0, y: 0, width: 1920, height: 1040 });
eq("いちばん小さい大きさ（240×160）より小さくしない", fit({ x: 10, y: 10, width: 100, height: 50 }), { x: 10, y: 10, width: 240, height: 160 });
eq("画面の情報が無い → 1280×800 と見なす", fit({ x: 5000, y: 0, width: 520, height: 480 }, []), { x: 1280 - 520 - 24, y: 24, width: 520, height: 480 });
eq("小さい画面（400×300）でも画面の中に置く", W.defaultWidgetBounds({ x: 0, y: 0, width: 400, height: 300 }), { x: 0, y: 0, width: 400, height: 300 });

// ---- ファイル ----
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ib-widget-"));
const f = path.join(dir, "widget-config.json");
eq("ファイルが無い → 初めの値", W.loadConf(f), DEF);
fs.writeFileSync(f, "{こわれた");
eq("壊れたファイル → 初めの値", W.loadConf(f), DEF);
const conf = { kind: "widget", pin: "none", widgetBounds: { x: 1, y: 2, width: 300, height: 260 }, normalBounds: null, normalMaximized: false };
eq("保存できる", W.saveConf(f, conf), true);
eq("保存したものを読める", W.loadConf(f), conf);
eq("保存できない場所では false（止まらない）", W.saveConf(path.join(dir, "無い", "x.json"), conf), false);

// ---- 固定の仕方（Windows 以外）----
const fakeWin = () => {
  const calls = [];
  return { calls, setAlwaysOnTop: (...a) => calls.push(["top", ...a]), isDestroyed: () => false, hookWindowMessage: () => calls.push(["hook"]) };
};
if (process.platform !== "win32") {
  let w = fakeWin();
  eq("最前面", W.applyPin(w, "top", { desktop: false }), { pin: "top" });
  eq("最前面: いったん外してから付ける", w.calls, [["top", false], ["top", true, "floating"]]);
  w = fakeWin();
  const r = W.applyPin(w, "desktop", { desktop: false });
  eq("デスクトップ固定は Windows 以外では固定なしに戻し、理由を返す", [r.pin, typeof r.error === "string" && r.error.length > 0], ["none", true]);
  eq("デスクトップ固定（Windows 以外）: 最前面も外す・Windows の命令は呼ばない", w.calls, [["top", false]]);
  w = fakeWin();
  eq("固定なし", W.applyPin(w, "none", { desktop: false }), { pin: "none" });
  eq("固定なし: 最前面を外す", w.calls, [["top", false]]);
  eq("デスクトップ固定のボタンは Windows だけ", W.canDesktop, false);
}

console.log(ng === 0 ? "\nウィジェットの設定: すべて期待どおりです" : `\nウィジェットの設定: ${ng} 件 期待と違います`);
process.exit(ng ? 1 : 0);
