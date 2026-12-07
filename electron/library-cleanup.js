// Earlier versions wrote AI instructions, a tool for AI assistants and a
// status file into each library's hidden data folder. Those features are gone,
// so the app takes its own copies out again when a library opens. A file is
// removed only while it is still exactly the app's own (known by its opening
// lines); anything an AI assistant made there (guides, backups, journals,
// contact sheets) stays where it is.

"use strict";

const fsp = require("fs/promises");
const path = require("path");

const RETIRED_FILES = [
  { at: ["CLAUDE.md"], starts: "# CLAUDE.md -- working on this Local Gallery library" },
  { at: [".local-gallery", "CLAUDE.md"], starts: "# CLAUDE.md -- .local-gallery (Local Gallery's data)" },
  { at: [".local-gallery", "AI-INSTRUCTIONS.md"], starts: "# AI instructions -- working on a Local Gallery library" },
  { at: [".local-gallery", "ai", "lg.py"], starts: '#!/usr/bin/env python3\n"""lg.py -- read and change Local Gallery\'s Tags' },
  { at: [".local-gallery", "ai", "app-status.json"], starts: '{\n "app": "Local Gallery"' },
];

async function retire({ root }) {
  const lib = String(root || "");
  const removed = [];
  if (!lib) return removed;
  for (const old of RETIRED_FILES) {
    const target = path.join(lib, ...old.at);
    try {
      const text = await fsp.readFile(target, "utf8");
      if (!text.startsWith(old.starts)) continue;
      await fsp.unlink(target);
      removed.push(old.at.join("/"));
    } catch {}
  }
  return removed;
}

module.exports = { retire };
