// 実ブラウザの試験をすべて流す: npm run test:e2e（先に dist と一番上の IdeaBoard.html を作っておく）
//   特定のものだけ: npm run test:e2e -- t-sync skew
//   組み合わせの試験の回数: SEEDS="1 2 3 4 5 6" npm run test:e2e -- t-random
//   ブラウザの場所を指定: CHROMIUM_PATH=... （無ければ npx playwright install chromium で入れたもの）
import { spawn } from "child_process";
import path from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { serve } from "./serve.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(here, "../../dist");
const html = path.resolve(here, "../../../IdeaBoard.html");
const web = await serve(dist);
const BASE = `http://127.0.0.1:${web.port}/index.html`;
const FILE = pathToFileURL(html).href;
const seeds = (process.env.SEEDS || "1 2 3").split(/\s+/).filter(Boolean);

// [名前, ファイル, 追加の環境変数]
const all = [
  ["smoke", "smoke.mjs", { BASE }],                                  // クラウド無し・番号詰め
  ["single-file", "single-file.mjs", { F: html }],                   // HTML 1枚を file:// で
  ["skew", "skew.mjs", { BASE }],                                    // 時計のずれ
  ["t-sync", "t-sync.mjs", { BASE }],                                // 2台同期8場面（http）
  ["t-sync-file", "t-sync.mjs", { BASE: FILE }],                     // 2台同期8場面（HTML 1枚・file://）
  ["t-quota", "t-quota.mjs", { BASE }],                              // 容量一杯
  ["t-list", "t-list.mjs", { BASE }],                                // 100件超・一覧の失敗
  ["t-blank", "t-blank.mjs", { BASE }],                              // 白紙判定
  ["persist", "persist.mjs", { HTML: html, DIST: dist }],            // 設定の保持
  ["sw-scope", "sw-scope.mjs", { NEW: dist }],                       // PC版とスマホ版を同じ場所に置く（Pages）
  ["mobile-edit", "mobile-edit.mjs", { BASE }],                      // スマホで直す → パソコンの付箋も書き換わる
  ["tags-keep", "tags-keep.mjs", { BASE }],                          // 足したタグが消えない・送っても選択が残る
  ["mobile-update", "mobile-update.mjs", { DIST: dist }],             // 新しい版の知らせと切り替え（スマホ版）
  ["infinite", "infinite.mjs", { BASE }],                            // 端のないボード
  ["empty-hint", "empty-hint.mjs", { BASE }],                        // 初期画面のメッセージ（物が一つでもあれば出さない）
  ["t-newproj", "t-newproj.mjs", { BASE }],                          // 同期中に新規プロジェクトを作っても消えない
  ["bulk-color", "bulk-color.mjs", { BASE }],                        // 複数の付箋の色をまとめて変える
  ["transfer", "transfer.mjs", { BASE }],                            // 付箋を別のボード・プロジェクトへ移す
  ["t-unopened", "t-unopened.mjs", { BASE }],                        // 開いていないプロジェクトもサーバーへ上がる
  ["transfer-cloud", "transfer-cloud.mjs", { BASE }],                // 移したあと、クラウドの両方のプロジェクトが新しい中身になる
  ["undo", "undo.mjs", { BASE }],                                    // 元に戻す・やり直す
  ["undo-sync", "undo-sync.mjs", { BASE }],                          // 他の端末の版を読み込んだら履歴を消す
  ["undo-field", "undo-field.mjs", { BASE }],                        // 入力欄の中の Ctrl+Z は文章だけ、外は移動など（文章は戻さない）
  ["edge-outside", "edge-outside.mjs", { BASE }],                    // 線の端は付箋の枠の外。重なっていれば描かない
  ["bulk-title", "bulk-title.mjs", { BASE }],                        // 選んだ付箋のタイトルをまとめて変える・番号（6.23.0）
  ["bulk-size", "bulk-size.mjs", { BASE }],                          // 選んだ付箋の大きさをそろえる・縮める・角で追従（6.23.0）
  ["paste-number", "paste-number.mjs", { BASE }],                    // 貼る前の画面で通し番号を選ぶ（6.25.0）
  ["marquee-noselect", "marquee-noselect.mjs", { BASE }],            // 範囲選択・領域作成のドラッグ中は文字を選ばない（6.26.0）
  ["line-number", "line-number.mjs", { BASE }],                      // 「＋→」で線でつなぐ付箋に通し番号（6.27.0）
  ["side-note", "side-note.mjs", { BASE }],                          // 付箋の右に同じ色・タグの付箋を作る
  ["autofocus", "autofocus.mjs", { BASE }],                          // 付箋・文字を作ったらそのまま書ける
  ["bulk-ops", "bulk-ops.mjs", { BASE }],                            // 選んだ付箋のタグ一括・格子に整列・領域で囲む
  ["shift-select", "shift-select.mjs", { BASE }],                    // Shift+クリックで選択に足す・外す、Shift+ドラッグで真縦・真横
  ["tool-menu", "tool-menu.mjs", { BASE }],                          // 入りきらない付箋のボタンを「⋯」にしまう
  ["ctrl-text", "ctrl-text.mjs", { BASE }],                          // Ctrl(⌘)+ダブルクリックで、その場に文字を作る
  ["blank-text", "blank-text.mjs", { BASE }],                        // 空のまま離れた文字は消える
  ["shift-resize", "shift-resize.mjs", { BASE }],                    // Shift+角で幅か高さの片方だけ変える
  ["text-size", "text-size.mjs", { BASE }],                          // 直書きの文字は中身が全部入る大きさ・角で幅を決める
  ["multi-grab", "multi-grab.mjs", { BASE }],                        // 2つ以上選んでいるときは、選んだ付箋のどこをつかんでも動かせる
  ["shift-repeat", "shift-repeat.mjs", { BASE }],                    // Shift を押し続けた（キーの自動の繰り返し）まま動かしても落ちない
  ["edge-toggle", "edge-toggle.mjs", { BASE }],                      // つないである付箋どうしでもう一度つなぐと線を外す
  ["html-export", "html-export.mjs", { BASE }],                      // ボードを HTML 1ファイルに書き出す（6.28.0）
  ["widget", "widget.mjs", { BASE }],                                // ウィジェット表示（6.29.0。偽のデスクトップ版の橋渡しで）
  ["electron-widget", "electron-widget.mjs", {}],                     // ウィジェット表示を本物の Electron で（画面が無い Linux では飛ばす。xvfb-run で流せる）
  ["mobile-peek", "mobile-peek.mjs", { BASE }],                      // スマホ版: 今ある付箋（このスマホ・パソコンのボード）を見ながら書く
  ["mobile-pc-edit", "mobile-pc-edit.mjs", { BASE }],                // スマホ版: パソコンのボードの付箋を直す（6.21.0）
  ["mobile-thread", "mobile-thread.mjs", { BASE }],                  // スマホ版: つなげた付箋を続けて書く → パソコンで線でつながる
  ...seeds.map((s) => [`t-random#${s}`, "t-random.mjs", { BASE, SEED: s }]),   // 組み合わせの試験
];
const want = process.argv.slice(2);
const run = want.length ? all.filter(([name]) => want.some((w) => name === w || name.startsWith(w + "#") || name.startsWith(w + "-"))) : all;

// spawnSync だと待っている間この中のサーバーが応答できず、ページが開けない。非同期で待つ
function runOne(file, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["--no-warnings", file], { env });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    const timer = setTimeout(() => child.kill(), 15 * 60 * 1000);
    child.on("close", (status) => { clearTimeout(timer); resolve({ status, out }); });
  });
}

let failed = 0;
for (const [name, file, env] of run) {
  const t0 = Date.now();
  const r = await runOne(path.join(here, file), { ...process.env, ...env });
  const out = r.out;
  const ok = r.status === 0;
  if (!ok) failed++;
  const summary = (out.match(/^(?:.*: (?:すべて期待どおりです|\d+ 件 期待と違います)|seed=.*)$/m) || [""])[0];
  console.log(`${ok ? "通過" : "失敗"}  ${name.padEnd(14)} ${Math.round((Date.now() - t0) / 1000)}秒  ${summary}`);
  if (!ok || process.env.VERBOSE) console.log(out.replace(/^/gm, "    "));
}
await web.close();
console.log(failed ? `\n実ブラウザの試験: ${failed} 件 失敗` : `\n実ブラウザの試験: ${run.length} 件すべて通過`);
process.exit(failed ? 1 : 0);
