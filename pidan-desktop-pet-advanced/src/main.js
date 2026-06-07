const path = require("path");
const fs = require("fs");
const { spawn } = require("child_process");
const { pathToFileURL } = require("url");
const { app, BrowserWindow, dialog, Menu, ipcMain, nativeImage, powerMonitor, screen } = require("electron");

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
let currentPet = null;
let petSettings = {};
const hasSingleInstanceLock = app.requestSingleInstanceLock();

const ACTION_MENU_LABELS = {
  idle: "待机",
  waving: "挥手",
  work: "工作",
  jumping: "跳跃",
  waiting: "等待",
  review: "审阅",
  failed: "委屈"
};

const ACTION_LABELS = {
  idle: "我在呢",
  waving: "嗨",
  running: "开工",
  jumping: "起跳",
  waiting: "等一下",
  review: "认真看",
  failed: "呜"
};

const ACTION_FPS = {
  idle: 6,
  waving: 6,
  running: 8,
  jumping: 8,
  waiting: 5,
  review: 5,
  failed: 7
};

const SPRITESHEET_ACTION_ROWS = {
  idle: 0,
  "running-right": 1,
  "running-left": 2,
  waving: 3,
  jumping: 4,
  failed: 5,
  waiting: 6,
  running: 7,
  review: 8
};

function imageHasVisiblePixels(image) {
  if (!image || image.isEmpty()) return false;
  const bitmap = image.toBitmap();
  for (let index = 0; index < bitmap.length; index += 4) {
    const blue = bitmap[index];
    const green = bitmap[index + 1];
    const red = bitmap[index + 2];
    const alpha = bitmap[index + 3];
    if (alpha > 8 || red > 8 || green > 8 || blue > 8) return true;
  }
  return false;
}

function getVisibleColumnsForRow(sheetImage, row, columns, cellWidth, cellHeight) {
  const visibleColumns = [];
  for (let column = 0; column < columns; column += 1) {
    const cell = sheetImage.crop({
      x: column * cellWidth,
      y: row * cellHeight,
      width: cellWidth,
      height: cellHeight
    });
    if (imageHasVisiblePixels(cell)) {
      visibleColumns.push(column);
    }
  }
  return visibleColumns;
}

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
  petWindow.webContents.on("did-finish-load", () => {
    send("pet:set-pet", currentPet);
  });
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

function getSettingsPath() {
  return path.join(app.getPath("userData"), "pet-settings.json");
}

function getManagedPetsDir() {
  return path.join(app.getPath("userData"), "pets");
}

function loadPetSettings() {
  try {
    petSettings = JSON.parse(fs.readFileSync(getSettingsPath(), "utf8"));
  } catch {
    petSettings = {};
  }
  if (!Array.isArray(petSettings.customPets)) {
    petSettings.customPets = [];
  }
}

function savePetSettings() {
  try {
    fs.mkdirSync(app.getPath("userData"), { recursive: true });
    fs.writeFileSync(getSettingsPath(), JSON.stringify(petSettings, null, 2));
  } catch {
    // Settings are convenient, not critical.
  }
}

function sanitizePetId(name) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "custom-pet";
}

function getUniqueManagedPetPath(name) {
  fs.mkdirSync(getManagedPetsDir(), { recursive: true });
  const baseId = sanitizePetId(name);
  let id = baseId;
  let index = 2;
  while (fs.existsSync(path.join(getManagedPetsDir(), id))) {
    id = `${baseId}-${index}`;
    index += 1;
  }
  return {
    id,
    folderPath: path.join(getManagedPetsDir(), id)
  };
}

function inferActions(framesPath, manifestActions = {}) {
  const actions = {};
  const entries = fs.existsSync(framesPath)
    ? fs.readdirSync(framesPath, { withFileTypes: true })
    : [];

  entries
    .filter((entry) => entry.isDirectory())
    .forEach((entry) => {
      const action = entry.name;
      const actionPath = path.join(framesPath, action);
      const files = fs.readdirSync(actionPath)
        .filter((file) => /\.(png|jpe?g|webp)$/i.test(file))
        .sort();
      const visibleFiles = files.filter((file) => {
        const image = nativeImage.createFromPath(path.join(actionPath, file));
        return imageHasVisiblePixels(image);
      });
      const frames = visibleFiles.length;
      if (frames > 0) {
        actions[action] = {
          frames,
          fps: ACTION_FPS[action] || 6,
          label: ACTION_LABELS[action] || action,
          files: visibleFiles
        };
      }
    });

  Object.entries(manifestActions).forEach(([action, config]) => {
    if (!actions[action]) return;
    actions[action] = {
      frames: config.frames || actions[action]?.frames || 1,
      fps: config.fps || actions[action]?.fps || ACTION_FPS[action] || 6,
      label: config.label || actions[action]?.label || ACTION_LABELS[action] || action,
      files: actions[action]?.files
    };
  });

  return actions;
}

function loadPetFromFolder(folderPath, options = {}) {
  const manifestPath = path.join(folderPath, "pet.json");
  const manifest = fs.existsSync(manifestPath)
    ? JSON.parse(fs.readFileSync(manifestPath, "utf8"))
    : {};
  const spritesheetPath = manifest.spritesheetPath
    ? path.join(folderPath, manifest.spritesheetPath)
    : path.join(folderPath, "spritesheet.webp");

  if (fs.existsSync(spritesheetPath)) {
    const sheetColumns = 8;
    const sheetRows = 9;
    const actions = {};
    Object.entries(SPRITESHEET_ACTION_ROWS).forEach(([action, row]) => {
      actions[action] = {
        frames: sheetColumns,
        fps: ACTION_FPS[action] || 6,
        label: ACTION_LABELS[action] || action,
        row,
        columns: Array.from({ length: sheetColumns }, (_value, column) => column)
      };
    });

    return {
      id: options.id || manifest.id || path.basename(folderPath),
      name: options.name || path.basename(folderPath),
      source: options.source || "custom",
      format: "spritesheet",
      folderPath,
      spritesheetUrl: options.spritesheetUrl || pathToFileURL(spritesheetPath).href,
      sheet: {
        columns: sheetColumns,
        rows: sheetRows
      },
      actions
    };
  }

  const framesDir = manifest.framesDir || "frames";
  const framesPath = path.join(folderPath, framesDir);
  const actions = inferActions(framesPath, manifest.actions || {});

  if (!actions.idle) {
    throw new Error("宠物文件夹需要包含 frames/idle/00.png 这样的待机帧。");
  }

  return {
    id: options.id || manifest.id || path.basename(folderPath),
    name: options.name || path.basename(folderPath),
    source: options.source || "custom",
    folderPath,
    frameBaseUrl: options.frameBaseUrl || pathToFileURL(framesPath).href,
    actions
  };
}

function loadBuiltInPet() {
  return loadPetFromFolder(path.join(__dirname, "..", "assets", "pets", "pidan"), {
    id: "pidan",
    name: "Pidan",
    source: "builtin",
    frameBaseUrl: "../assets/pets/pidan/frames"
  });
}

function loadCurrentPet() {
  if (petSettings.selectedPetId && petSettings.selectedPetId !== "pidan") {
    const entry = petSettings.customPets.find((pet) => pet.id === petSettings.selectedPetId);
    if (entry) {
      try {
        return loadPetFromFolder(entry.folderPath, {
          id: entry.id,
          name: entry.name
        });
      } catch {
        petSettings.customPets = petSettings.customPets.filter((pet) => pet.id !== entry.id);
        petSettings.selectedPetId = "pidan";
        savePetSettings();
      }
    }
  }

  if (petSettings.customPetPath) {
    try {
      return loadPetFromFolder(petSettings.customPetPath);
    } catch {
      petSettings = {};
      savePetSettings();
    }
  }
  return loadBuiltInPet();
}

function setCurrentPet(pet, shouldPersist = false) {
  currentPet = pet;
  if (shouldPersist) {
    petSettings.selectedPetId = pet.source === "custom" ? pet.id : "pidan";
    savePetSettings();
  }
  send("pet:set-pet", currentPet);
  send("pet:set-action", "idle");
}

async function importCustomPet() {
  if (!petWindow || petWindow.isDestroyed()) return;
  const result = await dialog.showOpenDialog(petWindow, {
    title: "选择自定义宠物文件夹",
    properties: ["openDirectory"]
  });
  if (result.canceled || !result.filePaths[0]) return;

  try {
    const sourcePath = result.filePaths[0];
    const sourceName = path.basename(sourcePath);
    loadPetFromFolder(sourcePath, { name: sourceName });
    const managedPet = getUniqueManagedPetPath(sourceName);
    fs.cpSync(sourcePath, managedPet.folderPath, { recursive: true });
    const pet = loadPetFromFolder(managedPet.folderPath, {
      id: managedPet.id,
      name: sourceName
    });
    petSettings.customPets = petSettings.customPets.filter((entry) => entry.id !== pet.id);
    petSettings.customPets.push({
      id: pet.id,
      name: pet.name,
      folderPath: pet.folderPath
    });
    setCurrentPet(pet, true);
  } catch (error) {
    await dialog.showMessageBox(petWindow, {
      type: "error",
      message: "导入宠物失败",
      detail: error.message
    });
  }
}

async function deleteCurrentCustomPet() {
  if (!currentPet || currentPet.source !== "custom") return;
  const result = await dialog.showMessageBox(petWindow, {
    type: "warning",
    buttons: ["删除", "取消"],
    defaultId: 1,
    cancelId: 1,
    message: `删除宠物 ${currentPet.name}？`,
    detail: "会从应用的宠物库里删除导入时保存的副本，不会删除你原始选择的文件夹。"
  });
  if (result.response !== 0) return;

  const deletingPath = currentPet.folderPath;
  petSettings.customPets = petSettings.customPets.filter((pet) => pet.id !== currentPet.id);
  petSettings.selectedPetId = "pidan";
  savePetSettings();
  try {
    fs.rmSync(deletingPath, { recursive: true, force: true });
  } catch {
    // The pet list is already updated; a leftover folder is not fatal.
  }
  setCurrentPet(loadBuiltInPet(), true);
}

function buildPetMenu() {
  const customPetItems = petSettings.customPets.map((entry) => ({
    label: entry.name,
    type: "radio",
    checked: currentPet?.source === "custom" && currentPet?.id === entry.id,
    click: () => setCurrentPet(loadPetFromFolder(entry.folderPath, {
      id: entry.id,
      name: entry.name
    }), true)
  }));

  return [
    {
      label: "Pidan",
      type: "radio",
      checked: currentPet?.source === "builtin",
      click: () => setCurrentPet(loadBuiltInPet(), true)
    },
    ...customPetItems,
    { type: "separator" },
    {
      label: "导入自定义宠物文件夹...",
      click: () => importCustomPet()
    },
    {
      label: "宠物管理",
      submenu: [
        {
          label: currentPet?.source === "custom" ? `删除当前宠物：${currentPet.name}` : "删除当前宠物",
          enabled: currentPet?.source === "custom",
          click: () => deleteCurrentCustomPet()
        }
      ]
    },
    {
      label: "重新加载当前宠物",
      enabled: currentPet?.source === "custom",
      click: () => setCurrentPet(loadPetFromFolder(currentPet.folderPath), true)
    }
  ];
}

function buildActionMenu() {
  return Object.entries(ACTION_MENU_LABELS)
    .filter(([action]) => {
      if (action === "work") {
        return Boolean(currentPet?.actions?.running || currentPet?.actions?.review || currentPet?.actions?.waiting);
      }
      return Boolean(currentPet?.actions?.[action]);
    })
    .map(([action, label]) => ({
      label,
      click: () => send("pet:set-action", action)
    }));
}

function buildContextMenu() {
  return Menu.buildFromTemplate([
    {
      label: "宠物",
      submenu: buildPetMenu()
    },
    {
      label: "动作",
      submenu: buildActionMenu()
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

ipcMain.on("pet:visible-actions", (_event, actions) => {
  if (!currentPet || currentPet.format !== "spritesheet") return;
  currentPet.actions = actions;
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
    loadPetSettings();
    currentPet = loadCurrentPet();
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
