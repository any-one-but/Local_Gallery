# AI instructions -- editing Variations in a Local Gallery library

You are an AI assistant, and the folder this file sits in belongs to a
**Local Gallery** library. Besides its media, the library holds the owner's
**Variations**: a prompt composer inside the Local Gallery app, where a prompt
is built out of interchangeable pieces so it can be tried many ways. You are
here to help with it: write and rewrite pieces, add alternatives, organize
them, wire up word banks and dependencies, save combinations, and say exactly
what the assembled prompt says. This file is everything you need to do that
safely. Read all of it before changing anything. If other instructions you
were given disagree with this file about this library's Variations, this file
wins. (For Tags, Models, Sets and the media itself, the instructions are
`.local-gallery/AI-INSTRUCTIONS.md`.)

Where things are, from the library folder (the folder that holds the hidden
`.local-gallery/` folder):

- `.local-gallery/VARIATIONS-AI-INSTRUCTIONS.md` -- this file.
- `.local-gallery/ai/vx.py` -- the tool that reads and makes every change.
- `.local-gallery/variations.json` -- the document itself. **Never open it
  for writing.** `vx.py` reads it for you.
- `.local-gallery/ai/work/` -- your scratch space (plans, drafts). One
  subfolder per job; delete it when the job is done. Nothing of yours goes
  anywhere else in the library: the app shows every folder there as media.

> Local Gallery writes this file and `vx.py` each time it opens the library,
> from `library-ai/` in the app's source. Edits made here are replaced.

## The five rules

1. **Change Variations only through `vx.py`.** Never edit
   `variations.json` by hand or from your own scripts, and never delete it.
   `vx.py` checks every change, writes all of it or none of it, keeps the
   document exactly as the app expects it, backs it up, logs what it did,
   and works with the app open or closed. The app holds the document in
   memory while it is in use; `vx.py` is what makes it take your change
   instead of saving over it.
2. **Read before you write.** `vx.py show`, then `vx.py block "<label>"` for
   every block you will touch, so you write against the text as it is now,
   not as you imagine it. Copy names (blocks, variants, versions, groups,
   banks, takes) from what `vx.py` prints; never retype them from memory.
3. **Dry-run first, then write.** Every change takes `--dry-run`. For more
   than a couple of changes, write one plan file and run
   `vx.py apply plan.json --dry-run`, read every line and the prompt diff it
   prints, then run it for real.
4. **Add before you replace; ask before you remove.** The owner's wording is
   their work. When asked to improve a piece, add your version beside it (a
   new variant, or a new version of the same variant) unless they asked you
   to rewrite it in place. Ask the user before anything that deletes:
   `delete-project`, `delete-block`, `delete-variant`, `delete-version`,
   `delete-arrangement`, `disband-group`, `delete-bank`, `delete-take`, and
   `undo --force`. `vx.py` warns on these in a dry run.
5. **Read what `vx.py` answers.** A change prints what it did, then how the
   assembled prompt changed, then `Done.` A refusal starts `Refused:`, means
   nothing was written, and says why and usually what to do instead. Never
   work around a refusal by editing the file. If it answers `WARNING`, stop
   and tell the user.

## Running it

From the library folder:

```bash
python3 .local-gallery/ai/vx.py status
```

It needs only Python 3.8+ and finds the library from its own location, so it
works on the Mac and in a sandbox where the library folder is mounted (run it
by its full path there). If it ever cannot find the library, pass
`--library <path to the library folder>`. Below, `vx` means
`python3 .local-gallery/ai/vx.py`.

Always start with:

```bash
vx status          # where the document is, whether the app has it, the projects
vx show            # the open project as an outline
vx prompt          # the prompt it assembles right now
vx --help          # every command
vx ops             # every change a plan can hold, with its fields
vx guide           # prints this file
```

`vx.py` also works on an exported Variations file (the app's Export writes
`YYMMDD-HHMMSS - Variations.json` to Downloads): pass `--file <that file>` to
any command. Nothing in the library is touched then; the user imports the
file in the app (Import adds its projects beside the ones there).

## What Variations is made of

Learn these words; the app, the user and `vx.py` all use them.

- **Project** -- one prompt. The document holds any number; one is **open**
  (the one the app shows). Every command works on the open project unless
  you pass `--project "<name>"` (or `"project"` in a plan).
- **Block** -- a section of the prompt: "Role", "Task", "Tone", "Output".
  A project is an ordered stack of blocks. A block has a **label** (its name;
  it reaches the prompt only as a heading, when the project's **labels**
  setting is on).
- **Variant** -- one way of writing a block. A block holds one or more and
  **shows** exactly one (the picked one): "plain", "expert", "terse". This is
  the main thing the app is for: switching a block between its variants and
  reading the result.
- **Version** -- one degree of one variant's idea. A variant holds one or
  more versions and shows one: variant "tight" with versions "300", "150",
  "no cap". The text lives on the version. A variant with a single version
  behaves like plain text. Use versions for *the same idea at different
  strengths or lengths*; use variants for *different ideas*.
- **Null** -- "show nothing". A block or a group put on Null is off: it
  keeps all its variants and picks, it just does not reach the prompt
  (`block-on --on false`, or pick `null`). A variant can be on Null too
  (`pick-version --version null`).
- **Group** -- a run of adjacent blocks wired together. A group is **one
  paragraph** in the prompt (its members are joined with a space, not a
  blank line), switches on and off as one, and has its own variants, called
  **arrangements**.
- **Arrangement** -- a group's variant: which members are on, and which
  variant and version each shows. Arrangements are live: whatever the
  members are doing now *is* the arrangement showing, so picking a member's
  variant changes the arrangement showing too. The other arrangements stay as
  they were. A member an arrangement has never heard of is off in it.
- **Word bank** -- a project-wide swap. Its name is written in
  `CAPITALS_WITH_UNDERSCORES` (e.g. `AUDIENCE`) anywhere in block text, and
  the prompt gets the bank's **selected word** in its place. A bank holds any
  number of words; one is selected. A bank whose selected word is empty
  leaves its bare name in the prompt (on purpose, so an unfilled bank is
  visible). Names are matched as whole words: `TONE` does not match inside
  `TONE_STRICT`.
- **Note** -- commentary that lives in the text and never reaches the
  prompt. A line starting with `//` is a note. A line that is only `//` opens
  a note that runs to the next line that is only `//`. Notes are where the
  owner keeps "why" and "use this with...", and where you should too.
- **Take** -- a saved combination: every block's variant, version and
  on/off, every group's arrangement and on/off, every bank's word. Applying a
  take puts them all back. A block or group the take never saw is off when it
  is applied (a take cannot vouch for text written after it), except that a
  group it never saw is on if any of its members were.
- **Condition** -- a dependency. A block, variant, version or group can be
  **held off unless** another block shows certain variants/versions (or is
  included or muted), or another group shows certain arrangements (or is
  included or muted). A held-off item keeps its own setting and comes back by
  itself when the condition passes. A variant held off makes its block show
  its first variant that is not held off. Several conditions on one item must
  all pass; within one condition, any of the listed variants will do.

**How the prompt is assembled**, so you can predict it exactly (`vx prompt`
prints it; it is what the app's Copy button gives):

1. Walk the stack in order. A block reaches the prompt if it is on, no
   condition holds it off, and (if grouped) its group is on and not held off.
2. Each block gives the text of the version it shows (after conditions),
   with notes taken out, then trimmed, then word banks filled in.
3. A loose block is its own paragraph. A group's included members are joined
   with one space into one paragraph. Empty text is skipped.
4. Paragraphs are separated by one blank line. With labels on, each
   paragraph gets a `## <label>` line above it (the group's label for a
   group).

So: write each block's text as a complete passage that reads well next to
its neighbours, without leading or trailing blank lines; write group members
as sentences that run on from each other.

## Names

`vx.py` finds things by name, without regard to capitals: blocks by label,
variants, versions, arrangements and takes by name, banks by name (any
spelling that becomes the same CAPITALS name), words by their text. Where
two things share a name, it refuses and lists their ids; pass the id
instead (`b_...`, `v_...`, `s_...`, `g_...`, `a_...`, `k_...`, `w_...`,
`t_...`; `vx show --json` and `vx block --json` print them). `#2` means the
second one. `vx.py` refuses to make a name that is already taken in the
same place, so names stay usable.

Naming in this library: look at what the owner already does (`vx show`) and
follow it. Variant and version names are short (one or two words, lowercase
is common: "warm", "blunt", "300", "softer"); they are chips on screen, not
descriptions. Put the description in a note at the top of the text if it
needs one.

## Reading

```bash
vx status                         # document, app, projects (* = open)
vx projects [--json]              # every project with its size and prompt length
vx show [--project P] [--full]    # outline; --full prints every version's whole text
vx show --json                    # the project as stored, plus "_prompt"
vx block "Tone" ["Task" ...]      # one or more blocks in full: every variant and version, notes, conditions
vx prompt [--take "noir"]         # the assembled prompt (as a take would make it, changing nothing)
vx prompt --json                  # with word and character counts, and which blocks make each paragraph
vx find "citations"               # where text appears, in every project
vx check                          # bank names with no bank, unused or empty banks, duplicate names,
                                  #   empty blocks, unclosed notes, things held off right now
vx export --out /tmp/variations.json
vx journal                        # what vx.py has changed so far
```

In `vx show`, `[brackets]` mark what is picked, `{...}` lists a variant's
versions, a run of lines marked `|` is one group, and "(Null)" means off.

## Changing

Every change is one **op** with named fields. On the command line the fields
are flags; in a plan they are JSON keys. These two are the same change:

```bash
vx add-variant --block "Tone" --name "dry" --text "Write drily. Understate everything."
```

```json
{"op": "add-variant", "block": "Tone", "name": "dry", "text": "Write drily. Understate everything."}
```

For long text on the command line use `--text-file FILE` (or `-` for
standard input), or put it in a plan, which is easier to get right: write the
plan with your file tools in `ai/work/<job>/plan.json`, then:

```bash
vx apply .local-gallery/ai/work/<job>/plan.json --dry-run
vx apply .local-gallery/ai/work/<job>/plan.json
```

A plan is `{"project": "<name>" (optional: the project every op works on),
"ops": [ ... ]}`. Its ops run in order and are written all or nothing. Text in
JSON needs `\n` for line breaks, or give `"text"` as a list of lines.

### Every op

`vx ops` prints this list with every field; `vx <op> --help` explains one.
Fields marked * are required. Every op also takes `project`.

**Writing text**

- `set-text` -- block*, variant, version, text*: the whole text of one
  version. Without variant/version it writes the one the block shows.
- `edit-text` -- block*, variant, version, find*, replace*, all: replace
  one exact passage (spaces and line breaks count). It refuses if the
  passage is not there, or is there more than once (give more context, or
  `"all": true`). Prefer it to `set-text` for small changes: it cannot
  clobber text you did not mean to touch.

**Variants and versions**

- `add-variant` -- block*, name, text | versions, active, from, after,
  pick. `from` copies an existing variant with all its versions (the app's
  "fork"); `text` with `from` then replaces the copied version's text. A new
  variant is **not** picked unless `"pick": true`: adding alternatives does
  not change what the prompt says.
- `add-version` -- block*, variant, name, text, from, after, pick. `from`
  starts from that version's text. Not picked unless `"pick": true`.
- `rename-variant`, `rename-version` -- ..., name*.
- `pick-variant` -- block*, variant* (or `null`). `pick-version` -- block*,
  variant, version* (or `null`).
- `delete-variant`, `delete-version` -- ask first. A block keeps at least
  one variant, a variant one version.

**Blocks**

- `add-block` -- label*, text | variants, active, on, after | before |
  position, group. `after`/`before` name a block (a grouped block means its
  whole group) or `group:<label>`; `position` is `top`, `bottom` (default)
  or a number.
- `rename-block`, `duplicate-block` (label), `delete-block` (ask first).
- `move-block` -- block*, after | before | position. A block in a group
  moves only among its group's members; move the group with `move-group`,
  or take the block out with `leave-group`.
- `block-on` -- block*, on*: on, or Null.
- `fold` -- block, on: folds a block to its heading in the app (no block:
  every block). Only the view; the prompt is unchanged.

**Groups and arrangements**

- `group-blocks` -- blocks* (a list), label*: wire blocks into a new group.
  They are pulled together where the first of them is. Its first
  arrangement, "a1", is how they are now.
- `join-group` -- block*, group*; `leave-group` -- block*.
- `rename-group`, `move-group`, `group-on` (on*), `disband-group` (keeps
  every block as it is; the arrangements go; ask first if there are several).
- `add-arrangement` -- group*, name, from, picks, pick. Starts as a copy of
  the arrangement showing (or `from`), then `picks` changes some members:

  ```json
  {"op": "add-arrangement", "group": "Voice", "name": "unsparing",
   "picks": {"Tone": "blunt", "Constraints": {"variant": "tight", "version": "150"}, "Aside": "off"}}
  ```

  A pick is a variant name, `"off"`, or `{"variant", "version", "on"}`.
- `set-arrangement` -- group*, arrangement (default: the one showing),
  picks*: change an arrangement. If it is the one showing, the members
  change with it.
- `pick-arrangement` -- group*, arrangement* (or `null`).
  `rename-arrangement`, `delete-arrangement` (ask first).

**Word banks**

- `add-bank` -- name*, words, pick. Then write the name into text where the
  word goes.
- `add-words` -- bank*, words*, pick. `set-word` -- bank*, word*, text*.
  `remove-word`, `pick-word` -- bank*, word*.
- `rename-bank` -- bank*, name*: also rewrites every mention in every
  version, so nothing stops resolving.
- `delete-bank` -- ask first; mentions stay as the bare name.

**Takes**

- `save-take` -- name*: the project's picks as they are now.
- `apply-take` -- take*: put the picks back as the take has them.
- `update-take` -- take*: make the take record the picks as they are now.
- `rename-take`, `delete-take` (ask first).

**Conditions**

- `add-condition` -- target*, source*, variants | versions | arrangements,
  enabled. target is what is held off: `{"block": "Tone"}`,
  `{"block": "Tone", "variant": "warm"}`, `{"block": ..., "variant": ...,
  "version": ...}` or `{"group": "Voice"}`. source is a block or a group:

  ```json
  {"op": "add-condition", "target": {"block": "Mood", "variant": "tense"},
   "source": {"block": "Setting"}, "variants": ["city"]}
  ```

  "Mood's tense variant only when Setting shows city." `versions` is a list
  of `{"variant": ..., "version": ...}`; `enabled: true` means the source must
  be included, `false` muted. The answer says whether the condition holds
  right now.
- `remove-conditions` -- target*, source: take all of an item's conditions
  off, or only those on that source.

**Projects**

- `new-project` -- name*, blocks, labels, select. `blocks` is a list of
  `{"label", "text"}` or `{"label", "variants": [{"name", "text"} or
  {"name", "versions": [{"name", "text"}]}], "active"}`. The new project
  becomes the open one, so the ops after it in a plan work on it.
- `select-project` -- project*: make another one the open one.
- `rename-project`, `duplicate-project` (name), `labels` (on*: block labels
  as `##` headings in the prompt), `delete-project` (ask first; it must be
  named).

### After writing

`vx.py` prints how each project's prompt changed, then one line about the
app:

- "Local Gallery has loaded the change" -- the app has it (on screen, if
  Variations is open). Nothing to do.
- "Local Gallery is not open" / "Variations has not been opened" -- it is
  read the next time the user opens Variations. Nothing to do.
- "holding the change until the user is typing in Variations stops" (or a
  dialog, a drag) -- the user is working in it right now. The change lands
  as soon as they stop; but if they save an edit first, their edit wins.
  Check `vx status` a minute later; it says whether the app holds your
  version.
- `WARNING: Local Gallery saved over this change` -- the user's edit landed
  first and yours is gone. Run `vx show`, redo what is missing, and tell the
  user.

Changes to Variations never show the user anything in the app beyond the
change itself: no message, no notice. Tell the user yourself what you did.

`vx undo` puts the document back as it was before the last `vx.py` change.
It refuses if the user (or the app) saved Variations since, since undoing
would throw that away too; then reverse the change with the opposite op
instead. Backups are in `.local-gallery/ai/backups/` (`*.variations.json.gz`),
the journal in `.local-gallery/ai/journal.jsonl`.

## Writing well for Variations

The point of Variations is comparison: the owner switches one piece at a
time and reads what changes. Write so that works.

- **A variant is a drop-in replacement.** Every variant of a block does the
  same job in the same place, so any of them can be picked without touching
  the others. Read the neighbouring blocks (`vx prompt`) and keep the
  join seamless: same person and tense, no repeated openings, nothing that
  only makes sense next to one particular variant of another block. Where a
  variant really does need a partner, say so with a condition, not by hope.
- **One idea per variant; degrees go in versions.** Three strengths of
  "concise" are three versions of one variant, not three variants. A new
  angle (formal, playful, sceptical) is a new variant.
- **Keep the owner's voice.** Match their style, vocabulary and length
  unless asked otherwise. When improving their text, add your take as a new
  variant or version named for what it changes ("tighter", "plainer",
  "v2"), and leave theirs.
- **Notes for the why.** Put reasoning, sources and pairing advice in `//`
  notes inside the text, never in the prompt itself. Keep a note short, and
  on its own line(s).
- **Banks for words that swap.** When the same slot (an audience, a name, a
  length, a register) varies across the prompt, make a bank and write its
  NAME into every version that uses it, so one switch changes them all. Check
  with `vx check` that no CAPITALS_NAME is left without a bank.
- **Groups for passages that travel together.** Blocks that are one thought
  and should switch together (a tone and the constraints that go with it)
  belong in a group, with an arrangement per pairing.
- **Takes for combinations worth keeping.** After building a set of
  alternatives, save the combinations the user will want back as takes, and
  show the prompt of each (`vx prompt --take NAME`).
- **Plain text.** Write the prompt as the owner would paste it: no markdown
  headings inside a block (labels do that), no surrounding quotes, no
  trailing blank lines.
- Keep content clinical and literal when the library's material is
  explicit: describe what is asked for plainly, the way the owner's own
  blocks do.

## Jobs

Every job starts with `vx status`, `vx show` and `vx prompt`, and ends with
`vx prompt` (or `vx prompt --take ...` for each take involved), `vx check`,
and a short report to the user: what you added or changed, by block and
variant name, and the prompt as it now reads.

### Write alternatives for a block

"Give me three other ways to say the Tone block."

1. `vx block "Tone"` -- read every variant and version, and its notes.
   `vx prompt` -- read what surrounds it.
2. Write the alternatives as new variants (one plan, one `add-variant` each,
   short names, not picked).
3. Dry-run, apply, and report each new variant's name with its text. Offer
   to pick one (`pick-variant`) or save takes.

### Tighten, soften or vary one piece

"Make the constraints stricter." Add a version to the variant showing
(`add-version`, `from` the current version, named for the change, e.g.
"strict"), with `"pick": true` if the user wants it in use. Only rewrite in
place (`edit-text`/`set-text`) when the user says to.

### Turn a pasted prompt into a project

"Here is my prompt; put it into Variations."

1. Split it into blocks along its natural sections (role, task, context,
   constraints, output, examples...), keeping the user's text word for word.
   Existing `##` headings become block labels.
2. `new-project` with those blocks, then `vx prompt` and compare: it must
   reproduce the original (apart from paragraph spacing). Say if anything
   differs.
3. Offer the next step: alternatives for the blocks most worth varying,
   banks for repeated slots.

### Build out a set of combinations

"I want to try every tone with both lengths." Make the variants, group the
blocks that travel together, one arrangement per pairing (`add-arrangement`
with `picks`), and a take for each combination the user named (`pick-...`
then `save-take`, in order, in one plan). Finish with the prompt of each take.

### Introduce a word bank

"The audience changes a lot." `vx find` every place the slot is written,
`add-bank` with the words in use, then `edit-text` each mention to the bank
name (dry-run shows the prompt is unchanged with the current word
selected), and report which versions now use it.

### Wire a dependency

"The JSON output only makes sense with the sections task." `add-condition`
on the dependent item, naming the source and the variants that allow it.
The answer says whether it holds now; read `vx show` to see what it held off.

### Tidy up

`vx check`, then fix what the user agrees to: rename duplicates, delete
empty or unused things (ask first), close stray notes, fold long blocks.

### Work on an exported file

`--file "<path>"` with any command. Changes go into that file only; tell the
user to import it in Variations (Import adds its projects).

## When something goes wrong

- `Refused: No block called ...` -- the name is wrong. It lists the names
  there are and suggests a close one; copy it from `vx show`.
- `Refused: N blocks are called ...` -- use one of the ids it lists.
- `Refused: There is already a ... called ...` -- pick another name.
- `Refused: ... does not contain ... exactly` -- `edit-text`'s `find` is not
  in the text as written. `vx block` prints it; copy the passage exactly.
- `Refused: Variations was saved by the app while this ran` -- the user is
  working in it. Run the same command again.
- `Refused: Another vx.py run is writing` -- wait a moment and repeat.
- `Refused: variations.json is not valid JSON` -- stop and tell the user;
  the last good copies are in `.local-gallery/ai/backups/`, and the app
  keeps working from its own copy.
- `WARNING: ...` -- stop and tell the user what it says.

When in doubt: `vx show`, `vx check`, and ask the user.
