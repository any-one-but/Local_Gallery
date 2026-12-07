/* Host detection
   Recognises the Mac app around the page, and reports renderer errors that
   would otherwise vanish. */

/* =========================================================
       Host detection
       ========================================================= */
// This page runs inside the Mac app only, which hands it the door to its
// commands (electron/preload.js, used through lgInvoke in native.js). Opened
// as a plain web page it does not work: there is no browser version.
const LG_HOST_IS_APP = !!window.__lgIpc;

window.addEventListener("error", (event) => {
  try {
    const err = event?.error;
    const message =
      err && err.stack
        ? err.stack
        : String(event?.message || "Unknown renderer error");
    console.error("Global renderer error:", message);
  } catch {}
});
window.addEventListener("unhandledrejection", (event) => {
  try {
    const reason = event?.reason;
    const message =
      reason && reason.stack
        ? reason.stack
        : String(reason || "Unknown promise rejection");
    console.error("Unhandled promise rejection:", message);
  } catch {}
});
