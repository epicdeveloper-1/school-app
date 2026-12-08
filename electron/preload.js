const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("weeklyStrategy", {
  platform: process.platform,
  isDesktop: true,
  getItem: (key) => ipcRenderer.invoke("storage:get", key),
  setItem: (key, value) => ipcRenderer.invoke("storage:set", key, value),
  backupDaily: () => ipcRenderer.invoke("storage:backup-daily"),
  openExternal: (url) => ipcRenderer.invoke("shell:open-external", url),
  studyGetSettings: () => ipcRenderer.invoke("study:get-settings"),
  studySetApiKey: (key) => ipcRenderer.invoke("study:set-api-key", key),
  studyGenerateAi: (plan) => ipcRenderer.invoke("study:generate-ai", plan),
});
