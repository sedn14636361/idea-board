const { app, BrowserWindow, Menu, ipcMain, shell } = require("electron");
const path = require("path");
const sync = require("./sync.cjs");
const widget = require("./widget.cjs");

const isMac = process.platform === "darwin";

// ---- ウィジェット表示（6.29.0） ----
// 開いているウィンドウは常に1枚。ふつうの画面とウィジェットを切り替えるときは、今のウィンドウを閉じてから
// もう一方を開く（開いたウィンドウの枠は後から消せないため。2枚を同時に開かないので、同じ保存先を2か所から書かない）
const confFile = () => path.join(app.getPath("userData"), "widget-config.json");
let conf = null;
const getConf = () => (conf = conf || widget.loadConf(confFile()));
let current = null;   // { win, kind, pinState }
let switching = null; // 切り替え中の行き先 { kind, view }

const workAreas = () => {
  const { screen } = require("electron");
  const primary = screen.getPrimaryDisplay();
  return [primary, ...screen.getAllDisplays().filter((d) => d.id !== primary.id)].map((d) => d.workArea);
};

// 今のウィンドウの位置・大きさを覚える（閉じる前に呼ぶ）
function rememberBounds(c) {
  if (!c || c.win.isDestroyed()) return;
  const cf = getConf();
  if (c.kind === "widget") cf.widgetBounds = c.win.getBounds();
  else {
    cf.normalBounds = c.win.getNormalBounds();
    cf.normalMaximized = c.win.isMaximized();
  }
}

// デスクトップ版では Service Worker を使わない（file:// での読み込みを妨げるため）
app.commandLine.appendSwitch("disable-features", "ServiceWorkerPaymentApps");

function createWindow(kind = getConf().kind, view = null) {
  const cf = getConf();
  const isWidget = kind === "widget";
  const webPreferences = {
    contextIsolation: true,
    nodeIntegration: false,
    preload: path.join(__dirname, "preload.cjs"),
  };
  let win;
  if (isWidget) {
    const b = widget.fitBounds(cf.widgetBounds, workAreas(), widget.defaultWidgetBounds);
    win = new BrowserWindow({
      ...b,
      minWidth: widget.WIDGET_MIN_W,
      minHeight: widget.WIDGET_MIN_H,
      frame: false,        // 枠なし。つかんで動かすのはページの上の帯（-webkit-app-region: drag）
      maximizable: false,  // 帯のダブルクリックで最大化しない（ふつうの画面へ戻る操作にする）
      fullscreenable: false,
      title: "IdeaBoard",
      backgroundColor: "#F6F2E9",
      webPreferences,
    });
  } else {
    const nb = cf.normalBounds
      ? widget.fitBounds(cf.normalBounds, workAreas(), () => null, { width: 700, height: 500 })
      : null;
    win = new BrowserWindow({
      width: 1280,
      height: 820,
      ...(nb || {}),
      minWidth: 700,
      minHeight: 500,
      title: "IdeaBoard",
      backgroundColor: "#F6F2E9", // 読み込み中に白く光らないように
      // macらしい見た目にする（信号機ボタンは残す）
      titleBarStyle: isMac ? "hiddenInset" : "default",
      trafficLightPosition: isMac ? { x: 14, y: 14 } : undefined,
      webPreferences,
    });
    if (nb && cf.normalMaximized) win.maximize();
  }
  const me = { win, kind: isWidget ? "widget" : "normal", pinState: { desktop: false } };
  current = me;
  cf.kind = me.kind;
  widget.saveConf(confFile(), cf);
  if (isWidget) {
    const r = widget.applyPin(win, cf.pin, me.pinState);
    me.pinError = r.error || null;
    // Windows: 帯のダブルクリック → ふつうの画面へ（保存を済ませてから切り替えるのでページに頼む）
    widget.onCaptionDoubleClick(win, () => {
      if (!win.isDestroyed()) win.webContents.send("widget:request", "normal");
    });
  }
  win.on("close", () => {
    rememberBounds(me);
    widget.saveConf(confFile(), getConf());
  });
  win.on("closed", () => {
    if (current === me) current = null;
    if (switching) {
      const next = switching;
      switching = null;
      createWindow(next.kind, next.view);
    }
  });

  if (isMac) {
    // macでは標準メニューを残す（消すと ⌘C / ⌘V / ⌘Q などが効かなくなる）
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        { role: "appMenu" },
        { role: "editMenu" },
        {
          label: "表示",
          submenu: [
            { role: "reload" },
            { role: "togglefullscreen" },
            { role: "toggleDevTools" },
          ],
        },
        { role: "windowMenu" },
      ])
    );
  } else {
    Menu.setApplicationMenu(null);
  }

  // 画面が真っ白になったときに原因を追えるようにする
  win.webContents.on("before-input-event", (e, input) => {
    if (input.key === "F12" || (input.control && input.shift && input.key.toLowerCase() === "i")) {
      win.webContents.toggleDevTools();
      e.preventDefault();
    }
  });
  win.webContents.on("did-fail-load", (_e, code, desc) => {
    console.error("読み込みに失敗しました", code, desc);
    win.webContents.openDevTools();
  });

  // Service Worker の掃除は index.html 側で行うため、ここでは実行しない
  // （毎回 clearStorageData を呼ぶと起動が遅くなる）

  const indexPath = path.join(__dirname, "../dist/index.html");
  if (!require("fs").existsSync(indexPath)) {
    // ビルド結果が無い場合ははっきり伝える（npm run build のやり忘れ・ビルド失敗）
    win.loadURL(
      "data:text/html;charset=utf-8," +
        encodeURIComponent(
          "<body style='font-family:sans-serif;padding:2em;line-height:1.8'>" +
            "<h2>アプリ本体（dist）が見つかりません</h2>" +
            "<p>ビルドが失敗している可能性があります。<br>" +
            "コマンドプロンプトで <b>npm run build</b> を実行し、エラーが出ていないか確認してください。</p></body>"
        )
    );
    return;
  }
  const query = {};
  if (isWidget) query.widget = "1";
  if (view && Number.isFinite(view.wx) && Number.isFinite(view.wy)) {
    query.vx = String(Math.round(view.wx));
    query.vy = String(Math.round(view.wy));
  }
  win.loadFile(indexPath, { query });
}

// ふつうの画面 ⇔ ウィジェット。ページが保存を済ませてから呼ぶ
ipcMain.handle("widget:state", (e) => {
  const c = current && current.win.webContents === e.sender ? current : null;
  return {
    kind: c ? c.kind : "normal",
    pin: getConf().pin,
    canDesktop: widget.canDesktop,
    error: c ? c.pinError || null : null,
  };
});
ipcMain.handle("widget:switch", (e, kind, view) => {
  const c = current;
  if (!c || c.win.webContents !== e.sender || (kind !== "widget" && kind !== "normal") || kind === c.kind) return false;
  rememberBounds(c);
  getConf().kind = kind;
  widget.saveConf(confFile(), getConf());
  switching = { kind, view: view && typeof view === "object" ? { wx: Number(view.wx), wy: Number(view.wy) } : null };
  c.win.close();
  return true;
});
ipcMain.handle("widget:pin", (e, pin) => {
  const c = current;
  if (!c || c.win.webContents !== e.sender || c.kind !== "widget" || !widget.PINS.includes(pin)) {
    return { pin: getConf().pin, error: null };
  }
  const r = widget.applyPin(c.win, pin, c.pinState);
  c.pinError = r.error || null;
  getConf().pin = r.pin;
  widget.saveConf(confFile(), getConf());
  return { pin: r.pin, error: r.error || null };
});
ipcMain.handle("widget:close", (e) => {
  const c = current;
  if (c && c.win.webContents === e.sender) c.win.close();
});

// 設定の案内から、ブラウザでFirebaseの画面を開く
ipcMain.handle("open:external", (e, url) => {
  if (typeof url === "string" && /^https:\/\//.test(url)) shell.openExternal(url);
});

// 同期フォルダ（他のPCと共有する）
ipcMain.handle("sync:status", () => sync.status());
ipcMain.handle("sync:choose", (e) => sync.choose(BrowserWindow.fromWebContents(e.sender)));
ipcMain.handle("sync:clear", () => sync.clear());
ipcMain.handle("sync:list", () => sync.list());
ipcMain.handle("sync:read", (e, id) => sync.read(id));
ipcMain.handle("sync:write", (e, id, project, baseMtime) => sync.write(id, project, baseMtime));
ipcMain.handle("sync:remove", (e, id) => sync.remove(id));

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (switching || BrowserWindow.getAllWindows().length > 0) return; // 切り替えの途中（すぐ次のウィンドウを開く）
  if (!isMac) app.quit();
});
