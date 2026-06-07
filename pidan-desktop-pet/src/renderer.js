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
const ACTION_RETURN_DELAY = 5200;
const WORK_PHRASES = [
  "我在认真干活",
  "这段我再看看",
  "马上就好",
  "脑子转起来了",
  "今天也要稳稳推进",
  "让我检查一下细节",
  "工作中，请轻轻摸鱼",
  "我有在努力",
  "键盘一响，我就上线",
  "这活儿有点意思",
  "我把注意力摆正了",
  "先别急，我们拆小一点",
  "这个地方值得多看一眼",
  "我正在巡逻细节",
  "进度条在心里往前走",
  "这一步可以更漂亮",
  "让我把思路捋顺",
  "我闻到了完成的味道",
  "专注模式，启动",
  "现在是认真时间",
  "你敲字，我助威",
  "这段逻辑有点精神",
  "我会守住这个窗口",
  "再推进一点点",
  "这不是卡住，是蓄力",
  "先把最小一步做完",
  "我在旁边帮你盯着",
  "细节正在排队接受检查",
  "今天也要把事情落地",
  "别怕慢，怕的是乱",
  "我觉得快成了",
  "这里可以稳稳过去",
  "保持节奏，很好",
  "让我装作很懂的样子",
  "工作气氛已经到位",
  "这个问题有破绽",
  "我们离答案更近了"
];

const AMBIENT_PHRASES = [
  "我在这里",
  "今天也很好",
  "要不要休息一下",
  "我陪你一会儿",
  "这一步慢慢来",
  "有我盯着呢",
  "保持一点点节奏",
  "做得很稳",
  "我刚刚眨了一下眼",
  "空气里有一点灵感",
  "你忙你的，我乖乖待着",
  "我没有发呆，我在观察",
  "今天适合完成一件小事",
  "先喝口水也算进度",
  "我觉得现在很有希望",
  "不要和空白页硬碰硬",
  "慢慢写，别吓到灵感",
  "我负责可爱，你负责厉害",
  "这个桌面归我巡视",
  "刚才那一下很有气势",
  "我在等一个漂亮操作",
  "如果累了，就眨眨眼",
  "小步前进也是前进",
  "我宣布现在适合开工",
  "让我安静地热闹一下",
  "有问题就拆开看看",
  "今天的你已经加载完成",
  "我觉得可以再试一次",
  "别急，事情会排好队",
  "我在旁边轻轻点头",
  "这个瞬间很适合保存",
  "注意力回来一点点就好",
  "我不是在偷懒，是在待机",
  "桌面风景不错",
  "下一步也许很简单",
  "我已经准备好鼓掌了",
  "先完成，再完美",
  "你看起来正在接近答案",
  "这件事值得一个小胜利",
  "我会假装没看见你摸鱼",
  "没关系，重新来一遍也行",
  "今天的节奏可以再轻一点",
  "我在认真陪伴",
  "如果思路跑远了，我帮你看门",
  "我们把麻烦揉小一点",
  "休息不是失败，是保存进度",
  "你已经比刚才更近了"
];

let currentAction = "idle";
let currentMode = "normal";
let frameIndex = 0;
let currentFrameSrc = "";
let timer = null;
let speechTimer = null;
let ambientSpeechTimer = null;
let actionReturnTimer = null;
let workActionTimer = null;
let workSpeechTimer = null;
let isDragging = false;
let isResizing = false;
let lastPointer = null;
let pendingResizeDelta = null;
let resizeFrameRequest = null;

function preloadFrames() {
  Object.entries(ACTIONS).forEach(([action, config]) => {
    for (let index = 0; index < config.frames; index += 1) {
      const image = new Image();
      image.src = framePath(action, index);
    }
  });
}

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
  const nextFrameSrc = framePath(action, frameIndex % frameCount);
  if (currentFrameSrc === nextFrameSrc) return;
  currentFrameSrc = nextFrameSrc;
  frameEl.src = nextFrameSrc;
}

function resizeByNextFrame(delta) {
  if (!pendingResizeDelta) {
    pendingResizeDelta = { x: 0, y: 0 };
  }
  pendingResizeDelta.x += delta.x;
  pendingResizeDelta.y += delta.y;

  if (resizeFrameRequest) return;
  resizeFrameRequest = requestAnimationFrame(() => {
    resizeFrameRequest = null;
    const nextDelta = pendingResizeDelta;
    pendingResizeDelta = null;
    window.pidanPet.resizeBy(nextDelta);
  });
}

function cancelPendingResize() {
  if (resizeFrameRequest) {
    cancelAnimationFrame(resizeFrameRequest);
    resizeFrameRequest = null;
  }
  pendingResizeDelta = null;
}

function showSpeech(text) {
  speechEl.textContent = text;
  speechEl.hidden = false;
  clearTimeout(speechTimer);
  speechTimer = setTimeout(() => {
    speechEl.hidden = true;
  }, 2600);
}

function setAction(action) {
  if (action === "work") {
    clearActionReturnTimer();
    setWorkMode();
    return;
  }
  if (!ACTIONS[action]) return;
  currentMode = "normal";
  clearWorkTimers();
  clearActionReturnTimer();
  playAction(action, ACTIONS[action].label);

  if (action !== "idle") {
    scheduleActionReturn();
  }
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

function clearActionReturnTimer() {
  clearTimeout(actionReturnTimer);
  actionReturnTimer = null;
}

function scheduleActionReturn() {
  actionReturnTimer = setTimeout(() => {
    if (currentMode !== "normal") return;
    if (isDragging || isResizing) {
      scheduleActionReturn();
      return;
    }
    setAction("idle");
  }, ACTION_RETURN_DELAY);
}

function setWorkMode() {
  if (currentMode === "work") {
    showSpeech(randomItem(WORK_PHRASES));
    return;
  }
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
  }, randomDelay(4500, 9000));
}

function scheduleAmbientSpeech() {
  clearTimeout(ambientSpeechTimer);
  ambientSpeechTimer = setTimeout(() => {
    if (currentMode !== "work" && !isDragging && !isResizing) {
      showSpeech(randomItem(AMBIENT_PHRASES));
    }
    scheduleAmbientSpeech();
  }, randomDelay(3500, 9000));
}

window.addEventListener("dblclick", () => {
  const nextAction = currentAction === "waving" ? "idle" : "waving";
  setAction(nextAction);
});

window.addEventListener("mousedown", (event) => {
  if (event.button !== 0) return;
  if (resizeHandle.contains(event.target)) return;
  window.pidanPet.endResize();
  isResizing = false;
  isDragging = true;
  lastPointer = { x: event.screenX, y: event.screenY };
});

window.addEventListener("mousemove", (event) => {
  if ((!isDragging && !isResizing) || !lastPointer) return;
  const nextPointer = { x: event.screenX, y: event.screenY };
  const delta = {
    x: nextPointer.x - lastPointer.x,
    y: nextPointer.y - lastPointer.y
  };
  lastPointer = nextPointer;
  if (isResizing) {
    resizeByNextFrame(delta);
    return;
  }
  window.pidanPet.dragMove(delta);
});

window.addEventListener("mouseup", () => {
  isDragging = false;
  cancelPendingResize();
  if (isResizing) window.pidanPet.endResize();
  isResizing = false;
  lastPointer = null;
});

window.addEventListener("mouseleave", () => {
  isDragging = false;
  cancelPendingResize();
  if (isResizing) window.pidanPet.endResize();
  isResizing = false;
  lastPointer = null;
});

window.addEventListener("blur", () => {
  isDragging = false;
  cancelPendingResize();
  if (isResizing) window.pidanPet.endResize();
  isResizing = false;
  lastPointer = null;
});

resizeHandle.addEventListener("mousedown", (event) => {
  if (event.button !== 0) return;
  event.preventDefault();
  event.stopPropagation();
  isDragging = false;
  isResizing = true;
  lastPointer = { x: event.screenX, y: event.screenY };
  window.pidanPet.endResize();
});

window.addEventListener("contextmenu", (event) => {
  event.preventDefault();
  window.pidanPet.requestMenu();
});

window.pidanPet.onAction(setAction);
window.pidanPet.onScale(() => {});

preloadFrames();
setAction("idle");
scheduleAmbientSpeech();
