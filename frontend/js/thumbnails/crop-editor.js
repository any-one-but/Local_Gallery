/* Crop editor (retired)
   The mouse crop editor, which no longer opens; then the thumbnail runtime
   reset. */

function closeThumbnailCropEditor() {
  if (!THUMB_CROP_EDITOR) return;
  const editorVideo = THUMB_CROP_EDITOR.querySelector
    ? THUMB_CROP_EDITOR.querySelector("video.thumbCropEditorPreviewFull")
    : null;
  if (editorVideo) {
    try {
      editorVideo.pause();
    } catch {}
    try {
      editorVideo.removeAttribute("src");
    } catch {}
    try {
      editorVideo.load();
    } catch {}
  }
  try {
    THUMB_CROP_EDITOR.remove();
  } catch {}
  THUMB_CROP_EDITOR = null;
}

function openThumbnailCropEditor(rec) {
  // The mouse-driven crop editor window has been removed; thumbnails are edited
  // with the keyboard (Cmd+arrows -- see handleThumbnailViewportArrowKey).
  return false;
}

resetThumbnailRuntimeStateV3();
