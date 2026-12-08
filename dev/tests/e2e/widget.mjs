// ウィジェット表示（7.0.0）: 偽のデスクトップ版の橋渡し（ideaboardBridge）を入れて、ページの側を確かめる
// （ウィンドウの入れ替え・最前面・デスクトップ固定そのものは Electron / Windows の上でしか確かめられない）
//
// 試験データ: プロジェクト2件（A を開いている。2件あるとふだんは起動時の選択画面が出る）・保存してある倍率 80%（65% 未満だと見出しだけの表示になり入力欄が無いので 80%）
//   付箋 n1 (40,40) / n2 (400,300) / n3 (1600,1200)、どれも 260×182。ウィンドウは 400×300（帯を除いたボードは約 400×262）
//   100% なら n1 は見えて n3 は見えない。80% のままなら n1 の幅は 208px になるので見分けられる
import { chromium } from "playwright";
const BASE = process.env.BASE;
let ng = 0;
const eq = (l, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { console.error(`NG ${l}\n   得: ${a}\n   期: ${b}`); ng++; } else console.log(`ok ${l}`); };
const near = (l, got, want, tol = 2) => { if (typeof got !== "number" || Math.abs(got - want) > tol) { console.error(`NG ${l}\n   得: ${got}\n   期: ${want} ±${tol}`); ng++; } else console.log(`ok ${l}`); };

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const note = (id, num, x, y, text) => ({ id, num, text, x, y, w: 260, h: 182, ew: 430, eh: 400, title: "", useTitle: false, tags: [], refs: [], parentId: null, expanded: false, color: 0, z: num });
const board = (id, notes) => ({ id, title: "ボード1", nextNum: notes.length + 1, notes, edges: [], texts: [], zones: [], strokes: [], images: [] });
const A = { id: "PA", name: "A", currentBoardId: "a1", boards: [board("a1", [note("n1", 1, 40, 40, "一"), note("n2", 2, 400, 300, "二"), note("n3", 3, 1600, 1200, "三")])] };
const B = { id: "PB", name: "B", currentBoardId: "b1", boards: [board("b1", [note("m1", 1, 40, 40, "べつ")])] };
const meta = (p) => ({ id: p.id, name: p.name, boards: p.boards.length, notes: p.boards.reduce((a, b) => a + b.notes.length, 0) });

// bridge: null = ブラウザ（橋渡しなし）、{ canDesktop } = デスクトップ版
async function open({ query = "", bridge = { canDesktop: true }, projects = [A, B], width = 400, height = 300 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  if (bridge) {
    await ctx.addInitScript((opt) => {
      window.__calls = [];
      window.__pinFail = false;
      let req = null;
      window.__fireRequest = (k) => req && req(k);
      window.ideaboardBridge = {
        platform: "win32",
        openExternal: async () => {},
        widgetState: async () => ({ kind: new URLSearchParams(location.search).get("widget") === "1" ? "widget" : "normal", pin: "top", canDesktop: opt.canDesktop, error: null }),
        widgetSwitch: async (kind, view) => {
          // 呼ばれた時点で保存先に何があるか（切り替える前に保存を済ませているか）
          const cur = JSON.parse(localStorage.getItem("idea-board-index") || "{}").currentProjectId;
          const saved = localStorage.getItem("idea-board-project:" + cur) || "";
          window.__calls.push(["switch", kind, view, saved]);
          return true;
        },
        widgetPin: async (pin) => {
          window.__calls.push(["pin", pin]);
          if (window.__pinFail && pin === "desktop") return { pin: "none", error: "デスクトップに固定できませんでした（試験）" };
          return { pin, error: null };
        },
        widgetClose: async () => { window.__calls.push(["close"]); },
        onWidgetRequest: (fn) => { req = fn; return () => { req = null; }; },
      };
    }, bridge);
  }
  const pg = await ctx.newPage();
  pg.on("pageerror", (e) => console.log("  pageerror:", e.message));
  await pg.goto(BASE);
  await pg.evaluate(({ projects }) => {
    localStorage.clear();
    localStorage.setItem("idea-board-index", JSON.stringify({ projects: projects.map((p) => ({ id: p.id, name: p.name, boards: p.boards.length, notes: p.boards[0].notes.length })), currentProjectId: projects[0].id, zoom: 0.8, gridMode: false, simpleStyle: false, zMax: 10 }));
    for (const p of projects) localStorage.setItem("idea-board-project:" + p.id, JSON.stringify(p));
  }, { projects });
  await pg.goto(BASE + query);
  await pg.waitForTimeout(1500);
  return { ctx, pg };
}
const rect = (pg, sel) => pg.evaluate((sel) => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; }, sel);
const visible = (pg, sel) => pg.evaluate((sel) => {
  const e = document.querySelector(sel); if (!e) return false;
  const r = e.getBoundingClientRect();
  return r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
}, sel);
const calls = (pg) => pg.evaluate(() => window.__calls.map((c) => c.slice(0, 3)));
const savedIndex = (pg) => pg.evaluate(() => JSON.parse(localStorage.getItem("idea-board-index")));
const START = "開くプロジェクトを選んでください";

// ---- 1) ウィジェットで開く ----
{
  const { ctx, pg } = await open({ query: "?widget=1" });
  eq("1) 帯がある", await pg.locator("[data-widgetbar]").count(), 1);
  eq("1) ツールバーとボードのタブは出さない", [await pg.locator("[data-widgetbtn]").count(), await pg.getByText("デバイス接続").count(), await pg.locator(".board-tabs").count()], [0, 0, 0]);
  eq("1) 起動時の選択画面は出さない（プロジェクトが2件でも）", await pg.getByText(START).count(), 0);
  eq("1) 帯にプロジェクト名とボード名", await pg.locator("[data-widgetname]").textContent(), "A › ボード1");
  const r1 = await rect(pg, '[data-note="n1"]');
  near("1) 100% で見せる（n1 の幅 260。保存は 80%）", r1?.w, 260);
  eq("1) 左上の n1 は見え、遠くの n3 は見えない", [await visible(pg, '[data-note="n1"]'), await visible(pg, '[data-note="n3"]')], [true, false]);
  const r2 = await rect(pg, '[data-note="n2"]');
  near("1) n1 と n2 の間も原寸（360px）", r2 && r1 ? r2.x - r1.x : null, 360);
  eq("1) 帯は高さ 38px・ボードは帯の下から", [(await rect(pg, "[data-widgetbar]"))?.h, (r1?.y || 0) > 38], [38, true]);
  // 7.0.1: ウィンドウをつかめるのは帯の印（⠿）だけ（ユーザー指定）。帯のほかの所・ボタンはつかまない
  eq("1) つかめるのは帯の印だけ・帯のほかの所とボタンはつかまない", await pg.evaluate(() => [
    getComputedStyle(document.querySelector("[data-widgetgrip]")).getPropertyValue("-webkit-app-region"),
    getComputedStyle(document.querySelector("[data-widgetbar]")).getPropertyValue("-webkit-app-region"),
    getComputedStyle(document.querySelector("[data-widgetname]")).getPropertyValue("-webkit-app-region"),
    getComputedStyle(document.querySelector("[data-widgetnormal]")).getPropertyValue("-webkit-app-region"),
  ]), ["drag", "none", "none", "no-drag"]);
  const grip = await rect(pg, "[data-widgetgrip]");
  eq("1) 印のつかめる所は、左端から幅 24px・帯の高さいっぱい", grip ? [grip.x, grip.y, grip.w, grip.h] : null, [0, 0, 24, 38]);
  eq("1) 見た目は前と同じ（印は左から 10px、名前は 28px）", [(await rect(pg, "[data-widgetgrip] svg"))?.x, (await rect(pg, "[data-widgetname]"))?.x], [10, 28]);
  // 7.0.1: 盤面の入力欄・ボタンには no-drag を付けない。付けると、帯の下へスクロールして隠れた付箋が
  // 見えないまま帯に「つかめない穴」をあけ、ウィンドウを動かせなくなる（Electron は切り取りを無視して数える）
  const region = (sel) => pg.evaluate((sel) => [...document.querySelectorAll(sel)].map((e) => getComputedStyle(e).getPropertyValue("-webkit-app-region")), sel);
  eq("1) 盤面の入力欄・ボタンは no-drag にしない（帯に穴をあけない）",
    [...new Set([...(await region('[data-note] textarea')), ...(await region('[data-note] input')), ...(await region('[data-note] button'))])].filter((v) => v === "no-drag"), []);
  eq("1) 帯のボタンはどれも no-drag のまま", [...new Set(await region("[data-widgetbar] button"))], ["no-drag"]);

  // 書いたら保存されるが、倍率は 60% のまま
  await pg.locator('[data-note="n1"] textarea').first().fill("一 書き足した");
  await pg.waitForTimeout(1500);
  const idx = await savedIndex(pg);
  const saved = await pg.evaluate(() => JSON.parse(localStorage.getItem("idea-board-project:PA")).boards[0].notes.find((n) => n.id === "n1").text);
  eq("1) 書いたことは保存される", saved, "一 書き足した");
  eq("1) 保存してある倍率は 80% のまま（ウィジェットの 100% を書かない）", idx.zoom, 0.8);

  // 固定の仕方
  eq("1) 固定の仕方のボタン（いまは最前面）", (await pg.locator("[data-pinbtn]").textContent()).trim(), "最前面");
  await pg.locator("[data-pinbtn]").click();
  eq("1) 3つから選べる（Windows）", await pg.locator("[data-pin]").evaluateAll((es) => es.map((e) => [e.dataset.pin, e.getAttribute("aria-pressed")])),
    [["top", "true"], ["desktop", "false"], ["none", "false"]]);
  await pg.locator('[data-pin="desktop"]').click();
  await pg.waitForTimeout(200);
  eq("1) デスクトップ固定を頼む・メニューは閉じる", [await calls(pg), await pg.locator("[data-pinlist]").count()], [[["pin", "desktop"]], 0]);
  eq("1) ボタンの名前が変わる", (await pg.locator("[data-pinbtn]").textContent()).trim(), "デスクトップ固定");
  await pg.locator("[data-pinbtn]").click();
  await pg.locator('[data-note="n2"]').click({ position: { x: 100, y: 120 } });
  eq("1) メニューの外を押すと閉じる", await pg.locator("[data-pinlist]").count(), 0);
  // 固定できなかったとき
  await pg.evaluate(() => { window.__pinFail = true; window.__calls = []; });
  await pg.locator("[data-pinbtn]").click();
  await pg.locator('[data-pin="desktop"]').click();
  await pg.waitForTimeout(200);
  eq("1) 固定できなければ「固定なし」に戻り、知らせを出す", [(await pg.locator("[data-pinbtn]").textContent()).trim(), await pg.locator("[data-pinerror]").count()], ["固定なし", 1]);
  await pg.locator("[data-pinerror] button").click();
  eq("1) 知らせは閉じられる", await pg.locator("[data-pinerror]").count(), 0);

  // ふつうの画面へ: 書いた直後（自動保存の 0.8 秒より前）に押しても、保存してから切り替えを頼む
  await pg.evaluate(() => { window.__calls = []; });
  await pg.locator('[data-note="n1"] textarea').first().fill("一 切り替える直前");
  await pg.locator("[data-widgetnormal]").click();
  await pg.waitForTimeout(400);
  const sw = await pg.evaluate(() => window.__calls.find((c) => c[0] === "switch"));
  eq("1) 「ふつうの画面」で切り替えを頼む", sw ? [sw[1], typeof sw[2]?.wx, typeof sw[2]?.wy] : null, ["normal", "number", "number"]);
  eq("1) 頼んだ時点で、直前に書いたことが保存されている", sw ? JSON.parse(sw[3]).boards[0].notes.find((n) => n.id === "n1").text : null, "一 切り替える直前");
  await ctx.close();
}

// ---- 2) 見ていた場所を受け取る・渡す・帯のダブルクリック（Windows）・閉じる ----
{
  const { ctx, pg } = await open({ query: "?widget=1" });
  const base = await rect(pg, '[data-note="n1"]');
  await ctx.close();
  const o2 = await open({ query: "?widget=1&vx=300&vy=200" });
  const r = await rect(o2.pg, '[data-note="n2"]');
  near("2) ?vx=300&vy=200 → (300,200) が左上（n2 は左上から (100,100)）・x", r && base ? r.x - (base.x - 40) : null, 100);
  near("2) 同・y", r && base ? r.y - (base.y - 40) : null, 100);
  await o2.pg.evaluate(() => window.__fireRequest("normal"));
  await o2.pg.waitForTimeout(400);
  const sw = await o2.pg.evaluate(() => window.__calls.find((c) => c[0] === "switch"));
  eq("2) メインからの頼み（帯のダブルクリック）でも切り替える・見ていた場所を渡す", sw ? [sw[1], Math.round(sw[2].wx), Math.round(sw[2].wy)] : null, ["normal", 300, 200]);
  await o2.ctx.close();

  // 7.0.1: 帯が drag でなくなったので、印以外の帯のダブルクリックはページで受けてふつうの画面へ戻る
  const o4 = await open({ query: "?widget=1" });
  await o4.pg.locator("[data-pinbtn]").dblclick();
  await o4.pg.waitForTimeout(300);
  eq("2) 固定のボタンのダブルクリックでは戻らない", (await calls(o4.pg)).filter((c) => c[0] === "switch").length, 0);
  await o4.pg.keyboard.press("Escape");
  await o4.pg.locator("[data-widgetname]").dblclick();
  await o4.pg.waitForTimeout(400);
  eq("2) 帯の名前のダブルクリックで、ふつうの画面へ戻るよう頼む", (await calls(o4.pg)).filter((c) => c[0] === "switch").map((c) => c[1]), ["normal"]);
  await o4.ctx.close();

  const o3 = await open({ query: "?widget=1" });
  await o3.pg.locator('[data-note="n1"] textarea').first().fill("一 閉じる直前");
  await o3.pg.locator("[data-widgetclose]").click();
  await o3.pg.waitForTimeout(400);
  eq("2) 閉じる", (await calls(o3.pg)).map((c) => c[0]), ["close"]);
  eq("2) 閉じる前にも保存を済ませる", await o3.pg.evaluate(() => JSON.parse(localStorage.getItem("idea-board-project:PA")).boards[0].notes.find((n) => n.id === "n1").text), "一 閉じる直前");
  await o3.ctx.close();
}

// ---- 3) 狭いウィジェット・Mac（デスクトップ固定なし） ----
{
  const { ctx, pg } = await open({ query: "?widget=1", width: 300, height: 260 });
  eq("3) 幅 300: ボタンは絵だけ", [(await pg.locator("[data-pinbtn]").textContent()).trim(), (await pg.locator("[data-widgetnormal]").textContent()).trim()], ["", ""]);
  const bar = await rect(pg, "[data-widgetbar]");
  const close = await rect(pg, "[data-widgetclose]");
  eq("3) 幅 300: 閉じるボタンまで帯に収まる", close && bar ? close.x + close.w <= bar.x + bar.w : null, true);
  await ctx.close();
  const o = await open({ query: "?widget=1", bridge: { canDesktop: false } });
  await o.pg.locator("[data-pinbtn]").click();
  eq("3) Mac: デスクトップ固定は出さない", await o.pg.locator("[data-pin]").evaluateAll((es) => es.map((e) => e.dataset.pin)), ["top", "none"]);
  await o.ctx.close();
}

// ---- 4) ふつうの画面 ----
{
  const { ctx, pg } = await open({ projects: [A], width: 1280, height: 800 });
  eq("4) ツールバーに「ウィジェット」", await pg.locator("[data-widgetbtn]").count(), 1);
  eq("4) 帯は出さない", await pg.locator("[data-widgetbar]").count(), 0);
  near("4) 倍率は保存してある 80%（n1 の幅 208）", (await rect(pg, '[data-note="n1"]'))?.w, 208);
  await pg.locator('[data-note="n1"] textarea').first().fill("一 ふつうの画面で");
  await pg.locator("[data-widgetbtn]").click();
  await pg.waitForTimeout(400);
  const sw = await pg.evaluate(() => window.__calls.find((c) => c[0] === "switch"));
  eq("4) ウィジェットにするよう頼む", sw ? sw[1] : null, "widget");
  eq("4) 頼んだ時点で保存されている", sw ? JSON.parse(sw[3]).boards[0].notes.find((n) => n.id === "n1").text : null, "一 ふつうの画面で");
  eq("4) 倍率 80% も保存されたまま", (await savedIndex(pg)).zoom, 0.8);
  await ctx.close();
}

// ---- 5) ブラウザ（橋渡しなし）では出さない ----
{
  const { ctx, pg } = await open({ projects: [A], bridge: null, width: 1280, height: 800 });
  eq("5) ブラウザ: 「ウィジェット」は出さない", await pg.locator("[data-widgetbtn]").count(), 0);
  await ctx.close();
  const o = await open({ query: "?widget=1", projects: [A], bridge: null, width: 1280, height: 800 });
  eq("5) ブラウザで ?widget=1 を付けても、ふつうの画面のまま", [await o.pg.locator("[data-widgetbar]").count(), await o.pg.getByText("デバイス接続").count()], [0, 1]);
  near("5) 倍率もふだんどおり（80%）", (await rect(o.pg, '[data-note="n1"]'))?.w, 208);
  await o.ctx.close();
}

await browser.close();
console.log(ng === 0 ? "\nウィジェット表示: すべて期待どおりです" : `\nウィジェット表示: ${ng} 件 期待と違います`);
process.exit(ng ? 1 : 0);
