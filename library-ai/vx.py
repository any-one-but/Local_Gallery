#!/usr/bin/env python3
"""vx.py -- read and edit Local Gallery's Variations (the prompt composer) from outside the app.

Made for AI assistants. The instructions are
.local-gallery/VARIATIONS-AI-INSTRUCTIONS.md (run `python3 vx.py guide` to print them).
Start with:

    python3 vx.py status
    python3 vx.py show
    python3 vx.py --help

Every change is checked first and written all or nothing; a backup of the
document is kept before each change (`undo` puts it back), and every change is
logged in .local-gallery/ai/journal.jsonl. Local Gallery picks the change up
within a couple of seconds when Variations has been opened, and reads it the
next time Variations is opened when it has not.

The rules here mirror the app's own (frontend/js/variations/store.js,
prompt.js, actions.js): what reaches the prompt, word banks, notes,
conditions, arrangements and takes are worked out exactly as the app works
them out, so `vx.py prompt` prints what the app's Copy button would copy.
Change the two together.

Only the Python standard library is used (3.8 or newer).

This file is written into each library by the app (from library-ai/ in the
app's source); edits made to the copy in a library are replaced.
"""

import argparse
import copy
import datetime
import difflib
import gzip
import hashlib
import json
import os
import random
import re
import sys
import time
import uuid
from pathlib import Path

TOOL_VERSION = 1

META_DIR = ".local-gallery"
AI_DIR = "ai"
DOC_NAME = "variations.json"
INSTRUCTIONS_FILE = "VARIATIONS-AI-INSTRUCTIONS.md"
NULL_ID = "__null__"
GROUP_JOIN = " "
BACKUPS_KEPT = 40
APP_FRESH_SECONDS = 35
APP_WAIT_SECONDS = 8


class Refused(Exception):
    pass


class Busy(Exception):
    pass


# --- small things -------------------------------------------------------------

_B36 = "0123456789abcdefghijklmnopqrstuvwxyz"


def now_ms():
    return int(time.time() * 1000)


def stamp():
    return datetime.datetime.now().strftime("%Y%m%d-%H%M%S")


def b36(n):
    out = ""
    while True:
        n, r = divmod(n, 36)
        out = _B36[r] + out
        if not n:
            return out


def uid(prefix):
    """The app's own id shape: prefix_ + 7 random + 3 from the clock."""
    return prefix + "_" + "".join(random.choice(_B36) for _ in range(7)) + b36(now_ms())[-3:]


def sha256_bytes(b):
    return hashlib.sha256(b).hexdigest()


def plural(n, word, words=None):
    return f"{n} {word if n == 1 else (words or word + 's')}"


def q(s):
    return "'" + str(s) + "'"


def snippet(text, n=70):
    t = re.sub(r"\s+", " ", text or "").strip()
    return (t[: n - 1] + "…") if len(t) > n else (t or "—")


def truthy(x):
    if isinstance(x, bool):
        return x
    if x is None:
        return None
    s = str(x).strip().lower()
    if s in ("1", "true", "yes", "on", "y"):
        return True
    if s in ("0", "false", "no", "off", "n"):
        return False
    raise Refused(f"{q(x)} is not true or false.")


def is_str(x):
    return isinstance(x, str)


# --- the document's shape (store.js) --------------------------------------------


def make_version(name, text):
    t = now_ms()
    return {"id": uid("s"), "name": name or "1", "text": text or "", "conditions": [], "createdAt": t, "updatedAt": t}


def make_variant(name, text):
    s = make_version("1", text or "")
    t = now_ms()
    return {"id": uid("v"), "name": name or "v1", "versions": [s], "activeVersionId": s["id"], "conditions": [], "createdAt": t, "updatedAt": t}


def bank_name_from(raw):
    s = re.sub(r"[^A-Z0-9]+", "_", str(raw or "").upper())
    return re.sub(r"^_+|_+$", "", s)[:48]


def make_word(text):
    return {"id": uid("w"), "text": text or ""}


def make_bank(name, words):
    ws = words if words else [make_word("")]
    return {"id": uid("k"), "name": bank_name_from(name) or "BANK", "words": ws, "activeWordId": ws[0]["id"], "createdAt": now_ms()}


def make_block(label, variants):
    vs = variants if variants else [make_variant("v1", "")]
    return {
        "id": uid("b"), "label": label or "Untitled", "enabled": True, "collapsed": False,
        "variants": vs, "activeVariantId": vs[0]["id"], "compareId": None,
        "groupId": None, "conditions": [],
    }


def make_arrangement(name):
    t = now_ms()
    return {"id": uid("a"), "name": name or "a1", "picks": {}, "off": [], "createdAt": t, "updatedAt": t}


def make_group(label):
    a = make_arrangement("a1")
    return {"id": uid("g"), "label": label or "Group", "enabled": True, "collapsed": False, "variants": [a], "activeVariantId": a["id"], "conditions": []}


def make_project(name, blocks=None, groups=None):
    t = now_ms()
    return {
        "id": uid("p"), "name": name or "Untitled prompt",
        "createdAt": t, "updatedAt": t,
        "includeLabels": False,
        "blocks": blocks or [make_block("Section", None)],
        "groups": groups or [],
        "banks": [],
        "takes": [],
    }


def version_id_is_valid(v, vid):
    return vid == NULL_ID or bool(v and any(x["id"] == vid for x in v.get("versions") or []))


def id_list(x):
    return [s for s in x if is_str(s)] if isinstance(x, list) else []


def normalize_conditions(raw):
    if not isinstance(raw, list):
        return []
    out = []
    for c in raw:
        if not (isinstance(c, dict) and is_str(c.get("sourceId")) and c["sourceId"]):
            continue
        req = c.get("require") if isinstance(c.get("require"), dict) else {}
        out.append({
            "id": c["id"] if is_str(c.get("id")) and c["id"] else uid("c"),
            "sourceType": "group" if c.get("sourceType") == "group" else "block",
            "sourceId": c["sourceId"],
            "require": {
                "variantIds": id_list(req.get("variantIds")),
                "versionIds": id_list(req.get("versionIds")),
                "arrangementIds": id_list(req.get("arrangementIds")),
                "enabled": req["enabled"] if isinstance(req.get("enabled"), bool) else None,
            },
        })
    return out


def normalize(s):
    """store.js normalize(): the app's one migration point, so a document
    read here means what it means in the app."""
    s["projects"] = [normalize_project(p) for p in s.get("projects") or [] if p]
    if not s["projects"]:
        raise Refused("The Variations document has no projects.")
    if not any(p["id"] == s.get("activeProjectId") for p in s["projects"]):
        s["activeProjectId"] = s["projects"][0]["id"]
    return s


def normalize_project(p):
    p["id"] = p.get("id") or uid("p")
    p["name"] = p["name"] if is_str(p.get("name")) else "Untitled prompt"
    p["includeLabels"] = bool(p.get("includeLabels"))
    p["takes"] = p["takes"] if isinstance(p.get("takes"), list) else []
    blocks = []
    for b in p.get("blocks") if isinstance(p.get("blocks"), list) else []:
        if not b:
            continue
        b["id"] = b.get("id") or uid("b")
        b["label"] = b["label"] if is_str(b.get("label")) else "Untitled"
        b["enabled"] = b.get("enabled") is not False
        b["collapsed"] = bool(b.get("collapsed"))
        b["groupId"] = b["groupId"] if is_str(b.get("groupId")) else None
        b["conditions"] = normalize_conditions(b.get("conditions"))
        variants = []
        for v in b.get("variants") if isinstance(b.get("variants"), list) else []:
            if not v:
                continue
            versions = [x for x in v["versions"] if x] if isinstance(v.get("versions"), list) else None
            if not versions:
                versions = [make_version("1", v["text"] if is_str(v.get("text")) else "")]
            else:
                versions = [{
                    "id": x.get("id") or uid("s"),
                    "name": x["name"] if is_str(x.get("name")) else "1",
                    "text": x["text"] if is_str(x.get("text")) else "",
                    "conditions": normalize_conditions(x.get("conditions")),
                    "createdAt": x.get("createdAt") or now_ms(), "updatedAt": x.get("updatedAt") or now_ms(),
                } for x in versions]
            out = {
                "id": v.get("id") or uid("v"),
                "name": v["name"] if is_str(v.get("name")) else "v",
                "versions": versions,
                "activeVersionId": v.get("activeVersionId"),
                "conditions": normalize_conditions(v.get("conditions")),
                "createdAt": v.get("createdAt") or now_ms(), "updatedAt": v.get("updatedAt") or now_ms(),
            }
            if not version_id_is_valid(out, out["activeVersionId"]):
                out["activeVersionId"] = versions[0]["id"]
            variants.append(out)
        b["variants"] = variants or [make_variant("v1", "")]
        if not any(v["id"] == b.get("activeVariantId") for v in b["variants"]):
            b["activeVariantId"] = b["variants"][0]["id"]
        if b.get("compareId") and not any(v["id"] == b["compareId"] for v in b["variants"]):
            b["compareId"] = None
        blocks.append(b)
    p["blocks"] = blocks or [make_block("Section", None)]

    groups = []
    for g in p.get("groups") if isinstance(p.get("groups"), list) else []:
        if not g:
            continue
        g["id"] = g.get("id") or uid("g")
        g["label"] = g["label"] if is_str(g.get("label")) else "Group"
        g["enabled"] = g.get("enabled") is not False
        g["collapsed"] = bool(g.get("collapsed"))
        g["conditions"] = normalize_conditions(g.get("conditions"))
        g["variants"] = [{
            "id": a.get("id") or uid("a"),
            "name": a["name"] if is_str(a.get("name")) else "a",
            "picks": a["picks"] if isinstance(a.get("picks"), dict) else {},
            "off": [x for x in a["off"] if is_str(x)] if isinstance(a.get("off"), list) else [],
            "createdAt": a.get("createdAt") or now_ms(), "updatedAt": a.get("updatedAt") or now_ms(),
        } for a in (g.get("variants") if isinstance(g.get("variants"), list) else []) if a]
        if not g["variants"]:
            g["variants"] = [make_arrangement("a1")]
        if not any(a["id"] == g.get("activeVariantId") for a in g["variants"]):
            g["activeVariantId"] = g["variants"][0]["id"]
        groups.append(g)
    p["groups"] = groups
    gids = {g["id"] for g in groups}
    for b in p["blocks"]:
        if b["groupId"] and b["groupId"] not in gids:
            b["groupId"] = None
    p["groups"] = [g for g in groups if any(b["groupId"] == g["id"] for b in p["blocks"])]
    live = {g["id"] for g in p["groups"]}
    for b in p["blocks"]:
        if b["groupId"] and b["groupId"] not in live:
            b["groupId"] = None

    for g in p["groups"]:
        members = {b["id"] for b in p["blocks"] if b["groupId"] == g["id"]}
        for a in g["variants"]:
            picks = {}
            for bid, raw in a["picks"].items():
                if bid not in members:
                    continue
                b = next((x for x in p["blocks"] if x["id"] == bid), None)
                if not b:
                    continue
                vid = raw if is_str(raw) else (raw.get("v") if isinstance(raw, dict) else None)
                variant = next((v for v in b["variants"] if v["id"] == vid), None)
                if not variant:
                    continue
                ver = raw.get("ver") if isinstance(raw, dict) else None
                picks[bid] = {"v": variant["id"], "ver": ver if version_id_is_valid(variant, ver) else None}
            a["picks"] = picks
            a["off"] = [x for x in a["off"] if x in members]
    normalize_group_order(p)
    prune_condition_sources(p)

    seen = set()
    banks = []
    for k in p.get("banks") if isinstance(p.get("banks"), list) else []:
        if not k:
            continue
        k["id"] = k.get("id") or uid("k")
        k["name"] = bank_name_from(k.get("name")) or "BANK"
        name, n = k["name"], 2
        while name in seen:
            name = k["name"] + "_" + str(n)
            n += 1
        k["name"] = name
        seen.add(name)
        k["words"] = [{"id": w.get("id") or uid("w"), "text": w["text"] if is_str(w.get("text")) else ""}
                      for w in (k["words"] if isinstance(k.get("words"), list) else []) if w]
        if not k["words"]:
            k["words"] = [make_word("")]
        if not any(w["id"] == k.get("activeWordId") for w in k["words"]):
            k["activeWordId"] = k["words"][0]["id"]
        k["createdAt"] = k.get("createdAt") or now_ms()
        banks.append(k)
    p["banks"] = banks

    takes = []
    for t in p["takes"]:
        if not t:
            continue
        t["id"] = t.get("id") or uid("t")
        t["name"] = t["name"] if is_str(t.get("name")) else "Take"
        t["createdAt"] = t.get("createdAt") or now_ms()
        if not isinstance(t.get("blocks"), dict):
            picks = t["picks"] if isinstance(t.get("picks"), dict) else {}
            disabled = t["disabled"] if isinstance(t.get("disabled"), list) else []
            blocks = {bid: {"v": picks[bid], "on": bid not in disabled} for bid in picks}
            for bid in disabled:
                blocks.setdefault(bid, {"v": None, "on": False})
            t["blocks"] = blocks
        t.pop("picks", None)
        t.pop("disabled", None)
        if not isinstance(t.get("groups"), dict):
            t["groups"] = {}
        if not isinstance(t.get("banks"), dict):
            t["banks"] = {}
        kept = {}
        for b in p["blocks"]:
            r = t["blocks"].get(b["id"])
            if not isinstance(r, dict):
                continue
            variant = next((v for v in b["variants"] if v["id"] == r.get("v")), None)
            kept[b["id"]] = {
                "v": variant["id"] if variant else None,
                "ver": r.get("ver") if variant and version_id_is_valid(variant, r.get("ver")) else None,
                "on": bool(r.get("on")),
            }
        t["blocks"] = kept
        kg = {}
        for g in p["groups"]:
            r = t["groups"].get(g["id"])
            if not isinstance(r, dict):
                continue
            kg[g["id"]] = {"v": r.get("v") if any(a["id"] == r.get("v") for a in g["variants"]) else None, "on": bool(r.get("on"))}
        t["groups"] = kg
        kb = {}
        for k in p["banks"]:
            wid = t["banks"].get(k["id"])
            if is_str(wid) and any(w["id"] == wid for w in k["words"]):
                kb[k["id"]] = wid
        t["banks"] = kb
        takes.append(t)
    p["takes"] = takes
    return p


def normalize_group_order(p):
    out, done = [], set()
    for b in p["blocks"]:
        if not b.get("groupId"):
            out.append(b)
            continue
        if b["groupId"] in done:
            continue
        done.add(b["groupId"])
        out += [m for m in p["blocks"] if m.get("groupId") == b["groupId"]]
    p["blocks"] = out


def condition_hosts(p):
    out = []
    for b in p["blocks"]:
        out.append(b)
        for v in b["variants"]:
            out.append(v)
            out += v["versions"]
    out += p.get("groups") or []
    return out


def remap_conditions(lst, maps):
    out = []
    for c in lst or []:
        req = c["require"]
        out.append({
            "id": uid("c"),
            "sourceType": c["sourceType"],
            "sourceId": (maps["g"] if c["sourceType"] == "group" else maps["b"]).get(c["sourceId"], c["sourceId"]),
            "require": {
                "variantIds": [maps["v"].get(i, i) for i in req.get("variantIds") or []],
                "versionIds": [maps["s"].get(i, i) for i in req.get("versionIds") or []],
                "arrangementIds": [maps["a"].get(i, i) for i in req.get("arrangementIds") or []],
                "enabled": req.get("enabled"),
            },
        })
    return out


def prune_condition_sources(p):
    blocks = {b["id"] for b in p["blocks"]}
    groups = {g["id"] for g in p.get("groups") or []}
    variants, versions, arrangements = set(), set(), set()
    for b in p["blocks"]:
        for v in b["variants"]:
            variants.add(v["id"])
            versions.update(x["id"] for x in v["versions"])
    for g in p.get("groups") or []:
        arrangements.update(a["id"] for a in g["variants"])
    live = {"variantIds": variants, "versionIds": versions, "arrangementIds": arrangements}
    for item in condition_hosts(p):
        if not item.get("conditions"):
            continue
        kept_conds = []
        for c in item["conditions"]:
            if not (c["sourceId"] in (groups if c["sourceType"] == "group" else blocks)):
                continue
            req = c["require"]
            kept = {key: [i for i in req[key] if i in live[key]] for key in live}
            if any(req[key] and not kept[key] for key in kept):
                continue
            req.update(kept)
            if req["variantIds"] or req["versionIds"] or req["arrangementIds"] or isinstance(req.get("enabled"), bool):
                kept_conds.append(c)
        item["conditions"] = kept_conds


def drop_empty_groups(p):
    dead = [g["id"] for g in p["groups"] if not any(b.get("groupId") == g["id"] for b in p["blocks"])]
    if not dead:
        return
    p["groups"] = [g for g in p["groups"] if g["id"] not in dead]
    for t in p["takes"]:
        for gid in dead:
            t["groups"].pop(gid, None)
    prune_condition_sources(p)


def stack_units(p):
    units, i, blocks = [], 0, p["blocks"]
    while i < len(blocks):
        b = blocks[i]
        g = next((x for x in p["groups"] if x["id"] == b.get("groupId")), None) if b.get("groupId") else None
        if not g:
            units.append({"kind": "block", "block": b})
            i += 1
            continue
        run = []
        while i < len(blocks) and blocks[i].get("groupId") == g["id"]:
            run.append(blocks[i])
            i += 1
        units.append({"kind": "group", "group": g, "blocks": run})
    return units


def active_variant(b):
    return next((v for v in b["variants"] if v["id"] == b["activeVariantId"]), b["variants"][0])


def active_version(v):
    if not v or v.get("activeVersionId") == NULL_ID:
        return None
    return next((x for x in v["versions"] if x["id"] == v["activeVersionId"]), v["versions"][0])


def version_is_null(v):
    return bool(v) and v.get("activeVersionId") == NULL_ID


def active_arrangement(g):
    return next((a for a in g["variants"] if a["id"] == g["activeVariantId"]), g["variants"][0])


def members_of(p, g):
    return [b for b in p["blocks"] if b.get("groupId") == g["id"]]


def group_of(p, b):
    gid = b.get("groupId")
    return next((g for g in p["groups"] if g["id"] == gid), None) if gid else None


def active_word(k):
    return next((w for w in k["words"] if w["id"] == k["activeWordId"]), k["words"][0])


# --- what reaches the prompt (store.js + prompt.js) ------------------------------


class Ev:
    """depOff and everything that reads through it, cached for one pass the
    way the app caches it for one render."""

    def __init__(self, p):
        self.p = p
        self.cache = {}
        self.busy = set()

    def dep_off(self, item):
        conds = item.get("conditions") if item else None
        if not conds:
            return False
        iid = item["id"]
        if iid in self.cache:
            return self.cache[iid]
        if iid in self.busy:
            return False  # a cycle: treated as satisfied
        self.busy.add(iid)
        try:
            out = not all(self.passes(c) for c in conds)
        finally:
            self.busy.discard(iid)
        self.cache[iid] = out
        return out

    def passes(self, c):
        p = self.p
        req = c["require"]
        if c["sourceType"] == "group":
            g = next((x for x in p["groups"] if x["id"] == c["sourceId"]), None)
            if not g:
                return True
            want = req["arrangementIds"]
            if want and g["activeVariantId"] not in want:
                return False
            if isinstance(req.get("enabled"), bool) and self.group_included(g) != req["enabled"]:
                return False
            return True
        b = next((x for x in p["blocks"] if x["id"] == c["sourceId"]), None)
        if not b:
            return True
        want_v, want_s = req["variantIds"], req["versionIds"]
        if want_v or want_s:
            v = self.effective_variant(b)
            s = self.effective_version(v) if v else None
            ok = (want_v and v and v["id"] in want_v) or (want_s and s and s["id"] in want_s)
            if not ok:
                return False
        if isinstance(req.get("enabled"), bool) and self.block_included(b) != req["enabled"]:
            return False
        return True

    def effective_variant(self, b):
        av = active_variant(b)
        if not av or not self.dep_off(av):
            return av
        return next((v for v in b["variants"] if not self.dep_off(v)), None)

    def effective_version(self, v):
        if not v:
            return None
        s = active_version(v)
        if not s or not self.dep_off(s):
            return s
        return next((x for x in v["versions"] if not self.dep_off(x)), None)

    def effective_text(self, b):
        s = self.effective_version(self.effective_variant(b))
        return s["text"] if s else ""

    def group_included(self, g):
        return bool(g) and bool(g["enabled"]) and not self.dep_off(g)

    def block_included(self, b):
        if not b["enabled"] or self.dep_off(b):
            return False
        g = group_of(self.p, b)
        return not g or self.group_included(g)


def split_notes(text):
    lines = ("" if text is None else str(text)).split("\n")
    prompt, notes = [], []
    state = {"open": False, "buf": None}

    def close_buf():
        if state["buf"] and "\n".join(state["buf"]).strip():
            notes.append("\n".join(state["buf"]))
        state["buf"] = None

    for line in lines:
        solo = line.strip() == "//"
        if state["open"]:
            if solo:
                close_buf()
                state["open"] = False
                continue
            state["buf"].append(line)
            continue
        if solo:
            state["open"] = True
            state["buf"] = []
            continue
        if re.match(r"^\s*//", line):
            body = re.sub(r"^\s*//\s?", "", line, count=1)
            if body.strip():
                notes.append(body)
            continue
        prompt.append(line)
    unclosed = state["open"]
    close_buf()
    return {"prompt": "\n".join(prompt), "notes": notes, "unclosed": unclosed}


def strip_notes(text):
    return split_notes(text)["prompt"]


def bank_regex(names):
    return re.compile("(^|[^A-Z0-9_])(" + "|".join(re.escape(n) for n in names) + ")(?![A-Z0-9_])")


def bank_segments(p, text):
    banks = p.get("banks") or []
    if not banks or not text:
        return [{"text": text or ""}]
    by_name = {}
    for k in banks:
        by_name[k["name"]] = k
    names = sorted([k["name"] for k in banks if k["name"]], key=len, reverse=True)
    if not names:
        return [{"text": text}]
    out, last = [], 0
    for m in bank_regex(names).finditer(text):
        bank = by_name.get(m.group(2))
        word = active_word(bank) if bank else None
        hit = m.start() + len(m.group(1))
        if not word or not word["text"].strip():
            continue
        if hit > last:
            out.append({"text": text[last:hit]})
        out.append({"text": word["text"], "bank": bank["name"]})
        last = hit + len(m.group(2))
    if last < len(text):
        out.append({"text": text[last:]})
    return out or [{"text": text}]


def prompt_units(p):
    ev = Ev(p)
    out = []

    def part(b):
        raw = strip_notes(ev.effective_text(b)).strip()
        segs = bank_segments(p, raw)
        return {"blockId": b["id"], "label": b["label"], "raw": raw, "text": "".join(s["text"] for s in segs)}

    for u in stack_units(p):
        if u["kind"] == "group":
            g = u["group"]
            if not ev.group_included(g):
                continue
            parts = [x for x in (part(b) for b in u["blocks"] if ev.block_included(b)) if x["text"]]
            if not parts:
                continue
            out.append({"kind": "group", "id": g["id"], "label": g["label"],
                        "heading": "## " + g["label"] if p["includeLabels"] else "", "parts": parts})
            continue
        b = u["block"]
        if not ev.block_included(b):
            continue
        pt = part(b)
        heading = "## " + b["label"] if p["includeLabels"] else ""
        if not pt["text"] and not heading:
            continue
        out.append({"kind": "block", "id": b["id"], "label": b["label"], "heading": heading, "parts": [pt]})
    return out


def assemble(p):
    return "\n\n".join(
        (u["heading"] + "\n" if u["heading"] else "") + GROUP_JOIN.join(x["text"] for x in u["parts"])
        for u in prompt_units(p)
    )


def count_words(t):
    return len(t.split()) if t.strip() else 0


# --- arrangements, takes (store.js + actions.js) ---------------------------------


def apply_arrangement(p, g):
    a = active_arrangement(g)
    for b in members_of(p, g):
        want = a["picks"].get(b["id"])
        if want and want.get("v"):
            variant = next((v for v in b["variants"] if v["id"] == want["v"]), None)
            if variant:
                b["activeVariantId"] = variant["id"]
                if want.get("ver") and version_id_is_valid(variant, want["ver"]):
                    variant["activeVersionId"] = want["ver"]
        b["enabled"] = b["id"] in a["picks"] and b["id"] not in a["off"]


def sync_active_arrangements(p):
    for g in p["groups"]:
        a = active_arrangement(g)
        picks, off = {}, []
        for b in members_of(p, g):
            variant = active_variant(b)
            picks[b["id"]] = {"v": b["activeVariantId"], "ver": variant["activeVersionId"] if variant else None}
            if not b["enabled"]:
                off.append(b["id"])
        if a["picks"] == picks and a["off"] == off:
            continue
        a["picks"], a["off"], a["updatedAt"] = picks, off, now_ms()


def touch(p):
    sync_active_arrangements(p)
    p["updatedAt"] = now_ms()


def resolve_take(t, p):
    blocks, groups, banks = {}, {}, {}
    for b in p["blocks"]:
        r = (t.get("blocks") or {}).get(b["id"])
        variant = None
        if r and r.get("v"):
            variant = next((v for v in b["variants"] if v["id"] == r["v"]), None)
        variant = variant or active_variant(b)
        blocks[b["id"]] = {
            "known": bool(r), "on": bool(r and r.get("on")),
            "v": variant["id"] if variant else None,
            "ver": r["ver"] if (r and r.get("ver") and variant and version_id_is_valid(variant, r["ver"]))
            else (variant["activeVersionId"] if variant else None),
        }
    for g in p["groups"]:
        r = (t.get("groups") or {}).get(g["id"])
        groups[g["id"]] = {
            "known": bool(r),
            "on": bool(r.get("on")) if r else any(b.get("groupId") == g["id"] and blocks[b["id"]]["on"] for b in p["blocks"]),
            "v": r["v"] if (r and r.get("v") and any(a["id"] == r["v"] for a in g["variants"])) else g["activeVariantId"],
        }
    for k in p.get("banks") or []:
        wid = (t.get("banks") or {}).get(k["id"])
        known = bool(wid and any(w["id"] == wid for w in k["words"]))
        banks[k["id"]] = {"known": known, "w": wid if known else k["activeWordId"]}
    return {"blocks": blocks, "groups": groups, "banks": banks}


def capture_take_state(p):
    blocks = {}
    for b in p["blocks"]:
        v = active_variant(b)
        blocks[b["id"]] = {"v": b["activeVariantId"], "ver": v["activeVersionId"] if v else None, "on": bool(b["enabled"])}
    groups = {g["id"]: {"v": g["activeVariantId"], "on": bool(g["enabled"])} for g in p["groups"]}
    banks = {k["id"]: k["activeWordId"] for k in p.get("banks") or []}
    return {"blocks": blocks, "groups": groups, "banks": banks}


def apply_take_to(p, t):
    res = resolve_take(t, p)
    for g in p["groups"]:
        r = res["groups"][g["id"]]
        g["enabled"] = r["on"]
        g["activeVariantId"] = r["v"]
    for b in p["blocks"]:
        r = res["blocks"][b["id"]]
        b["enabled"] = r["on"]
        if r["v"] and any(v["id"] == r["v"] for v in b["variants"]):
            b["activeVariantId"] = r["v"]
        variant = active_variant(b)
        if variant and r["ver"] and version_id_is_valid(variant, r["ver"]):
            variant["activeVersionId"] = r["ver"]
    for k in p.get("banks") or []:
        r = res["banks"].get(k["id"])
        if r and r["w"] and any(w["id"] == r["w"] for w in k["words"]):
            k["activeWordId"] = r["w"]
    touch(p)
    return sum(1 for b in p["blocks"] if not res["blocks"][b["id"]]["known"])


# --- copies (actions.js) -----------------------------------------------------------


def next_numbered(names, name, default):
    base = re.sub(r"\s+\d+$", "", str(name or default))
    n = 2
    taken = set(names)
    while f"{base} {n}" in taken:
        n += 1
    return f"{base} {n}"


def free_name(names, wanted, default):
    """wanted if nobody has it, else "<wanted> 2", "<wanted> 3"..."""
    w = str(wanted or default)
    return w if w not in set(names) else next_numbered(names, w, default)


def fork_variant(b, src, name=None):
    c = copy.deepcopy(src)
    c["id"] = uid("v")
    c["name"] = name or next_numbered([v["name"] for v in b["variants"]], src["name"], "v")
    smap = {}
    for s in c["versions"]:
        old = s["id"]
        s["id"] = uid("s")
        smap[old] = s["id"]
    if not c["versions"]:
        c["versions"] = [make_version("1", "")]
    c["activeVersionId"] = smap.get(src["activeVersionId"]) or (NULL_ID if src["activeVersionId"] == NULL_ID else c["versions"][0]["id"])
    c["createdAt"] = c["updatedAt"] = now_ms()
    return c


def duplicate_block(p, src, label=None):
    c = copy.deepcopy(src)
    c["id"] = uid("b")
    c["label"] = label or src["label"] + " copy"
    vmap, smap = {}, {}
    for v in c["variants"]:
        old = v["id"]
        v["id"] = uid("v")
        vmap[old] = v["id"]
        for s in v["versions"]:
            olds = s["id"]
            s["id"] = uid("s")
            smap[olds] = s["id"]
        if v["activeVersionId"] != NULL_ID:
            v["activeVersionId"] = smap.get(v["activeVersionId"]) or v["versions"][0]["id"]
    c["activeVariantId"] = vmap.get(c["activeVariantId"]) or c["variants"][0]["id"]
    c["compareId"] = vmap.get(c.get("compareId")) if c.get("compareId") else None
    self_maps = {"b": {}, "v": {}, "s": {}, "g": {}, "a": {}}
    for item in condition_hosts({"blocks": [c], "groups": []}):
        item["conditions"] = remap_conditions(item.get("conditions"), self_maps)
    return c


def duplicate_project(state, src, name=None):
    c = copy.deepcopy(src)
    c["id"] = uid("p")
    c["name"] = name or src["name"] + " copy"
    c["createdAt"] = c["updatedAt"] = now_ms()
    vmap, bmap, gmap, amap, smap, kmap, wmap = {}, {}, {}, {}, {}, {}, {}
    for g in c["groups"]:
        old = g["id"]
        g["id"] = uid("g")
        gmap[old] = g["id"]
        for a in g["variants"]:
            olda = a["id"]
            a["id"] = uid("a")
            amap[olda] = a["id"]
        g["activeVariantId"] = amap.get(g["activeVariantId"]) or g["variants"][0]["id"]
    for k in c["banks"]:
        old = k["id"]
        k["id"] = uid("k")
        kmap[old] = k["id"]
        for w in k["words"]:
            oldw = w["id"]
            w["id"] = uid("w")
            wmap[oldw] = w["id"]
        k["activeWordId"] = wmap.get(k["activeWordId"]) or k["words"][0]["id"]
    for b in c["blocks"]:
        old = b["id"]
        b["id"] = uid("b")
        bmap[old] = b["id"]
        for v in b["variants"]:
            oldv = v["id"]
            v["id"] = uid("v")
            vmap[oldv] = v["id"]
            for s in v["versions"]:
                olds = s["id"]
                s["id"] = uid("s")
                smap[olds] = s["id"]
            if v["activeVersionId"] != NULL_ID:
                v["activeVersionId"] = smap.get(v["activeVersionId"]) or v["versions"][0]["id"]
        b["activeVariantId"] = vmap.get(b["activeVariantId"]) or b["variants"][0]["id"]
        b["compareId"] = vmap.get(b["compareId"]) if b.get("compareId") else None
        b["groupId"] = gmap.get(b["groupId"]) if b.get("groupId") else None
    for g in c["groups"]:
        for a in g["variants"]:
            picks = {}
            for k, pick in a["picks"].items():
                if k not in bmap or not pick or pick.get("v") not in vmap:
                    continue
                picks[bmap[k]] = {"v": vmap[pick["v"]], "ver": smap.get(pick["ver"]) if pick.get("ver") else None}
            a["picks"] = picks
            a["off"] = [bmap[k] for k in a.get("off") or [] if k in bmap]
    maps = {"b": bmap, "v": vmap, "s": smap, "g": gmap, "a": amap}
    for item in condition_hosts(c):
        item["conditions"] = remap_conditions(item.get("conditions"), maps)
    for t in c["takes"]:
        t["id"] = uid("t")
        t["blocks"] = {bmap[k]: {"v": vmap.get(r.get("v")), "ver": smap.get(r["ver"]) if r.get("ver") else None, "on": bool(r.get("on"))}
                       for k, r in (t.get("blocks") or {}).items() if k in bmap}
        t["groups"] = {gmap[k]: {"v": amap.get(r.get("v")), "on": bool(r.get("on"))}
                       for k, r in (t.get("groups") or {}).items() if k in gmap}
        t["banks"] = {kmap[k]: wmap[w] for k, w in (t.get("banks") or {}).items() if k in kmap and w in wmap}
    state["projects"].insert(state["projects"].index(src) + 1, c)
    return c


# --- the file ------------------------------------------------------------------------


class Library:
    def __init__(self, root):
        self.root = Path(root)
        self.meta = self.root / META_DIR
        self.ai = self.meta / AI_DIR


def find_library(explicit):
    cands = []
    if explicit:
        cands.append(Path(explicit).expanduser())
    if os.environ.get("LG_LIBRARY"):
        cands.append(Path(os.environ["LG_LIBRARY"]).expanduser())
    here = Path(__file__).resolve()
    if here.parent.name == AI_DIR and here.parent.parent.name == META_DIR:
        cands.append(here.parent.parent.parent)
    for c in cands:
        if (c / META_DIR).is_dir():
            return Library(c)
    if explicit or os.environ.get("LG_LIBRARY"):
        raise Refused(f"No Local Gallery library at {cands[0]} (no {META_DIR} folder in it).")
    raise Refused("Could not find the library. Pass --library PATH (the folder holding .local-gallery), or --file FILE for an exported Variations file.")


class Doc:
    """variations.json in a library ({version, savedAt, state, ui}), or an
    exported file (the state itself, plus exportedAt), read and written in
    the shape it came in."""

    def __init__(self, path, lib=None):
        self.path = Path(path)
        self.lib = lib
        self.raw = None
        self.sig = None
        self.top = None
        self.shape = "library" if lib else "export"
        if self.path.exists():
            self.raw = self.path.read_bytes()
            st = os.stat(self.path)
            self.sig = (st.st_size, st.st_mtime_ns)
            try:
                top = json.loads(self.raw.decode("utf-8"))
            except ValueError as e:
                raise Refused(f"{self.path.name} is not valid JSON ({e}). Stop and tell the user; nothing was changed.")
            if not isinstance(top, dict):
                raise Refused(f"{self.path.name} is not a Variations document.")
            if isinstance(top.get("state"), dict):
                self.shape = "library"
                state = top["state"]
            elif isinstance(top.get("projects"), list):
                self.shape = "export"
                state = top
            else:
                raise Refused(f"{self.path.name} holds no Variations projects.")
            if not state.get("projects"):
                raise Refused(f"{self.path.name} holds no Variations projects.")
            self.top = top
            self.state = normalize(copy.deepcopy(state))
            self.fresh = False
        else:
            if not lib:
                raise Refused(f"There is no file {self.path}.")
            # Never opened in this library: the app would start from its
            # example project; an agent starts from one empty project.
            p = make_project("Untitled prompt")
            self.state = {"version": 1, "projects": [p], "activeProjectId": p["id"]}
            self.top = {"version": 1, "state": self.state, "ui": {}}
            self.fresh = True
        self.sha = sha256_bytes(self.raw) if self.raw else ""

    def encode(self, state):
        if self.shape == "library":
            top = dict(self.top)
            top["version"] = top.get("version") or 1
            top["savedAt"] = now_ms()
            top["state"] = state
            top.setdefault("ui", {})
        else:
            top = {k: v for k, v in self.top.items() if k not in ("projects", "activeProjectId")}
            top.update(state)
        return json.dumps(top, ensure_ascii=False, indent=2).encode("utf-8")

    def save(self, state, journal):
        data = self.encode(state)
        json.loads(data.decode("utf-8"))  # never write what does not read back
        if self.raw is not None:
            st = os.stat(self.path)
            if (st.st_size, st.st_mtime_ns) != self.sig:
                raise Refused("Variations was saved by the app while this ran (the user is working in it). Nothing was written; run it again.")
        backup = ""
        if self.raw is not None and self.lib:
            backups = self.lib.ai / "backups"
            backups.mkdir(parents=True, exist_ok=True)
            backup = f"{stamp()}-{uuid.uuid4().hex[:6]}.variations.json.gz"
            with gzip.open(backups / backup, "wb") as f:
                f.write(self.raw)
            for extra in sorted(backups.glob("*.variations.json.gz"))[:-BACKUPS_KEPT]:
                try:
                    extra.unlink()
                except OSError:
                    pass
        atomic_write(self.path, data)
        after = sha256_bytes(data)
        if self.lib:
            journal.update({"tool": "vx.py", "backup": backup, "beforeSha256": self.sha, "afterSha256": after})
            append_journal(self.lib, journal)
        return after


def atomic_write(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.vx-tmp")
    with open(tmp, "wb") as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


def append_journal(lib, entry):
    lib.ai.mkdir(parents=True, exist_ok=True)
    entry = dict(entry)
    entry.setdefault("at", datetime.datetime.now().isoformat(timespec="seconds"))
    entry.setdefault("id", uuid.uuid4().hex[:10])
    with open(lib.ai / "journal.jsonl", "a", encoding="utf-8") as f:
        f.write(json.dumps(entry, ensure_ascii=False) + "\n")


def read_journal(lib):
    out = []
    try:
        with open(lib.ai / "journal.jsonl", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line:
                    try:
                        e = json.loads(line)
                    except ValueError:
                        continue
                    if e.get("tool") == "vx.py":
                        out.append(e)
    except OSError:
        pass
    return out


class ToolLock:
    def __init__(self, lib):
        self.path = (lib.ai if lib else Path(".")) / ".vx.lock"
        self.f = None
        self.use = bool(lib)

    def __enter__(self):
        if not self.use:
            return self
        self.path.parent.mkdir(parents=True, exist_ok=True)
        try:
            import fcntl
        except ImportError:
            return self
        self.f = open(self.path, "a+")
        for _ in range(300):
            try:
                fcntl.flock(self.f.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                return self
            except BlockingIOError:
                time.sleep(0.1)
            except OSError:
                return self
        self.f.close()
        self.f = None
        raise Busy("Another vx.py run is writing. Try again in a moment.")

    def __exit__(self, *exc):
        if self.f:
            self.f.close()


def app_status(lib):
    if not lib:
        return {"open": False, "variations": None}
    try:
        s = json.loads((lib.ai / "app-status.json").read_text("utf-8"))
    except (OSError, ValueError):
        return {"open": False, "variations": None}
    age = time.time() - (s.get("updatedAt") or 0) / 1000.0
    is_open = bool(s.get("open")) and -30 < age < APP_FRESH_SECONDS
    return {"open": is_open, "libraryOpen": bool(s.get("libraryOpen")), "variations": s.get("variations") if is_open else None}


def wait_for_app(lib, sha, opts):
    """What the open app did with the change, in one line.

    The app reports Variations in app-status.json (features/outside-edits.js,
    from variations/store.js): whether it has the document loaded, whether it
    is on screen, the SHA-256 of the file as it last read or wrote it, when,
    and why it is holding back a change."""
    written_at = time.time()
    st = app_status(lib)
    if not st["open"]:
        return "Local Gallery is not open; it reads the change the next time Variations is opened."
    vx = st.get("variations")
    if vx is None:
        return "Local Gallery is open, but this version of it does not report on Variations; it reads the change the next time Variations is first opened."
    if not vx.get("loaded"):
        return "Variations has not been opened in Local Gallery since it started; it reads the change when it is."
    if opts.get("no_wait"):
        return "Not waiting for Local Gallery to load it (--no-wait)."
    deadline = written_at + APP_WAIT_SECONDS
    waiting = ""
    while time.time() < deadline:
        time.sleep(0.4)
        vx = app_status(lib).get("variations") or {}
        if vx.get("sha256") == sha:
            return "Local Gallery has loaded the change" + (" (it is on screen now)." if vx.get("open") else ".")
        if vx.get("source") == "wrote" and (vx.get("at") or 0) / 1000.0 > written_at:
            return ("WARNING: Local Gallery saved over this change: the user was editing Variations at the same moment, "
                    "and their edit wins. Read the document again (vx.py show) and redo what is missing.")
        waiting = vx.get("waitingBecause") or waiting
    if waiting:
        return (f"Local Gallery is holding the change until {waiting} stops. If the user saves an edit first, their edit wins "
                "and this change is lost: check with `vx.py status` in a minute.")
    return "Local Gallery has not confirmed it yet; `vx.py status` shows whether it has."


# --- finding things by name ---------------------------------------------------------


def pick_one(items, ref, key, kind, where=""):
    if ref is None or (is_str(ref) and not ref.strip()):
        raise Refused(f"Name the {kind}{where}.")
    r = str(ref).strip()
    for it in items:
        if it["id"] == r:
            return it
    m = re.fullmatch(r"#(\d+)", r)
    if m:
        i = int(m.group(1)) - 1
        if 0 <= i < len(items):
            return items[i]
        raise Refused(f"There is no {kind} {r}{where} (there are {len(items)}).")
    hits = [it for it in items if str(it.get(key, "")).strip().lower() == r.lower()]
    if len(hits) == 1:
        return hits[0]
    if len(hits) > 1:
        raise Refused(f"{len(hits)} {kind}s{where} are called {q(r)}. Use an id instead: " +
                      ", ".join(f"{h['id']}" for h in hits) + ".")
    names = [str(it.get(key, "")) for it in items]
    close = difflib.get_close_matches(r, names, n=3, cutoff=0.5)
    hint = (" Did you mean " + " or ".join(q(c) for c in close) + "?") if close else ""
    listing = ", ".join(q(n) for n in names[:30])
    raise Refused(f"No {kind} called {q(r)}{where}.{hint} There are: {listing or 'none'}.")


def find_project(state, ref):
    if ref is None:
        return next(p for p in state["projects"] if p["id"] == state["activeProjectId"])
    return pick_one(state["projects"], ref, "name", "project")


def find_block(p, ref):
    return pick_one(p["blocks"], ref, "label", "block", f" in {q(p['name'])}")


def find_variant(b, ref):
    if ref is None:
        return active_variant(b)
    return pick_one(b["variants"], ref, "name", "variant", f" of block {q(b['label'])}")


def find_version(v, ref, for_writing=False):
    if ref is None:
        s = active_version(v)
        if s is None and for_writing:
            raise Refused(f"Variant {q(v['name'])} is on Null (shows nothing); name the version to write in.")
        return s
    return pick_one(v["versions"], ref, "name", "version", f" of variant {q(v['name'])}")


def find_group(p, ref):
    return pick_one(p["groups"], ref, "label", "group", f" in {q(p['name'])}")


def find_arrangement(g, ref):
    if ref is None:
        return active_arrangement(g)
    return pick_one(g["variants"], ref, "name", "arrangement", f" of group {q(g['label'])}")


def find_bank(p, ref):
    if is_str(ref) and bank_name_from(ref) and not any(k["id"] == ref for k in p["banks"]):
        ref = bank_name_from(ref)
    return pick_one(p["banks"], ref, "name", "word bank", f" in {q(p['name'])}")


def find_word(k, ref):
    return pick_one(k["words"], ref, "text", "word", f" in bank {k['name']}")


def find_take(p, ref):
    return pick_one(p["takes"], ref, "name", "take", f" in {q(p['name'])}")


def is_null_ref(ref):
    return is_str(ref) and ref.strip().lower() in ("null", "off", "none", NULL_ID)


def need(op, key):
    v = op.get(key)
    if v is None or (is_str(v) and key not in ("text", "replace") and not v.strip()):
        raise Refused(f"'{op.get('op')}' needs '{key}'.")
    return v


def name_free(names, name, kind, where):
    if any(str(n).strip().lower() == str(name).strip().lower() for n in names):
        raise Refused(f"There is already a {kind} called {q(name)}{where}. Names are how you and the user tell them apart; pick another.")


def text_of(op, key="text", required=True):
    v = op.get(key)
    if v is None:
        if required:
            raise Refused(f"'{op.get('op')}' needs '{key}'.")
        return None
    if isinstance(v, list):
        v = "\n".join(str(x) for x in v)
    if not is_str(v):
        raise Refused(f"'{key}' must be text.")
    return v.replace("\r\n", "\n")


# --- building from a spec -------------------------------------------------------------


def variant_from_spec(spec, default_name):
    if is_str(spec):
        return make_variant(default_name, spec.replace("\r\n", "\n"))
    if not isinstance(spec, dict):
        raise Refused("A variant is text, or {\"name\": ..., \"text\": ...}, or {\"name\": ..., \"versions\": [...]}.")
    name = str(spec.get("name") or default_name)
    vs = spec.get("versions")
    if vs:
        if not isinstance(vs, list):
            raise Refused(f"Variant {q(name)}: 'versions' must be a list.")
        versions = []
        for i, s in enumerate(vs):
            if is_str(s):
                versions.append(make_version(str(i + 1), s.replace("\r\n", "\n")))
            elif isinstance(s, dict):
                vn = str(s.get("name") or str(i + 1))
                name_free([x["name"] for x in versions], vn, "version", f" in variant {q(name)}")
                versions.append(make_version(vn, text_of(s, "text", False) or ""))
            else:
                raise Refused(f"Variant {q(name)}: a version is text or {{\"name\": ..., \"text\": ...}}.")
        v = make_variant(name, "")
        v["versions"] = versions
        v["activeVersionId"] = versions[0]["id"]
        if spec.get("active") is not None:
            v["activeVersionId"] = NULL_ID if is_null_ref(spec["active"]) else find_version(v, spec["active"])["id"]
        return v
    return make_variant(name, text_of(spec, "text", False) or "")


def block_from_spec(spec):
    if not isinstance(spec, dict) or not str(spec.get("label") or "").strip():
        raise Refused("A block is {\"label\": ..., \"text\": ...} or {\"label\": ..., \"variants\": [...]}.")
    label = str(spec["label"])
    variants = []
    if spec.get("variants"):
        if not isinstance(spec["variants"], list):
            raise Refused(f"Block {q(label)}: 'variants' must be a list.")
        for i, vs in enumerate(spec["variants"]):
            v = variant_from_spec(vs, f"v{i + 1}")
            name_free([x["name"] for x in variants], v["name"], "variant", f" in block {q(label)}")
            variants.append(v)
    else:
        variants = [make_variant(str(spec.get("variant") or "v1"), text_of(spec, "text", False) or "")]
    b = make_block(label, variants)
    if spec.get("active") is not None:
        b["activeVariantId"] = find_variant(b, spec["active"])["id"]
    if spec.get("on") is not None:
        b["enabled"] = truthy(spec["on"])
    return b


# --- the changes ---------------------------------------------------------------------------
#
# Each change gets the plan's state and its op, does exactly what the app's own
# action does (actions.js names in the comments), and answers one line.


class Ctx:
    def __init__(self, state, default_project=None):
        self.state = state
        self.default_project = default_project
        self.touched = set()
        self.notes = []

    def project(self, op):
        ref = op.get("project", self.default_project)
        p = find_project(self.state, ref)
        self.touched.add(p["id"])
        return p


def unit_index_of_block(p, b):
    for i, u in enumerate(stack_units(p)):
        if (u["kind"] == "block" and u["block"] is b) or (u["kind"] == "group" and b in u["blocks"]):
            return i
    return -1


def place_unit(p, units, unit, op, what):
    """Put `unit` (already lifted out of `units`) where op's after/before/position says."""
    after, before, pos = op.get("after"), op.get("before"), op.get("position")
    given = [x for x in (after, before, pos) if x is not None]
    if len(given) > 1:
        raise Refused(f"Give one of 'after', 'before' or 'position' for {what}.")
    if after is not None or before is not None:
        ref = after if after is not None else before
        if is_str(ref) and ref.lower().startswith("group:"):
            g = find_group(p, ref[6:].strip())
            i = next(i for i, u in enumerate(units) if u["kind"] == "group" and u["group"] is g)
        else:
            tb = find_block(p, ref)
            i = next((i for i, u in enumerate(units)
                      if (u["kind"] == "block" and u["block"] is tb) or (u["kind"] == "group" and tb in u["blocks"])), None)
            if i is None:
                raise Refused(f"{what} cannot go next to itself.")
        units.insert(i + 1 if after is not None else i, unit)
    elif pos is not None:
        ps = str(pos).strip().lower()
        if ps in ("top", "first", "start"):
            units.insert(0, unit)
        elif ps in ("bottom", "last", "end"):
            units.append(unit)
        else:
            try:
                n = int(ps)
            except ValueError:
                raise Refused("'position' is top, bottom, or a number (1 = top).")
            units.insert(max(0, min(len(units), n - 1)), unit)
    else:
        units.append(unit)
    p["blocks"] = [b for u in units for b in (u["blocks"] if u["kind"] == "group" else [u["block"]])]
    normalize_group_order(p)


def op_new_project(ctx, op):
    name = str(need(op, "name"))
    name_free([p["name"] for p in ctx.state["projects"]], name, "project", "")
    blocks = [block_from_spec(s) for s in (op.get("blocks") or [])]
    for i, b in enumerate(blocks):
        name_free([x["label"] for x in blocks[:i]], b["label"], "block", f" in {q(name)}")
    p = make_project(name, blocks or None)
    if op.get("labels") is not None:
        p["includeLabels"] = truthy(op["labels"])
    ctx.state["projects"].insert(0, p)
    if op.get("select") is None or truthy(op.get("select")):
        ctx.state["activeProjectId"] = p["id"]
    ctx.touched.add(p["id"])
    touch(p)
    return f"Made project {q(name)} with {plural(len(p['blocks']), 'block')}" + (" and made it the open one." if ctx.state["activeProjectId"] == p["id"] else ".")


def op_rename_project(ctx, op):
    p = ctx.project(op)
    name = str(need(op, "name"))
    name_free([x["name"] for x in ctx.state["projects"] if x is not p], name, "project", "")
    old, p["name"] = p["name"], name
    touch(p)
    return f"Renamed project {q(old)} to {q(name)}."


def op_duplicate_project(ctx, op):
    p = ctx.project(op)
    name = op.get("name") or free_name([x["name"] for x in ctx.state["projects"]], p["name"] + " copy", "copy")
    name_free([x["name"] for x in ctx.state["projects"]], name, "project", "")
    c = duplicate_project(ctx.state, p, name)
    if op.get("select") is None or truthy(op.get("select")):
        ctx.state["activeProjectId"] = c["id"]
    ctx.touched.add(c["id"])
    return f"Copied project {q(p['name'])} to {q(name)}."


def op_delete_project(ctx, op):
    if op.get("project") is None:
        raise Refused("'delete-project' needs 'project' named, never the default.")
    p = ctx.project(op)
    ctx.state["projects"] = [x for x in ctx.state["projects"] if x is not p]
    ctx.touched.discard(p["id"])
    if not ctx.state["projects"]:
        ctx.state["projects"].append(make_project("Untitled prompt"))
    if not any(x["id"] == ctx.state["activeProjectId"] for x in ctx.state["projects"]):
        ctx.state["activeProjectId"] = ctx.state["projects"][0]["id"]
    return f"Deleted project {q(p['name'])} ({plural(len(p['blocks']), 'block')})."


def op_select_project(ctx, op):
    if op.get("project") is None:
        raise Refused("'select-project' needs 'project'.")
    p = ctx.project(op)
    ctx.state["activeProjectId"] = p["id"]
    ctx.default_project = None
    return f"{q(p['name'])} is now the open project."


def op_labels(ctx, op):
    p = ctx.project(op)
    p["includeLabels"] = truthy(need(op, "on"))
    touch(p)
    return f"Headings in the prompt: {'on' if p['includeLabels'] else 'off'} for {q(p['name'])}."


def op_add_block(ctx, op):
    p = ctx.project(op)
    spec = dict(op)
    spec["label"] = need(op, "label")
    name_free([b["label"] for b in p["blocks"]], spec["label"], "block", f" in {q(p['name'])}")
    b = block_from_spec(spec)
    if op.get("group") is not None:
        g = find_group(p, op["group"])
        b["groupId"] = g["id"]
        run = [i for i, x in enumerate(p["blocks"]) if x.get("groupId") == g["id"]]
        p["blocks"].insert(run[-1] + 1, b)
        normalize_group_order(p)
        # The arrangement showing takes the new member as it is (touch());
        # the others have never heard of it, so they leave it off.
    else:
        units = stack_units(p)
        place_unit(p, units, {"kind": "block", "block": b}, op, f"Block {q(b['label'])}")
    touch(p)
    n = len(b["variants"])
    return f"Added block {q(b['label'])}" + (f" with {plural(n, 'variant')}" if n > 1 else "") + \
        (f" to group {q(group_of(p, b)['label'])}" if b.get("groupId") else "") + "."


def op_duplicate_block(ctx, op):
    p = ctx.project(op)
    src = find_block(p, need(op, "block"))
    label = op.get("label") or free_name([x["label"] for x in p["blocks"]], src["label"] + " copy", "copy")
    name_free([x["label"] for x in p["blocks"]], label, "block", f" in {q(p['name'])}")
    c = duplicate_block(p, src, label)
    p["blocks"].insert(p["blocks"].index(src) + 1, c)
    touch(p)
    return f"Copied block {q(src['label'])} to {q(label)}."


def op_rename_block(ctx, op):
    p = ctx.project(op)
    b = find_block(p, need(op, "block"))
    label = str(need(op, "label"))
    name_free([x["label"] for x in p["blocks"] if x is not b], label, "block", f" in {q(p['name'])}")
    old, b["label"] = b["label"], label
    touch(p)
    return f"Renamed block {q(old)} to {q(label)}."


def op_delete_block(ctx, op):
    p = ctx.project(op)
    b = find_block(p, need(op, "block"))
    bid = b["id"]
    p["blocks"] = [x for x in p["blocks"] if x is not b]
    if not p["blocks"]:
        p["blocks"].append(make_block("Section", None))
    for t in p["takes"]:
        t["blocks"].pop(bid, None)
    for g in p["groups"]:
        for a in g["variants"]:
            a["picks"].pop(bid, None)
            a["off"] = [x for x in a["off"] if x != bid]
    drop_empty_groups(p)
    prune_condition_sources(p)
    touch(p)
    return f"Deleted block {q(b['label'])} and its {plural(len(b['variants']), 'variant')}."


def op_move_block(ctx, op):
    p = ctx.project(op)
    b = find_block(p, need(op, "block"))
    if b.get("groupId"):
        g = group_of(p, b)
        run = members_of(p, g)
        ref = op.get("after") if op.get("after") is not None else op.get("before")
        pos = op.get("position")
        if ref is None and pos is None:
            raise Refused("Say where: 'after', 'before' or 'position'.")
        others = [x for x in run if x is not b]
        if ref is not None:
            t = find_block(p, ref)
            if t not in run or t is b:
                raise Refused(f"{q(b['label'])} is in group {q(g['label'])}, so it moves only among its members "
                              f"({', '.join(q(x['label']) for x in others)}). To move the whole group use move-group; "
                              "to take it out use leave-group.")
            i = others.index(t)
            others.insert(i + 1 if op.get("after") is not None else i, b)
        else:
            ps = str(pos).lower()
            i = 0 if ps in ("top", "first", "start") else len(others) if ps in ("bottom", "last", "end") else max(0, min(len(others), int(ps) - 1))
            others.insert(i, b)
        start = p["blocks"].index(run[0])
        p["blocks"][start:start + len(run)] = others
        touch(p)
        return f"Moved {q(b['label'])} to place {others.index(b) + 1} of {len(others)} in group {q(g['label'])}."
    units = stack_units(p)
    i = unit_index_of_block(p, b)
    unit = units.pop(i)
    place_unit(p, units, unit, op, f"Block {q(b['label'])}")
    touch(p)
    return f"Moved block {q(b['label'])} to place {unit_index_of_block(p, b) + 1} of the stack."


def op_block_on(ctx, op):
    p = ctx.project(op)
    b = find_block(p, need(op, "block"))
    b["enabled"] = truthy(need(op, "on"))
    touch(p)
    held = b["enabled"] and Ev(p).dep_off(b)
    return f"Block {q(b['label'])} is {'on' if b['enabled'] else 'on Null (off)'}" + \
        (" -- but a condition is holding it off, so it still does not reach the prompt." if held else ".")


def op_fold(ctx, op):
    p = ctx.project(op)
    on = True if op.get("on") is None else truthy(op["on"])
    if op.get("block") is None:
        for b in p["blocks"]:
            b["collapsed"] = on
        touch(p)
        return f"{'Folded' if on else 'Unfolded'} every block of {q(p['name'])}."
    b = find_block(p, op["block"])
    b["collapsed"] = on
    touch(p)
    return f"{'Folded' if on else 'Unfolded'} block {q(b['label'])}."


def wake_block(p, b):
    if not b["enabled"] and not Ev(p).dep_off(b):
        b["enabled"] = True


def op_add_variant(ctx, op):
    p = ctx.project(op)
    b = find_block(p, need(op, "block"))
    if op.get("from") is not None:
        src = find_variant(b, op["from"])
        name = op.get("name") or next_numbered([v["name"] for v in b["variants"]], src["name"], "v")
        name_free([v["name"] for v in b["variants"]], name, "variant", f" in block {q(b['label'])}")
        v = fork_variant(b, src, name)
        if op.get("text") is not None:
            s = active_version(v) or v["versions"][0]
            s["text"] = text_of(op)
            s["updatedAt"] = now_ms()
    else:
        name = op.get("name") or free_name([v["name"] for v in b["variants"]], f"v{len(b['variants']) + 1}", "v")
        name_free([v["name"] for v in b["variants"]], name, "variant", f" in block {q(b['label'])}")
        spec = {"name": name, "text": op.get("text") or "", "versions": op.get("versions"), "active": op.get("active")}
        v = variant_from_spec(spec, name)
    if op.get("after") is not None:
        b["variants"].insert(b["variants"].index(find_variant(b, op["after"])) + 1, v)
    else:
        b["variants"].append(v)
    if truthy(op.get("pick")) or False:
        b["activeVariantId"] = v["id"]
        wake_block(p, b)
    touch(p)
    return f"Added variant {q(v['name'])} to block {q(b['label'])}" + \
        (f" ({plural(len(v['versions']), 'version')})" if len(v["versions"]) > 1 else "") + \
        (", and picked it." if b["activeVariantId"] == v["id"] else "; the block still shows " + q(active_variant(b)["name"]) + ".")


def op_rename_variant(ctx, op):
    p = ctx.project(op)
    b = find_block(p, need(op, "block"))
    v = find_variant(b, need(op, "variant"))
    name = str(need(op, "name"))
    name_free([x["name"] for x in b["variants"] if x is not v], name, "variant", f" in block {q(b['label'])}")
    old, v["name"] = v["name"], name
    v["updatedAt"] = now_ms()
    touch(p)
    return f"Renamed variant {q(old)} of {q(b['label'])} to {q(name)}."


def op_delete_variant(ctx, op):
    p = ctx.project(op)
    b = find_block(p, need(op, "block"))
    v = find_variant(b, need(op, "variant"))
    if len(b["variants"]) < 2:
        raise Refused(f"{q(v['name'])} is the only variant of {q(b['label'])}; a block keeps at least one. Delete the block instead, or put it on Null.")
    i = b["variants"].index(v)
    b["variants"].pop(i)
    if b["activeVariantId"] == v["id"]:
        b["activeVariantId"] = b["variants"][max(0, i - 1)]["id"]
    if b.get("compareId") == v["id"]:
        b["compareId"] = None
    for t in p["takes"]:
        r = t["blocks"].get(b["id"])
        if r and r.get("v") == v["id"]:
            r["v"] = b["activeVariantId"]
    for g in p["groups"]:
        for a in g["variants"]:
            pk = a["picks"].get(b["id"])
            if pk and pk.get("v") == v["id"]:
                a["picks"][b["id"]] = {"v": b["activeVariantId"], "ver": None}
    prune_condition_sources(p)
    touch(p)
    return f"Deleted variant {q(v['name'])} of {q(b['label'])} ({plural(len(v['versions']), 'version')})."


def op_pick_variant(ctx, op):
    p = ctx.project(op)
    b = find_block(p, need(op, "block"))
    ref = need(op, "variant")
    if is_null_ref(ref):
        b["enabled"] = False
        touch(p)
        return f"Block {q(b['label'])} is on Null: it shows nothing."
    v = find_variant(b, ref)
    b["activeVariantId"] = v["id"]
    wake_block(p, b)
    if b.get("compareId") == v["id"]:
        b["compareId"] = None
    touch(p)
    ev = Ev(p)
    held = " A condition holds that variant off right now, so the block shows " + q((ev.effective_variant(b) or {"name": "nothing"})["name"]) + "." if ev.dep_off(v) else ""
    return f"Block {q(b['label'])} now shows {q(v['name'])}.{held}"


def op_add_version(ctx, op):
    p = ctx.project(op)
    b = find_block(p, need(op, "block"))
    v = find_variant(b, op.get("variant"))
    if op.get("from") is not None:
        src = find_version(v, op["from"])
        name = op.get("name") or next_numbered([s["name"] for s in v["versions"]], src["name"], "1")
        text = text_of(op, "text", False)
        s = make_version(name, src["text"] if text is None else text)
    else:
        name = op.get("name") or free_name([x["name"] for x in v["versions"]], str(len(v["versions"]) + 1), "1")
        s = make_version(name, text_of(op, "text", False) or "")
    name_free([x["name"] for x in v["versions"]], s["name"], "version", f" of variant {q(v['name'])}")
    if op.get("after") is not None:
        v["versions"].insert(v["versions"].index(find_version(v, op["after"])) + 1, s)
    else:
        v["versions"].append(s)
    if truthy(op.get("pick")) or False:
        v["activeVersionId"] = s["id"]
        wake_block(p, b)
    v["updatedAt"] = now_ms()
    touch(p)
    return f"Added version {q(s['name'])} to {q(b['label'])} / {q(v['name'])}" + \
        (", and picked it." if v["activeVersionId"] == s["id"] else ".")


def op_rename_version(ctx, op):
    p = ctx.project(op)
    b = find_block(p, need(op, "block"))
    v = find_variant(b, op.get("variant"))
    s = find_version(v, need(op, "version"))
    name = str(need(op, "name"))
    name_free([x["name"] for x in v["versions"] if x is not s], name, "version", f" of variant {q(v['name'])}")
    old, s["name"] = s["name"], name
    s["updatedAt"] = now_ms()
    touch(p)
    return f"Renamed version {q(old)} of {q(b['label'])} / {q(v['name'])} to {q(name)}."


def op_delete_version(ctx, op):
    p = ctx.project(op)
    b = find_block(p, need(op, "block"))
    v = find_variant(b, op.get("variant"))
    s = find_version(v, need(op, "version"))
    if len(v["versions"]) < 2:
        raise Refused(f"{q(s['name'])} is the only version of {q(v['name'])}; delete the variant instead.")
    i = v["versions"].index(s)
    v["versions"].pop(i)
    if v["activeVersionId"] == s["id"]:
        v["activeVersionId"] = v["versions"][max(0, i - 1)]["id"]
    v["updatedAt"] = now_ms()
    for t in p["takes"]:
        r = t["blocks"].get(b["id"])
        if r and r.get("ver") == s["id"]:
            r["ver"] = None
    for g in p["groups"]:
        for a in g["variants"]:
            pk = a["picks"].get(b["id"])
            if pk and pk.get("ver") == s["id"]:
                pk["ver"] = None
    prune_condition_sources(p)
    touch(p)
    return f"Deleted version {q(s['name'])} of {q(b['label'])} / {q(v['name'])}."


def op_pick_version(ctx, op):
    p = ctx.project(op)
    b = find_block(p, need(op, "block"))
    v = find_variant(b, op.get("variant"))
    ref = need(op, "version")
    if is_null_ref(ref):
        v["activeVersionId"] = NULL_ID
        v["updatedAt"] = now_ms()
        touch(p)
        return f"{q(b['label'])} / {q(v['name'])} is on Null: the variant shows nothing."
    s = find_version(v, ref)
    v["activeVersionId"] = s["id"]
    v["updatedAt"] = now_ms()
    touch(p)
    return f"{q(b['label'])} / {q(v['name'])} now shows version {q(s['name'])}."


def op_set_text(ctx, op):
    p = ctx.project(op)
    b = find_block(p, need(op, "block"))
    v = find_variant(b, op.get("variant"))
    s = find_version(v, op.get("version"), for_writing=True)
    text = text_of(op)
    if s["text"] == text:
        return f"{q(b['label'])} / {q(v['name'])} / {q(s['name'])} already says exactly that."
    s["text"] = text
    s["updatedAt"] = v["updatedAt"] = now_ms()
    touch(p)
    return f"Wrote {plural(count_words(text), 'word')} into {q(b['label'])} / {q(v['name'])} / {q(s['name'])}."


def op_edit_text(ctx, op):
    p = ctx.project(op)
    b = find_block(p, need(op, "block"))
    v = find_variant(b, op.get("variant"))
    s = find_version(v, op.get("version"), for_writing=True)
    find = text_of(op, "find")
    rep = text_of(op, "replace")
    if not find:
        raise Refused("'find' is empty.")
    n = s["text"].count(find)
    where = f"{q(b['label'])} / {q(v['name'])} / {q(s['name'])}"
    if n == 0:
        raise Refused(f"{where} does not contain {q(snippet(find, 80))} exactly (spaces and line breaks count). Read it with `vx.py block {q(b['label'])}`.")
    every = truthy(op.get("all")) or False
    if n > 1 and not every:
        raise Refused(f"{where} contains that {n} times. Give more of the surrounding text so it is found once, or set \"all\": true.")
    s["text"] = s["text"].replace(find, rep) if every else s["text"].replace(find, rep, 1)
    s["updatedAt"] = v["updatedAt"] = now_ms()
    touch(p)
    return f"Edited {where} ({plural(n if every else 1, 'place')})."


def op_group_blocks(ctx, op):
    p = ctx.project(op)
    refs = need(op, "blocks")
    if not isinstance(refs, list) or not refs:
        raise Refused("'blocks' is a list of the blocks to group.")
    label = str(need(op, "label"))
    name_free([g["label"] for g in p["groups"]], label, "group", f" in {q(p['name'])}")
    blocks = []
    for r in refs:
        b = find_block(p, r)
        if b not in blocks:
            blocks.append(b)
    blocks.sort(key=lambda b: p["blocks"].index(b))
    g = make_group(label)
    p["groups"].append(g)
    for b in blocks:
        frm = b.get("groupId")
        if frm:
            for og in p["groups"]:
                if og["id"] == frm:
                    for a in og["variants"]:
                        a["picks"].pop(b["id"], None)
                        a["off"] = [x for x in a["off"] if x != b["id"]]
    first = blocks[0]
    at = p["blocks"].index(first)
    rest = [x for x in p["blocks"] if x not in blocks]
    before = len([x for x in p["blocks"][:at] if x not in blocks])
    for b in blocks:
        b["groupId"] = g["id"]
    p["blocks"] = rest[:before] + blocks + rest[before:]
    normalize_group_order(p)
    drop_empty_groups(p)
    touch(p)
    return f"Grouped {', '.join(q(b['label']) for b in blocks)} as {q(label)}; its first arrangement 'a1' is how they are now."


def op_join_group(ctx, op):
    p = ctx.project(op)
    b = find_block(p, need(op, "block"))
    g = find_group(p, need(op, "group"))
    if b.get("groupId") == g["id"]:
        return f"{q(b['label'])} is already in group {q(g['label'])}."
    frm = b.get("groupId")
    if frm:
        for og in p["groups"]:
            if og["id"] == frm:
                for a in og["variants"]:
                    a["picks"].pop(b["id"], None)
                    a["off"] = [x for x in a["off"] if x != b["id"]]
    b["groupId"] = g["id"]
    others = [x for x in p["blocks"] if x is not b]
    last = max(i for i, x in enumerate(others) if x.get("groupId") == g["id"])
    others.insert(last + 1, b)
    p["blocks"] = others
    normalize_group_order(p)
    drop_empty_groups(p)
    touch(p)
    return (f"Wired {q(b['label'])} into group {q(g['label'])}. The other arrangements of the group have not heard of it, "
            "so they leave it off until it is set in each (set-arrangement).") if len(g["variants"]) > 1 else \
        f"Wired {q(b['label'])} into group {q(g['label'])}."


def op_leave_group(ctx, op):
    p = ctx.project(op)
    b = find_block(p, need(op, "block"))
    g = group_of(p, b)
    if not g:
        return f"{q(b['label'])} is not in a group."
    for a in g["variants"]:
        a["picks"].pop(b["id"], None)
        a["off"] = [x for x in a["off"] if x != b["id"]]
    b["groupId"] = None
    normalize_group_order(p)
    drop_empty_groups(p)
    touch(p)
    return f"Took {q(b['label'])} out of group {q(g['label'])}."


def op_rename_group(ctx, op):
    p = ctx.project(op)
    g = find_group(p, need(op, "group"))
    label = str(need(op, "label"))
    name_free([x["label"] for x in p["groups"] if x is not g], label, "group", f" in {q(p['name'])}")
    old, g["label"] = g["label"], label
    touch(p)
    return f"Renamed group {q(old)} to {q(label)}."


def op_disband_group(ctx, op):
    p = ctx.project(op)
    g = find_group(p, need(op, "group"))
    for b in p["blocks"]:
        if b.get("groupId") == g["id"]:
            b["groupId"] = None
    p["groups"] = [x for x in p["groups"] if x is not g]
    for t in p["takes"]:
        t["groups"].pop(g["id"], None)
    prune_condition_sources(p)
    touch(p)
    return f"Disbanded group {q(g['label'])} ({plural(len(g['variants']), 'arrangement')} gone); its blocks stay as they are."


def op_group_on(ctx, op):
    p = ctx.project(op)
    g = find_group(p, need(op, "group"))
    g["enabled"] = truthy(need(op, "on"))
    touch(p)
    return f"Group {q(g['label'])} is {'on' if g['enabled'] else 'on Null (off)'}."


def op_move_group(ctx, op):
    p = ctx.project(op)
    g = find_group(p, need(op, "group"))
    units = stack_units(p)
    i = next(i for i, u in enumerate(units) if u["kind"] == "group" and u["group"] is g)
    unit = units.pop(i)
    after = op.get("after")
    if after is not None and not (is_str(after) and after.lower().startswith("group:")):
        if find_block(p, after).get("groupId") == g["id"]:
            raise Refused("A group cannot go next to its own member.")
    place_unit(p, units, unit, op, f"Group {q(g['label'])}")
    touch(p)
    return f"Moved group {q(g['label'])}."


def apply_picks(p, g, a, picks):
    """picks: {block: "variant" | "off" | {"variant", "version", "on"}} for members."""
    if not isinstance(picks, dict):
        raise Refused("'picks' is {\"<member block>\": \"<variant>\" or \"off\" or {\"variant\": ..., \"version\": ..., \"on\": ...}}.")
    members = members_of(p, g)
    for ref, want in picks.items():
        b = find_block(p, ref)
        if b not in members:
            raise Refused(f"{q(b['label'])} is not a member of group {q(g['label'])} (members: {', '.join(q(x['label']) for x in members)}).")
        if is_str(want) and is_null_ref(want):
            want = {"on": False}
        elif is_str(want):
            want = {"variant": want}
        elif not isinstance(want, dict):
            raise Refused(f"The pick for {q(b['label'])} must be a variant name, 'off', or an object.")
        cur = a["picks"].get(b["id"]) or {"v": active_variant(b)["id"], "ver": None}
        v = find_variant(b, want["variant"]) if want.get("variant") is not None else \
            next((x for x in b["variants"] if x["id"] == cur["v"]), active_variant(b))
        ver = cur.get("ver") if v["id"] == cur.get("v") else None
        if want.get("version") is not None:
            ver = NULL_ID if is_null_ref(want["version"]) else find_version(v, want["version"])["id"]
        a["picks"][b["id"]] = {"v": v["id"], "ver": ver}
        on = True if want.get("on") is None else truthy(want["on"])
        a["off"] = [x for x in a["off"] if x != b["id"]] + ([] if on else [b["id"]])
    a["updatedAt"] = now_ms()


def op_add_arrangement(ctx, op):
    p = ctx.project(op)
    g = find_group(p, need(op, "group"))
    src = find_arrangement(g, op.get("from"))
    name = op.get("name") or next_numbered([a["name"] for a in g["variants"]], src["name"], "a")
    name_free([a["name"] for a in g["variants"]], name, "arrangement", f" of group {q(g['label'])}")
    a = make_arrangement(name)
    a["picks"] = copy.deepcopy(src["picks"])
    a["off"] = list(src["off"])
    if op.get("picks") is not None:
        apply_picks(p, g, a, op["picks"])
    g["variants"].insert(g["variants"].index(src) + 1, a)
    if truthy(op.get("pick")) or False:
        g["activeVariantId"] = a["id"]
        if not g["enabled"] and not Ev(p).dep_off(g):
            g["enabled"] = True
        apply_arrangement(p, g)
    touch(p)
    return f"Added arrangement {q(name)} to group {q(g['label'])}" + (", and picked it." if g["activeVariantId"] == a["id"] else ".")


def op_set_arrangement(ctx, op):
    p = ctx.project(op)
    g = find_group(p, need(op, "group"))
    a = find_arrangement(g, op.get("arrangement"))
    apply_picks(p, g, a, need(op, "picks"))
    if a is active_arrangement(g):
        apply_arrangement(p, g)
    touch(p)
    return f"Set arrangement {q(a['name'])} of group {q(g['label'])}" + (" (the one showing, so the members changed too)." if a is active_arrangement(g) else ".")


def op_rename_arrangement(ctx, op):
    p = ctx.project(op)
    g = find_group(p, need(op, "group"))
    a = find_arrangement(g, need(op, "arrangement"))
    name = str(need(op, "name"))
    name_free([x["name"] for x in g["variants"] if x is not a], name, "arrangement", f" of group {q(g['label'])}")
    old, a["name"] = a["name"], name
    touch(p)
    return f"Renamed arrangement {q(old)} of {q(g['label'])} to {q(name)}."


def op_delete_arrangement(ctx, op):
    p = ctx.project(op)
    g = find_group(p, need(op, "group"))
    a = find_arrangement(g, need(op, "arrangement"))
    if len(g["variants"]) < 2:
        raise Refused(f"{q(a['name'])} is the only arrangement of {q(g['label'])}; disband the group instead.")
    i = g["variants"].index(a)
    g["variants"].pop(i)
    for t in p["takes"]:
        r = t["groups"].get(g["id"])
        if r and r.get("v") == a["id"]:
            r["v"] = None
    if g["activeVariantId"] == a["id"]:
        g["activeVariantId"] = g["variants"][max(0, i - 1)]["id"]
        apply_arrangement(p, g)
    prune_condition_sources(p)
    touch(p)
    return f"Deleted arrangement {q(a['name'])} of group {q(g['label'])}."


def op_pick_arrangement(ctx, op):
    p = ctx.project(op)
    g = find_group(p, need(op, "group"))
    ref = need(op, "arrangement")
    if is_null_ref(ref):
        g["enabled"] = False
        touch(p)
        return f"Group {q(g['label'])} is on Null: none of its members reach the prompt."
    a = find_arrangement(g, ref)
    wake = not g["enabled"] and not Ev(p).dep_off(g)
    g["activeVariantId"] = a["id"]
    if wake:
        g["enabled"] = True
    apply_arrangement(p, g)
    touch(p)
    return f"Group {q(g['label'])} now shows arrangement {q(a['name'])}."


def op_add_bank(ctx, op):
    p = ctx.project(op)
    name = bank_name_from(need(op, "name"))
    if not name:
        raise Refused("A bank's name needs letters or digits; it is written in CAPITALS_WITH_UNDERSCORES.")
    if any(k["name"] == name for k in p["banks"]):
        raise Refused(f"There is already a bank {name} in {q(p['name'])}.")
    words = op.get("words") or []
    if not isinstance(words, list):
        raise Refused("'words' is a list.")
    k = make_bank(name, [make_word(str(w)) for w in words])
    if op.get("pick") is not None:
        k["activeWordId"] = find_word(k, op["pick"])["id"]
    p["banks"].append(k)
    touch(p)
    used = sum(1 for b in p["blocks"] for v in b["variants"] for s in v["versions"] if bank_regex([name]).search(strip_notes(s["text"])))
    return f"Made word bank {name} with {plural(len(words), 'word')}; selected: {q(active_word(k)['text'])}. " + \
        (f"{plural(used, 'version')} already {'mentions' if used == 1 else 'mention'} {name}." if used else f"Nothing mentions {name} yet: write {name} into a block's text where the word goes.")


def op_rename_bank(ctx, op):
    p = ctx.project(op)
    k = find_bank(p, need(op, "bank"))
    name = bank_name_from(need(op, "name"))
    if not name:
        raise Refused("A bank's name needs letters or digits.")
    if name != k["name"] and any(x["name"] == name for x in p["banks"]):
        raise Refused(f"There is already a bank {name}.")
    old = k["name"]
    rx = bank_regex([old])
    n = 0
    for b in p["blocks"]:
        for v in b["variants"]:
            for s in v["versions"]:
                nxt = rx.sub(lambda m: m.group(1) + name, s["text"])
                if nxt != s["text"]:
                    s["text"] = nxt
                    n += 1
    k["name"] = name
    touch(p)
    return f"Renamed bank {old} to {name}" + (f", and rewrote it in {plural(n, 'version')}." if n else ".")


def op_delete_bank(ctx, op):
    p = ctx.project(op)
    k = find_bank(p, need(op, "bank"))
    p["banks"] = [x for x in p["banks"] if x is not k]
    for t in p["takes"]:
        t["banks"].pop(k["id"], None)
    touch(p)
    return f"Deleted word bank {k['name']}; text that mentions it now shows the bare name."


def op_add_words(ctx, op):
    p = ctx.project(op)
    k = find_bank(p, need(op, "bank"))
    words = need(op, "words")
    if not isinstance(words, list):
        raise Refused("'words' is a list.")
    # A bank made in the app starts with one empty word; fill it rather than
    # leave an empty choice in front of the new ones.
    if len(k["words"]) == 1 and not k["words"][0]["text"].strip() and words:
        k["words"][0]["text"] = str(words[0])
        words = words[1:]
    for w in words:
        k["words"].append(make_word(str(w)))
    if op.get("pick") is not None:
        k["activeWordId"] = find_word(k, op["pick"])["id"]
    touch(p)
    return f"Bank {k['name']} now has {plural(len(k['words']), 'word')}; selected: {q(active_word(k)['text'])}."


def op_set_word(ctx, op):
    p = ctx.project(op)
    k = find_bank(p, need(op, "bank"))
    w = find_word(k, need(op, "word"))
    old, w["text"] = w["text"], str(text_of(op))
    touch(p)
    return f"Bank {k['name']}: {q(old)} is now {q(w['text'])}."


def op_remove_word(ctx, op):
    p = ctx.project(op)
    k = find_bank(p, need(op, "bank"))
    w = find_word(k, need(op, "word"))
    if len(k["words"]) < 2:
        raise Refused(f"{q(w['text'])} is the only word in {k['name']}; delete the bank instead.")
    i = k["words"].index(w)
    k["words"].pop(i)
    if k["activeWordId"] == w["id"]:
        k["activeWordId"] = k["words"][max(0, i - 1)]["id"]
    for t in p["takes"]:
        if t["banks"].get(k["id"]) == w["id"]:
            t["banks"].pop(k["id"], None)
    touch(p)
    return f"Took {q(w['text'])} out of bank {k['name']}."


def op_pick_word(ctx, op):
    p = ctx.project(op)
    k = find_bank(p, need(op, "bank"))
    w = find_word(k, need(op, "word"))
    k["activeWordId"] = w["id"]
    touch(p)
    return f"Bank {k['name']} now gives {q(w['text'])}."


def op_save_take(ctx, op):
    p = ctx.project(op)
    name = str(need(op, "name"))
    name_free([t["name"] for t in p["takes"]], name, "take", f" in {q(p['name'])}")
    snap = capture_take_state(p)
    p["takes"].insert(0, {"id": uid("t"), "name": name, "createdAt": now_ms(), **snap})
    touch(p)
    return f"Saved take {q(name)}: the project as it is now."


def op_update_take(ctx, op):
    p = ctx.project(op)
    t = find_take(p, need(op, "take"))
    t.update(capture_take_state(p))
    touch(p)
    return f"Take {q(t['name'])} now records the project as it is now."


def op_apply_take(ctx, op):
    p = ctx.project(op)
    t = find_take(p, need(op, "take"))
    unseen = apply_take_to(p, t)
    return f"Applied take {q(t['name'])}" + (f"; {plural(unseen, 'newer block')} it never saw left off." if unseen else ".")


def op_rename_take(ctx, op):
    p = ctx.project(op)
    t = find_take(p, need(op, "take"))
    name = str(need(op, "name"))
    name_free([x["name"] for x in p["takes"] if x is not t], name, "take", f" in {q(p['name'])}")
    old, t["name"] = t["name"], name
    touch(p)
    return f"Renamed take {q(old)} to {q(name)}."


def op_delete_take(ctx, op):
    p = ctx.project(op)
    t = find_take(p, need(op, "take"))
    p["takes"] = [x for x in p["takes"] if x is not t]
    touch(p)
    return f"Deleted take {q(t['name'])}."


def resolve_item(p, spec, what):
    """{"block", "variant"?, "version"?} or {"group"} -> (kind, item, owner block, label)."""
    if is_str(spec):
        spec = {"block": spec}
    if not isinstance(spec, dict):
        raise Refused(f"'{what}' is {{\"block\": ..., \"variant\"?: ..., \"version\"?: ...}} or {{\"group\": ...}}.")
    if spec.get("group") is not None:
        g = find_group(p, spec["group"])
        return "group", g, None, f"group {q(g['label'])}"
    b = find_block(p, spec.get("block"))
    if spec.get("variant") is None:
        return "block", b, b, f"block {q(b['label'])}"
    v = find_variant(b, spec["variant"])
    if spec.get("version") is None:
        return "variant", v, b, f"variant {q(b['label'])} / {q(v['name'])}"
    s = find_version(v, spec["version"])
    return "version", s, b, f"version {q(b['label'])} / {q(v['name'])} / {q(s['name'])}"


def condition_text(p, c):
    req = c["require"]
    if c["sourceType"] == "group":
        g = next((x for x in p["groups"] if x["id"] == c["sourceId"]), None)
        if not g:
            return "an unknown group (so this passes)"
        names = [next((a["name"] for a in g["variants"] if a["id"] == i), "a deleted arrangement") for i in req["arrangementIds"]]
        bits = []
        if names:
            bits.append("is on " + " or ".join(q(n) for n in names))
        if isinstance(req.get("enabled"), bool):
            bits.append("is included" if req["enabled"] else "is muted")
        return f"group {q(g['label'])} " + (" and ".join(bits) if bits else "exists")
    b = next((x for x in p["blocks"] if x["id"] == c["sourceId"]), None)
    if not b:
        return "an unknown block (so this passes)"
    names = []
    for i in req["variantIds"]:
        v = next((x for x in b["variants"] if x["id"] == i), None)
        names.append(q(v["name"]) if v else "a deleted variant")
    for i in req["versionIds"]:
        found = next(((v, s) for v in b["variants"] for s in v["versions"] if s["id"] == i), None)
        names.append(q(found[0]["name"] + " / " + found[1]["name"]) if found else "a deleted version")
    bits = []
    if names:
        bits.append("is showing " + " or ".join(names))
    if isinstance(req.get("enabled"), bool):
        bits.append("is included" if req["enabled"] else "is muted")
    return f"block {q(b['label'])} " + (" and ".join(bits) if bits else "exists")


def op_add_condition(ctx, op):
    p = ctx.project(op)
    kind, item, owner, label = resolve_item(p, need(op, "target"), "target")
    skind, src, _, slabel = resolve_item(p, need(op, "source"), "source")
    if skind not in ("block", "group"):
        raise Refused("A condition's 'source' is a block or a group; name variants and versions in 'variants' / 'versions'.")
    if src is item or (kind in ("variant", "version") and src is owner and skind == "block" and not (op.get("variants") or op.get("versions"))):
        raise Refused("An item cannot depend on itself.")
    req = {"variantIds": [], "versionIds": [], "arrangementIds": [], "enabled": None}
    if skind == "group":
        if op.get("variants") or op.get("versions"):
            raise Refused("A group source is matched by 'arrangements' (and 'enabled'), not variants.")
        req["arrangementIds"] = [find_arrangement(src, r)["id"] for r in op.get("arrangements") or []]
    else:
        if op.get("arrangements"):
            raise Refused("A block source is matched by 'variants' / 'versions' (and 'enabled'), not arrangements.")
        req["variantIds"] = [find_variant(src, r)["id"] for r in op.get("variants") or []]
        for r in op.get("versions") or []:
            if isinstance(r, dict):
                req["versionIds"].append(find_version(find_variant(src, r.get("variant")), r.get("version"))["id"])
            else:
                hit = [s for v in src["variants"] for s in v["versions"] if s["id"] == r]
                if not hit:
                    raise Refused("Each of 'versions' is {\"variant\": ..., \"version\": ...} (or a version id).")
                req["versionIds"].append(hit[0]["id"])
    if op.get("enabled") is not None:
        req["enabled"] = truthy(op["enabled"])
    if not (req["variantIds"] or req["versionIds"] or req["arrangementIds"] or isinstance(req["enabled"], bool)):
        raise Refused("A condition needs something to ask for: 'variants', 'versions', 'arrangements' and/or 'enabled'.")
    c = {"id": uid("c"), "sourceType": skind, "sourceId": src["id"], "require": req}
    item.setdefault("conditions", []).append(c)
    touch(p)
    off = Ev(p).dep_off(item)
    return f"{label[0].upper() + label[1:]} is now held off unless {condition_text(p, c)}" + \
        (" -- which is not the case right now, so it is off." if off else " (true right now).")


def op_remove_conditions(ctx, op):
    p = ctx.project(op)
    kind, item, owner, label = resolve_item(p, need(op, "target"), "target")
    before = list(item.get("conditions") or [])
    if op.get("source") is not None:
        _, src, _, _ = resolve_item(p, op["source"], "source")
        item["conditions"] = [c for c in before if c["sourceId"] != src["id"]]
    else:
        item["conditions"] = []
    gone = len(before) - len(item["conditions"])
    touch(p)
    return f"Took {plural(gone, 'condition')} off {label}."


P = "project"
OPS = {
    # name: (function, summary, [(field, kind, required, help)])
    "new-project": (op_new_project, "make a project (a prompt), with blocks if given; it becomes the open one", [
        ("name", "str", True, "its name"),
        ("blocks", "json", False, 'list of blocks: [{"label": "Role", "text": "..."}, {"label": "Tone", "variants": [{"name": "warm", "text": "..."}]}]'),
        ("labels", "bool", False, "put each block's label in the prompt as a heading"),
        ("select", "bool", False, "make it the open project (default true)")]),
    "rename-project": (op_rename_project, "rename a project", [(P, "ref", False, ""), ("name", "str", True, "new name")]),
    "duplicate-project": (op_duplicate_project, "copy a project (fresh ids throughout); the copy becomes the open one", [
        (P, "ref", False, ""), ("name", "str", False, "the copy's name"), ("select", "bool", False, "")]),
    "delete-project": (op_delete_project, "delete a project and everything in it (ask the user first)", [(P, "ref", True, "")]),
    "select-project": (op_select_project, "make a project the open one (what the app shows, and what later changes default to)", [(P, "ref", True, "")]),
    "labels": (op_labels, "turn block labels as headings in the prompt on or off", [(P, "ref", False, ""), ("on", "bool", True, "")]),
    "add-block": (op_add_block, "add a block (a section of the prompt)", [
        (P, "ref", False, ""), ("label", "str", True, "its label"),
        ("text", "text", False, "its text (one variant, 'v1')"),
        ("variants", "json", False, 'or its variants: [{"name": "plain", "text": "..."}, {"name": "tight", "versions": [{"name": "300", "text": "..."}]}]'),
        ("active", "ref", False, "which variant it shows (default the first)"),
        ("on", "bool", False, "on (default) or on Null"),
        ("after", "ref", False, "put it after this block (or 'group:NAME')"),
        ("before", "ref", False, "put it before this block (or 'group:NAME')"),
        ("position", "str", False, "top, bottom (default) or a number"),
        ("group", "ref", False, "put it at the end of this group instead")]),
    "duplicate-block": (op_duplicate_block, "copy a block right after itself", [(P, "ref", False, ""), ("block", "ref", True, ""), ("label", "str", False, "the copy's label")]),
    "rename-block": (op_rename_block, "rename a block", [(P, "ref", False, ""), ("block", "ref", True, ""), ("label", "str", True, "")]),
    "delete-block": (op_delete_block, "delete a block and all its variants (ask the user first if it holds text)", [(P, "ref", False, ""), ("block", "ref", True, "")]),
    "move-block": (op_move_block, "move a block (a grouped block moves only among its group's members)", [
        (P, "ref", False, ""), ("block", "ref", True, ""), ("after", "ref", False, ""), ("before", "ref", False, ""), ("position", "str", False, "top, bottom or a number")]),
    "block-on": (op_block_on, "switch a block on, or onto Null (off: it keeps its variants)", [(P, "ref", False, ""), ("block", "ref", True, ""), ("on", "bool", True, "")]),
    "fold": (op_fold, "fold a block to its heading in the app (or every block, with no block named)", [(P, "ref", False, ""), ("block", "ref", False, ""), ("on", "bool", False, "fold (default) or unfold")]),
    "add-variant": (op_add_variant, "add a variant to a block (it does not become the one shown unless pick is true)", [
        (P, "ref", False, ""), ("block", "ref", True, ""), ("name", "str", False, "short name, e.g. 'warm'"),
        ("text", "text", False, "its text"),
        ("versions", "json", False, 'or its versions: [{"name": "300", "text": "..."}, {"name": "150", "text": "..."}]'),
        ("active", "ref", False, "with versions: which one it shows"),
        ("from", "ref", False, "copy this variant (every version) instead; text, if given, replaces the copied active version's"),
        ("after", "ref", False, "put it after this variant (default: last)"),
        ("pick", "bool", False, "make the block show it")]),
    "rename-variant": (op_rename_variant, "rename a variant", [(P, "ref", False, ""), ("block", "ref", True, ""), ("variant", "ref", True, ""), ("name", "str", True, "")]),
    "delete-variant": (op_delete_variant, "delete a variant and its versions (ask the user first if it holds text)", [(P, "ref", False, ""), ("block", "ref", True, ""), ("variant", "ref", True, "")]),
    "pick-variant": (op_pick_variant, "make a block show this variant ('null' puts the block on Null)", [(P, "ref", False, ""), ("block", "ref", True, ""), ("variant", "ref", True, "")]),
    "add-version": (op_add_version, "add a version to a variant (another degree of the same idea)", [
        (P, "ref", False, ""), ("block", "ref", True, ""), ("variant", "ref", False, "default: the one the block shows"),
        ("name", "str", False, "e.g. '150' or 'softer'"), ("text", "text", False, ""),
        ("from", "ref", False, "start from this version's text"), ("after", "ref", False, "put it after this version"),
        ("pick", "bool", False, "make the variant show it")]),
    "rename-version": (op_rename_version, "rename a version", [(P, "ref", False, ""), ("block", "ref", True, ""), ("variant", "ref", False, ""), ("version", "ref", True, ""), ("name", "str", True, "")]),
    "delete-version": (op_delete_version, "delete a version (ask the user first if it holds text)", [(P, "ref", False, ""), ("block", "ref", True, ""), ("variant", "ref", False, ""), ("version", "ref", True, "")]),
    "pick-version": (op_pick_version, "make a variant show this version ('null' puts the variant on Null)", [(P, "ref", False, ""), ("block", "ref", True, ""), ("variant", "ref", False, ""), ("version", "ref", True, "")]),
    "set-text": (op_set_text, "replace the whole text of a version (default: the version the block shows)", [
        (P, "ref", False, ""), ("block", "ref", True, ""), ("variant", "ref", False, ""), ("version", "ref", False, ""), ("text", "text", True, "")]),
    "edit-text": (op_edit_text, "replace one exact passage inside a version's text", [
        (P, "ref", False, ""), ("block", "ref", True, ""), ("variant", "ref", False, ""), ("version", "ref", False, ""),
        ("find", "text", True, "the exact text now there"), ("replace", "text", True, "what goes in its place"),
        ("all", "bool", False, "replace every occurrence")]),
    "group-blocks": (op_group_blocks, "wire blocks into a new group (they become one paragraph and get arrangements)", [
        (P, "ref", False, ""), ("blocks", "list", True, "the blocks"), ("label", "str", True, "the group's label")]),
    "join-group": (op_join_group, "wire one block into an existing group", [(P, "ref", False, ""), ("block", "ref", True, ""), ("group", "ref", True, "")]),
    "leave-group": (op_leave_group, "take a block out of its group", [(P, "ref", False, ""), ("block", "ref", True, "")]),
    "rename-group": (op_rename_group, "rename a group", [(P, "ref", False, ""), ("group", "ref", True, ""), ("label", "str", True, "")]),
    "disband-group": (op_disband_group, "undo a group: blocks stay as they are, its arrangements go (ask first if it has several)", [(P, "ref", False, ""), ("group", "ref", True, "")]),
    "group-on": (op_group_on, "switch a group on, or onto Null", [(P, "ref", False, ""), ("group", "ref", True, ""), ("on", "bool", True, "")]),
    "move-group": (op_move_group, "move a whole group", [(P, "ref", False, ""), ("group", "ref", True, ""), ("after", "ref", False, ""), ("before", "ref", False, ""), ("position", "str", False, "")]),
    "add-arrangement": (op_add_arrangement, "add an arrangement to a group: a copy of the one showing, changed by picks", [
        (P, "ref", False, ""), ("group", "ref", True, ""), ("name", "str", False, ""),
        ("from", "ref", False, "copy this arrangement instead of the one showing"),
        ("picks", "json", False, '{"Tone": "blunt", "Constraints": {"variant": "tight", "version": "150"}, "Extra": "off"}'),
        ("pick", "bool", False, "make the group show it")]),
    "set-arrangement": (op_set_arrangement, "change what an arrangement does with some members", [
        (P, "ref", False, ""), ("group", "ref", True, ""), ("arrangement", "ref", False, "default: the one showing"), ("picks", "json", True, "as for add-arrangement")]),
    "rename-arrangement": (op_rename_arrangement, "rename an arrangement", [(P, "ref", False, ""), ("group", "ref", True, ""), ("arrangement", "ref", True, ""), ("name", "str", True, "")]),
    "delete-arrangement": (op_delete_arrangement, "delete an arrangement (the blocks stay)", [(P, "ref", False, ""), ("group", "ref", True, ""), ("arrangement", "ref", True, "")]),
    "pick-arrangement": (op_pick_arrangement, "make a group show this arrangement ('null' puts the group on Null)", [(P, "ref", False, ""), ("group", "ref", True, ""), ("arrangement", "ref", True, "")]),
    "add-bank": (op_add_bank, "make a word bank: a NAME that blocks mention, replaced by its selected word", [
        (P, "ref", False, ""), ("name", "str", True, "CAPITALS_WITH_UNDERSCORES"), ("words", "list", False, "its words"), ("pick", "ref", False, "the selected word")]),
    "rename-bank": (op_rename_bank, "rename a bank and rewrite every mention of it", [(P, "ref", False, ""), ("bank", "ref", True, ""), ("name", "str", True, "")]),
    "delete-bank": (op_delete_bank, "delete a bank (mentions stay, as the bare name)", [(P, "ref", False, ""), ("bank", "ref", True, "")]),
    "add-words": (op_add_words, "add words to a bank", [(P, "ref", False, ""), ("bank", "ref", True, ""), ("words", "list", True, ""), ("pick", "ref", False, "")]),
    "set-word": (op_set_word, "change one word of a bank", [(P, "ref", False, ""), ("bank", "ref", True, ""), ("word", "ref", True, "the word now"), ("text", "text", True, "what it becomes")]),
    "remove-word": (op_remove_word, "take a word out of a bank", [(P, "ref", False, ""), ("bank", "ref", True, ""), ("word", "ref", True, "")]),
    "pick-word": (op_pick_word, "select the word a bank gives", [(P, "ref", False, ""), ("bank", "ref", True, ""), ("word", "ref", True, "")]),
    "save-take": (op_save_take, "save the project's current picks as a named take", [(P, "ref", False, ""), ("name", "str", True, "")]),
    "update-take": (op_update_take, "make a take record the current picks", [(P, "ref", False, ""), ("take", "ref", True, "")]),
    "apply-take": (op_apply_take, "put the project back to a take's picks", [(P, "ref", False, ""), ("take", "ref", True, "")]),
    "rename-take": (op_rename_take, "rename a take", [(P, "ref", False, ""), ("take", "ref", True, ""), ("name", "str", True, "")]),
    "delete-take": (op_delete_take, "delete a take", [(P, "ref", False, ""), ("take", "ref", True, "")]),
    "add-condition": (op_add_condition, "hold an item off unless a block or group is in a given state", [
        (P, "ref", False, ""),
        ("target", "json", True, 'what is held off: {"block": "Tone"} / {"block": "Tone", "variant": "warm"} / {"block": ..., "variant": ..., "version": ...} / {"group": "Voice"}'),
        ("source", "json", True, 'what it depends on: {"block": "Role"} or {"group": "Voice"}'),
        ("variants", "list", False, "the source block must show one of these variants"),
        ("versions", "json", False, 'or one of these versions: [{"variant": "tight", "version": "150"}]'),
        ("arrangements", "list", False, "the source group must show one of these"),
        ("enabled", "bool", False, "the source must be included (true) or muted (false)")]),
    "remove-conditions": (op_remove_conditions, "take conditions off an item (all, or those on one source)", [
        (P, "ref", False, ""), ("target", "json", True, "as for add-condition"), ("source", "json", False, "only those depending on this")]),
}

ASK_FIRST = {"delete-project", "delete-block", "delete-variant", "delete-version", "disband-group", "delete-bank", "delete-take", "delete-arrangement"}


def run_ops(state, ops, default_project=None):
    ctx = Ctx(state, default_project)
    lines = []
    for i, op in enumerate(ops):
        if not isinstance(op, dict) or not is_str(op.get("op")):
            raise Refused(f"Change {i + 1} has no \"op\".")
        name = op["op"]
        if name not in OPS:
            close = difflib.get_close_matches(name, list(OPS), n=2)
            raise Refused(f"Change {i + 1}: there is no op {q(name)}." + (" Did you mean " + " or ".join(q(c) for c in close) + "?" if close else ""))
        fields = {f[0] for f in OPS[name][2]} | {"op"}
        extra = [k for k in op if k not in fields and not k.startswith("_")]
        if extra:
            raise Refused(f"Change {i + 1} ({name}): unknown field{'s' if len(extra) > 1 else ''} {', '.join(q(x) for x in extra)}. "
                          f"It takes: {', '.join(sorted(fields - {'op'}))}.")
        try:
            lines.append(OPS[name][0](ctx, op))
        except Refused as e:
            raise Refused(f"Change {i + 1} ({name}): {e}")
    # Belt and braces: what the app would make of the result is the result.
    for p in state["projects"]:
        normalize_group_order(p)
        prune_condition_sources(p)
        touch_needed = p["id"] in ctx.touched
        if touch_needed:
            sync_active_arrangements(p)
    normalize(state)
    return lines, ctx


# --- reading ----------------------------------------------------------------------------


def mark(active, name):
    return f"[{name}]" if active else name


def describe_block_line(p, ev, b, head, full=False, with_text=True):
    """head opens the first line; the rest are indented to match (keeping a
    group's '|')."""
    out = []
    indent = re.sub(r"[^|]", " ", head)
    inc = ev.block_included(b)
    held = ev.dep_off(b)
    state = "on" if b["enabled"] else "Null"
    if held:
        state += ", held off by a condition"
    elif b["enabled"] and not inc:
        state += ", its group is off"
    out.append(f"{head}{b['label']}  ({state}){'  [folded]' if b.get('collapsed') else ''}")
    names = []
    for v in b["variants"]:
        nm = v["name"] + (" (held off)" if ev.dep_off(v) else "")
        if len(v["versions"]) > 1 or version_is_null(v):
            vs = " | ".join(mark(v["activeVersionId"] == s["id"], s["name"]) for s in v["versions"])
            if version_is_null(v):
                vs += " | [Null]"
            nm += " {" + vs + "}"
        names.append(mark(v["id"] == b["activeVariantId"], nm))
    out.append(f"{indent}  variants: " + "  ·  ".join(names))
    for c in b.get("conditions") or []:
        out.append(f"{indent}  held off unless {condition_text(p, c)}")
    for v in b["variants"]:
        for c in v.get("conditions") or []:
            out.append(f"{indent}  variant {q(v['name'])} held off unless {condition_text(p, c)}")
        for s in v["versions"]:
            for c in s.get("conditions") or []:
                out.append(f"{indent}  version {q(v['name'] + ' / ' + s['name'])} held off unless {condition_text(p, c)}")
    if full:
        for v in b["variants"]:
            for s in v["versions"]:
                tag = " (showing)" if (v["id"] == b["activeVariantId"] and v["activeVersionId"] == s["id"]) else ""
                out.append(f"{indent}  --- {v['name']} / {s['name']}{tag}")
                for line in (s["text"] or "").split("\n"):
                    out.append(f"{indent}  | {line}")
    elif with_text:
        sv = ev.effective_version(ev.effective_variant(b))
        out.append(f"{indent}  says: {snippet(sv['text'] if sv else '', 100)}")
    return out


def project_outline(p, full=False):
    ev = Ev(p)
    out = []
    n = 0
    for u in stack_units(p):
        if u["kind"] == "group":
            g = u["group"]
            st = "on" if g["enabled"] else "Null"
            if ev.dep_off(g):
                st += ", held off by a condition"
            arr = "  ·  ".join(mark(a["id"] == g["activeVariantId"], a["name"]) for a in g["variants"])
            out.append(f"   group {g['label']}  ({st})  arrangements: {arr}")
            for c in g.get("conditions") or []:
                out.append(f"     held off unless {condition_text(p, c)}")
            for b in u["blocks"]:
                n += 1
                out += describe_block_line(p, ev, b, f"{n:>3} | ", full)
            continue
        n += 1
        out += describe_block_line(p, ev, u["block"], f"{n:>3}   ", full)
    if p["banks"]:
        out.append("")
        out.append("   word banks:")
        for k in p["banks"]:
            out.append(f"     {k['name']}: " + "  ·  ".join(mark(w["id"] == k["activeWordId"], w["text"] or "(empty)") for w in k["words"]))
    if p["takes"]:
        out.append("")
        out.append("   takes: " + "  ·  ".join(t["name"] for t in p["takes"]))
    return out


def load_doc(args):
    if getattr(args, "file", None):
        return Doc(Path(args.file).expanduser(), None)
    lib = find_library(args.library)
    return Doc(lib.meta / DOC_NAME, lib)


def cmd_guide(doc, args):
    here = Path(__file__).resolve().parent
    for c in (here.parent / INSTRUCTIONS_FILE, here / INSTRUCTIONS_FILE):
        if c.is_file():
            print(c.read_text("utf-8"))
            return 0
    print(f"Refused: {INSTRUCTIONS_FILE} is not next to this tool. It is written into .local-gallery/ by Local Gallery when it opens the library.")
    return 1


def cmd_status(doc, args):
    s = doc.state
    lib = doc.lib
    print(f"Variations document: {doc.path}" + ("  (not made yet: the first change makes it)" if doc.fresh else ""))
    if lib:
        st = app_status(lib)
        if not st["open"]:
            print("Local Gallery: not open. Changes are read the next time Variations is opened.")
        else:
            vx = st.get("variations")
            if vx is None:
                print("Local Gallery: open (an older version that does not report on Variations).")
            elif not vx.get("loaded"):
                print("Local Gallery: open; Variations has not been opened since it started, so changes are read when it is.")
            else:
                where = "open on screen" if vx.get("open") else "loaded, not on screen"
                same = vx.get("sha256") == doc.sha
                print(f"Local Gallery: open; Variations is {where}; it holds " + ("this document." if same else "a different copy (it is about to load this one, or the user just changed it)."))
                if vx.get("waitingBecause"):
                    print(f"  It is waiting to load a change until {vx['waitingBecause']}.")
    print(f"{plural(len(s['projects']), 'project')}:")
    for p in s["projects"]:
        print(f"  {'*' if p['id'] == s['activeProjectId'] else ' '} {p['name']}  ({plural(len(p['blocks']), 'block')}, {plural(len(p['takes']), 'take')})")
    print("(* = the open project; changes go to it unless a change names another)")
    if lib:
        j = read_journal(lib)
        if j:
            e = j[-1]
            print(f"Last vx.py change: {e.get('at')} -- {e.get('summary', '')}")
    return 0


def cmd_projects(doc, args):
    s = doc.state
    if args.json:
        print(json.dumps([{"id": p["id"], "name": p["name"], "open": p["id"] == s["activeProjectId"],
                           "blocks": len(p["blocks"]), "groups": len(p["groups"]), "banks": len(p["banks"]), "takes": len(p["takes"]),
                           "words": count_words(assemble(p))} for p in s["projects"]], ensure_ascii=False, indent=1))
        return 0
    for p in s["projects"]:
        text = assemble(p)
        print(f"{'*' if p['id'] == s['activeProjectId'] else ' '} {p['name']}  -- {plural(len(p['blocks']), 'block')}, "
              f"{plural(len(p['groups']), 'group')}, {plural(len(p['banks']), 'bank')}, {plural(len(p['takes']), 'take')}; "
              f"prompt {plural(count_words(text), 'word')}  (id {p['id']})")
    return 0


def cmd_show(doc, args):
    p = find_project(doc.state, args.project)
    if args.json:
        out = copy.deepcopy(p)
        out["_prompt"] = assemble(p)
        print(json.dumps(out, ensure_ascii=False, indent=1))
        return 0
    s = doc.state
    print(f"Project {q(p['name'])}" + ("  (the open one)" if p["id"] == s["activeProjectId"] else "") +
          f"  -- labels as headings {'on' if p['includeLabels'] else 'off'}")
    print("[brackets] = what is picked. A '|' run is one group: its members make one paragraph.")
    print()
    for line in project_outline(p, full=args.full):
        print(line)
    text = assemble(p)
    print()
    print(f"The prompt now: {plural(count_words(text), 'word')}, {len(text)} characters (vx.py prompt prints it).")
    return 0


def cmd_block(doc, args):
    p = find_project(doc.state, args.project)
    ev = Ev(p)
    for ref in args.blocks:
        b = find_block(p, ref)
        if args.json:
            print(json.dumps(b, ensure_ascii=False, indent=1))
            continue
        g = group_of(p, b)
        print(f"Block {q(b['label'])}  id {b['id']}" + (f"  in group {q(g['label'])}" if g else ""))
        for line in describe_block_line(p, ev, b, "", full=True):
            print(line)
        notes = [(v["name"], s["name"], n) for v in b["variants"] for s in v["versions"] for n in split_notes(s["text"])["notes"]]
        if notes:
            print("  notes (never reach the prompt):")
            for vn, sn, n in notes:
                print(f"    {vn} / {sn}: {snippet(n, 120)}")
        print()
    return 0


def cmd_prompt(doc, args):
    p = find_project(doc.state, args.project)
    if args.take:
        p = copy.deepcopy(p)
        apply_take_to(p, find_take(p, args.take))
    text = assemble(p)
    if args.json:
        print(json.dumps({"project": p["name"], "take": args.take, "prompt": text, "words": count_words(text),
                          "characters": len(text), "units": [{"label": u["label"], "kind": u["kind"],
                                                              "blocks": [x["label"] for x in u["parts"]]} for u in prompt_units(p)]},
                         ensure_ascii=False, indent=1))
        return 0
    print(text)
    return 0


def cmd_find(doc, args):
    needle = args.text.lower()
    hits = 0
    for p in doc.state["projects"]:
        if args.project and p is not find_project(doc.state, args.project):
            continue
        for b in p["blocks"]:
            if needle in b["label"].lower():
                print(f"{p['name']} > block {q(b['label'])}")
                hits += 1
            for v in b["variants"]:
                for s in v["versions"]:
                    t = s["text"]
                    i = t.lower().find(needle)
                    if i >= 0:
                        hits += 1
                        print(f"{p['name']} > {b['label']} / {v['name']} / {s['name']}: …{snippet(t[max(0, i - 40):i + len(needle) + 40], 120)}…")
        for k in p["banks"]:
            if needle in k["name"].lower() or any(needle in w["text"].lower() for w in k["words"]):
                hits += 1
                print(f"{p['name']} > bank {k['name']}")
    if not hits:
        print(f"Nothing contains {q(args.text)}.")
    return 0


def check_project(p):
    issues = []
    names = {k["name"] for k in p["banks"]}
    seen = {}
    for b in p["blocks"]:
        seen.setdefault(b["label"].strip().lower(), []).append(b["label"])
        vn = {}
        for v in b["variants"]:
            vn.setdefault(v["name"].strip().lower(), []).append(v["name"])
            sn = {}
            for s in v["versions"]:
                sn.setdefault(s["name"].strip().lower(), []).append(s["name"])
                body = strip_notes(s["text"])
                for m in re.finditer(r"(?<![A-Za-z0-9_])([A-Z][A-Z0-9]*_[A-Z0-9_]*[A-Z0-9])(?![A-Za-z0-9_])", body):
                    if m.group(1) not in names:
                        close = difflib.get_close_matches(m.group(1), list(names), n=1)
                        issues.append(f"{b['label']} / {v['name']} / {s['name']}: {m.group(1)} looks like a word bank, but there is none by that name" +
                                      (f" (did you mean {close[0]}?)" if close else "") + ".")
                if split_notes(s["text"])["unclosed"]:
                    issues.append(f"{b['label']} / {v['name']} / {s['name']}: a note opened with a line of just // is never closed, so everything after it is a note.")
            dup = [x for x in sn.values() if len(x) > 1]
            if dup:
                issues.append(f"{b['label']} / {v['name']}: two versions share the name {q(dup[0][0])}.")
        dup = [x for x in vn.values() if len(x) > 1]
        if dup:
            issues.append(f"{b['label']}: two variants share the name {q(dup[0][0])}.")
        if all(not s["text"].strip() for v in b["variants"] for s in v["versions"]):
            issues.append(f"{b['label']}: has no text in any variant.")
    for lst in seen.values():
        if len(lst) > 1:
            issues.append(f"Two blocks share the label {q(lst[0])}; name them by id or rename one.")
    used = {k["name"]: 0 for k in p["banks"]}
    for b in p["blocks"]:
        for v in b["variants"]:
            for s in v["versions"]:
                for k in p["banks"]:
                    if bank_regex([k["name"]]).search(strip_notes(s["text"])):
                        used[k["name"]] += 1
    for k in p["banks"]:
        if not used[k["name"]]:
            issues.append(f"Bank {k['name']} is not mentioned in any text, so it does nothing.")
        if not active_word(k)["text"].strip():
            issues.append(f"Bank {k['name']}: its selected word is empty, so the prompt shows the bare name {k['name']}.")
    ev = Ev(p)
    for b in p["blocks"]:
        if b["enabled"] and ev.dep_off(b):
            issues.append(f"{b['label']}: is on, but a condition holds it off right now.")
        if ev.effective_variant(b) is None:
            issues.append(f"{b['label']}: conditions hold every variant off, so it shows nothing.")
    return issues


def cmd_check(doc, args):
    total = 0
    for p in doc.state["projects"]:
        if args.project and p is not find_project(doc.state, args.project):
            continue
        issues = check_project(p)
        if issues:
            print(f"{p['name']}:")
            for i in issues:
                print(f"  - {i}")
            total += len(issues)
    if not total:
        print("Nothing to report.")
    return 0


def cmd_export(doc, args):
    data = json.dumps(dict({"exportedAt": now_ms()}, **doc.state), ensure_ascii=False, indent=2)
    if args.out:
        Path(args.out).expanduser().write_text(data, "utf-8")
        print(f"Wrote {args.out}.")
    else:
        print(data)
    return 0


def cmd_journal(doc, args):
    if not doc.lib:
        print("The journal is kept for a library's own document only.")
        return 0
    for e in read_journal(doc.lib)[-args.n:]:
        print(f"{e.get('at')}  {e.get('summary', '')}")
        for line in (e.get("changes") or [])[:12] if len(e.get("changes") or []) > 1 else []:
            print(f"    {line}")
    return 0


def cmd_undo(doc, args):
    lib = doc.lib
    if not lib:
        raise Refused("undo works on a library's own document (it keeps the backups).")
    j = [e for e in read_journal(lib) if e.get("backup")]
    if not j:
        raise Refused("There is no vx.py change to undo.")
    e = j[-1]
    if e.get("afterSha256") != doc.sha and not args.force:
        raise Refused("Variations has changed since the last vx.py change (the user, or the app, saved it since). "
                      "Undoing would throw that away too. Reverse the change with the opposite change instead, or ask the user about --force.")
    with gzip.open(lib.ai / "backups" / e["backup"], "rb") as f:
        old = f.read()
    json.loads(old.decode("utf-8"))
    if args.dry_run:
        print(f"Would put back Variations as it was before: {e.get('summary', '').rstrip('.')} ({e.get('at')}).")
        return 0
    with ToolLock(lib):
        cur = Doc(doc.path, lib)
        if cur.sha != doc.sha:
            raise Refused("Variations changed while this ran; run it again.")
        backups = lib.ai / "backups"
        name = f"{stamp()}-{uuid.uuid4().hex[:6]}.variations.json.gz"
        with gzip.open(backups / name, "wb") as f:
            f.write(cur.raw)
        atomic_write(doc.path, old)
        sha = sha256_bytes(old)
        append_journal(lib, {"tool": "vx.py", "summary": f"undo: {e.get('summary', '')}", "backup": name,
                             "beforeSha256": cur.sha, "afterSha256": sha, "undoOf": e.get("id")})
    print(f"Done. Put back Variations as it was before: {e.get('summary', '').rstrip('.')}.")
    print(wait_for_app(lib, sha, {"no_wait": args.no_wait}))
    return 0


def cmd_ops(doc, args):
    if args.json:
        print(json.dumps({n: {"summary": d[1], "fields": [{"field": f, "kind": k, "required": r, "help": h} for f, k, r, h in d[2]]}
                          for n, d in OPS.items()}, ensure_ascii=False, indent=1))
        return 0
    for n, (_, summary, params) in OPS.items():
        print(f"{n}: {summary}")
        for f, k, r, h in params:
            print(f"    {f}{' (required)' if r else ''}{': ' + h if h else ''}")
    return 0


READERS = {
    "ops": cmd_ops,
    "guide": cmd_guide, "status": cmd_status, "projects": cmd_projects, "show": cmd_show, "block": cmd_block,
    "prompt": cmd_prompt, "find": cmd_find, "check": cmd_check, "export": cmd_export, "journal": cmd_journal, "undo": cmd_undo,
}


# --- changing ----------------------------------------------------------------------------


def prompt_diff(before, after):
    if before == after:
        return []
    return list(difflib.unified_diff(before.split("\n"), after.split("\n"), "before", "after", lineterm="", n=1))


def run_change(doc, ops, opts, default_project=None):
    lib = doc.lib
    with ToolLock(lib):
        if lib:
            doc = Doc(doc.path, lib)  # read again inside the lock
        before = copy.deepcopy(doc.state)
        state = copy.deepcopy(doc.state)
        lines, ctx = run_ops(state, ops, default_project)
        if state == before and not doc.fresh:
            print("Nothing to change: it is already like that.")
            for l in lines:
                print(f"  - {l}")
            return 0
        diffs = []
        for p in state["projects"]:
            old = next((x for x in before["projects"] if x["id"] == p["id"]), None)
            a, b = assemble(old) if old else "", assemble(p)
            if a != b:
                diffs.append((p["name"], prompt_diff(a, b)))
        if opts.get("dry_run"):
            print("Dry run -- nothing written. This would:")
        for l in lines:
            print(f"  - {l}")
        warn = [o["op"] for o in ops if o.get("op") in ASK_FIRST]
        if diffs:
            for name, d in diffs:
                print(f"\nThe prompt of {q(name)} would change:" if opts.get("dry_run") else f"\nThe prompt of {q(name)} changed:")
                for line in d[2:] if len(d) > 2 else d:
                    print("  " + line)
        else:
            print("\nNo prompt's text changes (names, variants not showing, takes or banks not in use).")
        if opts.get("dry_run"):
            if warn:
                print(f"\nThis removes things ({', '.join(sorted(set(warn)))}): make sure the user asked for it.")
            return 0
        summary = "; ".join(lines)[:300]
        sha = doc.save(state, {"summary": summary, "changes": lines, "ops": ops})
    print(f"\nDone. {plural(len(lines), 'change')} written to {doc.path.name}.")
    if lib:
        print(wait_for_app(lib, sha, opts))
    return 0


# --- the command line ----------------------------------------------------------------------


COMMON_DEFAULTS = {"library": None, "file": None, "project": None, "json": False, "dry_run": False, "no_wait": False}


def build_parser():
    # SUPPRESS, so an option given before the command is not reset by the
    # command's own copy of it; COMMON_DEFAULTS fills in what nobody gave.
    common = argparse.ArgumentParser(add_help=False, argument_default=argparse.SUPPRESS)
    common.add_argument("--library", help="the library folder (the one holding .local-gallery)")
    common.add_argument("--file", help="work on this exported Variations file instead of the library's own")
    common.add_argument("--project", help="the project to work on (name or id; default: the open one)")
    common.add_argument("--json", action="store_true", help="machine-readable output (reading commands)")
    common.add_argument("--dry-run", action="store_true", help="check and show the change without writing")
    common.add_argument("--no-wait", action="store_true", help="don't wait for the open app to confirm")

    p = argparse.ArgumentParser(
        prog="vx.py",
        description="Read and edit Local Gallery's Variations (the prompt composer). Read the instructions first: vx.py guide",
        parents=[common],
    )
    sub = p.add_subparsers(dest="cmd", metavar="command")

    def add(name, help_text):
        return sub.add_parser(name, help=help_text, parents=[common], description=help_text)

    add("guide", "print the AI instructions for Variations")
    add("ops", "every change a plan can hold, with its fields")
    add("status", "where the document is, whether the app has it, the projects")
    add("projects", "every project, with its size")
    s = add("show", "a project as an outline: blocks, variants, versions, groups, banks, takes")
    s.add_argument("--full", action="store_true", help="every version's whole text")
    s = add("block", "everything about some blocks, with every version's whole text")
    s.add_argument("blocks", nargs="+")
    s = add("prompt", "the assembled prompt, exactly as the app's Copy gives it")
    s.add_argument("--take", help="as it would be with this take applied (nothing is changed)")
    s = add("find", "where some text appears, in every project")
    s.add_argument("text")
    add("check", "look for problems: bank names with no bank, unused banks, duplicate names, empty blocks")
    s = add("export", "the whole document as JSON")
    s.add_argument("--out")
    s = add("journal", "the changes made with vx.py")
    s.add_argument("-n", type=int, default=15)
    s = add("undo", "put back the document from before the last vx.py change")
    s.add_argument("--force", action="store_true", help="even if it changed since (ask the user first)")
    s = add("apply", "make a batch of changes from a JSON plan, all or nothing")
    s.add_argument("plan", help='a JSON file {"project"?: ..., "ops": [...]} or a list of changes (\'-\' reads stdin)')

    for name, (_, summary, params) in OPS.items():
        s = add(name, summary)
        for field, kind, required, help_text in params:
            if field == P:
                continue
            flag = "--" + field
            h = help_text + (" (required)" if required else "")
            if kind == "bool":
                s.add_argument(flag, dest=field, metavar="true|false", help=h)
            elif kind == "list":
                s.add_argument(flag, dest=field, nargs="+", help=h)
            elif kind == "json":
                s.add_argument(flag, dest=field, metavar="JSON", help=h)
            elif kind == "text":
                s.add_argument(flag, dest=field, help=h)
                s.add_argument(flag + "-file", dest=field + "__file", metavar="FILE", help=f"read {field} from FILE ('-' = stdin)")
            else:
                s.add_argument(flag, dest=field, help=h)
    return p


def op_from_args(args):
    name = args.cmd
    op = {"op": name}
    for field, kind, required, _ in OPS[name][2]:
        if field == P:
            if args.project is not None:
                op[P] = args.project
            continue
        val = getattr(args, field, None)
        if kind == "text":
            fp = getattr(args, field + "__file", None)
            if fp is not None:
                if val is not None:
                    raise Refused(f"Give --{field} or --{field}-file, not both.")
                val = sys.stdin.read() if fp == "-" else Path(fp).expanduser().read_text("utf-8")
        if kind == "json" and val is not None:
            try:
                val = json.loads(val)
            except ValueError:
                if field in ("target", "source"):
                    val = {"block": val}
                else:
                    raise Refused(f"--{field} must be JSON, e.g. {OPS[name][2][[f[0] for f in OPS[name][2]].index(field)][3]}")
        if val is not None:
            op[field] = val
    return op


def main(argv=None):
    parser = build_parser()
    args = parser.parse_args(argv)
    for k, v in COMMON_DEFAULTS.items():
        if not hasattr(args, k):
            setattr(args, k, v)
    if not args.cmd:
        parser.print_help()
        return 2
    try:
        if args.cmd in ("guide", "ops"):
            return READERS[args.cmd](None, args)
        doc = load_doc(args)
        if args.cmd in READERS:
            return READERS[args.cmd](doc, args)
        opts = {"dry_run": args.dry_run, "no_wait": args.no_wait}
        if args.cmd == "apply":
            text = sys.stdin.read() if args.plan == "-" else Path(args.plan).expanduser().read_text("utf-8")
            try:
                plan = json.loads(text)
            except ValueError as e:
                raise Refused(f"The plan is not valid JSON: {e}")
            ops = plan.get("ops") if isinstance(plan, dict) else plan
            if not isinstance(ops, list) or not ops:
                raise Refused('A plan is {"ops": [ ... ]} (with "project" to name the project every op works on) or a list of changes.')
            default = (plan.get("project") if isinstance(plan, dict) else None) or args.project
            return run_change(doc, ops, opts, default)
        return run_change(doc, [op_from_args(args)], opts)
    except (Refused, Busy) as e:
        print(f"Refused: {e}")
        return 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except BrokenPipeError:  # output piped into head and cut short
        os.dup2(os.open(os.devnull, os.O_WRONLY), sys.stdout.fileno())
        sys.exit(0)
