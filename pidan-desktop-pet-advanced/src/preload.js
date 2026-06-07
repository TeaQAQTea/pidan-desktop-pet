const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("pidanPet", {
  onAction: (handler) => ipcRenderer.on("pet:set-action", (_event, action) => handler(action)),
  onPet: (handler) => ipcRenderer.on("pet:set-pet", (_event, pet) => handler(pet)),
  onSpeech: (handler) => ipcRenderer.on("pet:say", (_event, text) => handler(text)),
  onScale: (handler) => ipcRenderer.on("pet:set-scale", (_event, scale) => handler(scale)),
  requestMenu: () => ipcRenderer.send("pet:request-menu"),
  reportVisibleActions: (actions) => ipcRenderer.send("pet:visible-actions", actions),
  dragMove: (delta) => ipcRenderer.send("pet:drag-move", delta),
  resizeBy: (delta) => ipcRenderer.send("pet:resize-by", delta),
  startResize: () => ipcRenderer.send("pet:resize-start"),
  endResize: () => ipcRenderer.send("pet:resize-end")
});
