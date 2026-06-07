const path = require("path");
const fs = require("fs");
const { spawn } = require("child_process");
const { pathToFileURL } = require("url");
const { app, BrowserWindow, dialog, Menu, ipcMain, nativeImage, powerMonitor, screen } = require("electron");

const WINDOW_BASE = { width: 220, height: 252 };
const RESIZE_SENSITIVITY = 0.92;
const SCALE_MIN = 0.65;
const SCALE_MAX = 2;
const MAX_PETS = 4;
const INTERACTION_INTERVAL_MS = 10000;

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

const petInstances = new Map();
let nextInstanceId = 1;
let keyboardWatcher;
let lastKeyboardWorkAt = 0;
let activityFallbackTimer = null;
let interactionTimer = null;
let pairInteractionCursor = 0;
let interactionTick = 0;
let petSettings = {};

const hasSingleInstanceLock = app.requestSingleInstanceLock();

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function clonePet(pet) {
  return JSON.parse(JSON.stringify(pet));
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
  if (!Array.isArray(petSettings.customPets)) petSettings.customPets = [];
  if (!Array.isArray(petSettings.instances)) petSettings.instances = [];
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
      if (visibleFiles.length > 0) {
        actions[action] = {
          frames: visibleFiles.length,
          fps: ACTION_FPS[action] || 6,
          label: ACTION_LABELS[action] || action,
          files: visibleFiles
        };
      }
    });

  Object.entries(manifestActions).forEach(([action, config]) => {
    if (!actions[action]) return;
    actions[action] = {
      frames: config.frames || actions[action].frames,
      fps: config.fps || actions[action].fps || ACTION_FPS[action] || 6,
      label: config.label || actions[action].label || ACTION_LABELS[action] || action,
      files: actions[action].files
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
      sheet: { columns: sheetColumns, rows: sheetRows },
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

function loadPetById(petId) {
  if (!petId || petId === "pidan") return loadBuiltInPet();
  const entry = petSettings.customPets.find((pet) => pet.id === petId);
  if (!entry) return loadBuiltInPet();
  return loadPetFromFolder(entry.folderPath, {
    id: entry.id,
    name: entry.name
  });
}

function getWindowSize(instance) {
  return {
    width: Math.round(WINDOW_BASE.width * instance.scale),
    height: Math.round(WINDOW_BASE.height * instance.scale)
  };
}

function getInstanceByWebContents(webContents) {
  return [...petInstances.values()].find((instance) => instance.window.webContents === webContents);
}

function sendTo(instance, channel, payload) {
  if (instance?.window && !instance.window.isDestroyed()) {
    instance.window.webContents.send(channel, payload);
  }
}

function broadcast(channel, payload) {
  petInstances.forEach((instance) => sendTo(instance, channel, payload));
}

function createPetWindow(options = {}) {
  const pet = options.pet ? clonePet(options.pet) : loadBuiltInPet();
  const instance = {
    id: nextInstanceId,
    scale: clamp(options.scale || 1, SCALE_MIN, SCALE_MAX),
    pet,
    visibleActions: pet.actions,
    resizeSession: null,
    window: null
  };
  nextInstanceId += 1;

  const { width, height } = getWindowSize(instance);
  const workArea = screen.getPrimaryDisplay().workArea;
  const defaultOffset = (instance.id - 1) * 42;
  const x = Number.isFinite(options.x)
    ? options.x
    : workArea.x + workArea.width - width - 36 - defaultOffset;
  const y = Number.isFinite(options.y)
    ? options.y
    : workArea.y + workArea.height - height - 36;

  const petWindow = new BrowserWindow({
    width,
    height,
    x,
    y,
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

  instance.window = petWindow;
  petInstances.set(instance.id, instance);

  petWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  petWindow.setAlwaysOnTop(true, "floating");
  petWindow.webContents.on("did-finish-load", () => {
    sendTo(instance, "pet:set-pet", instance.pet);
  });
  petWindow.on("closed", () => {
    stopResizeSession(instance);
    petInstances.delete(instance.id);
    saveLayout();
  });
  petWindow.loadFile(path.join(__dirname, "index.html"));

  saveLayout();
  return instance;
}

function applyWindowSize(instance, width, height) {
  if (!instance?.window || instance.window.isDestroyed()) return;
  const bounds = instance.window.getBounds();
  const nextBounds = { x: bounds.x, y: bounds.y, width, height };

  instance.window.setBounds(nextBounds, false);

  setTimeout(() => {
    if (!instance.window || instance.window.isDestroyed()) return;
    const currentBounds = instance.window.getBounds();
    if (currentBounds.width !== width || currentBounds.height !== height) {
      instance.window.setBounds(nextBounds, false);
    }
  }, 60);
}

function setScale(instance, nextScale) {
  if (!instance?.window || instance.window.isDestroyed()) return;
  instance.scale = clamp(nextScale, SCALE_MIN, SCALE_MAX);
  const { width, height } = getWindowSize(instance);
  applyWindowSize(instance, width, height);
  sendTo(instance, "pet:set-scale", instance.scale);
  saveLayout();
}

function setInstancePet(instance, pet, shouldPersist = true) {
  if (!instance) return;
  instance.pet = clonePet(pet);
  instance.visibleActions = instance.pet.actions;
  sendTo(instance, "pet:set-pet", instance.pet);
  sendTo(instance, "pet:set-action", "idle");
  if (shouldPersist) saveLayout();
}

function saveLayout() {
  petSettings.instances = [...petInstances.values()].map((instance) => {
    const bounds = instance.window && !instance.window.isDestroyed()
      ? instance.window.getBounds()
      : {};
    return {
      petId: instance.pet?.id || "pidan",
      scale: instance.scale,
      x: bounds.x,
      y: bounds.y
    };
  });
  savePetSettings();
}

function restoreInitialPets() {
  const savedInstances = Array.isArray(petSettings.instances) && petSettings.instances.length > 0
    ? petSettings.instances
    : [{ petId: petSettings.selectedPetId || "pidan", scale: 1 }];

  savedInstances.slice(0, MAX_PETS).forEach((savedInstance) => {
    createPetWindow({
      pet: loadPetById(savedInstance.petId),
      scale: savedInstance.scale,
      x: savedInstance.x,
      y: savedInstance.y
    });
  });
}

function addPetNear(instance) {
  if (petInstances.size >= MAX_PETS) return;
  const baseBounds = instance?.window && !instance.window.isDestroyed()
    ? instance.window.getBounds()
    : null;
  createPetWindow({
    pet: instance?.pet || loadBuiltInPet(),
    scale: instance?.scale || 1,
    x: baseBounds ? baseBounds.x - 52 : undefined,
    y: baseBounds ? baseBounds.y : undefined
  });
}

function removePetInstance(instance) {
  if (!instance || petInstances.size <= 1) return;
  instance.window.close();
}

async function importCustomPet(instance) {
  if (!instance?.window || instance.window.isDestroyed()) return;
  const result = await dialog.showOpenDialog(instance.window, {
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
    setInstancePet(instance, pet);
  } catch (error) {
    await dialog.showMessageBox(instance.window, {
      type: "error",
      message: "导入宠物失败",
      detail: error.message
    });
  }
}

async function deleteCurrentCustomPet(instance) {
  if (!instance?.pet || instance.pet.source !== "custom") return;
  const result = await dialog.showMessageBox(instance.window, {
    type: "warning",
    buttons: ["删除", "取消"],
    defaultId: 1,
    cancelId: 1,
    message: `删除宠物 ${instance.pet.name}？`,
    detail: "会从应用的宠物库里删除导入时保存的副本，不会删除你原始选择的文件夹。"
  });
  if (result.response !== 0) return;

  const deletingId = instance.pet.id;
  const deletingPath = instance.pet.folderPath;
  petSettings.customPets = petSettings.customPets.filter((pet) => pet.id !== deletingId);

  petInstances.forEach((petInstance) => {
    if (petInstance.pet?.id === deletingId) {
      setInstancePet(petInstance, loadBuiltInPet(), false);
    }
  });

  try {
    fs.rmSync(deletingPath, { recursive: true, force: true });
  } catch {
    // The pet list is already updated; a leftover folder is not fatal.
  }
  saveLayout();
}

function buildPetMenu(instance) {
  const customPetItems = petSettings.customPets.map((entry) => ({
    label: entry.name,
    type: "radio",
    checked: instance.pet?.source === "custom" && instance.pet?.id === entry.id,
    click: () => setInstancePet(instance, loadPetById(entry.id))
  }));

  return [
    {
      label: "Pidan",
      type: "radio",
      checked: instance.pet?.source === "builtin",
      click: () => setInstancePet(instance, loadBuiltInPet())
    },
    ...customPetItems,
    { type: "separator" },
    {
      label: "导入自定义宠物文件夹...",
      click: () => importCustomPet(instance)
    },
    {
      label: "重新加载当前宠物",
      enabled: instance.pet?.source === "custom",
      click: () => setInstancePet(instance, loadPetById(instance.pet.id))
    },
    {
      label: "宠物管理",
      submenu: [
        {
          label: instance.pet?.source === "custom" ? `删除当前宠物：${instance.pet.name}` : "删除当前宠物",
          enabled: instance.pet?.source === "custom",
          click: () => deleteCurrentCustomPet(instance)
        }
      ]
    }
  ];
}

function buildActionMenu(instance) {
  const actions = instance.visibleActions || instance.pet?.actions || {};
  return Object.entries(ACTION_MENU_LABELS)
    .filter(([action]) => {
      if (action === "work") {
        return Boolean(actions.running || actions.review || actions.waiting);
      }
      return Boolean(actions[action]);
    })
    .map(([action, label]) => ({
      label,
      click: () => sendTo(instance, "pet:set-action", action)
    }));
}

function buildContextMenu(instance) {
  return Menu.buildFromTemplate([
    {
      label: "宠物",
      submenu: buildPetMenu(instance)
    },
    {
      label: "多宠物",
      submenu: [
        {
          label: "新增一只宠物",
          enabled: petInstances.size < MAX_PETS,
          click: () => addPetNear(instance)
        },
        {
          label: "删除当前这只",
          enabled: petInstances.size > 1,
          click: () => removePetInstance(instance)
        },
        {
          label: `当前数量：${petInstances.size}/${MAX_PETS}`,
          enabled: false
        }
      ]
    },
    {
      label: "动作",
      submenu: buildActionMenu(instance)
    },
    {
      label: "大小",
      submenu: [
        { label: "小", type: "radio", checked: instance.scale === 0.8, click: () => setScale(instance, 0.8) },
        { label: "正常", type: "radio", checked: instance.scale === 1, click: () => setScale(instance, 1) },
        { label: "大", type: "radio", checked: instance.scale === 1.25, click: () => setScale(instance, 1.25) },
        { label: "超大", type: "radio", checked: instance.scale === 1.5, click: () => setScale(instance, 1.5) }
      ]
    },
    { type: "separator" },
    {
      label: "总在最前",
      type: "checkbox",
      checked: instance.window.isAlwaysOnTop(),
      click: (item) => {
        petInstances.forEach((petInstance) => {
          petInstance.window.setAlwaysOnTop(item.checked, "floating");
        });
      }
    },
    {
      label: "隐藏到 5 秒后回来",
      click: () => temporarilyHide(instance)
    },
    { type: "separator" },
    { label: "退出", role: "quit" }
  ]);
}

function temporarilyHide(instance) {
  instance.window.hide();
  setTimeout(() => {
    if (instance.window && !instance.window.isDestroyed()) instance.window.show();
  }, 5000);
}

function stopResizeSession(instance) {
  if (!instance?.resizeSession) return;
  clearInterval(instance.resizeSession.timer);
  instance.resizeSession = null;
}

function triggerWorkFromInput(minInterval = 2200) {
  const now = Date.now();
  if (now - lastKeyboardWorkAt < minInterval) return;
  lastKeyboardWorkAt = now;
  broadcast("pet:set-action", "work");
}

function getPetCenter(instance) {
  const bounds = instance.window.getBounds();
  return {
    bounds,
    x: bounds.x + bounds.width / 2,
    y: bounds.y + bounds.height / 2
  };
}

function getDistance(first, second) {
  const firstCenter = getPetCenter(first);
  const secondCenter = getPetCenter(second);
  return Math.hypot(firstCenter.x - secondCenter.x, firstCenter.y - secondCenter.y);
}

function randomItem(items) {
  return items[Math.floor(Math.random() * items.length)];
}

function pickAction(instance, candidates) {
  const actions = instance.visibleActions || instance.pet?.actions || {};
  return candidates.find((action) => actions[action]) || "idle";
}

function sendInteractionAction(instance, candidates) {
  sendTo(instance, "pet:set-action", pickAction(instance, candidates));
}

function buildInteractionPairs(instances) {
  const pairs = [];
  for (let firstIndex = 0; firstIndex < instances.length; firstIndex += 1) {
    for (let secondIndex = firstIndex + 1; secondIndex < instances.length; secondIndex += 1) {
      pairs.push([instances[firstIndex], instances[secondIndex]]);
    }
  }
  return pairs;
}

function nudgeApart(first, second) {
  const firstCenter = getPetCenter(first);
  const secondCenter = getPetCenter(second);
  const direction = firstCenter.x <= secondCenter.x ? 1 : -1;
  const nextX = secondCenter.bounds.x + direction * 34;
  second.window.setPosition(nextX, secondCenter.bounds.y, false);
  saveLayout();
}

function runPairInteraction(first, second) {
  const distance = getDistance(first, second);
  const close = distance < 420;
  const scenes = [
    {
      firstActions: ["waving", "jumping", "idle"],
      secondActions: ["waving", "idle"],
      firstLine: `${second.pet.name}，巡逻到你这边了`,
      secondLine: "收到，桌面安全"
    },
    {
      firstActions: ["review", "waiting", "idle"],
      secondActions: ["jumping", "waving", "idle"],
      firstLine: "你刚才是不是发现了什么",
      secondLine: "发现你今天很认真"
    },
    {
      firstActions: ["jumping", "waving", "idle"],
      secondActions: ["failed", "waiting", "idle"],
      firstLine: "来一个同步动作",
      secondLine: "我慢半拍也算配合"
    },
    {
      firstActions: ["waiting", "idle"],
      secondActions: ["review", "idle"],
      firstLine: "我负责望风",
      secondLine: "那我负责检查细节"
    },
    {
      firstActions: ["running", "waving", "idle"],
      secondActions: ["running", "waving", "idle"],
      firstLine: close ? "靠近集合" : "远程打个招呼",
      secondLine: close ? "队形保持住" : "我听见了"
    }
  ];
  const scene = randomItem(scenes);

  sendInteractionAction(first, scene.firstActions);
  sendInteractionAction(second, scene.secondActions);
  sendTo(first, "pet:say", scene.firstLine);
  setTimeout(() => {
    sendTo(second, "pet:say", scene.secondLine);
  }, 900);

  if (distance < 120) {
    nudgeApart(first, second);
  }
}

function runGroupInteraction(instances) {
  const selected = instances.slice(0, Math.min(instances.length, MAX_PETS));
  const lines = [
    "集合一下",
    "今天桌面由我们守护",
    "谁负责可爱，谁负责认真",
    "队形不错",
    "一起给进度加一点气势"
  ];
  selected.forEach((instance, index) => {
    setTimeout(() => {
      sendInteractionAction(instance, index % 2 === 0
        ? ["waving", "jumping", "idle"]
        : ["review", "waiting", "idle"]);
      sendTo(instance, "pet:say", lines[index % lines.length]);
    }, index * 520);
  });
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

function startInteractions() {
  if (interactionTimer) clearInterval(interactionTimer);
  interactionTimer = setInterval(() => {
    const instances = [...petInstances.values()].filter((instance) => !instance.window.isDestroyed());
    if (instances.length < 2) return;
    interactionTick += 1;

    if (instances.length >= 3 && interactionTick % 4 === 0) {
      runGroupInteraction(instances);
      return;
    }

    const pairs = buildInteractionPairs(instances);
    const [first, second] = pairs[pairInteractionCursor % pairs.length];
    pairInteractionCursor += 1;
    runPairInteraction(first, second);
  }, INTERACTION_INTERVAL_MS);
}

ipcMain.on("pet:request-menu", (event) => {
  const instance = getInstanceByWebContents(event.sender);
  if (instance) buildContextMenu(instance).popup({ window: instance.window });
});

ipcMain.on("pet:visible-actions", (event, actions) => {
  const instance = getInstanceByWebContents(event.sender);
  if (!instance || instance.pet.format !== "spritesheet") return;
  instance.visibleActions = actions;
  instance.pet.actions = actions;
});

ipcMain.on("pet:drag-move", (event, delta) => {
  const instance = getInstanceByWebContents(event.sender);
  if (!instance || instance.window.isDestroyed()) return;
  stopResizeSession(instance);
  const [x, y] = instance.window.getPosition();
  instance.window.setPosition(x + Math.round(delta.x), y + Math.round(delta.y), false);
  saveLayout();
});

ipcMain.on("pet:resize-by", (event, delta) => {
  const instance = getInstanceByWebContents(event.sender);
  if (!instance || instance.window.isDestroyed()) return;
  const [width] = instance.window.getSize();
  const nextWidth = width + delta.x * RESIZE_SENSITIVITY;
  setScale(instance, nextWidth / WINDOW_BASE.width);
});

ipcMain.on("pet:resize-start", (event) => {
  const instance = getInstanceByWebContents(event.sender);
  if (!instance || instance.window.isDestroyed()) return;
  stopResizeSession(instance);
});

ipcMain.on("pet:resize-end", (event) => {
  const instance = getInstanceByWebContents(event.sender);
  stopResizeSession(instance);
});

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    petInstances.forEach((instance) => {
      if (!instance.window.isVisible()) instance.window.show();
      instance.window.moveTop();
      sendTo(instance, "pet:set-action", "waving");
    });
  });

  app.whenReady().then(() => {
    loadPetSettings();
    restoreInitialPets();
    startKeyboardWatcher();
    startActivityFallback();
    startInteractions();
  });
}

app.on("before-quit", () => {
  if (keyboardWatcher) keyboardWatcher.kill();
  if (activityFallbackTimer) clearInterval(activityFallbackTimer);
  if (interactionTimer) clearInterval(interactionTimer);
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createPetWindow({ pet: loadBuiltInPet() });
  }
});
