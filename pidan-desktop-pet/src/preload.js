const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("pidanPet", {
  onAction: (handler) => ipcRenderer.on("pet:set-action", (_event, action) => handler(action)),
  onScale: (handler) => ipcRenderer.on("pet:set-scale", (_event, scale) => handler(scale)),
  requestMenu: () => ipcRenderer.send("pet:request-menu"),
  dragMove: (delta) => ipcRenderer.send("pet:drag-move", delta),
  resizeBy: (delta) => ipcRenderer.send("pet:resize-by", delta),
  startResize: () => ipcRenderer.send("pet:resize-start"),
  endResize: () => ipcRenderer.send("pet:resize-end")
});
