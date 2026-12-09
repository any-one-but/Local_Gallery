/* No scrolling by mouse or trackpad (Jo, 2026-12-07). The grids are built to
   be moved through with the keys, a card or a row at a time; a wheel moves them
   at any speed and leaves the selection behind. Every wheel is stopped here,
   except in a text field (long text still scrolls under the cursor), anywhere
   in Variations (a sub-app worked with the mouse), and over a
   very tall or wide picture, whose viewer is laid out to be scrolled. Zooming
   a picture with the wheel or a pinch still works: the viewer reads the wheel
   itself before it reaches here. */
(function () {
  function wheelMayScroll(target) {
    var el = target && target.nodeType === 1 ? target : target && target.parentElement;
    if (!el || typeof el.closest !== "function") return false;
    if (el.closest("textarea, input, select, [contenteditable=''], [contenteditable='true']"))
      return true;
    if (el.closest("#variations")) return true; // Variations is worked with the mouse
    if (el.closest("#previewBody .mdPreview")) return true; // an open document
    return !!el.closest("#filePreviewViewport.tallScrollMode, #filePreviewViewport.wideScrollMode");
  }
  document.addEventListener(
    "wheel",
    function (e) {
      if (!wheelMayScroll(e.target)) e.preventDefault();
    },
    { passive: false },
  );
})();
