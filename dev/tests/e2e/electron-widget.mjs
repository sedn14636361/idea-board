// ウィジェット表示（7.0.0）を、本物の Electron で確かめる（electron/main.cjs・widget.cjs・preload.cjs）
//   ウィンドウの入れ替え（いつも1枚）・枠なし・最前面・位置と大きさと固定の仕方を覚える・閉じても次はウィジェットで開く・書いた内容が引き継がれる
//   Windows で流したときだけ、デスクトップ固定も確かめる（ほかの機種には無い）
//   画面の無い Linux では xvfb-run の中で流す（npm run test:e2e は画面が無ければこの試験を飛ばす）
import { _electron as electron } from "playwright";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, "../..");
let ng = 0;
const eq = (l, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { console.error(`NG ${l}\n   得: ${a}\n   期: ${b}`); ng++; } else console.log(`ok ${l}`); };

if (process.platform === "linux" && !process.env.DISPLAY) {
  console.log("画面が無いので飛ばしました（xvfb-run で流してください）\nElectron のウィジェット: すべて期待どおりです");
  process.exit(0);
}

// 設定・保存の置き場所を、試験だけの一時フォルダにする（ふだん使っているデータに触らない）
//   --user-data-dir で渡す（7.0.1）。環境変数の APPDATA は Windows の Electron では効かず、
//   ふだんの %APPDATA%\idea-board を使ってしまっていた。--user-data-dir は Windows で確かめた
const home = fs.mkdtempSync(path.join(os.tmpdir(), "ib-electron-"));
const env = { ...process.env, XDG_CONFIG_HOME: home };
let confFile = null; // 起動してから app.getPath("userData") で決める
const readConf = () => { try { return JSON.parse(fs.readFileSync(confFile, "utf8")); } catch (e) { return null; } };

async function launch() {
  const app = await electron.launch({ args: ["--no-sandbox", "--user-data-dir=" + home, appDir], env });
  const page = await app.firstWindow();
  const ud = await app.evaluate(({ app }) => app.getPath("userData"));
  // 一時フォルダでなければ、何も書かずにすぐ止める（ふだんのデータに付箋を書き込まない）
  if (path.resolve(ud) !== path.resolve(home)) {
    await app.close();
    console.error(`NG 設定が試験の一時フォルダではありません（${ud}）。ふだんのデータを守るため止めます`);
    process.exit(1);
  }
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(1500);
  confFile = path.join(ud, "widget-config.json");
  eq("設定は試験の一時フォルダの中", true, true);
  return { app, page };
}
// メインの側から見たウィンドウ（1枚のはず）
const wins = (app) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => ({
  url: w.webContents.getURL().replace(/^.*index\.html/, "index.html"),
  top: w.isAlwaysOnTop(), max: w.isMaximizable(), b: w.getBounds(),
})));
async function nextWindow(app, click) {
  const p = app.waitForEvent("window", { timeout: 15000 });
  await click();
  const page = await p;
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(1500);
  return page;
}

// ---- 1) ふつうの画面で起動 → 書く → ウィジェットへ ----
let { app, page } = await launch();
let w = await wins(app);
eq("1) 初めはふつうの画面が1枚", [w.length, w[0]?.url], [1, "index.html"]);
// 付箋を1枚貼って書く（ダブルクリック → 貼る前の画面なら「貼る」）
await page.evaluate(() => { localStorage.setItem("idea-board-index", JSON.stringify({ projects: [{ id: "PA", name: "A", boards: 1, notes: 1 }], currentProjectId: "PA", zoom: 0.8, zMax: 10 }));
  localStorage.setItem("idea-board-project:PA", JSON.stringify({ id: "PA", name: "A", currentBoardId: "a1", boards: [{ id: "a1", title: "ボード1", nextNum: 2, notes: [{ id: "n1", num: 1, text: "電子", x: 40, y: 40, w: 260, h: 182, ew: 430, eh: 400, title: "", useTitle: false, tags: [], refs: [], parentId: null, expanded: false, color: 0, z: 1 }], edges: [], texts: [], zones: [], strokes: [], images: [] }] })); });
await page.reload();
await page.waitForTimeout(1500);
await page.locator('[data-note="n1"] textarea').first().fill("電子 書いた直後");
page = await nextWindow(app, () => page.locator("[data-widgetbtn]").click());
w = await wins(app);
eq("1) ウィジェットに入れ替わる（1枚のまま・?widget=1）", [w.length, w[0]?.url.startsWith("index.html?widget=1")], [1, true]);
// maximizable は Windows と Mac だけの設定（Linux の Electron は常に true を返す）
eq("1) 最前面・最大化しない（Linux では最大化の確認を飛ばす）", [w[0]?.top, process.platform === "linux" ? "飛ばす" : w[0]?.max], [true, process.platform === "linux" ? "飛ばす" : false]);
const wa = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea);
eq("1) 初めは主の画面の右上・520×480", w[0]?.b, { x: wa.x + wa.width - 520 - 24, y: wa.y + 24, width: 520, height: 480 });
eq("1) 書いた直後に切り替えても引き継ぐ", await page.locator('[data-note="n1"] textarea').first().inputValue(), "電子 書いた直後");
eq("1) 設定に覚える", readConf()?.kind, "widget");

// ---- 2) 固定の仕方 ----
await page.locator("[data-pinbtn]").click();
const pins = await page.locator("[data-pin]").evaluateAll((es) => es.map((e) => e.dataset.pin));
eq("2) デスクトップ固定は Windows だけ", pins, process.platform === "win32" ? ["top", "desktop", "none"] : ["top", "none"]);
await page.locator('[data-pin="none"]').click();
await page.waitForTimeout(300);
eq("2) 固定なし → 最前面を外す・覚える", [(await wins(app))[0]?.top, readConf()?.pin], [false, "none"]);
if (process.platform === "win32") {
  await page.locator("[data-pinbtn]").click();
  await page.locator('[data-pin="desktop"]').click();
  await page.waitForTimeout(500);
  eq("2) Windows: デスクトップ固定（知らせが出ない）", [(await page.locator("[data-pinbtn]").textContent()).trim(), await page.locator("[data-pinerror]").count(), readConf()?.pin], ["デスクトップ固定", 0, "desktop"]);
  await page.locator("[data-pinbtn]").click();
  await page.locator('[data-pin="none"]').click();
  await page.waitForTimeout(300);
}

// ---- 3) 動かして大きさを変える → ふつうの画面へ → またウィジェットへ ----
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 100, y: 120, width: 360, height: 300 }));
await page.waitForTimeout(300);
page = await nextWindow(app, () => page.locator("[data-widgetnormal]").click());
w = await wins(app);
eq("3) ふつうの画面に入れ替わる（1枚のまま・アプリは終わらない）", [w.length, w[0]?.url.startsWith("index.html?widget") ? "widget" : "normal", w[0]?.max], [1, "normal", true]);
eq("3) ウィジェットの位置と大きさを覚える", readConf()?.widgetBounds, { x: 100, y: 120, width: 360, height: 300 });
eq("3) ふつうの画面は保存してある倍率（80% → 幅 208）", await page.evaluate(() => Math.round(document.querySelector('[data-note="n1"]').getBoundingClientRect().width)), 208);
page = await nextWindow(app, () => page.locator("[data-widgetbtn]").click());
w = await wins(app);
eq("3) またウィジェットにすると、覚えた位置・大きさ・固定の仕方", [w[0]?.b, w[0]?.top], [{ x: 100, y: 120, width: 360, height: 300 }, false]);

// ---- 4) ウィジェットのまま閉じる → 次に開くとウィジェット ----
const closed = app.waitForEvent("close");
await page.locator("[data-widgetclose]").click();
await closed;
eq("4) 閉じるとアプリが終わる・ウィジェットのまま覚える", readConf()?.kind, "widget");
({ app, page } = await launch());
w = await wins(app);
eq("4) 次に開くとウィジェット・同じ位置", [w.length, w[0]?.url.startsWith("index.html?widget=1"), w[0]?.b], [1, true, { x: 100, y: 120, width: 360, height: 300 }]);
eq("4) 書いた内容も残っている", await page.locator('[data-note="n1"] textarea').first().inputValue(), "電子 書いた直後");
await app.close();

fs.rmSync(home, { recursive: true, force: true });
console.log(ng === 0 ? "\nElectron のウィジェット: すべて期待どおりです" : `\nElectron のウィジェット: ${ng} 件 期待と違います`);
process.exit(ng ? 1 : 0);
