const frameEl = document.getElementById("pet-frame");
const speechEl = document.getElementById("speech");
const resizeHandle = document.getElementById("resize-handle");

const ACTIONS = {
  idle: { frames: 6, fps: 6, label: "我在呢" },
  waving: { frames: 4, fps: 6, label: "嗨" },
  running: { frames: 6, fps: 8, label: "开工" },
  jumping: { frames: 5, fps: 8, label: "起跳" },
  waiting: { frames: 6, fps: 5, label: "等一下" },
  review: { frames: 6, fps: 5, label: "认真看" },
  failed: { frames: 8, fps: 7, label: "呜" }
};

const WORK_VARIANTS = ["running", "review", "waiting", "idle"];
const WORK_PHRASES = [
  "我在认真干活",
  "这段我再看看",
  "马上就好",
  "脑子转起来了",
  "今天也要稳稳推进",
  "让我检查一下细节",
  "工作中，请轻轻摸鱼",
  "我有在努力"
];

let currentAction = "idle";
let currentMode = "normal";
let frameIndex = 0;
let timer = null;
let speechTimer = null;
let workActionTimer = null;
let workSpeechTimer = null;
let isDragging = false;
let isResizing = false;
let lastPointer = null;

function randomItem(items) {
  return items[Math.floor(Math.random() * items.length)];
}

function randomDelay(minMs, maxMs) {
  return Math.round(minMs + Math.random() * (maxMs - minMs));
}

function framePath(action, index) {
  return `../assets/frames/${action}/${String(index).padStart(2, "0")}.png`;
}

function renderFrame() {
  const action = ACTIONS[currentAction] ? currentAction : "idle";
  const frameCount = ACTIONS[action].frames;
  frameEl.src = framePath(action, frameIndex % frameCount);
}

function showSpeech(text) {
  speechEl.textContent = text;
  speechEl.hidden = false;
  clearTimeout(speechTimer);
  speechTimer = setTimeout(() => {
    speechEl.hidden = true;
  }, 1400);
}

function setAction(action) {
  if (action === "work") {
    setWorkMode();
    return;
  }
  if (!ACTIONS[action]) return;
  currentMode = "normal";
  clearWorkTimers();
  playAction(action, ACTIONS[action].label);
}

function playAction(action, label) {
  currentAction = action;
  frameIndex = 0;
  clearInterval(timer);
  renderFrame();
  if (label) showSpeech(label);

  const delay = Math.round(1000 / ACTIONS[action].fps);
  timer = setInterval(() => {
    frameIndex += 1;
    renderFrame();
  }, delay);
}

function clearWorkTimers() {
  clearTimeout(workActionTimer);
  clearTimeout(workSpeechTimer);
  workActionTimer = null;
  workSpeechTimer = null;
}

function setWorkMode() {
  currentMode = "work";
  clearWorkTimers();
  playAction("running", "开工");
  scheduleWorkAction();
  scheduleWorkSpeech();
}

function scheduleWorkAction() {
  workActionTimer = setTimeout(() => {
    if (currentMode !== "work") return;
    playAction(randomItem(WORK_VARIANTS));
    scheduleWorkAction();
  }, randomDelay(4500, 9500));
}

function scheduleWorkSpeech() {
  workSpeechTimer = setTimeout(() => {
    if (currentMode !== "work") return;
    showSpeech(randomItem(WORK_PHRASES));
    scheduleWorkSpeech();
  }, randomDelay(7000, 16000));
}

window.addEventListener("dblclick", () => {
  const nextAction = currentAction === "waving" ? "idle" : "waving";
  setAction(nextAction);
});

window.addEventListener("mousedown", (event) => {
  if (event.button !== 0) return;
  if (event.target === resizeHandle) return;
  isDragging = true;
  lastPointer = { x: event.screenX, y: event.screenY };
});

window.addEventListener("mousemove", (event) => {
  if (!isDragging || !lastPointer) return;
  const nextPointer = { x: event.screenX, y: event.screenY };
  const delta = {
    x: nextPointer.x - lastPointer.x,
    y: nextPointer.y - lastPointer.y
  };
  lastPointer = nextPointer;
  if (isResizing) {
    window.pidanPet.resizeBy(delta);
    return;
  }
  window.pidanPet.dragMove(delta);
});

window.addEventListener("mouseup", () => {
  isDragging = false;
  isResizing = false;
  lastPointer = null;
});

window.addEventListener("mouseleave", () => {
  isDragging = false;
  isResizing = false;
  lastPointer = null;
});

resizeHandle.addEventListener("mousedown", (event) => {
  if (event.button !== 0) return;
  event.preventDefault();
  event.stopPropagation();
  isResizing = true;
  lastPointer = { x: event.screenX, y: event.screenY };
});

window.addEventListener("contextmenu", (event) => {
  event.preventDefault();
  window.pidanPet.requestMenu();
});

window.pidanPet.onAction(setAction);
window.pidanPet.onScale(() => renderFrame());

setAction("idle");
