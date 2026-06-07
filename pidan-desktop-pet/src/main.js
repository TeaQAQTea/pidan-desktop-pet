const path = require("path");
const { spawn } = require("child_process");
const { app, BrowserWindow, Menu, ipcMain, powerMonitor, screen } = require("electron");

const WINDOW_BASE = { width: 220, height: 252 };
const PET_VISUAL_BASE = { width: 192, height: 208 };
const RESIZE_SENSITIVITY = 0.92;
const SCALE_MIN = 0.65;
const SCALE_MAX = 2;
let petWindow;
let scale = 1;
let keyboardWatcher;
let lastKeyboardWorkAt = 0;
let resizeSession = null;
let activityFallbackTimer = null;
const hasSingleInstanceLock = app.requestSingleInstanceLock();

function getWindowSize() {
  return {
    width: Math.round(WINDOW_BASE.width * scale),
    height: Math.round(WINDOW_BASE.height * scale)
  };
}

function createWindow() {
  const { width, height } = getWindowSize();
  const workArea = screen.getPrimaryDisplay().workArea;

  petWindow = new BrowserWindow({
    width,
    height,
    x: workArea.x + workArea.width - width - 36,
    y: workArea.y + workArea.height - height - 36,
    frame: false,
    transparent: true,
    resizable: false,
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    backgroundColor: "#00000000",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  petWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  petWindow.setAlwaysOnTop(true, "floating");
  petWindow.loadFile(path.join(__dirname, "index.html"));
}

function send(channel, payload) {
  if (petWindow && !petWindow.isDestroyed()) {
    petWindow.webContents.send(channel, payload);
  }
}

function setScale(nextScale) {
  if (!petWindow || petWindow.isDestroyed()) return;
  scale = Math.min(SCALE_MAX, Math.max(SCALE_MIN, nextScale));
  const { width, height } = getWindowSize();
  applyWindowSize(width, height);
  send("pet:set-scale", scale);
}

function applyWindowSize(width, height) {
  const bounds = petWindow.getBounds();
  const nextBounds = {
    x: bounds.x,
    y: bounds.y,
    width,
    height
  };

  petWindow.setBounds(nextBounds, false);

  setTimeout(() => {
    if (!petWindow || petWindow.isDestroyed()) return;
    const currentBounds = petWindow.getBounds();
    if (currentBounds.width !== width || currentBounds.height !== height) {
      petWindow.setBounds(nextBounds, false);
    }
  }, 60);
}

function buildContextMenu() {
  return Menu.buildFromTemplate([
    {
      label: "动作",
      submenu: [
        { label: "待机", click: () => send("pet:set-action", "idle") },
        { label: "挥手", click: () => send("pet:set-action", "waving") },
        { label: "工作", click: () => send("pet:set-action", "work") },
        { label: "跳跃", click: () => send("pet:set-action", "jumping") },
        { label: "等待", click: () => send("pet:set-action", "waiting") },
        { label: "审阅", click: () => send("pet:set-action", "review") },
        { label: "委屈", click: () => send("pet:set-action", "failed") }
      ]
    },
    {
      label: "大小",
      submenu: [
        { label: "小", type: "radio", checked: scale === 0.8, click: () => setScale(0.8) },
        { label: "正常", type: "radio", checked: scale === 1, click: () => setScale(1) },
        { label: "大", type: "radio", checked: scale === 1.25, click: () => setScale(1.25) },
        { label: "超大", type: "radio", checked: scale === 1.5, click: () => setScale(1.5) }
      ]
    },
    { type: "separator" },
    {
      label: "总在最前",
      type: "checkbox",
      checked: petWindow.isAlwaysOnTop(),
      click: (item) => petWindow.setAlwaysOnTop(item.checked, "floating")
    },
    { label: "隐藏到 5 秒后回来", click: () => temporarilyHide() },
    { type: "separator" },
    { label: "退出", role: "quit" }
  ]);
}

function temporarilyHide() {
  petWindow.hide();
  setTimeout(() => {
    if (petWindow && !petWindow.isDestroyed()) petWindow.show();
  }, 5000);
}

ipcMain.on("pet:request-menu", () => {
  if (petWindow) buildContextMenu().popup({ window: petWindow });
});

ipcMain.on("pet:drag-move", (_event, delta) => {
  if (!petWindow || petWindow.isDestroyed()) return;
  stopResizeSession();
  const [x, y] = petWindow.getPosition();
  petWindow.setPosition(x + Math.round(delta.x), y + Math.round(delta.y), false);
});

ipcMain.on("pet:resize-by", (_event, delta) => {
  if (!petWindow || petWindow.isDestroyed()) return;
  const [width] = petWindow.getSize();
  const nextWidth = width + delta.x * RESIZE_SENSITIVITY;
  setScale(nextWidth / WINDOW_BASE.width);
});

ipcMain.on("pet:resize-start", () => {
  if (!petWindow || petWindow.isDestroyed()) return;
  stopResizeSession();

  resizeSession = {
    startCursor: screen.getCursorScreenPoint(),
    startScale: scale,
    startedAt: Date.now(),
    timer: null
  };

  resizeSession.timer = setInterval(() => {
    if (!resizeSession || !petWindow || petWindow.isDestroyed()) {
      stopResizeSession();
      return;
    }
    const cursor = screen.getCursorScreenPoint();
    const deltaX = cursor.x - resizeSession.startCursor.x;
    const deltaY = cursor.y - resizeSession.startCursor.y;
    const horizontalScale = deltaX / PET_VISUAL_BASE.width;
    const verticalScale = deltaY / PET_VISUAL_BASE.height;
    const dominantScale = Math.abs(horizontalScale) > Math.abs(verticalScale)
      ? horizontalScale
      : verticalScale;
    setScale(resizeSession.startScale + dominantScale * RESIZE_SENSITIVITY);

    if (Date.now() - resizeSession.startedAt > 8000) {
      stopResizeSession();
    }
  }, 33);
});

ipcMain.on("pet:resize-end", () => {
  stopResizeSession();
});

function stopResizeSession() {
  if (!resizeSession) return;
  clearInterval(resizeSession.timer);
  resizeSession = null;
}

function triggerWorkFromInput(minInterval = 2200) {
  const now = Date.now();
  if (now - lastKeyboardWorkAt < minInterval) return;
  lastKeyboardWorkAt = now;
  send("pet:set-action", "work");
}

function startKeyboardWatcher() {
  if (process.platform !== "win32") return;

  const script = `
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class KeyboardProbe {
  [DllImport("user32.dll")]
  public static extern short GetAsyncKeyState(int vKey);
}
'@
$keys = @(8,9,13,32) + (48..57) + (65..90) + (96..111) + (186..192) + (219..222)
$down = @{}
while ($true) {
  foreach ($key in $keys) {
    $state = [int][KeyboardProbe]::GetAsyncKeyState($key)
    $isDown = ($state -band 0x8000) -ne 0
    if ($isDown -and -not $down[$key]) {
      [Console]::WriteLine("key")
    }
    $down[$key] = $isDown
  }
  Start-Sleep -Milliseconds 70
}
`;
  const encodedScript = Buffer.from(script, "utf16le").toString("base64");

  keyboardWatcher = spawn("powershell.exe", [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-EncodedCommand",
    encodedScript
  ], {
    windowsHide: true
  });

  keyboardWatcher.stdout.on("data", () => {
    triggerWorkFromInput();
  });

  keyboardWatcher.stderr.on("data", () => {
    startActivityFallback();
  });

  keyboardWatcher.on("exit", () => {
    keyboardWatcher = null;
    startActivityFallback();
  });

  keyboardWatcher.on("error", () => {
    keyboardWatcher = null;
    startActivityFallback();
  });
}

function startActivityFallback() {
  if (process.platform !== "win32" || activityFallbackTimer) return;

  activityFallbackTimer = setInterval(() => {
    try {
      if (powerMonitor.querySystemIdleTime() <= 1) {
        triggerWorkFromInput(7000);
      }
    } catch {
      clearInterval(activityFallbackTimer);
      activityFallbackTimer = null;
    }
  }, 1000);
}

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!petWindow || petWindow.isDestroyed()) return;
    if (!petWindow.isVisible()) petWindow.show();
    petWindow.moveTop();
    send("pet:set-action", "waving");
  });

  app.whenReady().then(() => {
    createWindow();
    startKeyboardWatcher();
    startActivityFallback();
  });
}

app.on("before-quit", () => {
  if (keyboardWatcher) keyboardWatcher.kill();
  if (activityFallbackTimer) clearInterval(activityFallbackTimer);
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
