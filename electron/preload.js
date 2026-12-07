// The one door between the page and the main process. The page calls it
// through lgInvoke (frontend/js/native.js).

"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("__lgIpc", {
  invoke(cmd, args) {
    return ipcRenderer.invoke("lg:invoke", String(cmd), args || {}).then((res) => {
      if (res && res.ok) return res.value;
      // Rejected with the message itself, the way Tauri rejects.
      throw res ? res.error : "no answer from the app";
    });
  },
});
