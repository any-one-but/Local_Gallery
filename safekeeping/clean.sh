#!/usr/bin/env bash

set -euo pipefail

SCRIPT_VERSION="1.20.0"
# Fallback cap for the resize step if the connected display resolution cannot
# be detected. Normal runs replace this with the highest-resolution active
# monitor, measured by pixel count.
MAX_MEDIA_HEIGHT=3200
MAX_MEDIA_WIDTH=0
MAX_MEDIA_PIXELS=0
PROGRESS_BAR_WIDTH=32
PROGRESS_BAR_MIN_WIDTH=4
EMPTY_ITEMS_BUCKET_NAME="_quarantined_media"
SIMILAR_ITEMS_BUCKET_NAME="_quarantined_media"
# Where step 12's height test writes its sample renders. It sits in the media
# folder so the results can be browsed like anything else, which means every
# step's find has to prune it: it is full of images the run must not treat as
# library media and re-process.
VHS_TEST_FOLDER_NAME="_vhs_height_test"
# Where step 17 keeps the originals of pictures it could not convert in a way
# that can be undone exactly. Pruned by every step's find, like the above.
JXL_ORIGINALS_FOLDER_NAME="_jpeg_xl_originals"
# czkawka similarity tuning. The scans used to run at pure defaults, which
# leaves accuracy on the table: the default Nearest resize filter produces
# noisy perceptual hashes that both collide distinct images (false culls) and
# drift real near-duplicates past the threshold (missed dupes). Lanczos3 gives
# cleaner, more representative hashes so both error modes drop; the hash size
# and algorithm are pinned so behavior stays stable across czkawka versions.
# For hash size 16, czkawka recommends max-difference up to 20; 8 stays fairly
# strict while catching more real near-dupes than the default 5. Video accuracy
# scales mainly with scan-duration, so we compare a longer window per file.
CZKAWKA_IMAGE_HASH_SIZE=16
CZKAWKA_IMAGE_HASH_ALG="Gradient"
CZKAWKA_IMAGE_FILTER="Lanczos3"
CZKAWKA_IMAGE_MAX_DIFF=8
CZKAWKA_VIDEO_TOLERANCE=10
CZKAWKA_VIDEO_SCAN_DURATION=20
STEP8_TRIM_SECONDS=10
STEP9_TRIM_END_SECONDS=10
STEP12_IMAGE_FORMAT="avif"
# AVIF encode tuning for the recompress step. The image path stages through a
# Lanczos3 resize and hands off to avifenc/libaom. Quality is libavif's own
# 0..100 scale (100 = lossless), not a CRF; higher is better. sharpyuv uses a
# better RGB-to-YUV420 conversion but is off by default because it is unmeasured
# here.
STEP12_AVIF_QUALITY=45
STEP12_AVIF_SPEED=6
STEP12_AVIF_SHARPYUV=0
STEP12_WEBP_QUALITY=80
STEP14_AV1_CRF=32
STEP14_AV1_PRESET=6
# Step 15 pace. slow = one file at a time with the encoder free to take the
# whole machine, which is how this step has always run. ultra = several files
# at once, the pool sized from the machine (see step15_ultra_jobs) and each
# job held to its share of the cores.
STEP15_RECOMPRESS_PACE="slow"
STEP15_ULTRA_IMAGE_JOBS=0
STEP15_ULTRA_VIDEO_JOBS=0
STEP15_ULTRA_MAX_JOBS=32
# Threads handed to each job while ultra is running. Set per pool by
# step15_ultra_threads; ignored at the slow pace, where the encoder decides.
STEP15_JOB_THREADS=1
# VHS step: analog NTSC/VHS look via ntsc-rs. Height is the scanline size
# the picture is resized to before the effect. 800 was the standalone
# script's hardcoded size; 480 is 480p; then every 100px up to 1500.
STEP13_VHS_HEIGHT=800
STEP13_VHS_HEIGHTS=(480 500 600 700 800 900 1000 1100 1200 1300 1400 1500)
STEP13_VHS_CLI="/Applications/ntsc-rs.app/Contents/MacOS/ntsc-rs-cli"
# Optimage step. The app binary is the CLI entry point that matters: the
# bundled cli/optimage handles PNG and JPEG only, while the app itself handles
# every format it advertises AND uses whatever the app's own Preferences say —
# which is what "drag it in and let it work" means. Files are handed over in
# batches so the progress bar moves; each batch is one app launch.
STEP5_OPTIMAGE_BIN="/Applications/Optimage.app/Contents/MacOS/Optimage"
STEP5_OPTIMAGE_BATCH=200
# fast = one file at a time, each tool free to use the machine as it likes.
# slow = one file at a time, one CPU thread, background priority, so it can
# sit running without loading the machine. ultra = several files at once, the
# pool sized from the machine (see step13_vhs_ultra_jobs).
STEP13_VHS_PACE="fast"
# Ultra pace pool sizes. 0 means "work it out from this machine"; a positive
# number overrides that. The ceiling is a guard against a very wide machine
# opening more slots than the disk and the memory bus can feed.
STEP13_VHS_ULTRA_IMAGE_JOBS=0
STEP13_VHS_ULTRA_VIDEO_JOBS=0
STEP13_VHS_ULTRA_MAX_JOBS=32
# Threads handed to each job while ultra is running. Set per pool by
# step13_vhs_ultra_threads so the slots add up to the machine rather than each
# one trying to take all of it.
STEP13_VHS_JOB_THREADS=1
# Step 6 delete criteria, chosen up front by choose_step12_delete_criteria:
# a space-separated list of criterion numbers, ascending, e.g. "1 7 14". A
# file matching any of them is deleted. 0 (or empty) means none.
STEP12_DELETE_CHOICE=0
# Opening an archive can reveal more archives, so step 10 rescans after
# each pass. This caps how deep that chain may go.
STEP11_ARCHIVE_MAX_PASSES=8
# Color grade step: five dials, each a whole percentage from -100 to 100,
# zero meaning "leave it alone". They are the gallery app's own filter
# controls -- same names, same arithmetic, same order -- so the numbers set
# here mean what they mean in the app. color_grade_filter_chain has the math.
COLOR_GRADE_BRIGHTNESS=0
COLOR_GRADE_CONTRAST=0
COLOR_GRADE_SATURATION=0
COLOR_GRADE_TEMPERATURE=0
COLOR_GRADE_HUE=0
# The quick set, in dial order: brightness, contrast, saturation, temperature,
# hue shift. A gentle lift rather than a look -- enough to bring a flat picture
# up, not enough to be read as an effect.
COLOR_GRADE_ENHANCE=(0 5 10 0 5)
# Step 13 pace. slow = one file at a time with ffmpeg free to take the whole
# machine, which is how the step first shipped. ultra = several files at once,
# the pool sized from the machine (see color_grade_ultra_jobs) and each job
# held to its share of the cores.
COLOR_GRADE_PACE="slow"
COLOR_GRADE_ULTRA_IMAGE_JOBS=0
COLOR_GRADE_ULTRA_VIDEO_JOBS=0
COLOR_GRADE_ULTRA_MAX_JOBS=32
COLOR_GRADE_JOB_THREADS=1
STEP_ORDER=(1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17)
# The core cleanup, as the queue's `0` / `core` expands it. It ends before
# compression (step 9), which is run on its own when wanted.
CORE_STEPS=(1 2 3 4 5 6 7 8)
# The step running now, or whose options are being asked. Every "Step N"
# label the steps print reads it, so a label always names the number shown
# in the menu.
CURRENT_STEP=0
# How step 9 compresses, chosen with the step's options. optimage = Optimage
# at its own settings (larger files, higher quality; step_optimage_compress).
# encode = re-encode images to AVIF/WebP and videos to AV1 (smaller files,
# lower quality; step_recompress_media).
COMPRESS_METHOD="encode"
# One pace for the whole run, asked once (choose_run_pace) and shared by every
# step in the queue that has one. normal = each step as it has always run.
# turbo = as much at once as the machine can take. gentle = background
# priority for the whole run. apply_run_pace translates it into each step's
# own pace variable, so the steps that had a pace before read what they
# always read.
RUN_PACE="normal"
# The steps that read the pace. The question is only asked when the queue
# holds one of them.
PACE_STEPS=(2 3 5 7 8 9 14 15)
# Pool size overrides for the turbo pools added for the core cleanup. 0 means
# "work it out from this machine" (turbo_width).
TURBO_IMAGE_JOBS=0
TURBO_VIDEO_JOBS=0
TURBO_MAX_JOBS=32
# Threads each turbo pool job may use. Set per pool by turbo_pool.
TURBO_JOB_THREADS=1

# ── Terminal capabilities, palette, and box-drawing glyphs ───────────
# A TTY gets the full DOS-style UI (16 colors, line/block glyphs); a pipe
# falls back to plain 7-bit ASCII so logs stay readable.
if [[ -t 1 ]]; then
  UI_TTY=1
else
  UI_TTY=0
fi

if [[ "$UI_TTY" -eq 1 ]]; then
  C_RESET=$'\033[0m'
  C_BOLD=$'\033[1m'
  C_DIM=$'\033[2m'
  C_BLUE=$'\033[34m'
  C_CYAN=$'\033[36m'
  C_GREEN=$'\033[32m'
  C_YELLOW=$'\033[33m'
  C_RED=$'\033[31m'
  C_WHITE=$'\033[97m'

  G_H='─';  G_V='│'
  G_TL='┌'; G_TR='┐'; G_BL='└'; G_BR='┘'; G_ML='├'; G_MR='┤'
  G_DH='═'; G_DV='║'; G_DTL='╔'; G_DTR='╗'; G_DBL='╚'; G_DBR='╝'
  G_BARF='█'; G_BARE='░'
  G_ARROW='»'; G_DOT='·'; G_BULL='•'
else
  C_RESET=""; C_BOLD=""; C_DIM=""
  C_BLUE=""; C_CYAN=""; C_GREEN=""; C_YELLOW=""; C_RED=""; C_WHITE=""

  G_H='-';  G_V='|'
  G_TL='+'; G_TR='+'; G_BL='+'; G_BR='+'; G_ML='+'; G_MR='+'
  G_DH='='; G_DV='|'; G_DTL='+'; G_DTR='+'; G_DBL='+'; G_DBR='+'
  G_BARF='#'; G_BARE='-'
  G_ARROW='>'; G_DOT='.'; G_BULL='*'
fi

UI_STATUS_ACTIVE=0
UI_CURSOR_HIDDEN=0
UI_PROGRESS_KEY=""
UI_PROGRESS_PCT=-1
UI_WIDTH_MAX=64

ui_cols() {
  local w="${COLUMNS:-}"
  if ! is_int "$w" || [[ "$w" -le 0 ]]; then
    w="$(tput cols 2>/dev/null || printf "80")"
  fi
  if ! is_int "$w" || [[ "$w" -le 0 ]]; then w=80; fi
  printf "%s" "$w"
}

# Tidy frame width: track the terminal but cap it so boxes stay compact.
ui_width() {
  local w
  w="$(ui_cols)"
  if [[ "$w" -gt "$UI_WIDTH_MAX" ]]; then w="$UI_WIDTH_MAX"; fi
  if [[ "$w" -lt 24 ]]; then w=24; fi
  printf "%s" "$w"
}

# Repeat a (possibly multibyte) glyph N times. tr can't do this safely for
# UTF-8 box characters, so build the run a character at a time.
ui_repeat() {
  local ch="$1" n="${2:-0}" out="" i
  [[ "$n" -lt 0 ]] && n=0
  for ((i=0; i<n; i++)); do out+="$ch"; done
  printf "%s" "$out"
}

ui_hide_cursor() {
  if [[ "$UI_TTY" -eq 1 && "$UI_CURSOR_HIDDEN" -eq 0 ]]; then
    printf "\033[?25l"
    UI_CURSOR_HIDDEN=1
  fi
}

ui_show_cursor() {
  if [[ "$UI_TTY" -eq 1 && "$UI_CURSOR_HIDDEN" -eq 1 ]]; then
    printf "\033[?25h"
    UI_CURSOR_HIDDEN=0
  fi
}

# The terminal's typing settings, as they were when the script started.
# Something run during a long queue can leave the terminal in "raw" mode --
# typed letters stop showing and Enter prints ^M instead of ending the line --
# and a question asked in that state looks frozen (the type-DELETE prompt of
# step 6 was where it was noticed). So every question first puts the
# settings back (ui_prompt), and so does quitting, however it happens.
UI_TTY_SAVED=""
if [[ -t 0 ]]; then
  UI_TTY_SAVED="$(stty -g 2>/dev/null || true)"
fi

ui_restore_typing() {
  [[ -t 0 ]] || return 0
  if [[ -n "$UI_TTY_SAVED" ]]; then
    stty "$UI_TTY_SAVED" 2>/dev/null || true
  fi
  # Whatever the saved state was (the terminal may already have been broken
  # when the script started), these are what typing a line needs: Enter ends
  # the line, letters show, the line can be edited, and Ctrl+C works.
  stty icrnl icanon echo echoe isig 2>/dev/null || true
}

ui_on_signal() { ui_show_cursor; ui_restore_typing; exit 130; }
trap 'ui_show_cursor; ui_restore_typing' EXIT
trap 'ui_on_signal' INT TERM

ui_clear_status_line() {
  if [[ "$UI_TTY" -eq 1 && "${UI_STATUS_ACTIVE:-0}" -eq 1 ]]; then
    printf "\r\033[K"
    UI_STATUS_ACTIVE=0
    ui_show_cursor
  fi
}

ui_box_top()    { ui_clear_status_line; printf "%s%s%s%s%s\n" "$C_DIM" "$G_TL" "$(ui_repeat "$G_H" $(( $(ui_width) - 2 )))" "$G_TR" "$C_RESET"; }
ui_box_sep()    { ui_clear_status_line; printf "%s%s%s%s%s\n" "$C_DIM" "$G_ML" "$(ui_repeat "$G_H" $(( $(ui_width) - 2 )))" "$G_MR" "$C_RESET"; }
ui_box_bottom() { ui_clear_status_line; printf "%s%s%s%s%s\n" "$C_DIM" "$G_BL" "$(ui_repeat "$G_H" $(( $(ui_width) - 2 )))" "$G_BR" "$C_RESET"; }

# A single boxed row. Text must be plain ASCII so byte length == column width.
ui_box_line() {
  local text="$1" color="${2:-$C_RESET}"
  local w inner pad
  w="$(ui_width)"
  inner=$(( w - 2 ))
  pad=$(( inner - ${#text} - 1 ))
  [[ "$pad" -lt 0 ]] && pad=0
  ui_clear_status_line
  printf "%s%s%s %s%s%s%s%s%s%s\n" \
    "$C_DIM" "$G_V" "$C_RESET" \
    "$color" "$text" "$C_RESET" \
    "$(ui_repeat ' ' "$pad")" \
    "$C_DIM" "$G_V" "$C_RESET"
}

# Double-ruled title banner with an optional right-aligned tag (e.g. version).
ui_banner() {
  local left="$1" right="${2:-}"
  local w inner pad
  w="$(ui_width)"
  inner=$(( w - 2 ))
  pad=$(( inner - ${#left} - ${#right} - 4 ))
  [[ "$pad" -lt 1 ]] && pad=1
  ui_clear_status_line
  printf "%s%s%s%s%s\n" "$C_BOLD$C_CYAN" "$G_DTL" "$(ui_repeat "$G_DH" "$inner")" "$G_DTR" "$C_RESET"
  printf "%s%s%s  %s%s%s%s%s%s%s  %s%s%s\n" \
    "$C_BOLD$C_CYAN" "$G_DV" "$C_RESET" \
    "$C_BOLD$C_WHITE" "$left" "$C_RESET" \
    "$(ui_repeat ' ' "$pad")" \
    "$C_DIM" "$right" "$C_RESET" \
    "$C_BOLD$C_CYAN" "$G_DV" "$C_RESET"
  printf "%s%s%s%s%s\n" "$C_BOLD$C_CYAN" "$G_DBL" "$(ui_repeat "$G_DH" "$inner")" "$G_DBR" "$C_RESET"
}

# Lightweight section header for prompts/sub-menus.
ui_section() {
  ui_clear_status_line
  printf "\n%s%s%s %s%s%s\n" "$C_BOLD$C_CYAN" "$G_ARROW" "$C_RESET" "$C_BOLD$C_WHITE" "$1" "$C_RESET"
}

# Per-step header: arrow + step label, underlined by a thin rule.
ui_step_header() {
  local num="$1" desc="$2"
  ui_clear_status_line
  UI_PROGRESS_KEY=""
  UI_PROGRESS_PCT=-1
  printf "\n%s%s%s %sSTEP %s%s  %s%s%s\n" \
    "$C_BOLD$C_CYAN" "$G_ARROW" "$C_RESET" \
    "$C_BOLD$C_WHITE" "$num" "$C_RESET" \
    "$C_BOLD" "$desc" "$C_RESET"
  printf "%s%s%s\n" "$C_DIM" "$(ui_repeat "$G_H" "$(ui_width)")" "$C_RESET"
}

# Styled prompt prefix; use as: read -r -p "$(ui_prompt 'Question')" var
ui_prompt() {
  ui_restore_typing
  printf "%s%s%s %s%s%s %s>%s " \
    "$C_BOLD$C_CYAN" "$G_ARROW" "$C_RESET" \
    "$C_BOLD" "$1" "$C_RESET" \
    "$C_DIM" "$C_RESET"
}

log_info() { ui_clear_status_line; printf "%s%s[INFO]%s %s\n" "$C_BOLD" "$C_BLUE" "$C_RESET" "$*"; }
log_ok()   { ui_clear_status_line; printf "%s%s[ OK ]%s %s\n" "$C_BOLD" "$C_GREEN" "$C_RESET" "$*"; }
log_warn() { ui_clear_status_line; printf "%s%s[WARN]%s %s\n" "$C_BOLD" "$C_YELLOW" "$C_RESET" "$*"; }
log_err()  { ui_clear_status_line; printf "%s%s[FAIL]%s %s\n" "$C_BOLD" "$C_RED" "$C_RESET" "$*" >&2; }

print_divider() {
  ui_clear_status_line
  printf "%s%s%s\n" "$C_DIM" "$(ui_repeat "$G_H" "$(ui_width)")" "$C_RESET"
}

# Dim sub-step note. Signature kept (current,total,label); only the label shows.
phase_note() {
  local label="$3"
  ui_clear_status_line
  printf "%s   %s %s%s\n" "$C_DIM" "$G_DOT" "$label" "$C_RESET"
}

summary_item() {
  local label="$1" value="$2"
  ui_clear_status_line
  printf "   %s%-22s%s %s%s%s\n" "$C_DIM" "$label" "$C_RESET" "$C_BOLD" "$value" "$C_RESET"
}

progress_draw() {
  local label="$1"
  local current="${2:-0}"
  local total="${3:-1}"
  local mode="${4:-inline}"
  local pct filled empty bar_width suffix term_cols line_budget bar

  if ! is_int "$current"; then current=0; fi
  if ! is_int "$total" || [[ "$total" -le 0 ]]; then total=1; fi
  [[ "$current" -lt 0 ]] && current=0
  [[ "$current" -gt "$total" ]] && current="$total"
  pct=$(( current * 100 / total ))

  if [[ "$UI_TTY" -eq 1 && "$mode" != "line" ]]; then
    # Anti-flicker: only repaint when the percentage actually changes (or on
    # completion). Big libraries call this thousands of times per step.
    if [[ "$label" == "$UI_PROGRESS_KEY" && "$pct" -eq "$UI_PROGRESS_PCT" && "$current" -lt "$total" ]]; then
      return 0
    fi
    UI_PROGRESS_KEY="$label"
    UI_PROGRESS_PCT="$pct"
  fi

  bar_width="$PROGRESS_BAR_WIDTH"
  suffix="$(printf "%3d%%  %d/%d" "$pct" "$current" "$total")"

  if [[ "$UI_TTY" -eq 1 && "$mode" != "line" ]]; then
    term_cols="$(ui_cols)"
    line_budget=$(( term_cols - ${#label} - ${#suffix} - 6 ))
    if [[ "$line_budget" -lt "$bar_width" ]]; then bar_width="$line_budget"; fi
    if [[ "$bar_width" -lt "$PROGRESS_BAR_MIN_WIDTH" ]]; then bar_width="$PROGRESS_BAR_MIN_WIDTH"; fi
  fi

  filled=$(( pct * bar_width / 100 ))
  [[ "$filled" -gt "$bar_width" ]] && filled="$bar_width"
  [[ "$filled" -lt 0 ]] && filled=0
  empty=$(( bar_width - filled ))

  if [[ "$UI_TTY" -eq 1 && "$mode" != "line" ]]; then
    ui_hide_cursor
    bar="${C_GREEN}$(ui_repeat "$G_BARF" "$filled")${C_DIM}$(ui_repeat "$G_BARE" "$empty")${C_RESET}"
    # Write content first, then clear-to-end-of-line — never blanks the row,
    # so there is no flash between frames.
    printf "\r%s%s%s %s[%s%s]%s %s%s%s\033[K" \
      "$C_DIM" "$label" "$C_RESET" \
      "$C_DIM" "$bar" "$C_DIM" "$C_RESET" \
      "$C_BOLD" "$suffix" "$C_RESET"
    UI_STATUS_ACTIVE=1
    if [[ "$current" -ge "$total" ]]; then
      printf "\n"
      UI_STATUS_ACTIVE=0
      UI_PROGRESS_KEY=""
      UI_PROGRESS_PCT=-1
      ui_show_cursor
    fi
  else
    ui_clear_status_line
    printf "%s [%s%s] %s\n" "$label" "$(ui_repeat "$G_BARF" "$filled")" "$(ui_repeat "$G_BARE" "$empty")" "$suffix"
  fi
}

run_with_spinner() {
  local label="$1"
  shift
  local pid rc i=0
  local spinner='|/-\'
  local mark

  if [[ "$UI_TTY" -ne 1 ]]; then
    "$@"
    return $?
  fi

  # Discard the worker's own chatter (czkawka/ffmpeg progress) so it can't
  # fight the spinner. Callers that need output redirect it to a file inside
  # their own command, which is unaffected by this.
  ui_hide_cursor
  "$@" >/dev/null 2>&1 &
  pid=$!
  while kill -0 "$pid" 2>/dev/null; do
    mark="${spinner:$(( i % 4 )):1}"
    printf "\r%s%s%s %s%s%s\033[K" "$C_DIM" "$label" "$C_RESET" "$C_CYAN" "$mark" "$C_RESET"
    UI_STATUS_ACTIVE=1
    i=$((i + 1))
    sleep 0.12
  done
  wait "$pid"
  rc=$?
  if [[ "$rc" -eq 0 ]]; then
    printf "\r%s%s%s  %s[ ok ]%s\033[K\n" "$C_DIM" "$label" "$C_RESET" "$C_GREEN" "$C_RESET"
  else
    printf "\r%s%s%s  %s[fail]%s\033[K\n" "$C_DIM" "$label" "$C_RESET" "$C_RED" "$C_RESET"
  fi
  UI_STATUS_ACTIVE=0
  ui_show_cursor
  return "$rc"
}

is_int() {
  case "${1:-}" in
    ""|*[!0-9]*) return 1 ;;
    *) return 0 ;;
  esac
}

is_number() {
  [[ "${1:-}" =~ ^[0-9]+([.][0-9]+)?$ ]]
}

require_cmd() {
  local cmd="$1"
  if command -v "$cmd" >/dev/null 2>&1; then
    return 0
  fi
  log_err "Required command not found: $cmd"
  return 1
}

load_homebrew_env() {
  if command -v brew >/dev/null 2>&1; then
    eval "$(brew shellenv 2>/dev/null)" || true
    return 0
  fi
  if [[ -x /opt/homebrew/bin/brew ]]; then
    eval "$(/opt/homebrew/bin/brew shellenv 2>/dev/null)" || true
    return 0
  fi
  if [[ -x /usr/local/bin/brew ]]; then
    eval "$(/usr/local/bin/brew shellenv 2>/dev/null)" || true
    return 0
  fi
  return 1
}

find_czkawka_command() {
  if command -v czkawka >/dev/null 2>&1; then
    printf "czkawka"
    return 0
  fi
  if command -v czkawka_cli >/dev/null 2>&1; then
    printf "czkawka_cli"
    return 0
  fi
  if command -v czkawka-cli >/dev/null 2>&1; then
    printf "czkawka-cli"
    return 0
  fi
  return 1
}

find_magick_command() {
  if command -v magick >/dev/null 2>&1; then
    printf "magick"
    return 0
  fi
  # ImageMagick 6 shipped the resizer as 'convert'; IM7 renamed it to 'magick'
  # and keeps 'convert' only as a compatibility shim. Accept either.
  if command -v convert >/dev/null 2>&1; then
    printf "convert"
    return 0
  fi
  return 1
}

find_ntsc_rs_command() {
  if [[ -n "${NTSC_RS_CLI:-}" && -x "${NTSC_RS_CLI}" ]]; then
    printf "%s" "$NTSC_RS_CLI"
    return 0
  fi
  if [[ -x "$STEP13_VHS_CLI" ]]; then
    printf "%s" "$STEP13_VHS_CLI"
    return 0
  fi
  if command -v ntsc-rs-cli >/dev/null 2>&1; then
    command -v ntsc-rs-cli
    return 0
  fi
  return 1
}

find_optimage_command() {
  if [[ -n "${OPTIMAGE_BIN:-}" && -x "${OPTIMAGE_BIN}" ]]; then
    printf "%s" "$OPTIMAGE_BIN"
    return 0
  fi
  if [[ -x "$STEP5_OPTIMAGE_BIN" ]]; then
    printf "%s" "$STEP5_OPTIMAGE_BIN"
    return 0
  fi
  return 1
}

ensure_prerequisites() {
  local missing_labels=()
  local missing_formulas=()
  local still_missing=()
  local label formula ans
  local brew_installed=1
  local czkawka_cmd

  load_homebrew_env || true
  if ! command -v brew >/dev/null 2>&1; then
    brew_installed=0
    missing_labels+=("Homebrew")
  fi
  if ! command -v fdupes >/dev/null 2>&1; then
    missing_labels+=("fdupes")
    missing_formulas+=("fdupes")
  fi
  if ! command -v ffmpeg >/dev/null 2>&1 || ! command -v ffprobe >/dev/null 2>&1; then
    missing_labels+=("ffmpeg (includes ffprobe)")
    missing_formulas+=("ffmpeg")
  fi
  if ! command -v mat2 >/dev/null 2>&1; then
    missing_labels+=("mat2")
    missing_formulas+=("mat2")
  fi
  if ! czkawka_cmd="$(find_czkawka_command 2>/dev/null)"; then
    missing_labels+=("czkawka")
    missing_formulas+=("czkawka")
  fi
  # The recompress step's still-image encoder depends on which output format is
  # configured, so only pull the chain that will actually be used.
  if [[ "$STEP12_IMAGE_FORMAT" == "webp" ]]; then
    if ! command -v cwebp >/dev/null 2>&1; then
      missing_labels+=("cwebp (formula: webp)")
      missing_formulas+=("webp")
    fi
  else
    if ! command -v avifenc >/dev/null 2>&1; then
      missing_labels+=("avifenc (formula: libavif)")
      missing_formulas+=("libavif")
    fi
    if ! find_magick_command >/dev/null 2>&1; then
      missing_labels+=("magick (formula: imagemagick)")
      missing_formulas+=("imagemagick")
    fi
  fi
  if [[ "${#missing_labels[@]}" -eq 0 ]]; then
    log_ok "All prerequisite tools are installed."
    return 0
  fi

  ui_section "MISSING PREREQUISITES"
  for label in "${missing_labels[@]+"${missing_labels[@]}"}"; do
    printf "   %s%s%s %s\n" "$C_YELLOW" "$G_BULL" "$C_RESET" "$label"
  done
  read -r -p "$(ui_prompt 'Install missing prerequisites now? [Y/n]')" ans
  ans="${ans:-Y}"
  if [[ ! "$ans" =~ ^[Yy]$ ]]; then
    log_err "Cannot continue without installing prerequisites."
    exit 1
  fi

  if [[ "$brew_installed" -eq 0 ]]; then
    log_info "Installing Homebrew..."
    /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
    load_homebrew_env || true
    if ! command -v brew >/dev/null 2>&1; then
      log_err "Homebrew installation appears incomplete. Please install Homebrew and re-run."
      exit 1
    fi
  fi

  for formula in "${missing_formulas[@]+"${missing_formulas[@]}"}"; do
    if brew list --formula "$formula" >/dev/null 2>&1; then
      log_info "Formula already installed: $formula"
      continue
    fi
    log_info "Installing $formula via Homebrew..."
    brew install "$formula"
  done

  load_homebrew_env || true
  still_missing=()
  command -v fdupes  >/dev/null 2>&1 || still_missing+=("fdupes")
  command -v ffmpeg  >/dev/null 2>&1 || still_missing+=("ffmpeg")
  command -v ffprobe >/dev/null 2>&1 || still_missing+=("ffprobe")
  command -v mat2    >/dev/null 2>&1 || still_missing+=("mat2")
  find_czkawka_command >/dev/null 2>&1 || still_missing+=("czkawka")
  if [[ "$STEP12_IMAGE_FORMAT" == "webp" ]]; then
    command -v cwebp >/dev/null 2>&1 || still_missing+=("cwebp")
  else
    command -v avifenc >/dev/null 2>&1 || still_missing+=("avifenc")
    find_magick_command >/dev/null 2>&1 || still_missing+=("magick")
  fi
  if [[ "${#still_missing[@]}" -gt 0 ]]; then
    log_err "Still missing after install: ${still_missing[*]}"
    exit 1
  fi

  log_ok "Prerequisites ready."
}

step_description() {
  case "${1:-}" in
    1) printf "Open archives in place and delete them" ;;
    2) printf "Remove duplicate files" ;;
    3) printf "Quarantine similar images and videos" ;;
    4) printf "Quarantine empty files and folders" ;;
    5) printf "Convert videos and animated GIFs to MP4" ;;
    6) printf "Delete files recursively" ;;
    7) printf "Sanitize file and folder names" ;;
    8) printf "Remove metadata" ;;
    9) printf "Compress media (Optimage, or re-encode to AVIF/AV1)" ;;
    10) printf "Trim video starts" ;;
    11) printf "Trim video ends" ;;
    12) printf "Extract MP3 audio from videos" ;;
    13) printf "Quarantine static videos and video-frame images" ;;
    14) printf "Apply VHS look to images and videos" ;;
    15) printf "Color grade media" ;;
    16) printf "Resize oversized media" ;;
    17) printf "Turn pictures into JPEG XL (or back into JPEG)" ;;
    *) printf "Unknown step" ;;
  esac
}

step_function_name() {
  case "${1:-}" in
    1) printf "step11_unpack_archives" ;;
    2) printf "step1_dedupe" ;;
    3) printf "step6_move_similar_media" ;;
    4) printf "step9_move_empty_items" ;;
    5) printf "step2_convert_videos" ;;
    6) printf "step12_delete_files_recursive" ;;
    7) printf "step7_sanitize_names" ;;
    8) printf "step4_remove_metadata" ;;
    9) printf "step_compress_media" ;;
    10) printf "step8_trim_video_lead" ;;
    11) printf "step9_trim_video_tail" ;;
    12) printf "step10_extract_video_audio_mp3" ;;
    13) printf "step13_quarantine_static_media" ;;
    14) printf "step13_apply_vhs_effect" ;;
    15) printf "step_color_grade" ;;
    16) printf "step4_resize_media" ;;
    17) printf "step_jpeg_xl_round_trip" ;;
    *) printf "" ;;
  esac
}

ensure_step_requirements() {
  local step_num="$1"
  case "$step_num" in
    1)
      require_cmd find
      require_cmd mv
      require_cmd rm
      require_cmd mkdir
      ensure_unarchive_ready || return 1
      ;;
    2)
      # Turbo uses czkawka instead when it is there (step1_dedupe).
      require_cmd fdupes
      require_cmd find
      ;;
    3)
      require_cmd find
      require_cmd grep
      require_cmd mv
      require_cmd mkdir
      require_cmd sips
      require_cmd ffprobe
      find_czkawka_command >/dev/null 2>&1 || {
        log_err "Required command not found: czkawka (or czkawka_cli)"
        return 1
      }
      ;;
    4)
      require_cmd find
      require_cmd mv
      require_cmd mkdir
      ;;
    5)
      require_cmd find
      require_cmd ffmpeg
      require_cmd ffprobe
      require_cmd mv
      require_cmd rm
      ;;
    6)
      require_cmd find
      require_cmd rm
      require_cmd stat
      ;;
    7)
      require_cmd find
      require_cmd mv
      ;;
    8)
      require_cmd mat2
      ;;
    9)
      # Only what both methods share. The chosen method's own tools
      # (Optimage, or the AVIF/AV1 encoders) are checked the moment it is
      # chosen, in choose_compress_method.
      require_cmd find
      ;;
    10)
      require_cmd find
      require_cmd ffmpeg
      require_cmd ffprobe
      ;;
    11)
      require_cmd find
      require_cmd ffmpeg
      require_cmd ffprobe
      ;;
    12)
      require_cmd find
      require_cmd ffmpeg
      require_cmd ffprobe
      require_cmd mv
      require_cmd rm
      ;;
    13)
      require_cmd find
      require_cmd ffmpeg
      require_cmd ffprobe
      require_cmd mv
      require_cmd mkdir
      ;;
    14)
      require_cmd find
      require_cmd ffmpeg
      require_cmd ffprobe
      require_cmd mv
      require_cmd rm
      if ! find_ntsc_rs_command >/dev/null 2>&1; then
        log_err "Required command not found: ntsc-rs-cli"
        log_err "Install the ntsc-rs app in /Applications, then run this again."
        return 1
      fi
      ;;
    15)
      require_cmd find
      require_cmd awk
      require_cmd ffmpeg
      require_cmd ffprobe
      require_cmd mv
      require_cmd rm
      ;;
    16)
      require_cmd sips
      require_cmd ffprobe
      require_cmd ffmpeg
      ;;
    17)
      require_cmd find
      require_cmd sips
      require_cmd cmp
      require_cmd cjxl
      require_cmd djxl
      require_cmd jxlinfo
      find_magick_command >/dev/null 2>&1 || {
        log_err "Required command not found: magick (ImageMagick)"
        return 1
      }
      ;;
    *)
      return 1
      ;;
  esac
}

run_step() {
  local step_num="$1"
  local fn="$2"
  local desc="$3"
  local start_ts end_ts elapsed

  CURRENT_STEP="$step_num"
  ui_step_header "$step_num" "$desc"
  start_ts=$(date +%s)
  "$fn"
  end_ts=$(date +%s)
  elapsed=$(( end_ts - start_ts ))
  log_ok "Step $step_num done in ${elapsed}s"
}

# ── The run's pace (normal / turbo / gentle) ─────────────────────────
# Asked once per run, whatever the queue holds, and applied to every step in
# it. Steps 12, 13 and 15 each used to ask their own pace question; they now
# read the answer to this one, through the same variables they always read.

step_has_pace() {
  local s="$1" p
  for p in "${PACE_STEPS[@]}"; do
    if [[ "$p" == "$s" ]]; then
      return 0
    fi
  done
  return 1
}

turbo_on() {
  [[ "${RUN_PACE:-normal}" == "turbo" ]]
}

apply_run_pace() {
  case "$RUN_PACE" in
    turbo)
      STEP13_VHS_PACE="ultra"
      COLOR_GRADE_PACE="ultra"
      STEP15_RECOMPRESS_PACE="ultra"
      ;;
    gentle)
      STEP13_VHS_PACE="slow"
      COLOR_GRADE_PACE="slow"
      STEP15_RECOMPRESS_PACE="slow"
      # The whole script drops to background priority, and everything it
      # starts from here on inherits that. A process may lower its own
      # priority but not raise it back, which is fine: the pace is for the
      # whole run.
      renice -n 19 -p "$$" >/dev/null 2>&1 || true
      if command -v taskpolicy >/dev/null 2>&1; then
        taskpolicy -b -p "$$" >/dev/null 2>&1 || true
      fi
      ;;
    *)
      RUN_PACE="normal"
      STEP13_VHS_PACE="fast"
      COLOR_GRADE_PACE="slow"
      STEP15_RECOMPRESS_PACE="slow"
      ;;
  esac
}

# What turbo does for one step, in a line, for the plan printed after the
# pace question.
turbo_step_note() {
  local img vid
  img="$(turbo_width image)"
  vid="$(turbo_width video)"
  case "$1" in
    2)  printf "faster duplicate finder (czkawka, every core)" ;;
    3)  printf "both look-alike scans at once, %s files measured at a time" "$img" ;;
    5)  printf "%s videos or %s GIFs at a time" "$vid" "$img" ;;
    7)  printf "%s names checked at a time (renaming itself stays in order)" "$img" ;;
    8)  printf "files handed to the cleaner in big batches it spreads over every core" ;;
    9)  printf "%s copies of Optimage side by side, or %s pictures / %s videos re-encoded at a time" "$(optimage_turbo_streams)" "$(step15_ultra_jobs image)" "$(step15_ultra_jobs video)" ;;
    14) printf "%s pictures or %s videos at a time" "$(step13_vhs_ultra_jobs image)" "$(step13_vhs_ultra_jobs video)" ;;
    15) printf "%s pictures or %s videos at a time" "$(color_grade_ultra_jobs image)" "$(color_grade_ultra_jobs video)" ;;
  esac
}

choose_run_pace() {
  local choice num seen=" "

  ui_section "PACE  -  EVERY STEP IN THE QUEUE"
  printf "   How hard should the computer work? One answer covers the whole run.\n"
  printf "   %2d  %s\n" 1 "Normal (each step the way it has always run)"
  printf "   %2d  %s\n" 2 "Turbo (as much at once as this computer can take; it will be busy)"
  printf "   %2d  %s\n" 3 "Gentle (background priority, easy on the computer, takes longer)"
  read -r -p "$(ui_prompt 'Pace [1]')" choice
  choice="${choice:-1}"
  while true; do
    case "$choice" in
      1|n|N|normal|Normal|NORMAL)
        RUN_PACE="normal"
        break
        ;;
      2|t|T|turbo|Turbo|TURBO|u|U|ultra|Ultra|ULTRA)
        RUN_PACE="turbo"
        break
        ;;
      3|g|G|gentle|Gentle|GENTLE|s|S|slow|Slow|SLOW)
        RUN_PACE="gentle"
        break
        ;;
      *)
        log_warn "Choose 1 for normal, 2 for turbo, or 3 for gentle."
        read -r -p "$(ui_prompt 'Pace [1]')" choice
        choice="${choice:-1}"
        ;;
    esac
  done

  apply_run_pace

  case "$RUN_PACE" in
    turbo)
      log_info "Turbo for every step that has it. The computer will be busy."
      for num in "$@"; do
        if [[ "$seen" == *" $num "* ]] || ! step_has_pace "$num"; then
          continue
        fi
        seen="${seen}${num} "
        printf "   %s%2d%s  %s\n" "$C_BOLD$C_CYAN" "$num" "$C_RESET" "$(turbo_step_note "$num")"
      done
      ;;
    gentle)
      log_info "Gentle: the whole run is at background priority."
      ;;
    *)
      log_info "Normal pace."
      ;;
  esac
}

# ── Turbo pools ───────────────────────────────────────────────────────
# How many files a turbo pool keeps in flight. `image` is one job per logical
# core and `video` one per two, the same split steps 12, 13 and 15 measured:
# a per-picture job is close to serial, while a video job's encoder already
# threads to about 2x on its own. For step 3 that was checked again on the
# same M4 Pro (14 cores): 72 GIFs to MP4 went 8.4s -> 2.6s at 4 jobs -> 2.0s
# at 7 -> 1.7s at 14; stream-copying 24 videos went 0.67s -> 0.13s at 7 ->
# 0.10s at 14; re-encoding 12 720p videos went 29.1s -> 26.0s at 7, because
# x264 alone was already using ten cores for each one. The memory caps budget
# 1 GB a picture job and 2 GB a video job.
turbo_width() {
  local kind="$1" jobs cores mem mem_cap override

  cores="$(machine_cpu_total)"
  mem="$(machine_mem_gb)"
  if [[ "$kind" == "video" ]]; then
    override="${TURBO_VIDEO_JOBS:-0}"
    jobs=$(( cores / 2 ))
    mem_cap=$(( mem / 2 ))
  else
    override="${TURBO_IMAGE_JOBS:-0}"
    jobs="$cores"
    mem_cap="$mem"
  fi
  if is_int "$override" && [[ "$override" -gt 0 ]]; then
    printf "%s" "$override"
    return 0
  fi
  if [[ "$jobs" -lt 2 ]]; then jobs=2; fi
  if [[ "$mem_cap" -lt 2 ]]; then mem_cap=2; fi
  if [[ "$jobs" -gt "$mem_cap" ]]; then jobs="$mem_cap"; fi
  if [[ "$jobs" -gt "$TURBO_MAX_JOBS" ]]; then jobs="$TURBO_MAX_JOBS"; fi
  printf "%s" "$jobs"
}

# turbo_pool JOBS LABEL WORKER TALLY FILE...
#
# Runs `WORKER file` for every file, JOBS at a time, each in a background
# subshell that prints one result line. `TALLY line file` is then called in
# this shell, in the order the files finish, which is where the counters
# live -- a child cannot reach them. A child that dies without printing is
# tallied as "failed". Polled rather than woken, since bash 3.2 has no
# `wait -n`; the same shape as step15_run_pool. Each job may use
# TURBO_JOB_THREADS threads, so the slots add up to the machine.
turbo_pool() {
  local jobs="$1" label="$2" worker="$3" tally="$4"
  shift 4
  local count=$#
  local files=()
  local next=0 finished=0 reaped slot pid file statusfile line workdir
  local pids=() slotfiles=()

  if [[ "$count" -eq 0 ]]; then
    return 0
  fi
  files=( "$@" )

  if [[ "$jobs" -gt "$count" ]]; then jobs="$count"; fi
  if [[ "$jobs" -lt 1 ]]; then jobs=1; fi
  TURBO_JOB_THREADS=$(( $(machine_cpu_total) / jobs ))
  if [[ "$TURBO_JOB_THREADS" -lt 1 ]]; then TURBO_JOB_THREADS=1; fi

  workdir="$(mktemp -d)"
  for (( slot=0; slot<jobs; slot++ )); do
    pids[$slot]=0
    slotfiles[$slot]=""
  done

  progress_draw "$label" 0 "$count"
  while [[ "$finished" -lt "$count" ]]; do
    for (( slot=0; slot<jobs; slot++ )); do
      if [[ "${pids[$slot]}" -ne 0 ]]; then
        continue
      fi
      if [[ "$next" -ge "$count" ]]; then
        break
      fi
      file="${files[$next]}"
      next=$(( next + 1 ))
      statusfile="${workdir}/status${slot}"
      rm -f "$statusfile"
      (
        "$worker" "$file" > "$statusfile"
        exit 0
      ) </dev/null >/dev/null 2>&1 &
      pids[$slot]=$!
      slotfiles[$slot]="$file"
    done

    reaped=0
    for (( slot=0; slot<jobs; slot++ )); do
      pid="${pids[$slot]}"
      if [[ "$pid" -eq 0 ]]; then
        continue
      fi
      if kill -0 "$pid" 2>/dev/null; then
        continue
      fi
      wait "$pid" >/dev/null 2>&1 || true
      statusfile="${workdir}/status${slot}"
      line="failed 0"
      if [[ -s "$statusfile" ]]; then
        line="$(cat "$statusfile" 2>/dev/null || printf "failed 0")"
      fi
      "$tally" "$line" "${slotfiles[$slot]}"
      pids[$slot]=0
      slotfiles[$slot]=""
      finished=$(( finished + 1 ))
      reaped=1
      progress_draw "$label" "$finished" "$count"
    done

    if [[ "$reaped" -eq 0 && "$finished" -lt "$count" ]]; then
      sleep 0.1
    fi
  done

  rm -rf "$workdir"
  return 0
}

# turbo_map FN JOBS LISTFILE OUTFILE
#
# For quick per-item checks rather than per-file work: runs `FN item` for
# every NUL-separated item in LISTFILE across JOBS workers, and writes one
# "index<TAB>output" line per item to OUTFILE, in the list's order. Each
# worker takes every JOBS-th item, so the workers get an even mix.
turbo_map() {
  local fn="$1" jobs="$2" list="$3" out="$4"
  local k pids=() pid

  if [[ "$jobs" -lt 1 ]]; then jobs=1; fi
  for (( k=0; k<jobs; k++ )); do
    (
      idx=0
      while IFS= read -r -d '' item; do
        if [[ $(( idx % jobs )) -eq "$k" ]]; then
          printf '%s\t%s\n' "$idx" "$("$fn" "$item")"
        fi
        idx=$(( idx + 1 ))
      done < "$list" > "${out}.part${k}"
    ) &
    pids+=( $! )
  done
  for pid in "${pids[@]}"; do
    wait "$pid" || true
  done
  cat "${out}".part* 2>/dev/null | sort -n -t "$(printf '\t')" -k1,1 > "$out"
  rm -f "${out}".part*
}

# Steps 2-4 are the three cheap scan-and-move passes, run back to back in the
# core cleanup straight after the archives are opened: exact duplicates
# (step1_dedupe), lower-quality near-duplicates (step6_move_similar_media)
# and empty items (step9_move_empty_items). They come before anything that
# converts, renames or rewrites files, so that work is never spent on files
# that are about to be removed.

# Turbo's duplicate pass. fdupes hashes one file at a time; czkawka's
# duplicate mode hashes on every core, and on a warm 2.4 GB test library it
# found the same groups in 0.9s against fdupes' 3.7s. It is set up to delete
# what fdupes -r -A -d -N deletes:
#   - fdupes keeps the first file of each set in its default order, which is
#     modification time, oldest first; czkawka's AEO keeps the oldest.
#   - fdupes -A skips anything under the working folder whose name starts
#     with a dot, folders included. The two -E patterns do the same, and are
#     anchored to the working folder on purpose: a bare '*/.*' also matches
#     the folder's own path, so running inside any dot-named folder would
#     exclude every file. (A comma-joined -E list does not work in
#     czkawka 12; two flags do.)
#   - Neither follows symlinks or counts a hard link twice.
# One difference, and it is the safer side: czkawka will not compare empty
# files, so duplicate 0-byte files are left for pass 3, which quarantines
# them instead of deleting all but one.
#
# A working folder whose path holds a wildcard character cannot be written
# into a pattern safely, so that case keeps fdupes.
step1_dedupe_turbo() {
  local czkawka_cmd dedupe_log report

  if ! czkawka_cmd="$(find_czkawka_command)"; then
    log_err "czkawka is not installed. Install it (brew install czkawka) and retry."
    exit 1
  fi
  log_info "Scanning for duplicate files with czkawka (turbo)."
  dedupe_log="$(mktemp)"
  report="$(mktemp)"
  if ! run_with_spinner "Step ${CURRENT_STEP}: finding and removing duplicates on every core" \
      bash -c '"$1" dup -d "$2" -m 1 -E "$2/.*" -E "$2/*/.*" -D AEO -f "$3" -W -N -M < /dev/null > "$4" 2>&1' \
      _ "$czkawka_cmd" "$PWD" "$report" "$dedupe_log"; then
    log_err "czkawka duplicate pass failed. Last output:"
    tail -n 20 "$dedupe_log" >&2 || true
    rm -f "$dedupe_log" "$report"
    exit 1
  fi
  if grep -q '^"' "$report" 2>/dev/null; then
    log_info "Duplicate sets found and removed."
  else
    log_info "No duplicate groups were found."
  fi
  rm -f "$dedupe_log" "$report"
}

step1_dedupe() {
  local phase_total=3 phase=0
  local count_tmp dedupe_log
  local file_count

  if turbo_on; then
    case "$PWD" in
      *[\*\?\[\]\{\}]*)
        log_warn "This folder's name has a wildcard character in it, so the duplicate pass uses fdupes."
        ;;
      *)
        if ! find_czkawka_command >/dev/null 2>&1; then
          log_warn "czkawka is not installed, so the duplicate pass uses fdupes."
        else
          step1_dedupe_turbo
          return 0
        fi
        ;;
    esac
  fi

  log_info "Scanning for duplicate files with fdupes."
  count_tmp="$(mktemp)"
  if ! run_with_spinner "Step ${CURRENT_STEP}: counting files recursively" bash -c 'find . -type f | wc -l | tr -d " " > "$1"' _ "$count_tmp"; then
    rm -f "$count_tmp"
    log_err "Unable to count files for dedupe step."
    exit 1
  fi
  file_count="$(cat "$count_tmp" 2>/dev/null || printf "0")"
  rm -f "$count_tmp"
  phase=$((phase + 1))
  phase_note "$phase" "$phase_total" "Indexed ${file_count:-0} file(s)."
  dedupe_log="$(mktemp)"
  if ! run_with_spinner "Step ${CURRENT_STEP}: running fdupes dedupe pass" bash -c 'fdupes -r -A -d -N . > "$1" 2>&1' _ "$dedupe_log"; then
    phase=$((phase + 1))
    phase_note "$phase" "$phase_total" "Dedupe pass stopped with an error."
    log_err "fdupes failed. Last output:"
    tail -n 20 "$dedupe_log" >&2 || true
    rm -f "$dedupe_log"
    exit 1
  fi
  if [[ -s "$dedupe_log" ]]; then
    log_info "Duplicate sets found and removed."
  else
    log_info "No duplicate groups were found."
  fi
  rm -f "$dedupe_log"
}

# ── Step 3: one file's worth of work ──────────────────────────────────
# Each conversion is a function that prints one result word, so the one-at-a-
# time loop and the turbo pool count results the same way (see
# recompress_image_one for why that matters).

convert_video_one() {
  local file="$1" output
  local threads=()
  output="${file%.*}.mp4"

  if [[ -f "$output" ]]; then
    printf "skipped"
    return 0
  fi

  if ffmpeg -nostdin -hide_banner -loglevel error -i "$file" -c copy -map 0 -movflags +faststart "$output"; then
    rm -f "$file"
    printf "copied"
    return 0
  fi

  if turbo_on; then
    threads=(-threads "${TURBO_JOB_THREADS:-1}")
  fi
  # -y: a failed copy can leave its own partial output behind, and without
  # it ffmpeg would stop to ask whether to overwrite that.
  if ffmpeg -nostdin -hide_banner -loglevel error -y -i "$file" -map 0 -c:v libx264 -crf 23 -preset medium \
      "${threads[@]+"${threads[@]}"}" -c:a aac -movflags +faststart "$output"; then
    rm -f "$file"
    printf "reencoded"
    return 0
  fi

  rm -f "$output" 2>/dev/null || true
  printf "failed"
}

CV_COPIED=0
CV_REENCODED=0
CV_SKIPPED=0
CV_FAILED=0

convert_video_tally() {
  case "${1%% *}" in
    copied)    CV_COPIED=$((CV_COPIED + 1)) ;;
    reencoded) CV_REENCODED=$((CV_REENCODED + 1)) ;;
    skipped)   CV_SKIPPED=$((CV_SKIPPED + 1)) ;;
    *)
      CV_FAILED=$((CV_FAILED + 1))
      log_err "Conversion failed: $2"
      ;;
  esac
}

step2_convert_videos() {
  local files=()
  local file
  local i total jobs

  while IFS= read -r -d '' file; do
    files+=("$file")
  done < <(
    find . -type f \( -iname "*.m4v" -o -iname "*.mov" -o -iname "*.mkv" -o -iname "*.avi" -o -iname "*.webm" \
                      -o -iname "*.wmv" -o -iname "*.flv" -o -iname "*.mpg" -o -iname "*.mpeg" -o -iname "*.3gp" \) -print0
  )

  CV_COPIED=0
  CV_REENCODED=0
  CV_SKIPPED=0
  CV_FAILED=0

  total=${#files[@]}
  if [[ "$total" -eq 0 ]]; then
    log_warn "No source videos found for conversion."
  else
    if turbo_on; then
      jobs="$(turbo_width video)"
      log_info "Found $total video file(s) to evaluate, ${jobs} at a time."
      turbo_pool "$jobs" "Step ${CURRENT_STEP} Convert" convert_video_one convert_video_tally "${files[@]}"
    else
      log_info "Found $total video file(s) to evaluate."
      for (( i=0; i<total; i++ )); do
        file="${files[$i]}"
        convert_video_tally "$(convert_video_one "$file")" "$file"
        progress_draw "Step ${CURRENT_STEP} Convert" "$(( i + 1 ))" "$total"
      done
    fi

    log_info "Step ${CURRENT_STEP} conversion summary:"
    summary_item "Stream copied" "$CV_COPIED"
    summary_item "Re-encoded" "$CV_REENCODED"
    summary_item "Skipped" "$CV_SKIPPED"
    summary_item "Failed" "$CV_FAILED"
  fi

  # Animated GIFs are just videos in a worse container, so fold their MP4
  # conversion into this same pass instead of running it as a separate step.
  convert_gifs_to_mp4
}

step10_extract_video_audio_mp3() {
  local files=()
  local file output tmp audio_stream
  local i total progress=0
  local created=0 skipped_existing=0 skipped_no_audio=0 failed=0

  while IFS= read -r -d '' file; do
    files+=("$file")
  done < <(
    find . -type f \( -iname "*.mp4" -o -iname "*.mov" -o -iname "*.m4v" -o -iname "*.mkv" -o -iname "*.webm" \
                      -o -iname "*.avi" -o -iname "*.wmv" -o -iname "*.flv" -o -iname "*.mpg" -o -iname "*.mpeg" \
                      -o -iname "*.3gp" -o -iname "*.m2ts" -o -iname "*.vob" -o -iname "*.ogv" -o -iname "*.gifv" \) -print0
  )

  total=${#files[@]}
  if [[ "$total" -eq 0 ]]; then
    log_warn "No video files found for mp3 extraction."
    return 0
  fi

  log_info "Creating mp3 files from $total video file(s)."

  for (( i=0; i<total; i++ )); do
    file="${files[$i]}"
    output="${file%.*}.mp3"

    if [[ -f "$output" ]]; then
      skipped_existing=$((skipped_existing + 1))
      progress=$((progress + 1))
      progress_draw "Step ${CURRENT_STEP} MP3" "$progress" "$total"
      continue
    fi

    audio_stream="$(ffprobe -v error -select_streams a:0 -show_entries stream=index -of csv=p=0 "$file" 2>/dev/null | head -n 1)"
    if [[ -z "$audio_stream" ]]; then
      skipped_no_audio=$((skipped_no_audio + 1))
      progress=$((progress + 1))
      progress_draw "Step ${CURRENT_STEP} MP3" "$progress" "$total"
      continue
    fi

    tmp="${output%.mp3}.tmp.$$.mp3"
    rm -f "$tmp"

    if ffmpeg -nostdin -hide_banner -loglevel error -y -i "$file" -map 0:a:0 -map_metadata 0 -vn -c:a libmp3lame -q:a 2 "$tmp" && [[ -s "$tmp" ]]; then
      mv -f "$tmp" "$output"
      created=$((created + 1))
    else
      rm -f "$tmp" 2>/dev/null || true
      failed=$((failed + 1))
      log_err "MP3 extraction failed: $file"
    fi

    progress=$((progress + 1))
    progress_draw "Step ${CURRENT_STEP} MP3" "$progress" "$total"
  done

  log_info "Step ${CURRENT_STEP} audio extraction summary:"
  summary_item "MP3 files created" "$created"
  summary_item "Skipped (exists)" "$skipped_existing"
  summary_item "Skipped (no audio)" "$skipped_no_audio"
  summary_item "Failed" "$failed"
}

detect_largest_active_display() {
  local detected=""

  if command -v system_profiler >/dev/null 2>&1; then
    detected="$(system_profiler SPDisplaysDataType 2>/dev/null | awk '
      function consider_online() {
        if (pending_pixels > online_pixels) {
          online_pixels = pending_pixels
          online_w = pending_w
          online_h = pending_h
        }
        pending_w = 0
        pending_h = 0
        pending_pixels = 0
      }
      /^[[:space:]]*Resolution:/ {
        if (match($0, /[0-9]+[[:space:]]*x[[:space:]]*[0-9]+/)) {
          dims = substr($0, RSTART, RLENGTH)
          split(dims, parts, /x/)
          gsub(/[[:space:]]/, "", parts[1])
          gsub(/[[:space:]]/, "", parts[2])
          pending_w = parts[1] + 0
          pending_h = parts[2] + 0
          pending_pixels = pending_w * pending_h
          if (pending_pixels > any_pixels) {
            any_pixels = pending_pixels
            any_w = pending_w
            any_h = pending_h
          }
        }
        next
      }
      /^[[:space:]]*Online:[[:space:]]*Yes/ {
        consider_online()
        next
      }
      /^[[:space:]]*Online:[[:space:]]*No/ {
        pending_w = 0
        pending_h = 0
        pending_pixels = 0
        next
      }
      END {
        if (online_pixels > 0) print online_w, online_h, online_pixels
        else if (any_pixels > 0) print any_w, any_h, any_pixels
      }
    ')"
  fi

  if [[ "$detected" =~ ^[0-9]+[[:space:]][0-9]+[[:space:]][0-9]+$ ]]; then
    printf "%s" "$detected"
    return 0
  fi
  return 1
}

set_resize_limit_from_displays() {
  local detected

  if [[ "$MAX_MEDIA_PIXELS" -gt 0 ]]; then
    return 0
  fi

  if detected="$(detect_largest_active_display)"; then
    read -r MAX_MEDIA_WIDTH MAX_MEDIA_HEIGHT MAX_MEDIA_PIXELS <<< "$detected"
    log_info "Resize limit set to ${MAX_MEDIA_WIDTH}x${MAX_MEDIA_HEIGHT} (${MAX_MEDIA_PIXELS} pixels) from the largest active display."
  else
    MAX_MEDIA_PIXELS=0
    log_warn "Could not detect display resolution. Using fallback ${MAX_MEDIA_HEIGHT}px height cap."
  fi
}

media_resize_target_dimensions() {
  local w="$1" h="$2" even="${3:-0}"
  local max_pixels="${MAX_MEDIA_PIXELS:-0}"

  if ! is_int "$w" || ! is_int "$h" || [[ "$w" -le 0 || "$h" -le 0 ]]; then
    return 1
  fi

  if is_int "$max_pixels" && [[ "$max_pixels" -gt 0 ]]; then
    if [[ $(( w * h )) -le "$max_pixels" ]]; then
      return 1
    fi
    awk -v w="$w" -v h="$h" -v max="$max_pixels" -v even="$even" 'BEGIN {
      scale = sqrt(max / (w * h));
      nw = int(w * scale);
      nh = int(h * scale);
      if (nw < 1) nw = 1;
      if (nh < 1) nh = 1;
      if (even) {
        nw = int(nw / 2) * 2;
        nh = int(nh / 2) * 2;
        if (nw < 2) nw = 2;
        if (nh < 2) nh = 2;
      }
      while (nw * nh > max && nw > 1 && nh > 1) {
        if (w >= h) {
          nw -= even ? 2 : 1;
          nh = int(nw * h / w);
        } else {
          nh -= even ? 2 : 1;
          nw = int(nh * w / h);
        }
        if (even) {
          nw = int(nw / 2) * 2;
          nh = int(nh / 2) * 2;
          if (nw < 2) nw = 2;
          if (nh < 2) nh = 2;
        }
      }
      print nw, nh;
    }'
    return 0
  fi

  if [[ "$h" -le "$MAX_MEDIA_HEIGHT" ]]; then
    return 1
  fi
  awk -v w="$w" -v h="$h" -v max_h="$MAX_MEDIA_HEIGHT" -v even="$even" 'BEGIN {
    nw = int(w * max_h / h);
    nh = max_h;
    if (nw < 1) nw = 1;
    if (even) {
      nw = int(nw / 2) * 2;
      nh = int(nh / 2) * 2;
      if (nw < 2) nw = 2;
      if (nh < 2) nh = 2;
    }
    print nw, nh;
  }'
}

step4_resize_media() {
  local images=() videos=()
  local file ext base tmp dims
  local i total w h nw nh
  local all_total=0 all_done=0
  local img_resized=0 img_skipped=0 img_failed=0
  local vid_resized=0 vid_skipped=0 vid_failed=0

  set_resize_limit_from_displays

  while IFS= read -r -d '' file; do
    images+=("$file")
  done < <(
    find . \( -path "./${EMPTY_ITEMS_BUCKET_NAME}" -o -path "./${SIMILAR_ITEMS_BUCKET_NAME}" \
       -o -path "./${VHS_TEST_FOLDER_NAME}" -o -path "./${JXL_ORIGINALS_FOLDER_NAME}" \) -prune -o \
      -type f \( -iname "*.jpg" -o -iname "*.jpeg" -o -iname "*.png" -o -iname "*.gif" \
                      -o -iname "*.tif" -o -iname "*.tiff" -o -iname "*.heic" \) -print0
  )

  while IFS= read -r -d '' file; do
    videos+=("$file")
  done < <(
    find . \( -path "./${EMPTY_ITEMS_BUCKET_NAME}" -o -path "./${SIMILAR_ITEMS_BUCKET_NAME}" \
       -o -path "./${VHS_TEST_FOLDER_NAME}" -o -path "./${JXL_ORIGINALS_FOLDER_NAME}" \) -prune -o \
      -type f \( -iname "*.mp4" -o -iname "*.mov" -o -iname "*.m4v" -o -iname "*.mkv" \
                      -o -iname "*.webm" -o -iname "*.avi" \) -print0
  )

  all_total=$(( ${#images[@]} + ${#videos[@]} ))
  if [[ "$all_total" -eq 0 ]]; then
    log_warn "No media found to evaluate for resizing."
    return 0
  fi

  total=${#images[@]}
  if [[ "$total" -gt 0 ]]; then
    if [[ "$MAX_MEDIA_PIXELS" -gt 0 ]]; then
      log_info "Checking $total image file(s) for resolution > ${MAX_MEDIA_PIXELS} pixels."
    else
      log_info "Checking $total image file(s) for height > ${MAX_MEDIA_HEIGHT}px."
    fi
    for (( i=0; i<total; i++ )); do
      file="${images[$i]}"

      w=$(sips -g pixelWidth "$file" 2>/dev/null | awk '/pixelWidth/ {print $2; exit}')
      h=$(sips -g pixelHeight "$file" 2>/dev/null | awk '/pixelHeight/ {print $2; exit}')
      if ! is_int "$w" || ! is_int "$h"; then
        img_skipped=$((img_skipped + 1))
        all_done=$((all_done + 1))
        progress_draw "Step ${CURRENT_STEP} Resize" "$all_done" "$all_total"
        continue
      fi
      if ! dims="$(media_resize_target_dimensions "$w" "$h" 0)"; then
        img_skipped=$((img_skipped + 1))
        all_done=$((all_done + 1))
        progress_draw "Step ${CURRENT_STEP} Resize" "$all_done" "$all_total"
        continue
      fi

      read -r nw nh <<< "$dims"
      if sips -z "$nh" "$nw" "$file" >/dev/null 2>&1; then
        img_resized=$((img_resized + 1))
      else
        img_failed=$((img_failed + 1))
        log_err "Resize failed: $file"
      fi
      all_done=$((all_done + 1))
      progress_draw "Step ${CURRENT_STEP} Resize" "$all_done" "$all_total"
    done
  else
    log_warn "No images found to evaluate for resizing."
  fi

  total=${#videos[@]}
  if [[ "$all_done" -gt 0 ]]; then
    progress_draw "Step ${CURRENT_STEP} Resize" "$all_done" "$all_total"
  fi
  if [[ "$total" -gt 0 ]]; then
    if [[ "$MAX_MEDIA_PIXELS" -gt 0 ]]; then
      log_info "Checking $total video file(s) for resolution > ${MAX_MEDIA_PIXELS} pixels."
    else
      log_info "Checking $total video file(s) for height > ${MAX_MEDIA_HEIGHT}px."
    fi
    for (( i=0; i<total; i++ )); do
      file="${videos[$i]}"

      w=$(ffprobe -v error -select_streams v:0 -show_entries stream=width -of csv=p=0 "$file" 2>/dev/null | head -n 1)
      h=$(ffprobe -v error -select_streams v:0 -show_entries stream=height -of csv=p=0 "$file" 2>/dev/null | head -n 1)
      if ! is_int "$w" || ! is_int "$h"; then
        vid_skipped=$((vid_skipped + 1))
        all_done=$((all_done + 1))
        progress_draw "Step ${CURRENT_STEP} Resize" "$all_done" "$all_total"
        continue
      fi
      if ! dims="$(media_resize_target_dimensions "$w" "$h" 1)"; then
        vid_skipped=$((vid_skipped + 1))
        all_done=$((all_done + 1))
        progress_draw "Step ${CURRENT_STEP} Resize" "$all_done" "$all_total"
        continue
      fi

      read -r nw nh <<< "$dims"
      ext=$(printf "%s" "${file##*.}" | tr '[:upper:]' '[:lower:]')
      base="${file%.*}"
      tmp="${base}.resize-tmp.$$.$ext"
      rm -f "$tmp"

      case "$ext" in
        mp4|m4v)
          ffmpeg -nostdin -hide_banner -loglevel error -y -i "$file" -vf "scale=${nw}:${nh}" -map 0 -c:v libx264 -crf 18 -preset medium -c:a copy -c:s copy -movflags +faststart "$tmp"
          ;;
        mov|mkv|avi)
          ffmpeg -nostdin -hide_banner -loglevel error -y -i "$file" -vf "scale=${nw}:${nh}" -map 0 -c:v libx264 -crf 18 -preset medium -c:a copy -c:s copy "$tmp"
          ;;
        webm)
          ffmpeg -nostdin -hide_banner -loglevel error -y -i "$file" -vf "scale=${nw}:${nh}" -map 0 -c:v libvpx-vp9 -crf 32 -b:v 0 -c:a copy -c:s copy "$tmp"
          ;;
        *)
          vid_skipped=$((vid_skipped + 1))
          all_done=$((all_done + 1))
          progress_draw "Step ${CURRENT_STEP} Resize" "$all_done" "$all_total"
          continue
          ;;
      esac

      if [[ -s "$tmp" ]]; then
        mv -f "$tmp" "$file"
        vid_resized=$((vid_resized + 1))
      else
        rm -f "$tmp"
        vid_failed=$((vid_failed + 1))
        log_err "Resize failed: $file"
      fi
      all_done=$((all_done + 1))
      progress_draw "Step ${CURRENT_STEP} Resize" "$all_done" "$all_total"
    done
  else
    log_warn "No videos found to evaluate for resizing."
  fi

  log_info "Step ${CURRENT_STEP} resize summary:"
  if [[ "$MAX_MEDIA_PIXELS" -gt 0 ]]; then
    summary_item "Max display" "${MAX_MEDIA_WIDTH}x${MAX_MEDIA_HEIGHT}"
    summary_item "Max resolution" "${MAX_MEDIA_PIXELS} pixels"
  else
    summary_item "Max height" "${MAX_MEDIA_HEIGHT}px"
  fi
  summary_item "Images resized" "$img_resized"
  summary_item "Images skipped" "$img_skipped"
  summary_item "Images failed" "$img_failed"
  summary_item "Videos resized" "$vid_resized"
  summary_item "Videos skipped" "$vid_skipped"
  summary_item "Videos failed" "$vid_failed"
}

# ── Step 17: pictures to JPEG XL, or back to JPEG ────────────────────
# One step, two directions, chosen by what the folder holds when the step
# runs (not when the queue is typed: earlier steps in the same run can still
# change it).
#
#   Forward (anything that is not JPEG XL yet):
#     1. every picture that is not a JPEG (PNG, WebP, AVIF, HEIC, TIFF, BMP,
#        still GIFs) becomes a JPEG at quality JXL_JPEG_QUALITY. This half is
#        lossy and transparency is flattened onto white, so its originals are
#        kept in JXL_ORIGINALS_FOLDER_NAME unless the options say otherwise;
#     2. every JPEG becomes a JPEG XL by cjxl's lossless JPEG transcode. That
#        keeps the JPEG's exact bytes inside the JPEG XL, so the JPEG is only
#        deleted after djxl has rebuilt it and the rebuilt copy matched it
#        byte for byte.
#   Inverse (every picture already a JPEG XL): each becomes a regular JPEG.
#     One made by the forward half comes back as the very JPEG it was. One
#     made some other way has no JPEG inside it, so djxl encodes a new one at
#     JXL_JPEG_QUALITY, and that original is kept like the forward half's.
#
# Animated GIFs and animated JPEG XLs are left alone and not counted: a JPEG
# holds one frame. A name that would land on a file already there (a.png next
# to a.jpg) is skipped and listed, never overwritten. Each new file takes the
# original's modification date. Nothing is deleted until its replacement has
# been written and read back.
JXL_KEEP_ORIGINALS=1
JXL_JPEG_QUALITY=95

choose_jxl_keep_originals() {
  local answer
  ui_section "STEP ${CURRENT_STEP} OPTIONS  -  JPEG XL"
  printf "   Turns every picture into a JPEG XL (non-JPEGs go through JPEG first).\n"
  printf "   If every picture is already a JPEG XL, turns them back into JPEGs.\n"
  printf "   JPEG <-> JPEG XL is exact and fully reversible. Anything else\n"
  printf "   (PNG, WebP, HEIC... into JPEG) loses a little quality and transparency.\n"
  read -r -p "$(ui_prompt "Keep those originals in ${JXL_ORIGINALS_FOLDER_NAME}? [Y/n]")" answer
  case "$(printf "%s" "${answer:-y}" | tr '[:upper:]' '[:lower:]')" in
    n|no) JXL_KEEP_ORIGINALS=0 ;;
    *)    JXL_KEEP_ORIGINALS=1 ;;
  esac
  if [[ "$JXL_KEEP_ORIGINALS" -eq 1 ]]; then
    log_info "Step ${CURRENT_STEP}: pictures that can't be converted back exactly keep their originals in ${JXL_ORIGINALS_FOLDER_NAME}."
  else
    log_warn "Step ${CURRENT_STEP}: pictures that can't be converted back exactly will have their originals deleted."
  fi
}

# Every picture under the working folder, NUL-separated, with the quarantine
# folders, the originals folder and the gallery's own data folder left out
# (.local-gallery holds the app's thumbnail cache, which is not library media).
jxl_find_pictures() {
  find . \( -path "./${EMPTY_ITEMS_BUCKET_NAME}" -o -path "./${SIMILAR_ITEMS_BUCKET_NAME}" \
     -o -path "./${VHS_TEST_FOLDER_NAME}" -o -path "./${JXL_ORIGINALS_FOLDER_NAME}" \
     -o -name ".local-gallery" \) -prune -o \
    -type f ! -name "*.lgjxl-tmp.*" \( -iname "*.jpg" -o -iname "*.jpeg" -o -iname "*.jxl" \
      -o -iname "*.png" -o -iname "*.webp" -o -iname "*.avif" -o -iname "*.heic" -o -iname "*.heif" \
      -o -iname "*.tif" -o -iname "*.tiff" -o -iname "*.bmp" -o -iname "*.gif" \) -print0
}

jxl_lower_ext() {
  printf "%s" "${1##*.}" | tr '[:upper:]' '[:lower:]'
}

# True for a picture with more than one frame, which a JPEG cannot hold.
jxl_is_animated() {
  local file="$1" magick_cmd frames
  case "$(jxl_lower_ext "$file")" in
    gif)
      magick_cmd="$(find_magick_command 2>/dev/null)" || return 1
      frames="$("$magick_cmd" identify -format "%n\n" "$file" 2>/dev/null | head -n 1)"
      is_int "$frames" && [[ "$frames" -gt 1 ]]
      ;;
    jxl)
      jxlinfo "$file" 2>/dev/null | head -n 1 | grep -q "animation"
      ;;
    *) return 1 ;;
  esac
}

# A file that must not be overwritten sits where the new one would go.
jxl_target_taken() {
  local base="$1" ext
  shift
  for ext in "$@"; do
    [[ -e "${base}.${ext}" || -e "${base}.$(printf "%s" "$ext" | tr '[:lower:]' '[:upper:]')" ]] && return 0
  done
  return 1
}

# Puts an original aside (kept) or deletes it, after its replacement is in.
jxl_dispose_original() {
  local file="$1" dest n=2
  if [[ "$JXL_KEEP_ORIGINALS" -eq 1 ]]; then
    dest="./${JXL_ORIGINALS_FOLDER_NAME}/${file#./}"
    while [[ -e "$dest" ]]; do
      dest="./${JXL_ORIGINALS_FOLDER_NAME}/${file#./}"
      dest="${dest%.*} (${n}).${dest##*.}"
      n=$((n + 1))
    done
    mkdir -p "$(dirname "$dest")" && mv "$file" "$dest"
  else
    rm -f "$file"
  fi
}

# A JPEG that opens. Prints nothing; the answer is the exit status.
jxl_jpeg_reads() {
  [[ -s "$1" ]] && sips -g pixelWidth "$1" 2>/dev/null | grep -q "pixelWidth: [0-9]"
}

# Non-JPEG picture -> JPEG. Prints one of: done, skipped, failed.
jxl_picture_to_jpeg() {
  local file="$1" base tmp magick_cmd
  base="${file%.*}"
  if jxl_target_taken "$base" jpg jpeg jxl; then
    printf "skipped"; return 0
  fi
  tmp="${base}.lgjxl-tmp.$$.jpg"
  rm -f "$tmp"
  magick_cmd="$(find_magick_command 2>/dev/null)" || magick_cmd=""
  if [[ -n "$magick_cmd" ]]; then
    "$magick_cmd" "${file}[0]" -auto-orient -colorspace sRGB -background white \
      -alpha remove -alpha off -quality "$JXL_JPEG_QUALITY" "$tmp" >/dev/null 2>&1 || rm -f "$tmp"
  fi
  # sips reads HEIC and a few others an ImageMagick build may lack.
  if ! jxl_jpeg_reads "$tmp"; then
    rm -f "$tmp"
    sips -s format jpeg -s formatOptions "$JXL_JPEG_QUALITY" "$file" --out "$tmp" >/dev/null 2>&1 || rm -f "$tmp"
  fi
  if ! jxl_jpeg_reads "$tmp"; then
    rm -f "$tmp"; printf "failed"; return 0
  fi
  touch -r "$file" "$tmp"
  if jxl_dispose_original "$file" && mv "$tmp" "${base}.jpg"; then
    printf "done"
  else
    rm -f "$tmp"; printf "failed"
  fi
}

# JPEG -> JPEG XL, lossless and checked. Prints one of: done, skipped, failed.
jxl_jpeg_to_jxl() {
  local file="$1" base tmp check
  base="${file%.*}"
  if jxl_target_taken "$base" jxl; then
    printf "skipped"; return 0
  fi
  tmp="${base}.lgjxl-tmp.$$.jxl"
  check="${base}.lgjxl-tmp.$$.check.jpg"
  rm -f "$tmp" "$check"
  if cjxl "$file" "$tmp" --lossless_jpeg=1 --quiet >/dev/null 2>&1 \
     && djxl "$tmp" "$check" --quiet >/dev/null 2>&1 \
     && cmp -s "$file" "$check"; then
    rm -f "$check"
    touch -r "$file" "$tmp"
    if mv "$tmp" "${base}.jxl"; then
      rm -f "$file"
      printf "done"; return 0
    fi
  fi
  rm -f "$tmp" "$check"
  printf "failed"
}

# JPEG XL -> JPEG. Prints one of: exact, new, skipped, failed.
jxl_jxl_to_jpeg() {
  local file="$1" base tmp exact=0
  base="${file%.*}"
  if jxl_target_taken "$base" jpg jpeg; then
    printf "skipped"; return 0
  fi
  if jxlinfo "$file" 2>/dev/null | grep -q "JPEG bitstream reconstruction data available"; then
    exact=1
  fi
  tmp="${base}.lgjxl-tmp.$$.jpg"
  rm -f "$tmp"
  if [[ "$exact" -eq 1 ]]; then
    djxl "$file" "$tmp" --quiet >/dev/null 2>&1 || rm -f "$tmp"
  else
    djxl "$file" "$tmp" --jpeg_quality="$JXL_JPEG_QUALITY" --quiet >/dev/null 2>&1 || rm -f "$tmp"
  fi
  if ! jxl_jpeg_reads "$tmp"; then
    rm -f "$tmp"; printf "failed"; return 0
  fi
  touch -r "$file" "$tmp"
  mv "$tmp" "${base}.jpg" || { rm -f "$tmp"; printf "failed"; return 0; }
  if [[ "$exact" -eq 1 ]]; then
    rm -f "$file"; printf "exact"
  else
    jxl_dispose_original "$file"; printf "new"
  fi
}

step_jpeg_xl_round_trip() {
  local pictures=() others=() jpegs=() jxls=() skipped_names=() failed_names=()
  local file ext result i total
  local animated=0 to_jpeg=0 to_jxl=0 back_exact=0 back_new=0 skipped=0 failed=0

  while IFS= read -r -d '' file; do
    if jxl_is_animated "$file"; then
      animated=$((animated + 1))
      continue
    fi
    pictures+=("$file")
    case "$(jxl_lower_ext "$file")" in
      jxl) jxls+=("$file") ;;
      jpg|jpeg) jpegs+=("$file") ;;
      *) others+=("$file") ;;
    esac
  done < <(jxl_find_pictures)

  if [[ "${#pictures[@]}" -eq 0 ]]; then
    log_warn "No pictures found to convert."
    return 0
  fi

  if [[ "${#jxls[@]}" -eq "${#pictures[@]}" ]]; then
    # ── Inverse: everything is JPEG XL already ──
    log_info "Every picture is already a JPEG XL, so they go back to JPEG (${#jxls[@]} file(s))."
    total=${#jxls[@]}
    for (( i=0; i<total; i++ )); do
      file="${jxls[$i]}"
      result="$(jxl_jxl_to_jpeg "$file")"
      case "$result" in
        exact) back_exact=$((back_exact + 1)) ;;
        new) back_new=$((back_new + 1)) ;;
        skipped) skipped=$((skipped + 1)); skipped_names+=("$file") ;;
        *) failed=$((failed + 1)); failed_names+=("$file") ;;
      esac
      progress_draw "Step ${CURRENT_STEP} JPEG XL to JPEG" "$((i + 1))" "$total"
    done
  else
    # ── Forward: non-JPEGs to JPEG, then every JPEG to JPEG XL ──
    total=${#others[@]}
    if [[ "$total" -gt 0 ]]; then
      log_info "Turning ${total} non-JPEG picture(s) into JPEGs."
      for (( i=0; i<total; i++ )); do
        file="${others[$i]}"
        result="$(jxl_picture_to_jpeg "$file")"
        case "$result" in
          done) to_jpeg=$((to_jpeg + 1)) ;;
          skipped) skipped=$((skipped + 1)); skipped_names+=("$file") ;;
          *) failed=$((failed + 1)); failed_names+=("$file") ;;
        esac
        progress_draw "Step ${CURRENT_STEP} To JPEG" "$((i + 1))" "$total"
      done
    fi

    # Listed again: the first half made new JPEGs.
    jpegs=()
    while IFS= read -r -d '' file; do
      case "$(jxl_lower_ext "$file")" in
        jpg|jpeg) jpegs+=("$file") ;;
      esac
    done < <(jxl_find_pictures)

    total=${#jpegs[@]}
    if [[ "$total" -gt 0 ]]; then
      log_info "Turning ${total} JPEG(s) into JPEG XL (lossless, checked byte for byte)."
      for (( i=0; i<total; i++ )); do
        file="${jpegs[$i]}"
        result="$(jxl_jpeg_to_jxl "$file")"
        case "$result" in
          done) to_jxl=$((to_jxl + 1)) ;;
          skipped) skipped=$((skipped + 1)); skipped_names+=("$file") ;;
          *) failed=$((failed + 1)); failed_names+=("$file") ;;
        esac
        progress_draw "Step ${CURRENT_STEP} To JPEG XL" "$((i + 1))" "$total"
      done
    fi
  fi

  for file in "${skipped_names[@]+"${skipped_names[@]}"}"; do
    log_warn "Skipped (a file with the new name is already there): $file"
  done
  for file in "${failed_names[@]+"${failed_names[@]}"}"; do
    log_err "Could not convert, left as it was: $file"
  done

  log_info "Step ${CURRENT_STEP} JPEG XL summary:"
  if [[ "$back_exact" -gt 0 || "$back_new" -gt 0 || ( "$to_jpeg" -eq 0 && "$to_jxl" -eq 0 && "${#jxls[@]}" -eq "${#pictures[@]}" ) ]]; then
    summary_item "Back to JPEG, exact" "$back_exact"
    summary_item "Back to JPEG, new" "$back_new"
  else
    summary_item "Made into JPEG" "$to_jpeg"
    summary_item "Made into JPEG XL" "$to_jxl"
  fi
  summary_item "Skipped (name taken)" "$skipped"
  summary_item "Animated, left alone" "$animated"
  summary_item "Failed, left alone" "$failed"
  if [[ "$JXL_KEEP_ORIGINALS" -eq 1 && -d "./${JXL_ORIGINALS_FOLDER_NAME}" ]]; then
    summary_item "Originals kept in" "${JXL_ORIGINALS_FOLDER_NAME}"
  fi
}

# Turbo's metadata pass. mat2 already spreads the files it is handed over a
# process per core -- the one-at-a-time loop simply never gave it more than
# one. So turbo hands it batches of four per core, one batch after another,
# and mat2 does the spreading: 132 test files went from 52.2s to 3.8s. (One
# batch of everything was barely faster, 3.1s, and would leave the progress
# bar still for the whole step.)
#
# mat2 does not always say which file of a batch it could not clean, only
# that one failed. So a batch that fails is run again a file at a time to
# find out; cleaning a file a second time changes nothing.
step4_remove_metadata_turbo() {
  local files=( "$@" )
  local total=${#files[@]}
  local batch=() file
  local i batch_size cleaned=0 failed=0

  batch_size=$(( $(machine_cpu_total) * 4 ))
  log_info "Removing metadata from $total file(s) using mat2 --inplace, ${batch_size} to a batch across every core."
  progress_draw "Step ${CURRENT_STEP} Metadata" 0 "$total"
  for (( i=0; i<total; i+=batch_size )); do
    batch=( "${files[@]:i:batch_size}" )
    if mat2 --inplace -- "${batch[@]}" </dev/null >/dev/null 2>&1; then
      cleaned=$(( cleaned + ${#batch[@]} ))
    else
      for file in "${batch[@]}"; do
        if mat2 --inplace -- "$file" </dev/null >/dev/null 2>&1; then
          cleaned=$((cleaned + 1))
        else
          failed=$((failed + 1))
          log_err "mat2 failed: $file"
        fi
      done
    fi
    progress_draw "Step ${CURRENT_STEP} Metadata" "$(( i + ${#batch[@]} ))" "$total"
  done

  log_info "Step ${CURRENT_STEP} metadata summary:"
  summary_item "Cleaned" "$cleaned"
  summary_item "Failed" "$failed"
}

step4_remove_metadata() {
  local files=()
  local file
  local i total
  local cleaned=0 failed=0
  local progress=0

  while IFS= read -r -d '' file; do
    files+=("$file")
  done < <(
    find . \( -path "./${EMPTY_ITEMS_BUCKET_NAME}" -o -path "./${SIMILAR_ITEMS_BUCKET_NAME}" \
       -o -path "./${VHS_TEST_FOLDER_NAME}" -o -path "./${JXL_ORIGINALS_FOLDER_NAME}" \) -prune -o \
      -type f \( -iname "*.jpg" -o -iname "*.jpeg" -o -iname "*.png" -o -iname "*.tif" -o -iname "*.tiff" -o -iname "*.heic" \
                      -o -iname "*.mp4" -o -iname "*.mov" -o -iname "*.m4v" -o -iname "*.mkv" -o -iname "*.webm" -o -iname "*.avi" \) -print0
  )

  total=${#files[@]}
  if [[ "$total" -eq 0 ]]; then
    log_warn "No files matched metadata-scrub extensions."
    return 0
  fi

  if turbo_on; then
    step4_remove_metadata_turbo "${files[@]}"
    return 0
  fi

  log_info "Removing metadata from $total file(s) using mat2 --inplace."
  for (( i=0; i<total; i++ )); do
    file="${files[$i]}"
    if mat2 --inplace "$file" >/dev/null 2>&1; then
      cleaned=$((cleaned + 1))
    else
      failed=$((failed + 1))
      log_err "mat2 failed: $file"
    fi
    progress=$((progress + 1))
    progress_draw "Step ${CURRENT_STEP} Metadata" "$progress" "$total"
  done

  log_info "Step ${CURRENT_STEP} metadata summary:"
  summary_item "Cleaned" "$cleaned"
  summary_item "Failed" "$failed"
}

# ── Step 5: Optimage compression ─────────────────────────────────────
# The last pass of the core cleanup, and deliberately the least configurable
# one in this script: it hands the files to Optimage and passes no compression
# flags at all, so the result is exactly what dragging them onto the app would
# produce. Anything set here would be a second home for those settings and
# would drift from the app's own. -exit YES is the documented blocking form,
# so the app quits when the batch is done instead of sitting open.
#
# The app works in place, subject to its own Preferences — if "Move original
# to Trash" or a Destination folder is set there, that is what happens here
# too. Change it in Optimage, not in this file.

# Sum the byte sizes of the NUL-separated paths on stdin, in one pass.
step5_optimage_total_bytes() {
  xargs -0 stat -f %z 2>/dev/null | awk '{ t += $1 } END { printf "%d", t + 0 }'
}

# ── Step 5 turbo: several copies of Optimage side by side ─────────────
# Optimage already works on many files at once inside one launch -- 60 JPEGs
# took 7.9s in one launch against 84s one by one -- so turbo cannot win by
# handing it files faster. What it can do is run more than one copy: on the
# M4 Pro (14 cores), 16 large PNGs took 191s in one copy, 134s split across
# two, and 137s and 138s across three and four. One copy evidently fills
# about half of this machine, so the number of copies is the cores divided by
# seven, and never fewer than two. More would only take turns.
#
# Each copy gets every Nth file, so a slow PNG in one copy's batch does not
# hold back the others, and each works through its share in the usual
# batches, one launch after another.
optimage_turbo_streams() {
  local cores streams
  cores="$(machine_cpu_total)"
  streams=$(( cores / 7 ))
  if [[ "$streams" -lt 2 ]]; then streams=2; fi
  printf "%s" "$streams"
}

OPTIMAGE_TURBO_BATCHES=0
OPTIMAGE_TURBO_FAILED=0

# optimage_turbo_run OPTIMAGE BATCH_SIZE FILE...
# Each copy writes a line per finished batch -- "ok N" or "fail N" -- to its
# own status file; this shell adds them up to move the progress bar.
optimage_turbo_run() {
  local optimage="$1" batch_size="$2"
  shift 2
  local files=( "$@" )
  local total=${#files[@]}
  local streams k j workdir done_count pid
  local pids=() share=()

  streams="$(optimage_turbo_streams)"
  if [[ "$streams" -gt "$total" ]]; then streams="$total"; fi
  workdir="$(mktemp -d)"
  log_info "Running ${streams} copies of Optimage side by side."

  for (( k=0; k<streams; k++ )); do
    share=()
    for (( j=k; j<total; j+=streams )); do
      share+=( "${files[$j]}" )
    done
    : > "${workdir}/status${k}"
    (
      for (( j=0; j<${#share[@]}; j+=batch_size )); do
        batch=( "${share[@]:j:batch_size}" )
        if "$optimage" -exit YES "${batch[@]}" >/dev/null 2>&1; then
          printf "ok %s\n" "${#batch[@]}" >> "${workdir}/status${k}"
        else
          printf "fail %s\n" "${#batch[@]}" >> "${workdir}/status${k}"
        fi
      done
      exit 0
    ) </dev/null >/dev/null 2>&1 &
    pids+=( $! )
  done

  local running=1
  while [[ "$running" -eq 1 ]]; do
    running=0
    for pid in "${pids[@]}"; do
      if kill -0 "$pid" 2>/dev/null; then
        running=1
      fi
    done
    done_count="$(cat "${workdir}"/status* 2>/dev/null | awk '{ t += $2 } END { printf "%d", t + 0 }')"
    if [[ "$running" -eq 1 && "$done_count" -ge "$total" ]]; then
      done_count=$(( total - 1 ))
    fi
    if [[ "$running" -eq 0 ]]; then
      done_count="$total"
    fi
    progress_draw "Step ${CURRENT_STEP} Optimage" "$done_count" "$total"
    if [[ "$running" -eq 1 ]]; then
      sleep 0.5
    fi
  done
  for pid in "${pids[@]}"; do
    wait "$pid" >/dev/null 2>&1 || true
  done

  OPTIMAGE_TURBO_BATCHES="$(cat "${workdir}"/status* 2>/dev/null | awk 'END { printf "%d", NR + 0 }')"
  OPTIMAGE_TURBO_FAILED="$(cat "${workdir}"/status* 2>/dev/null | awk '$1 == "fail" { n++ } END { printf "%d", n + 0 }')"
  if [[ "$OPTIMAGE_TURBO_FAILED" -gt 0 ]]; then
    log_err "Optimage returned an error on ${OPTIMAGE_TURBO_FAILED} batch(es)."
  fi
  rm -rf "$workdir"
}

step_optimage_compress() {
  local optimage
  local files=() batch=()
  local file
  local i total progress=0
  local batch_size failed=0 batches=0
  local before_bytes=0 after_bytes=0 saved_bytes=0

  if ! optimage="$(find_optimage_command)"; then
    log_err "Optimage not found at ${STEP5_OPTIMAGE_BIN}."
    return 1
  fi

  # Absolute paths, deliberately. Handed a relative path, Optimage silently
  # leaves the file untouched and still exits 0, so a whole run reports success
  # and compresses nothing. Every other step in this script works in "./x"
  # form, which is exactly the shape that fails here.
  while IFS= read -r -d '' file; do
    files+=("${PWD}/${file#./}")
  done < <(
    find . \( -path "./${EMPTY_ITEMS_BUCKET_NAME}" -o -path "./${SIMILAR_ITEMS_BUCKET_NAME}" \
       -o -path "./${VHS_TEST_FOLDER_NAME}" -o -path "./${JXL_ORIGINALS_FOLDER_NAME}" \) -prune -o \
      -type f \( -iname "*.png" -o -iname "*.jpg" -o -iname "*.jpeg" -o -iname "*.gif" -o -iname "*.webp" \
                  -o -iname "*.heic" -o -iname "*.heif" -o -iname "*.tif" -o -iname "*.tiff" -o -iname "*.bmp" \
                  -o -iname "*.tga" -o -iname "*.svg" -o -iname "*.pdf" -o -iname "*.ico" -o -iname "*.icns" \
                  -o -iname "*.mp4" -o -iname "*.m4v" -o -iname "*.mov" -o -iname "*.mkv" -o -iname "*.webm" \
                  -o -iname "*.mpg" -o -iname "*.mpeg" \) -print0
  )

  total=${#files[@]}
  if [[ "$total" -eq 0 ]]; then
    log_warn "No Optimage-supported files found."
    return 0
  fi

  batch_size="$STEP5_OPTIMAGE_BATCH"
  if ! is_int "$batch_size" || [[ "$batch_size" -lt 1 ]]; then batch_size=200; fi

  before_bytes="$(printf "%s\0" "${files[@]}" | step5_optimage_total_bytes)"

  log_info "Compressing $total file(s) with Optimage at its own settings."
  progress_draw "Step ${CURRENT_STEP} Optimage" 0 "$total"

  if turbo_on; then
    optimage_turbo_run "$optimage" "$batch_size" "${files[@]}"
    batches="$OPTIMAGE_TURBO_BATCHES"
    failed="$OPTIMAGE_TURBO_FAILED"
  else
    for (( i=0; i<total; i+=batch_size )); do
      batch=("${files[@]:i:batch_size}")
      batches=$((batches + 1))
      if ! "$optimage" -exit YES "${batch[@]}" >/dev/null 2>&1; then
        failed=$((failed + 1))
        log_err "Optimage returned an error on batch ${batches}."
      fi
      progress=$(( i + ${#batch[@]} ))
      progress_draw "Step ${CURRENT_STEP} Optimage" "$progress" "$total"
    done
  fi

  after_bytes="$(printf "%s\0" "${files[@]}" | step5_optimage_total_bytes)"
  saved_bytes=$(( before_bytes - after_bytes ))
  [[ "$saved_bytes" -lt 0 ]] && saved_bytes=0

  log_info "Step ${CURRENT_STEP} Optimage summary:"
  summary_item "Files handed over" "$total"
  summary_item "Batches" "$batches"
  summary_item "Failed batches" "$failed"
  summary_item "Before" "$(human_size "$before_bytes")"
  summary_item "After" "$(human_size "$after_bytes")"
  summary_item "Approx. saved" "$(human_size "$saved_bytes")"
}

# ── Step 7: compression, two ways ────────────────────────────────────
# One step, two methods, chosen with the step's options before the run
# starts: Optimage at its own settings for material that starts high quality
# and should stay that way, or a re-encode to AVIF/WebP and AV1 for smaller
# files. Each method's tools are checked as soon as it is chosen, so a missing
# one is reported before anything has run.
choose_compress_method() {
  local choice default=1 format
  if [[ "$COMPRESS_METHOD" == "encode" ]]; then default=2; fi
  format="$(printf "%s" "$STEP12_IMAGE_FORMAT" | tr '[:lower:]' '[:upper:]')"
  ui_section "STEP ${CURRENT_STEP} OPTIONS  -  COMPRESS MEDIA"
  printf "   %2d  %s\n" 1 "Larger, higher quality (Optimage at its own settings)"
  printf "   %2d  %s\n" 2 "Smaller, lower quality (re-encode: images to ${format}, videos to AV1)"
  while true; do
    read -r -p "$(ui_prompt "Compression [${default}]")" choice
    choice="${choice:-$default}"
    case "$choice" in
      1|o|O|optimage|Optimage|OPTIMAGE|l|L|larger|Larger)
        COMPRESS_METHOD="optimage"
        if ! find_optimage_command >/dev/null 2>&1; then
          log_err "Required command not found: Optimage"
          log_err "Install the Optimage app in /Applications, then run this again."
          exit 1
        fi
        log_info "Step ${CURRENT_STEP} will compress with Optimage."
        return 0
        ;;
      2|e|E|encode|Encode|ENCODE|s|S|smaller|Smaller)
        COMPRESS_METHOD="encode"
        require_cmd ffmpeg || exit 1
        require_cmd ffprobe || exit 1
        require_cmd mv || exit 1
        require_cmd rm || exit 1
        if [[ "$STEP12_IMAGE_FORMAT" == "webp" ]]; then
          ensure_cwebp_ready || exit 1
        else
          ensure_avif_tools_ready || exit 1
        fi
        log_info "Step ${CURRENT_STEP} will re-encode (images to ${format}, videos to AV1)."
        return 0
        ;;
      *)
        log_warn "Choose 1 for Optimage (larger, higher quality) or 2 for re-encode (smaller, lower quality)."
        ;;
    esac
  done
}

step_compress_media() {
  if [[ "$COMPRESS_METHOD" == "optimage" ]]; then
    step_optimage_compress
  else
    step_recompress_media
  fi
}

unique_target_path() {
  local target="$1"
  local i=1
  local candidate="$target"
  if [[ ! -e "$candidate" ]]; then
    printf "%s" "$candidate"
    return 0
  fi
  while :; do
    candidate="${target}__dup${i}"
    if [[ ! -e "$candidate" ]]; then
      printf "%s" "$candidate"
      return 0
    fi
    i=$((i + 1))
  done
}

move_item_into_bucket() {
  local src="$1"
  local bucket_root="$2"
  local bucket_subdir="$3"
  local rel target target_dir

  rel="${src#./}"
  target="${bucket_root}/${bucket_subdir}/${rel}"
  target_dir="$(dirname "$target")"
  mkdir -p "$target_dir"
  target="$(unique_target_path "$target")"
  mv "$src" "$target"
}

step9_move_empty_items() {
  local bucket_root="./${EMPTY_ITEMS_BUCKET_NAME}"
  local zero_files=()
  local empty_dirs=()
  local selected_empty_dirs=()
  local pre_zero_tmp pre_empty_tmp list_zero_tmp list_empty_tmp
  local file dir parent
  local first_zero first_empty
  local i j total progress
  local phase_total=4 phase=0
  local zero_file_count=0 empty_dir_count=0 selected_dir_count=0
  local moved_files=0 moved_dirs=0 failed=0
  local keep

  log_info "Scanning for 0-byte files and empty folders."
  # Fast early exit before building full file/dir lists.
  first_zero=""
  first_empty=""
  pre_zero_tmp="$(mktemp)"
  pre_empty_tmp="$(mktemp)"
  if ! run_with_spinner "Step ${CURRENT_STEP}: quick-checking zero-byte files" bash -c 'find . -path "$1" -prune -o -type f -size 0 -print -quit > "$2"' _ "$bucket_root" "$pre_zero_tmp"; then
    rm -f "$pre_zero_tmp" "$pre_empty_tmp"
    log_err "Step ${CURRENT_STEP} pre-check failed (zero-byte file scan)."
    exit 1
  fi
  if ! run_with_spinner "Step ${CURRENT_STEP}: quick-checking empty folders" bash -c 'find . -path "$1" -prune -o -mindepth 1 -type d -empty -print -quit > "$2"' _ "$bucket_root" "$pre_empty_tmp"; then
    rm -f "$pre_zero_tmp" "$pre_empty_tmp"
    log_err "Step ${CURRENT_STEP} pre-check failed (empty folder scan)."
    exit 1
  fi
  first_zero="$(cat "$pre_zero_tmp" 2>/dev/null || true)"
  first_empty="$(cat "$pre_empty_tmp" 2>/dev/null || true)"
  rm -f "$pre_zero_tmp" "$pre_empty_tmp"
  phase=$((phase + 1))
  phase_note "$phase" "$phase_total" "Quick scan complete."
  if [[ -z "$first_zero" && -z "$first_empty" ]]; then
    log_info "No 0-byte files or empty folders found. Nothing to quarantine."
    return 0
  fi

  list_zero_tmp="$(mktemp)"
  list_empty_tmp="$(mktemp)"
  if ! run_with_spinner "Step ${CURRENT_STEP}: scanning zero-byte files recursively" bash -c 'find . -path "$1" -prune -o -type f -size 0 -print0 > "$2"' _ "$bucket_root" "$list_zero_tmp"; then
    rm -f "$list_zero_tmp" "$list_empty_tmp"
    log_err "Step ${CURRENT_STEP} scan failed (zero-byte file scan)."
    exit 1
  fi
  if ! run_with_spinner "Step ${CURRENT_STEP}: scanning empty folders recursively" bash -c 'find . -path "$1" -prune -o -mindepth 1 -type d -empty -print0 > "$2"' _ "$bucket_root" "$list_empty_tmp"; then
    rm -f "$list_zero_tmp" "$list_empty_tmp"
    log_err "Step ${CURRENT_STEP} scan failed (empty folder scan)."
    exit 1
  fi
  while IFS= read -r -d '' file; do
    zero_files+=("$file")
    zero_file_count=$((zero_file_count + 1))
  done < "$list_zero_tmp"

  while IFS= read -r -d '' dir; do
    empty_dirs+=("$dir")
    empty_dir_count=$((empty_dir_count + 1))
  done < "$list_empty_tmp"
  rm -f "$list_zero_tmp" "$list_empty_tmp"
  phase=$((phase + 1))
  phase_note "$phase" "$phase_total" "Full scan complete."

  # Keep only top-most empty directories so nested empties are quarantined with parents.
  if [[ "$empty_dir_count" -gt 0 ]]; then
    progress=0
  fi
  for ((i=0; i<empty_dir_count; i++)); do
    dir="${empty_dirs[$i]}"
    keep=1
    for ((j=0; j<empty_dir_count; j++)); do
      parent="${empty_dirs[$j]}"
      if [[ "$dir" == "$parent" ]]; then
        continue
      fi
      case "$dir" in
        "$parent"/*)
          keep=0
          break
          ;;
      esac
    done
    if [[ "$keep" -eq 1 && "$dir" != "$bucket_root" && "$dir" != "$bucket_root/"* ]]; then
      selected_empty_dirs+=("$dir")
      selected_dir_count=$((selected_dir_count + 1))
    fi
    progress=$((progress + 1))
    progress_draw "Step ${CURRENT_STEP} Filter" "$progress" "$empty_dir_count"
  done
  phase=$((phase + 1))
  phase_note "$phase" "$phase_total" "Top-level empty folders selected."

  total=$(( zero_file_count + selected_dir_count ))
  log_info "Quarantining ${zero_file_count} zero-byte file(s) and ${selected_dir_count} empty folder(s)."
  log_info "Bucket folder: ${bucket_root}"
  mkdir -p "$bucket_root/zero_size_files" "$bucket_root/empty_folders"

  progress=0
  for ((i=0; i<zero_file_count; i++)); do
    file="${zero_files[$i]}"
    if move_item_into_bucket "$file" "$bucket_root" "zero_size_files"; then
      moved_files=$((moved_files + 1))
    else
      failed=$((failed + 1))
      log_err "Failed to quarantine file: $file"
    fi
    progress=$((progress + 1))
    progress_draw "Step ${CURRENT_STEP} Empty items" "$progress" "$total"
  done

  for ((i=0; i<selected_dir_count; i++)); do
    dir="${selected_empty_dirs[$i]}"
    if [[ ! -d "$dir" ]]; then
      # Might have become non-existent after parent quarantine; count it.
      moved_dirs=$((moved_dirs + 1))
      progress=$((progress + 1))
      progress_draw "Step ${CURRENT_STEP} Empty items" "$progress" "$total"
      continue
    fi
    if move_item_into_bucket "$dir" "$bucket_root" "empty_folders"; then
      moved_dirs=$((moved_dirs + 1))
    else
      failed=$((failed + 1))
      log_err "Failed to quarantine folder: $dir"
    fi
    progress=$((progress + 1))
    progress_draw "Step ${CURRENT_STEP} Empty items" "$progress" "$total"
  done

  log_info "Step ${CURRENT_STEP} empty-item summary:"
  summary_item "Zero-byte files quarantined" "$moved_files"
  summary_item "Empty folders quarantined" "$moved_dirs"
  summary_item "Failed" "$failed"
  summary_item "Bucket" "$bucket_root"
}

sanitize_name_part() {
  local value="$1"
  # Remove disallowed characters (keep alnum, space, _, -)
  value="$(LC_ALL=C printf "%s" "$value" | tr -cd '[:alnum:] _-')"
  # Trim leading and trailing whitespace
  value="${value#"${value%%[![:space:]]*}"}"
  value="${value%"${value##*[![:space:]]}"}"
  # Collapse multiple spaces into one
  while [[ "$value" == *"  "* ]]; do
    value="${value//  / }"
  done
  printf "%s" "$value"
}

sanitize_fs_entry_name() {
  local name="$1"
  local stem ext sanitized_stem sanitized_ext sanitized_name

  if [[ -z "$name" || "$name" == "." || "$name" == ".." ]]; then
    printf "%s" "$name"
    return 0
  fi

  # Handle hidden files/directories (starting with .)
  if [[ "$name" == .* ]]; then
    local rest="${name#.}"

    # If it's something like .hidden (no additional dot) or .DS_Store style
    if [[ -z "$rest" || "$rest" != *.* ]]; then
      sanitized_name="$(sanitize_name_part "$rest")"
      if [[ -n "$sanitized_name" ]]; then
        printf ".%s" "$sanitized_name"
      else
        printf ""
      fi
      return 0
    fi
    # Otherwise fall through to normal stem/ext handling for names like .hidden.pic.jpg
  fi

  # Normal files with extension
  if [[ "$name" == *.* ]]; then
    stem="${name%.*}"
    ext="${name##*.}"
    sanitized_stem="$(sanitize_name_part "$stem")"
    sanitized_ext="$(sanitize_name_part "$ext")"

    if [[ -n "$sanitized_stem" && -n "$sanitized_ext" ]]; then
      printf "%s.%s" "$sanitized_stem" "$sanitized_ext"
      return 0
    fi
    if [[ -n "$sanitized_stem" ]]; then
      printf "%s" "$sanitized_stem"
      return 0
    fi
    if [[ -n "$sanitized_ext" ]]; then
      printf "%s" "$sanitized_ext"
      return 0
    fi
    printf ""
    return 0
  fi

  # No extension
  sanitized_name="$(sanitize_name_part "$name")"
  printf "%s" "$sanitized_name"
}

# A name made only of letters, digits, "_" and "-", with single spaces inside
# it, and at most one dot with such a run on both sides, is already exactly
# what sanitize_fs_entry_name returns. Testing that first costs no
# subprocess, where the full check costs several per name -- and on a real
# library nearly every name is already clean.
SANITIZE_CLEAN_RUN='[abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-]+( [abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-]+)*'
SANITIZE_CLEAN_NAME="^${SANITIZE_CLEAN_RUN}([.]${SANITIZE_CLEAN_RUN})?\$"

sanitize_name_is_clean() {
  [[ "$1" =~ $SANITIZE_CLEAN_NAME ]]
}

# Prints 1 when the path's last component would be renamed, 0 otherwise.
sanitize_path_needs_rename() {
  local base="${1##*/}"
  if sanitize_name_is_clean "$base"; then
    printf "0"
  elif [[ "$(sanitize_fs_entry_name "$base")" != "$base" ]]; then
    printf "1"
  else
    printf "0"
  fi
}

step7_sanitize_names() {
  local paths=()
  local path parent base sanitized target
  local i total progress=0
  local renamed=0 failed=0
  local list results idx flag jobs
  local unsorted=()

  list="$(mktemp)"
  find . -depth -mindepth 1 \
    \( -path "./${EMPTY_ITEMS_BUCKET_NAME}" -o -path "./${SIMILAR_ITEMS_BUCKET_NAME}" \
       -o -path "./${VHS_TEST_FOLDER_NAME}" -o -path "./${JXL_ORIGINALS_FOLDER_NAME}" \) -prune -o \
    \( -type f -o -type d \) -print0 > "$list"

  if turbo_on; then
    # Checking is the only part that can be spread out. The renames below
    # stay one at a time, deepest first, because a folder and the things
    # inside it cannot be renamed at the same moment.
    jobs="$(turbo_width image)"
    results="$(mktemp)"
    run_with_spinner "Step ${CURRENT_STEP}: checking names, ${jobs} at a time" \
      turbo_map sanitize_path_needs_rename "$jobs" "$list" "$results" || true
    idx=0
    exec 3< "$results"
    while IFS= read -r -d '' path; do
      flag=""
      IFS=$'\t' read -r _ flag <&3 || flag=""
      if [[ "$flag" == "1" ]]; then
        unsorted+=("$path")
      elif [[ -z "$flag" ]]; then
        # No answer for this one (a worker died): check it here.
        if [[ "$(sanitize_path_needs_rename "$path")" == "1" ]]; then
          unsorted+=("$path")
        fi
      fi
      idx=$((idx + 1))
    done < "$list"
    exec 3<&-
    rm -f "$results"
  else
    while IFS= read -r -d '' path; do
      if [[ "$(sanitize_path_needs_rename "$path")" == "1" ]]; then
        unsorted+=("$path")
      fi
    done < "$list"
  fi
  rm -f "$list"

  # Explicitly sort paths by depth descending (deepest first) to safely
  # rename nested directories. Read back line by line: splitting the output
  # into words would expand any name holding a * or ?, and those are exactly
  # the names this step exists to rename.
  if [[ ${#unsorted[@]} -gt 0 ]]; then
    while IFS= read -r path; do
      paths+=("$path")
    done < <(printf '%s\n' "${unsorted[@]}" | awk -F/ '{print (NF-1)"\t"$0}' | sort -k1,1nr -t$'\t' | cut -f2-)
  fi

  total=${#paths[@]}
  if [[ "$total" -eq 0 ]]; then
    log_warn "No file or folder names need sanitizing."
    return 0
  fi

  log_info "Found $total file/folder name(s) that need sanitizing."
  for ((i=0; i<total; i++)); do
    path="${paths[$i]}"
    parent="${path%/*}"
    base="${path##*/}"
    sanitized="$(sanitize_fs_entry_name "$base")"
    target="${parent}/${sanitized}"

    if [[ -z "$sanitized" ]]; then
      failed=$((failed + 1))
      log_err "Rename skipped (name would become empty): $path"
      progress=$((progress + 1))
      progress_draw "Step ${CURRENT_STEP} Sanitize" "$progress" "$total"
      continue
    fi

    if [[ -e "$target" ]]; then
      failed=$((failed + 1))
      log_err "Rename skipped (target exists): $path -> $target"
      progress=$((progress + 1))
      progress_draw "Step ${CURRENT_STEP} Sanitize" "$progress" "$total"
      continue
    fi

    if mv "$path" "$target"; then
      renamed=$((renamed + 1))
    else
      failed=$((failed + 1))
      log_err "Rename failed: $path"
    fi

    progress=$((progress + 1))
    progress_draw "Step ${CURRENT_STEP} Sanitize" "$progress" "$total"
  done

  log_info "Step ${CURRENT_STEP} sanitization summary:"
  summary_item "Renamed" "$renamed"
  summary_item "Failed" "$failed"
}

append_unique_line() {
  local value="$1"
  local file="$2"
  [[ -z "$value" ]] && return 0
  if [[ -f "$file" ]] && grep -F -x -q -- "$value" "$file"; then
    return 0
  fi
  printf "%s\n" "$value" >> "$file"
}

is_image_media_ext() {
  local ext
  ext="$(printf "%s" "${1##*.}" | tr '[:upper:]' '[:lower:]')"
  case "$ext" in
    jpg|jpeg|png|gif|webp|bmp|tif|tiff|heic|heif|avif)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

is_video_media_ext() {
  local ext
  ext="$(printf "%s" "${1##*.}" | tr '[:upper:]' '[:lower:]')"
  case "$ext" in
    mp4|m4v|mov|wmv|flv|avi|webm|mkv|mpg|mpeg|3gp|m2ts|vob|ogv|gifv)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

normalize_path_for_workdir() {
  local p="$1"
  if [[ -z "$p" ]]; then
    return 1
  fi
  if [[ "$p" == "$PWD/"* ]]; then
    printf "./%s" "${p#$PWD/}"
    return 0
  fi
  if [[ "$p" == ./* ]]; then
    printf "%s" "$p"
    return 0
  fi
  if [[ "$p" == /* ]]; then
    return 1
  fi
  printf "./%s" "$p"
  return 0
}

file_size_bytes() {
  local path="$1"
  local size
  size="$(stat -f %z "$path" 2>/dev/null || true)"
  if ! is_int "$size"; then
    size="$(stat -c %s "$path" 2>/dev/null || true)"
  fi
  if ! is_int "$size"; then size=0; fi
  printf "%s" "$size"
}

probe_image_quality_metrics() {
  local path="$1"
  local out width height px size
  out="$(sips -g pixelWidth -g pixelHeight "$path" 2>/dev/null || true)"
  width="$(printf "%s\n" "$out" | awk '/pixelWidth:/ {print $2; exit}')"
  height="$(printf "%s\n" "$out" | awk '/pixelHeight:/ {print $2; exit}')"
  if ! is_int "$width"; then width=0; fi
  if ! is_int "$height"; then height=0; fi
  px=$(( width * height ))
  size="$(file_size_bytes "$path")"
  printf "%s|%s" "$px" "$size"
}

probe_video_quality_metrics() {
  local path="$1"
  local probe width height stream_bitrate format_bitrate bitrate duration duration_ms px size
  probe="$(ffprobe -v error -select_streams v:0 -show_entries stream=width,height,bit_rate -show_entries format=duration,bit_rate -of default=noprint_wrappers=1:nokey=0 "$path" 2>/dev/null || true)"
  width="$(printf "%s\n" "$probe" | awk -F= '/^width=/{print $2; exit}')"
  height="$(printf "%s\n" "$probe" | awk -F= '/^height=/{print $2; exit}')"
  stream_bitrate="$(printf "%s\n" "$probe" | awk -F= '/^bit_rate=/{print $2; exit}')"
  format_bitrate="$(printf "%s\n" "$probe" | awk -F= '/^bit_rate=/{v=$2} END{print v}')"
  duration="$(printf "%s\n" "$probe" | awk -F= '/^duration=/{print $2; exit}')"
  if ! is_int "$width"; then width=0; fi
  if ! is_int "$height"; then height=0; fi
  if is_int "$stream_bitrate" && [[ "$stream_bitrate" -gt 0 ]]; then
    bitrate="$stream_bitrate"
  elif is_int "$format_bitrate" && [[ "$format_bitrate" -gt 0 ]]; then
    bitrate="$format_bitrate"
  else
    bitrate=0
  fi
  duration_ms="$(awk -v d="$duration" 'BEGIN { if (d+0 > 0) printf "%.0f", d*1000; else print 0 }')"
  if ! is_int "$duration_ms"; then duration_ms=0; fi
  px=$(( width * height ))
  size="$(file_size_bytes "$path")"
  printf "%s|%s|%s|%s" "$px" "$bitrate" "$duration_ms" "$size"
}

finalize_similarity_group() {
  local kind="$1"
  local keep_file="$2"
  local move_file="$3"
  local n best_idx i better

  n=${#group_paths[@]}
  if [[ "$n" -le 1 ]]; then
    group_paths=()
    group_px=()
    group_size=()
    group_bitrate=()
    group_duration=()
    return 0
  fi

  groups_found=$((groups_found + 1))
  groups_entries=$((groups_entries + n))
  best_idx=0

  for ((i=1; i<n; i++)); do
    better=0
    if [[ "$kind" == "image" ]]; then
      if [[ "${group_px[$i]}" -gt "${group_px[$best_idx]}" ]]; then
        better=1
      elif [[ "${group_px[$i]}" -eq "${group_px[$best_idx]}" && "${group_size[$i]}" -gt "${group_size[$best_idx]}" ]]; then
        better=1
      elif [[ "${group_px[$i]}" -eq "${group_px[$best_idx]}" && "${group_size[$i]}" -eq "${group_size[$best_idx]}" && "${group_paths[$i]}" < "${group_paths[$best_idx]}" ]]; then
        better=1
      fi
    else
      if [[ "${group_px[$i]}" -gt "${group_px[$best_idx]}" ]]; then
        better=1
      elif [[ "${group_px[$i]}" -eq "${group_px[$best_idx]}" && "${group_bitrate[$i]}" -gt "${group_bitrate[$best_idx]}" ]]; then
        better=1
      elif [[ "${group_px[$i]}" -eq "${group_px[$best_idx]}" && "${group_bitrate[$i]}" -eq "${group_bitrate[$best_idx]}" && "${group_duration[$i]}" -gt "${group_duration[$best_idx]}" ]]; then
        better=1
      elif [[ "${group_px[$i]}" -eq "${group_px[$best_idx]}" && "${group_bitrate[$i]}" -eq "${group_bitrate[$best_idx]}" && "${group_duration[$i]}" -eq "${group_duration[$best_idx]}" && "${group_size[$i]}" -gt "${group_size[$best_idx]}" ]]; then
        better=1
      elif [[ "${group_px[$i]}" -eq "${group_px[$best_idx]}" && "${group_bitrate[$i]}" -eq "${group_bitrate[$best_idx]}" && "${group_duration[$i]}" -eq "${group_duration[$best_idx]}" && "${group_size[$i]}" -eq "${group_size[$best_idx]}" && "${group_paths[$i]}" < "${group_paths[$best_idx]}" ]]; then
        better=1
      fi
    fi

    if [[ "$better" -eq 1 ]]; then
      best_idx="$i"
    fi
  done

  append_unique_line "${group_paths[$best_idx]}" "$keep_file"
  keep_candidates=$((keep_candidates + 1))
  for ((i=0; i<n; i++)); do
    if [[ "$i" -eq "$best_idx" ]]; then
      continue
    fi
    append_unique_line "${group_paths[$i]}" "$move_file"
    move_candidates=$((move_candidates + 1))
  done

  group_paths=()
  group_px=()
  group_size=()
  group_bitrate=()
  group_duration=()
}

collect_similar_media_moves_from_report() {
  local kind="$1"
  local report_file="$2"
  local keep_file="$3"
  local move_file="$4"
  local line raw_path path metrics px size bitrate duration_ms
  local groups_found=0 groups_entries=0 keep_candidates=0 move_candidates=0
  local metric_pos=0
  local -a group_paths group_px group_size group_bitrate group_duration
  group_paths=()
  group_px=()
  group_size=()
  group_bitrate=()
  group_duration=()

  if [[ ! -f "$report_file" ]]; then
    printf "0|0|0|0"
    return 0
  fi

  while IFS= read -r line || [[ -n "$line" ]]; do
    if [[ "$kind" == "image" && "$line" =~ ^Found[[:space:]][0-9]+[[:space:]]images[[:space:]]which[[:space:]]have[[:space:]]similar[[:space:]]friends ]]; then
      finalize_similarity_group "$kind" "$keep_file" "$move_file"
      continue
    fi
    if [[ "$kind" == "video" && "$line" =~ ^Found[[:space:]][0-9]+[[:space:]]videos[[:space:]]which[[:space:]]have[[:space:]]similar[[:space:]]friends ]]; then
      finalize_similarity_group "$kind" "$keep_file" "$move_file"
      continue
    fi
    if [[ "$line" =~ ^\"(.*)\"[[:space:]]-[[:space:]].*$ ]]; then
      raw_path="${BASH_REMATCH[1]}"
      if ! path="$(normalize_path_for_workdir "$raw_path")"; then
        continue
      fi
      if [[ ! -f "$path" ]]; then
        continue
      fi
      # Turbo measured every path in this report up front, in this same
      # order; anything that does not line up is simply measured here.
      metrics=""
      if [[ "$metric_pos" -lt "${#SIM_METRIC_PATHS[@]}" && "${SIM_METRIC_PATHS[$metric_pos]}" == "$path" ]]; then
        metrics="${SIM_METRIC_VALUES[$metric_pos]}"
      fi
      metric_pos=$((metric_pos + 1))
      if [[ "$kind" == "image" ]]; then
        if [[ -z "$metrics" ]]; then
          metrics="$(probe_image_quality_metrics "$path")"
        fi
        IFS='|' read -r px size <<< "$metrics"
        if ! is_int "$px"; then px=0; fi
        if ! is_int "$size"; then size=0; fi
        group_paths+=("$path")
        group_px+=("$px")
        group_size+=("$size")
        group_bitrate+=(0)
        group_duration+=(0)
      else
        if [[ -z "$metrics" ]]; then
          metrics="$(probe_video_quality_metrics "$path")"
        fi
        IFS='|' read -r px bitrate duration_ms size <<< "$metrics"
        if ! is_int "$px"; then px=0; fi
        if ! is_int "$bitrate"; then bitrate=0; fi
        if ! is_int "$duration_ms"; then duration_ms=0; fi
        if ! is_int "$size"; then size=0; fi
        group_paths+=("$path")
        group_px+=("$px")
        group_size+=("$size")
        group_bitrate+=("$bitrate")
        group_duration+=("$duration_ms")
      fi
    fi
  done < "$report_file"

  finalize_similarity_group "$kind" "$keep_file" "$move_file"
  printf "%s|%s|%s|%s" "$groups_found" "$groups_entries" "$keep_candidates" "$move_candidates"
}

abs_path_from_rel() {
  local p="$1"
  if [[ "$p" == "/"* ]]; then
    printf "%s" "$p"
    return 0
  fi
  if [[ "$p" == "." || "$p" == "./" ]]; then
    printf "%s" "$PWD"
    return 0
  fi
  printf "%s/%s" "$PWD" "${p#./}"
}

rel_path_from_abs() {
  local p="$1"
  if [[ "$p" == "$PWD" ]]; then
    printf "."
    return 0
  fi
  if [[ "$p" == "$PWD/"* ]]; then
    printf "./%s" "${p#$PWD/}"
    return 0
  fi
  printf "%s" "$p"
}

prune_nested_group_dirs() {
  local group_line="$1"
  local tmp raw
  local -a dirs kept
  dirs=()
  kept=()
  local dir k skip

  tmp="$(mktemp)"
  printf "%s" "$group_line" | tr '|' '\n' | sed '/^$/d' | sort -u > "$tmp"
  while IFS= read -r dir; do
    [[ -z "$dir" ]] && continue
    [[ "$dir" == "." || "$dir" == "./" ]] && continue
    dirs+=("$dir")
  done < "$tmp"
  rm -f "$tmp"

  for dir in "${dirs[@]+"${dirs[@]}"}"; do
    skip=0
    for k in "${kept[@]+"${kept[@]}"}"; do
      case "$dir" in
        "$k"|"${k}"/*)
          skip=1
          break
          ;;
      esac
    done
    if [[ "$skip" -eq 0 ]]; then
      kept+=("$dir")
    fi
  done

  if [[ "${#kept[@]}" -lt 2 ]]; then
    return 1
  fi

  raw="${kept[0]}"
  for ((k=1; k<${#kept[@]}; k++)); do
    raw="${raw}|${kept[$k]}"
  done
  printf "%s" "$raw"
}

group_lowest_common_parent() {
  local group_line="$1"
  local -a dirs
  local d abs lcp next
  dirs=()
  IFS='|' read -r -a dirs <<< "$group_line"
  if [[ "${#dirs[@]}" -eq 0 ]]; then
    return 1
  fi

  lcp="$(abs_path_from_rel "${dirs[0]}")"
  for d in "${dirs[@]+"${dirs[@]}"}"; do
    abs="$(abs_path_from_rel "$d")"
    while [[ "$abs" != "$lcp" && "$abs" != "$lcp/"* ]]; do
      next="$(dirname "$lcp")"
      if [[ "$next" == "$lcp" ]]; then
        break
      fi
      lcp="$next"
    done
  done
  rel_path_from_abs "$lcp"
}

group_combined_folder_name() {
  local group_line="$1"
  local -a dirs names
  local d b out i
  dirs=()
  names=()
  IFS='|' read -r -a dirs <<< "$group_line"
  if [[ "${#dirs[@]}" -lt 2 ]]; then
    return 1
  fi
  for d in "${dirs[@]+"${dirs[@]}"}"; do
    b="$(basename "$d")"
    [[ -z "$b" || "$b" == "." ]] && continue
    names+=("$b")
  done
  if [[ "${#names[@]}" -lt 2 ]]; then
    return 1
  fi
  out="${names[0]}"
  for ((i=1; i<${#names[@]}; i++)); do
    out="${out}+${names[$i]}"
  done
  printf "%s" "$out"
}

emit_folder_group_from_tmp() {
  local tmp="$1"
  local output="$2"
  local raw pruned
  if [[ ! -s "$tmp" ]]; then
    return 0
  fi
  raw="$(sort -u "$tmp" | paste -sd'|' -)"
  : > "$tmp"
  [[ -z "$raw" ]] && return 0
  if pruned="$(prune_nested_group_dirs "$raw")"; then
    append_unique_line "$pruned" "$output"
  fi
}

collect_folder_groups_from_report() {
  local kind="$1"
  local report_file="$2"
  local output_file="$3"
  local line raw_path path dir
  local group_tmp

  [[ -f "$report_file" ]] || return 0
  group_tmp="$(mktemp)"
  : > "$group_tmp"
  while IFS= read -r line || [[ -n "$line" ]]; do
    if [[ "$kind" == "image" && "$line" =~ ^Found[[:space:]][0-9]+[[:space:]]images[[:space:]]which[[:space:]]have[[:space:]]similar[[:space:]]friends ]]; then
      emit_folder_group_from_tmp "$group_tmp" "$output_file"
      continue
    fi
    if [[ "$kind" == "video" && "$line" =~ ^Found[[:space:]][0-9]+[[:space:]]videos[[:space:]]which[[:space:]]have[[:space:]]similar[[:space:]]friends ]]; then
      emit_folder_group_from_tmp "$group_tmp" "$output_file"
      continue
    fi
    if [[ "$line" =~ ^\"(.*)\"[[:space:]]-[[:space:]].*$ ]]; then
      raw_path="${BASH_REMATCH[1]}"
      if ! path="$(normalize_path_for_workdir "$raw_path")"; then
        continue
      fi
      [[ -f "$path" ]] || continue
      dir="$(dirname "$path")"
      [[ "$dir" == "." || "$dir" == "./" ]] && continue
      printf "%s\n" "$dir" >> "$group_tmp"
    fi
  done < "$report_file"
  emit_folder_group_from_tmp "$group_tmp" "$output_file"
  rm -f "$group_tmp"
}

group_conflicts_with_registry() {
  local group_line="$1"
  local moved_registry="$2"
  local -a dirs
  local d abs moved_abs
  dirs=()
  IFS='|' read -r -a dirs <<< "$group_line"
  if [[ "${#dirs[@]}" -lt 2 ]]; then
    return 0
  fi
  for d in "${dirs[@]+"${dirs[@]}"}"; do
    [[ -d "$d" ]] || return 0
    abs="$(abs_path_from_rel "$d")"
    while IFS= read -r moved_abs; do
      [[ -z "$moved_abs" ]] && continue
      if [[ "$abs" == "$moved_abs" || "$abs" == "$moved_abs/"* || "$moved_abs" == "$abs/"* ]]; then
        return 0
      fi
    done < "$moved_registry"
  done
  return 1
}

step6_combine_related_folders() {
  local image_report="$1"
  local video_report="$2"
  local groups_tmp plans_tmp plans_sorted_tmp moved_registry
  local group_line pruned parent combo_name
  local current_parent="" seq=0 combo_dir
  local -a dirs
  local d src_abs target
  dirs=()
  local groups_planned=0 groups_created=0 groups_skipped=0 folders_moved=0 folders_failed=0

  return 0

  groups_tmp="$(mktemp)"
  plans_tmp="$(mktemp)"
  plans_sorted_tmp="$(mktemp)"
  moved_registry="$(mktemp)"
  : > "$groups_tmp"
  : > "$plans_tmp"
  : > "$plans_sorted_tmp"
  : > "$moved_registry"

  collect_folder_groups_from_report "image" "$image_report" "$groups_tmp"
  collect_folder_groups_from_report "video" "$video_report" "$groups_tmp"
  if [[ ! -s "$groups_tmp" ]]; then
    rm -f "$groups_tmp" "$plans_tmp" "$plans_sorted_tmp" "$moved_registry"
    log_info "Folder combine substep: no cross-folder similar groups found."
    return 0
  fi

  sort -u "$groups_tmp" > "$groups_tmp.sorted"
  while IFS= read -r group_line; do
    [[ -z "$group_line" ]] && continue
    if ! pruned="$(prune_nested_group_dirs "$group_line" 2>/dev/null)"; then
      continue
    fi
    if ! parent="$(group_lowest_common_parent "$pruned" 2>/dev/null)"; then
      continue
    fi
    if ! combo_name="$(group_combined_folder_name "$pruned" 2>/dev/null)"; then
      continue
    fi
    printf "%s\t%s\t%s\n" "$parent" "$combo_name" "$pruned" >> "$plans_tmp"
  done < "$groups_tmp.sorted"
  rm -f "$groups_tmp.sorted"

  if [[ ! -s "$plans_tmp" ]]; then
    rm -f "$groups_tmp" "$plans_tmp" "$plans_sorted_tmp" "$moved_registry"
    log_info "Folder combine substep: no eligible folder groups after pruning."
    return 0
  fi

  sort -t $'\t' -k1,1 -k2,2 "$plans_tmp" > "$plans_sorted_tmp"
  while IFS=$'\t' read -r parent combo_name group_line; do
    [[ -z "$group_line" ]] && continue
    groups_planned=$((groups_planned + 1))
    if group_conflicts_with_registry "$group_line" "$moved_registry"; then
      groups_skipped=$((groups_skipped + 1))
      continue
    fi

    if [[ "$parent" != "$current_parent" ]]; then
      current_parent="$parent"
      seq=1
    fi
    while :; do
      combo_dir="$(printf "%s/%03d. %s" "$parent" "$seq" "$combo_name")"
      if [[ ! -e "$combo_dir" ]]; then
        break
      fi
      seq=$((seq + 1))
    done
    mkdir -p "$combo_dir"

    IFS='|' read -r -a dirs <<< "$group_line"
    for d in "${dirs[@]+"${dirs[@]}"}"; do
      [[ -d "$d" ]] || { folders_failed=$((folders_failed + 1)); continue; }
      src_abs="$(abs_path_from_rel "$d")"
      target="${combo_dir}/$(basename "$d")"
      target="$(unique_target_path "$target")"
      if mv "$d" "$target"; then
        folders_moved=$((folders_moved + 1))
        append_unique_line "$src_abs" "$moved_registry"
      else
        folders_failed=$((folders_failed + 1))
        log_err "Folder combine quarantine failed: $d"
      fi
    done

    groups_created=$((groups_created + 1))
    seq=$((seq + 1))
  done < "$plans_sorted_tmp"

  rm -f "$groups_tmp" "$plans_tmp" "$plans_sorted_tmp" "$moved_registry"
  log_info "Folder combine substep summary:"
  printf "  - Groups planned: %d\n" "$groups_planned"
  printf "  - Groups created: %d\n" "$groups_created"
  printf "  - Groups skipped: %d\n" "$groups_skipped"
  printf "  - Folders quarantined: %d\n" "$folders_moved"
  printf "  - Failed quarantines:  %d\n" "$folders_failed"
}

# The two czkawka similarity scans. Split out so turbo can run them at once.
similar_media_scan() {
  local kind="$1" cmd="$2" exclude="$3" report="$4"
  if [[ "$kind" == "image" ]]; then
    "$cmd" image \
      -d "$PWD" -e "$exclude" -x IMAGE \
      -c "$CZKAWKA_IMAGE_HASH_SIZE" -g "$CZKAWKA_IMAGE_HASH_ALG" \
      -z "$CZKAWKA_IMAGE_FILTER" -s "$CZKAWKA_IMAGE_MAX_DIFF" \
      -f "$report" -W -N
  else
    "$cmd" video \
      -d "$PWD" -e "$exclude" -x VIDEO \
      -t "$CZKAWKA_VIDEO_TOLERANCE" -A "$CZKAWKA_VIDEO_SCAN_DURATION" \
      -f "$report" -W -N
  fi
}

similar_media_scan_both() {
  local cmd="$1" exclude="$2" image_report="$3" video_report="$4"
  local image_pid video_pid rc=0
  similar_media_scan image "$cmd" "$exclude" "$image_report" &
  image_pid=$!
  similar_media_scan video "$cmd" "$exclude" "$video_report" &
  video_pid=$!
  wait "$image_pid" || rc=1
  wait "$video_pid" || rc=1
  return "$rc"
}

# Turbo's measuring cache for collect_similar_media_moves_from_report.
# Deciding which look-alike to keep means measuring every file in every
# group, one sips or ffprobe (and a few helpers) at a time; measured in
# parallel instead, 180 pictures went from 1.7s to well under a tenth of one.
SIM_METRIC_PATHS=()
SIM_METRIC_VALUES=()

# The paths collect_similar_media_moves_from_report will measure, in the
# order it will measure them, NUL-separated. It must skip exactly what that
# function skips, or the cache would not line up (and would then be ignored).
similar_report_paths() {
  local report="$1" line raw_path path
  while IFS= read -r line || [[ -n "$line" ]]; do
    if [[ "$line" =~ ^\"(.*)\"[[:space:]]-[[:space:]].*$ ]]; then
      raw_path="${BASH_REMATCH[1]}"
      if ! path="$(normalize_path_for_workdir "$raw_path")"; then
        continue
      fi
      if [[ ! -f "$path" ]]; then
        continue
      fi
      printf '%s\0' "$path"
    fi
  done < "$report"
}

similar_media_prefetch_metrics() {
  local kind="$1" report="$2"
  local list out fn jobs idx val path

  SIM_METRIC_PATHS=()
  SIM_METRIC_VALUES=()
  if ! turbo_on || [[ ! -s "$report" ]]; then
    return 0
  fi

  list="$(mktemp)"
  out="$(mktemp)"
  similar_report_paths "$report" > "$list"
  if [[ -s "$list" ]]; then
    fn="probe_image_quality_metrics"
    if [[ "$kind" == "video" ]]; then
      fn="probe_video_quality_metrics"
    fi
    jobs="$(turbo_width image)"
    run_with_spinner "Step ${CURRENT_STEP}: measuring similar ${kind}s, ${jobs} at a time" \
      turbo_map "$fn" "$jobs" "$list" "$out" || true
    while IFS= read -r -d '' path; do
      SIM_METRIC_PATHS+=("$path")
    done < "$list"
    while IFS=$'\t' read -r idx val; do
      SIM_METRIC_VALUES+=("$val")
    done < "$out"
    # A worker that died leaves the results short. Measure in line instead.
    if [[ "${#SIM_METRIC_VALUES[@]}" -ne "${#SIM_METRIC_PATHS[@]}" ]]; then
      SIM_METRIC_PATHS=()
      SIM_METRIC_VALUES=()
    fi
  fi
  rm -f "$list" "$out"
}

step6_move_similar_media() {
  local czkawka_cmd
  local bucket_root="./${SIMILAR_ITEMS_BUCKET_NAME}"
  local bucket_root_abs="${PWD}/${SIMILAR_ITEMS_BUCKET_NAME}"
  local image_report video_report keep_list move_list filtered_move_list
  local image_stats video_stats
  local image_groups=0 image_entries=0 image_keep=0 image_move=0
  local video_groups=0 video_entries=0 video_keep=0 video_move=0
  local total_move_candidates=0 total_planned_moves=0
  local rel
  local moved=0 failed=0 missing=0 skipped_keep_conflicts=0
  local progress=0
  local subdir
  local phase_total=4 phase=0

  if ! czkawka_cmd="$(find_czkawka_command)"; then
    log_err "czkawka is not installed. Install it (brew install czkawka) and retry."
    exit 1
  fi
  log_info "Scanning for similar images and videos. Best-quality matches stay put."

  image_report="$(mktemp)"
  video_report="$(mktemp)"
  keep_list="$(mktemp)"
  move_list="$(mktemp)"
  filtered_move_list="$(mktemp)"

  if turbo_on; then
    # Both scans at once. Each already threads, but the video scan spends
    # much of its time waiting on its frame decoder, and the image scan
    # fills that gap: 6.8s one after the other, 5.6s together.
    if ! run_with_spinner "Step ${CURRENT_STEP}: scanning similar images and videos at once" \
        similar_media_scan_both "$czkawka_cmd" "$bucket_root_abs" "$image_report" "$video_report"; then
      rm -f "$image_report" "$video_report" "$keep_list" "$move_list" "$filtered_move_list"
      log_err "Czkawka similarity scan failed."
      exit 1
    fi
    phase=$((phase + 2))
    phase_note "$phase" "$phase_total" "Image and video similarity scans complete."
  else
    if ! run_with_spinner "Step ${CURRENT_STEP}: scanning similar images with czkawka" \
        similar_media_scan image "$czkawka_cmd" "$bucket_root_abs" "$image_report"; then
      rm -f "$image_report" "$video_report" "$keep_list" "$move_list" "$filtered_move_list"
      log_err "Czkawka image scan failed."
      exit 1
    fi
    phase=$((phase + 1))
    phase_note "$phase" "$phase_total" "Image similarity scan complete."

    if ! run_with_spinner "Step ${CURRENT_STEP}: scanning similar videos with czkawka" \
        similar_media_scan video "$czkawka_cmd" "$bucket_root_abs" "$video_report"; then
      rm -f "$image_report" "$video_report" "$keep_list" "$move_list" "$filtered_move_list"
      log_err "Czkawka video scan failed."
      exit 1
    fi
    phase=$((phase + 1))
    phase_note "$phase" "$phase_total" "Video similarity scan complete."
  fi

  similar_media_prefetch_metrics image "$image_report"
  image_stats="$(collect_similar_media_moves_from_report "image" "$image_report" "$keep_list" "$move_list")"
  IFS='|' read -r image_groups image_entries image_keep image_move <<< "$image_stats"
  if ! is_int "$image_groups"; then image_groups=0; fi
  if ! is_int "$image_entries"; then image_entries=0; fi
  if ! is_int "$image_keep"; then image_keep=0; fi
  if ! is_int "$image_move"; then image_move=0; fi

  similar_media_prefetch_metrics video "$video_report"
  video_stats="$(collect_similar_media_moves_from_report "video" "$video_report" "$keep_list" "$move_list")"
  IFS='|' read -r video_groups video_entries video_keep video_move <<< "$video_stats"
  if ! is_int "$video_groups"; then video_groups=0; fi
  if ! is_int "$video_entries"; then video_entries=0; fi
  if ! is_int "$video_keep"; then video_keep=0; fi
  if ! is_int "$video_move"; then video_move=0; fi

  total_move_candidates=$(wc -l < "$move_list" | tr -d ' ')
  if ! is_int "$total_move_candidates"; then total_move_candidates=0; fi

  if [[ -s "$keep_list" ]]; then
    grep -F -x -v -f "$keep_list" "$move_list" > "$filtered_move_list" || true
  else
    cp "$move_list" "$filtered_move_list"
  fi
  total_planned_moves=$(wc -l < "$filtered_move_list" | tr -d ' ')
  if ! is_int "$total_planned_moves"; then total_planned_moves=0; fi
  skipped_keep_conflicts=$(( total_move_candidates - total_planned_moves ))
  if [[ "$skipped_keep_conflicts" -lt 0 ]]; then skipped_keep_conflicts=0; fi

  phase=$((phase + 1))
  phase_note "$phase" "$phase_total" "Ranked similar groups and planned quarantines."

  if [[ "$total_planned_moves" -eq 0 ]]; then
    rm -f "$image_report" "$video_report" "$keep_list" "$move_list" "$filtered_move_list"
    log_info "No similar media files selected for quarantine."
    phase=$((phase + 1))
    phase_note "$phase" "$phase_total" "No similar-media quarantines were needed."
    return 0
  fi

  mkdir -p "$bucket_root/similar_images" "$bucket_root/similar_videos"
  log_info "Quarantining similar media into: $bucket_root"

  progress=0
  while IFS= read -r rel; do
    [[ -z "$rel" ]] && continue
    if [[ ! -e "$rel" ]]; then
      missing=$((missing + 1))
      progress=$((progress + 1))
      progress_draw "Step ${CURRENT_STEP} Similar" "$progress" "$total_planned_moves"
      continue
    fi

    if is_video_media_ext "$rel"; then
      subdir="similar_videos"
    elif is_image_media_ext "$rel"; then
      subdir="similar_images"
    else
      missing=$((missing + 1))
      progress=$((progress + 1))
      progress_draw "Step ${CURRENT_STEP} Similar" "$progress" "$total_planned_moves"
      continue
    fi

    if move_item_into_bucket "$rel" "$bucket_root" "$subdir"; then
      moved=$((moved + 1))
    else
      failed=$((failed + 1))
      log_err "Failed to quarantine similar media: $rel"
    fi

    progress=$((progress + 1))
    progress_draw "Step ${CURRENT_STEP} Similar" "$progress" "$total_planned_moves"
  done < "$filtered_move_list"

  rm -f "$image_report" "$video_report" "$keep_list" "$move_list" "$filtered_move_list"
  log_info "Step ${CURRENT_STEP} similar-media summary:"
  summary_item "Image groups found" "$image_groups"
  summary_item "Video groups found" "$video_groups"
  summary_item "Keepers selected" "$(( image_keep + video_keep ))"
  summary_item "Quarantine candidates" "$total_move_candidates"
  summary_item "Skipped keep conflicts" "$skipped_keep_conflicts"
  summary_item "Files quarantined" "$moved"
  summary_item "Missing or skipped" "$missing"
  summary_item "Failed" "$failed"
  summary_item "Bucket" "$bucket_root"
}

choose_step8_trim_seconds() {
  local seconds
  ui_section "STEP ${CURRENT_STEP} OPTIONS  -  TRIM VIDEO STARTS"
  read -r -p "$(ui_prompt 'Trim how many seconds from start of each video? [10]')" seconds
  seconds="${seconds:-10}"
  while ! is_number "$seconds"; do
    log_warn "Please enter a valid number of seconds (example: 10 or 3.5)."
    read -r -p "$(ui_prompt 'Trim how many seconds from start of each video? [10]')" seconds
    seconds="${seconds:-10}"
  done
  if awk -v s="$seconds" 'BEGIN { exit !(s > 0) }'; then
    STEP8_TRIM_SECONDS="$seconds"
  else
    STEP8_TRIM_SECONDS="10"
    log_warn "Value must be greater than 0. Using default 10 seconds."
  fi
  log_info "Step ${CURRENT_STEP} trim-start amount set to ${STEP8_TRIM_SECONDS}s."
}

choose_step9_trim_end_seconds() {
  local seconds
  ui_section "STEP ${CURRENT_STEP} OPTIONS  -  TRIM VIDEO ENDS"
  read -r -p "$(ui_prompt 'Trim how many seconds from end of each video? [10]')" seconds
  seconds="${seconds:-10}"
  while ! is_number "$seconds"; do
    log_warn "Please enter a valid number of seconds (example: 10 or 3.5)."
    read -r -p "$(ui_prompt 'Trim how many seconds from end of each video? [10]')" seconds
    seconds="${seconds:-10}"
  done
  if awk -v s="$seconds" 'BEGIN { exit !(s > 0) }'; then
    STEP9_TRIM_END_SECONDS="$seconds"
  else
    STEP9_TRIM_END_SECONDS="10"
    log_warn "Value must be greater than 0. Using default 10 seconds."
  fi
  log_info "Step ${CURRENT_STEP} trim-end amount set to ${STEP9_TRIM_END_SECONDS}s."
}

step8_trim_video_lead() {
  local files=()
  local file duration ext base tmp
  local i total progress=0
  local trimmed=0 approximate=0 skipped_short=0 failed=0

  while IFS= read -r -d '' file; do
    files+=("$file")
  done < <(
    find . -type f \( -iname "*.mp4" -o -iname "*.mov" -o -iname "*.m4v" -o -iname "*.mkv" -o -iname "*.webm" \
                      -o -iname "*.avi" -o -iname "*.wmv" -o -iname "*.flv" -o -iname "*.mpg" -o -iname "*.mpeg" \
                      -o -iname "*.3gp" -o -iname "*.m2ts" -o -iname "*.vob" -o -iname "*.ogv" -o -iname "*.gifv" \) -print0
  )

  total=${#files[@]}
  if [[ "$total" -eq 0 ]]; then
    log_warn "No video files found to trim."
    return 0
  fi

  log_info "Trimming first ${STEP8_TRIM_SECONDS}s from $total video file(s)."
  for ((i=0; i<total; i++)); do
    file="${files[$i]}"
    duration="$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$file" 2>/dev/null | head -n 1)"
    if [[ -n "$duration" ]] && awk -v d="$duration" -v s="$STEP8_TRIM_SECONDS" 'BEGIN { exit !(d <= s) }'; then
      skipped_short=$((skipped_short + 1))
      progress=$((progress + 1))
      progress_draw "Step ${CURRENT_STEP} Trim Start" "$progress" "$total"
      continue
    fi

    ext="$(printf "%s" "${file##*.}" | tr '[:upper:]' '[:lower:]')"
    base="${file%.*}"
    tmp="${base}.trimstart-tmp.$$.$ext"
    rm -f "$tmp"

    # Exact trim-start cuts require decoding. A stream-copy seek snaps to the
    # previous keyframe, which keeps some lead-in and trims less than requested.
    if ffmpeg -nostdin -hide_banner -loglevel error -y -i "$file" -ss "$STEP8_TRIM_SECONDS" -map 0 -map_metadata 0 -c:v libx264 -crf 20 -preset medium -c:a aac -c:s copy -c:d copy -c:t copy "$tmp" && [[ -s "$tmp" ]]; then
      mv -f "$tmp" "$file"
      trimmed=$((trimmed + 1))
      progress=$((progress + 1))
      progress_draw "Step ${CURRENT_STEP} Trim Start" "$progress" "$total"
      continue
    fi

    rm -f "$tmp" 2>/dev/null || true
    if ffmpeg -nostdin -hide_banner -loglevel error -y -ss "$STEP8_TRIM_SECONDS" -i "$file" -map 0 -c copy -avoid_negative_ts make_zero "$tmp" && [[ -s "$tmp" ]]; then
      mv -f "$tmp" "$file"
      trimmed=$((trimmed + 1))
      approximate=$((approximate + 1))
      log_warn "Trim used keyframe-aligned fallback and may start earlier than requested: $file"
    else
      rm -f "$tmp" 2>/dev/null || true
      failed=$((failed + 1))
      log_err "Trim failed: $file"
    fi

    progress=$((progress + 1))
      progress_draw "Step ${CURRENT_STEP} Trim Start" "$progress" "$total"
  done

  log_info "Step ${CURRENT_STEP} trim-start summary:"
  summary_item "Trim seconds" "${STEP8_TRIM_SECONDS}s"
  summary_item "Files trimmed" "$trimmed"
  summary_item "Approximate trims" "$approximate"
  summary_item "Skipped (too short)" "$skipped_short"
  summary_item "Failed" "$failed"
}

step9_trim_video_tail() {
  local files=()
  local file duration keep_duration ext base tmp
  local i total progress=0
  local trimmed=0 approximate=0 skipped_short=0 failed=0

  while IFS= read -r -d '' file; do
    files+=("$file")
  done < <(
    find . -type f \( -iname "*.mp4" -o -iname "*.mov" -o -iname "*.m4v" -o -iname "*.mkv" -o -iname "*.webm" \
                      -o -iname "*.avi" -o -iname "*.wmv" -o -iname "*.flv" -o -iname "*.mpg" -o -iname "*.mpeg" \
                      -o -iname "*.3gp" -o -iname "*.m2ts" -o -iname "*.vob" -o -iname "*.ogv" -o -iname "*.gifv" \) -print0
  )

  total=${#files[@]}
  if [[ "$total" -eq 0 ]]; then
    log_warn "No video files found to trim."
    return 0
  fi

  log_info "Trimming last ${STEP9_TRIM_END_SECONDS}s from $total video file(s)."
  for ((i=0; i<total; i++)); do
    file="${files[$i]}"
    duration="$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$file" 2>/dev/null | head -n 1)"
    if [[ -n "$duration" ]] && awk -v d="$duration" -v s="$STEP9_TRIM_END_SECONDS" 'BEGIN { exit !(d <= s) }'; then
      skipped_short=$((skipped_short + 1))
      progress=$((progress + 1))
      progress_draw "Step ${CURRENT_STEP} Trim End" "$progress" "$total"
      continue
    fi
    keep_duration="$(awk -v d="$duration" -v s="$STEP9_TRIM_END_SECONDS" 'BEGIN { printf "%.6f", (d - s) }')"

    ext="$(printf "%s" "${file##*.}" | tr '[:upper:]' '[:lower:]')"
    base="${file%.*}"
    tmp="${base}.trimend-tmp.$$.$ext"
    rm -f "$tmp"

    if ffmpeg -nostdin -hide_banner -loglevel error -y -i "$file" -t "$keep_duration" -map 0 -map_metadata 0 -c:v libx264 -crf 20 -preset medium -c:a aac -c:s copy -c:d copy -c:t copy "$tmp" && [[ -s "$tmp" ]]; then
      mv -f "$tmp" "$file"
      trimmed=$((trimmed + 1))
      progress=$((progress + 1))
      progress_draw "Step ${CURRENT_STEP} Trim End" "$progress" "$total"
      continue
    fi

    rm -f "$tmp" 2>/dev/null || true
    if ffmpeg -nostdin -hide_banner -loglevel error -y -i "$file" -t "$keep_duration" -map 0 -c copy -avoid_negative_ts make_zero "$tmp" && [[ -s "$tmp" ]]; then
      mv -f "$tmp" "$file"
      trimmed=$((trimmed + 1))
      approximate=$((approximate + 1))
      log_warn "Trim used keyframe-aligned fallback and may end later than requested: $file"
    else
      rm -f "$tmp" 2>/dev/null || true
      failed=$((failed + 1))
      log_err "Trim failed: $file"
    fi

    progress=$((progress + 1))
    progress_draw "Step ${CURRENT_STEP} Trim End" "$progress" "$total"
  done

  log_info "Step ${CURRENT_STEP} trim-end summary:"
  summary_item "Trim seconds" "${STEP9_TRIM_END_SECONDS}s"
  summary_item "Files trimmed" "$trimmed"
  summary_item "Approximate trims" "$approximate"
  summary_item "Skipped (too short)" "$skipped_short"
  summary_item "Failed" "$failed"
}

# Byte size of a file (0 if it cannot be read).
file_size() {
  stat -f%z "$1" 2>/dev/null || printf "0"
}

# Human-readable byte count for summaries.
human_size() {
  local b="${1:-0}"
  if ! is_int "$b"; then
    printf "n/a"
    return
  fi
  awk -v b="$b" 'BEGIN {
    split("B KB MB GB TB", u, " ");
    i = 1;
    while (b >= 1024 && i < 5) { b /= 1024; i++ }
    if (i == 1) printf "%d %s", b, u[i]; else printf "%.1f %s", b, u[i]
  }'
}

# Offer to install cwebp (Homebrew formula: webp) for the WebP recompress path.
ensure_cwebp_ready() {
  local ans
  if command -v cwebp >/dev/null 2>&1; then
    return 0
  fi
  ui_section "CWEBP REQUIRED"
  printf "   WebP recompression needs the 'cwebp' tool (Homebrew formula: webp).\n"
  read -r -p "$(ui_prompt 'Install cwebp via Homebrew now? [Y/n]')" ans
  ans="${ans:-Y}"
  if [[ ! "$ans" =~ ^[Yy]$ ]]; then
    log_err "Cannot run WebP recompression without cwebp."
    return 1
  fi
  load_homebrew_env || true
  if ! command -v brew >/dev/null 2>&1; then
    log_err "Homebrew not available; cannot install cwebp."
    return 1
  fi
  brew install webp || return 1
  load_homebrew_env || true
  command -v cwebp >/dev/null 2>&1
}

# Offer to install the AVIF encode chain: avifenc (Homebrew formula: libavif)
# and magick (formula: imagemagick).
ensure_avif_tools_ready() {
  local ans label formula
  local missing_labels=()
  local missing_formulas=()

  if ! command -v avifenc >/dev/null 2>&1; then
    missing_labels+=("avifenc (Homebrew formula: libavif)")
    missing_formulas+=("libavif")
  fi
  if ! find_magick_command >/dev/null 2>&1; then
    missing_labels+=("magick (Homebrew formula: imagemagick)")
    missing_formulas+=("imagemagick")
  fi

  if [[ "${#missing_labels[@]}" -eq 0 ]]; then
    return 0
  fi

  ui_section "AVIF ENCODER REQUIRED"
  printf "   AVIF recompression needs a Lanczos resizer and the libaom encoder.\n"
  for label in "${missing_labels[@]+"${missing_labels[@]}"}"; do
    printf "   %s%s%s %s\n" "$C_YELLOW" "$G_BULL" "$C_RESET" "$label"
  done
  read -r -p "$(ui_prompt 'Install missing AVIF tools via Homebrew now? [Y/n]')" ans
  ans="${ans:-Y}"
  if [[ ! "$ans" =~ ^[Yy]$ ]]; then
    log_err "Cannot run AVIF recompression without avifenc and magick."
    return 1
  fi

  load_homebrew_env || true
  if ! command -v brew >/dev/null 2>&1; then
    log_err "Homebrew not available; cannot install AVIF tools."
    return 1
  fi

  for formula in "${missing_formulas[@]+"${missing_formulas[@]}"}"; do
    if brew list --formula "$formula" >/dev/null 2>&1; then
      log_info "Formula already installed: $formula"
      continue
    fi
    log_info "Installing $formula via Homebrew..."
    brew install "$formula" || return 1
  done

  load_homebrew_env || true
  if ! command -v avifenc >/dev/null 2>&1 || ! find_magick_command >/dev/null 2>&1; then
    log_err "AVIF tools are still missing after install."
    return 1
  fi
  return 0
}

avif_resize_geometry() {
  if [[ "${MAX_MEDIA_PIXELS:-0}" -gt 0 ]]; then
    printf "%s@>" "$MAX_MEDIA_PIXELS"
  else
    printf "x%s>" "$MAX_MEDIA_HEIGHT"
  fi
}

# Two-stage AVIF encode. ImageMagick does a Lanczos3 shrink-only resize, then
# avifenc/libaom does the compression; the PNG hand-off exists because avifenc
# has no scaler of its own.
encode_image_to_avif() {
  local src="$1"
  local dst="$2"
  local magick_cmd stage rc=0 resize_geometry
  local sharp_flag=()
  # At the slow pace each encode owns the machine, which is what "all" means.
  # Under the ultra pool it has to be told its share, or every one of N jobs
  # spawns a core's worth of threads and they spend the run fighting.
  local avif_jobs="all"
  if [[ "${STEP15_RECOMPRESS_PACE:-slow}" == "ultra" ]]; then
    avif_jobs="${STEP15_JOB_THREADS:-1}"
  fi

  magick_cmd="$(find_magick_command 2>/dev/null)" || return 1
  command -v avifenc >/dev/null 2>&1 || return 1
  [[ "$STEP12_AVIF_SHARPYUV" -eq 1 ]] && sharp_flag=(--sharpyuv)
  resize_geometry="$(avif_resize_geometry)"

  stage="$(mktemp "${TMPDIR:-/tmp}/local_gallery_avif.XXXXXX")"
  rm -f "$stage"
  stage="${stage}.png"

  if ! step15_run "$magick_cmd" "$src" -colorspace sRGB -filter Lanczos \
       -resize "$resize_geometry" -depth 8 -strip "$stage" >/dev/null 2>&1 \
     || [[ ! -s "$stage" ]]; then
    rm -f "$stage"
    return 1
  fi

  if ! avifenc -q "$STEP12_AVIF_QUALITY" -s "$STEP12_AVIF_SPEED" -y 420 -j "$avif_jobs" \
       --cicp 1/13/6 --range full \
       --ignore-exif --ignore-xmp --ignore-icc \
       "${sharp_flag[@]+"${sharp_flag[@]}"}" \
       "$stage" "$dst" >/dev/null 2>&1; then
    rc=1
  fi

  rm -f "$stage"
  return "$rc"
}

# Step 15 image half: re-encode still images to AVIF (default) or WebP.
# ── Step 15 pace ──────────────────────────────────────────────────────
# The step has always run one file at a time with the encoder free to take
# the whole machine. That is still the default, and is what "slow" means
# here. Ultra keeps several files in flight instead, each held to its share
# of the cores -- the same trade the VHS step makes, and for the same reason:
# these encoders do not thread far enough to fill a modern machine on their
# own, so the way to use it is to run more of them rather than to ask each
# one to try harder.

# Run one job under the ultra pace's thread budget. The tools that take their
# width from the environment rather than a flag are covered here; the ones
# with a flag (avifenc -j, libsvtav1 lp) are told directly at their call site.
step15_run() {
  if [[ "${STEP15_RECOMPRESS_PACE:-slow}" == "ultra" ]]; then
    env "MAGICK_THREAD_LIMIT=${STEP15_JOB_THREADS:-1}" \
        "OMP_NUM_THREADS=${STEP15_JOB_THREADS:-1}" \
        "RAYON_NUM_THREADS=${STEP15_JOB_THREADS:-1}" "$@"
  else
    "$@"
  fi
}

# How many files ultra keeps in flight. Both numbers were measured rather than
# reasoned about, on an M4 Pro (10 performance + 4 efficiency cores, 48 GB),
# by timing the real pipeline over a fixed set at every width:
#
#   images (24 x 4000x3000 PNG to AVIF)
#     slow 103.0s | 4 jobs 28.4s | 7 jobs 19.9s | 10 jobs 16.5s
#     *14 jobs 13.7s* | 16 jobs 16.4s | 18 jobs 17.5s
#
#   videos (28 x 4s 1080p to AV1)
#     slow 66.2s | 2 jobs 52.2s | 4 jobs 42.6s | 7 jobs ~31.5s
#     10 jobs ~34.5s | 14 jobs ~33s | 18 jobs ~29.6s | 22 jobs 29.9s
#
# The two halves do not have the same shape, and that is the whole finding.
#
# An image job is almost perfectly *serial* -- 4.10s of CPU for 4.27s of wall,
# because the Lanczos resize and avifenc between them do not thread far. So
# the right width is one job per logical core, efficiency cores counted in: a
# short single-threaded job on a slow core is still throughput. The peak sits
# exactly at the core count and the curve turns back up immediately after it,
# which is why this is a measured number and not "as many as possible".
#
# A video job does not behave that way, because SVT-AV1 already threads well
# on its own. Past about half the cores the curve simply goes *flat*: every
# width from 7 to 22 lands between 29.6s and 34.5s, a spread smaller than the
# run-to-run variance (repeat passes over the same widths moved by ~3s, and
# one contaminated pass by 20s). There is no peak to find, so the number to
# take is the narrowest width that reaches the plateau. Wider buys nothing
# measurable and costs memory and headroom.
#
# So: images win about 7.5x, videos about 2x. The asymmetry is real and is
# just how much each encoder was leaving on the table to begin with.
step15_ultra_jobs() {
  local kind="$1" jobs cores mem mem_cap override

  cores="$(machine_cpu_total)"
  mem="$(machine_mem_gb)"

  # The memory caps come from measured peak RSS per job -- 358 MB for an
  # image, 744 MB for a video -- budgeted at 1 GB and 2 GB so a 4K source has
  # room. On any machine with memory to match its cores neither cap binds;
  # they are here so a small one degrades instead of swapping.
  if [[ "$kind" == "video" ]]; then
    override="${STEP15_ULTRA_VIDEO_JOBS:-0}"
    jobs=$(( cores / 2 ))
    mem_cap=$(( mem / 2 ))
  else
    override="${STEP15_ULTRA_IMAGE_JOBS:-0}"
    jobs="$cores"
    mem_cap="$mem"
  fi

  if is_int "$override" && [[ "$override" -gt 0 ]]; then
    printf "%s" "$override"
    return 0
  fi

  # Two is the floor: an ultra that runs one file at a time is just slow.
  if [[ "$jobs" -lt 2 ]]; then jobs=2; fi
  if [[ "$mem_cap" -lt 2 ]]; then mem_cap=2; fi
  if [[ "$jobs" -gt "$mem_cap" ]]; then jobs="$mem_cap"; fi
  if [[ "$jobs" -gt "$STEP15_ULTRA_MAX_JOBS" ]]; then
    jobs="$STEP15_ULTRA_MAX_JOBS"
  fi
  printf "%s" "$jobs"
}

# Each job is told how many threads it may use, so the slots add up to the
# machine instead of every one of them trying to take the whole of it.
step15_ultra_threads() {
  local jobs="$1" cores threads
  cores="$(machine_cpu_total)"
  if ! is_int "$jobs" || [[ "$jobs" -lt 1 ]]; then
    jobs=1
  fi
  threads=$(( cores / jobs ))
  if [[ "$threads" -lt 1 ]]; then threads=1; fi
  printf "%s" "$threads"
}

# ── Step 15: one file's worth of work ─────────────────────────────────
# Each half's per-file work is a function that prints "<outcome> <bytes
# saved>" and nothing else, so the serial loop and the pool tally the same
# results the same way. A pool child cannot reach the parent's counters, and
# a second copy of the accounting is exactly how the two paces would come to
# disagree about what happened.

RC_CONVERTED=0
RC_NOGAIN=0
RC_SAME=0
RC_EXISTS=0
RC_FAILED=0
RC_PROBE=0
RC_AV1=0
RC_SAVED=0

recompress_reset_counters() {
  RC_CONVERTED=0
  RC_NOGAIN=0
  RC_SAME=0
  RC_EXISTS=0
  RC_FAILED=0
  RC_PROBE=0
  RC_AV1=0
  RC_SAVED=0
}

recompress_tally() {
  local line="$1" file="$2" outcome saved
  outcome="${line%% *}"
  saved="${line##* }"
  case "$outcome" in
    converted)
      RC_CONVERTED=$(( RC_CONVERTED + 1 ))
      if is_int "$saved"; then
        RC_SAVED=$(( RC_SAVED + saved ))
      fi
      ;;
    nogain) RC_NOGAIN=$(( RC_NOGAIN + 1 )) ;;
    same)   RC_SAME=$(( RC_SAME + 1 )) ;;
    exists) RC_EXISTS=$(( RC_EXISTS + 1 )) ;;
    av1)    RC_AV1=$(( RC_AV1 + 1 )) ;;
    probe)
      RC_PROBE=$(( RC_PROBE + 1 ))
      log_err "Video probe failed: $file"
      ;;
    *)
      RC_FAILED=$(( RC_FAILED + 1 ))
      log_err "Recompress failed: $file"
      ;;
  esac
}

recompress_image_one() {
  local file="$1" target="$2"
  local ext base out tmp oldsize newsize enc_ok=1

  ext=$(printf "%s" "${file##*.}" | tr '[:upper:]' '[:lower:]')
  base="${file%.*}"

  if [[ "$ext" == "$target" ]]; then
    printf "same 0"
    return 0
  fi

  out="${base}.${target}"
  if [[ -e "$out" && "$out" != "$file" ]]; then
    # A different file already owns the target name; don't clobber it.
    printf "exists 0"
    return 0
  fi

  # The temp name is derived from the file's own path, so two pool slots
  # working on different files can never pick the same one.
  tmp="${base}.recompress-tmp.$$.${target}"
  rm -f "$tmp"

  if [[ "$target" == "avif" ]]; then
    encode_image_to_avif "$file" "$tmp" || enc_ok=0
  else
    step15_run cwebp -quiet -q "$STEP12_WEBP_QUALITY" "$file" -o "$tmp" >/dev/null 2>&1 || enc_ok=0
  fi

  if [[ "$enc_ok" -ne 1 || ! -s "$tmp" ]]; then
    rm -f "$tmp"
    printf "failed 0"
    return 0
  fi

  oldsize=$(file_size "$file")
  newsize=$(file_size "$tmp")
  if is_int "$oldsize" && is_int "$newsize" && [[ "$newsize" -ge "$oldsize" ]]; then
    rm -f "$tmp"
    printf "nogain 0"
    return 0
  fi

  mv -f "$tmp" "$out"
  if [[ "$out" != "$file" ]]; then
    rm -f "$file"
  fi
  if is_int "$oldsize" && is_int "$newsize"; then
    printf "converted %s" "$(( oldsize - newsize ))"
  else
    printf "converted 0"
  fi
  return 0
}

recompress_encode_av1() {
  local src="$1" dst="$2"
  local width=()
  if [[ "${STEP15_RECOMPRESS_PACE:-slow}" == "ultra" ]]; then
    # SVT-AV1 takes its width from lp (level of parallelism); left alone it
    # opens the whole machine per job, which is the thing the pool exists to
    # stop. -threads covers ffmpeg's own filter and mux side.
    width=(-threads "${STEP15_JOB_THREADS:-1}" -svtav1-params "lp=${STEP15_JOB_THREADS:-1}")
  fi
  ffmpeg -nostdin -hide_banner -loglevel error -y -i "$src" -map 0:v:0 -map 0:a? \
    -c:v libsvtav1 -crf "$STEP14_AV1_CRF" -preset "$STEP14_AV1_PRESET" \
    "${width[@]+"${width[@]}"}" \
    -c:a libopus -b:a 96k -movflags +faststart "$dst" >/dev/null 2>&1
}

recompress_video_one() {
  local file="$1"
  local base out tmp codec oldsize newsize

  base="${file%.*}"
  out="${base}.mp4"

  if ! codec=$(ffprobe -v error -select_streams v:0 -show_entries stream=codec_name \
    -of csv=p=0 "$file" 2>/dev/null | head -n 1) || [[ -z "$codec" ]]; then
    printf "probe 0"
    return 0
  fi
  if [[ "$codec" == "av1" ]]; then
    printf "av1 0"
    return 0
  fi
  if [[ -e "$out" && "$out" != "$file" ]]; then
    printf "exists 0"
    return 0
  fi

  tmp="${base}.av1-tmp.$$.mp4"
  rm -f "$tmp"
  if ! recompress_encode_av1 "$file" "$tmp" || [[ ! -s "$tmp" ]]; then
    rm -f "$tmp"
    printf "failed 0"
    return 0
  fi

  oldsize=$(file_size "$file")
  newsize=$(file_size "$tmp")
  if is_int "$oldsize" && is_int "$newsize" && [[ "$newsize" -ge "$oldsize" ]]; then
    rm -f "$tmp"
    printf "nogain 0"
    return 0
  fi

  mv -f "$tmp" "$out"
  if [[ "$out" != "$file" ]]; then
    rm -f "$file"
  fi
  if is_int "$oldsize" && is_int "$newsize"; then
    printf "converted %s" "$(( oldsize - newsize ))"
  else
    printf "converted 0"
  fi
  return 0
}

# Ultra pace: keep several files in flight at once.
#
# Bash 3.2 (the macOS system bash this may run under) has no `wait -n`, so the
# pool is polled rather than woken: each slot holds one child pid and a status
# file the child writes its result line into, since a child cannot reach the
# parent's counters. A child that dies without writing one is counted as a
# failure, which is what an out-of-memory kill looks like from here. Unlike
# step 12's pool the slots need no scratch folder of their own -- every temp
# file here is named after the source file, so they cannot collide.
step15_run_pool() {
  local kind="$1" jobs="$2" target="$3" workdir="$4" label="$5"
  shift 5
  local files=( "$@" )
  local count=${#files[@]}
  local next=0 finished=0 reaped slot pid file statusfile line
  local pids=() slotfiles=()

  if [[ "$count" -eq 0 ]]; then
    return 0
  fi

  # No point opening more slots than there are files to put in them.
  if [[ "$jobs" -gt "$count" ]]; then
    jobs="$count"
  fi
  if [[ "$jobs" -lt 1 ]]; then
    jobs=1
  fi
  STEP15_JOB_THREADS="$(step15_ultra_threads "$jobs")"

  for (( slot=0; slot<jobs; slot++ )); do
    pids[$slot]=0
    slotfiles[$slot]=""
  done

  while [[ "$finished" -lt "$count" ]]; do
    for (( slot=0; slot<jobs; slot++ )); do
      if [[ "${pids[$slot]}" -ne 0 ]]; then
        continue
      fi
      if [[ "$next" -ge "$count" ]]; then
        break
      fi
      file="${files[$next]}"
      next=$(( next + 1 ))
      statusfile="${workdir}/status${slot}"
      rm -f "$statusfile"
      (
        if [[ "$kind" == "video" ]]; then
          recompress_video_one "$file" > "$statusfile"
        else
          recompress_image_one "$file" "$target" > "$statusfile"
        fi
        exit 0
      ) >/dev/null 2>&1 &
      pids[$slot]=$!
      slotfiles[$slot]="$file"
    done

    reaped=0
    for (( slot=0; slot<jobs; slot++ )); do
      pid="${pids[$slot]}"
      if [[ "$pid" -eq 0 ]]; then
        continue
      fi
      if kill -0 "$pid" 2>/dev/null; then
        continue
      fi
      wait "$pid" >/dev/null 2>&1 || true
      statusfile="${workdir}/status${slot}"
      line="failed 0"
      if [[ -s "$statusfile" ]]; then
        line="$(cat "$statusfile" 2>/dev/null || printf "failed 0")"
      fi
      recompress_tally "$line" "${slotfiles[$slot]}"
      pids[$slot]=0
      slotfiles[$slot]=""
      finished=$(( finished + 1 ))
      reaped=1
      progress_draw "$label" "$finished" "$count"
    done

    if [[ "$reaped" -eq 0 && "$finished" -lt "$count" ]]; then
      sleep 0.2
    fi
  done

  return 0
}

step11_recompress_images() {
  local files=()
  local file target workdir jobs=1
  local i total progress=0

  set_resize_limit_from_displays
  target="$STEP12_IMAGE_FORMAT"
  recompress_reset_counters

  while IFS= read -r -d '' file; do
    files+=("$file")
  done < <(
    find . \( -path "./${EMPTY_ITEMS_BUCKET_NAME}" -o -path "./${SIMILAR_ITEMS_BUCKET_NAME}" \
       -o -path "./${VHS_TEST_FOLDER_NAME}" -o -path "./${JXL_ORIGINALS_FOLDER_NAME}" \) -prune -o \
      -type f \( -iname "*.jpg" -o -iname "*.jpeg" -o -iname "*.png" \
                      -o -iname "*.bmp" -o -iname "*.tif" -o -iname "*.tiff" \
                      -o -iname "*.webp" -o -iname "*.avif" \) -print0
  )

  total=${#files[@]}
  if [[ "$total" -eq 0 ]]; then
    log_warn "No images found to recompress."
    return 0
  fi

  if [[ "$target" == "avif" ]]; then
    log_info "Recompressing $total image(s) to AVIF (Lanczos3 shrink-only, quality ${STEP12_AVIF_QUALITY}, speed ${STEP12_AVIF_SPEED}). Originals are replaced only when smaller."
  else
    log_info "Recompressing $total image(s) to ${target} (quality ${STEP12_WEBP_QUALITY}). Originals are replaced only when smaller."
  fi

  if [[ "${STEP15_RECOMPRESS_PACE:-slow}" == "ultra" ]]; then
    jobs="$(step15_ultra_jobs image)"
    log_info "Ultra pace: ${jobs} picture(s) at a time."
    workdir="$(mktemp -d "${TMPDIR:-/tmp}/local_gallery_recompress.XXXXXX")"
    step15_run_pool image "$jobs" "$target" "$workdir" "Step ${CURRENT_STEP} Recompress" "${files[@]}"
    rm -rf "$workdir"
  else
    for (( i=0; i<total; i++ )); do
      file="${files[$i]}"
      recompress_tally "$(recompress_image_one "$file" "$target")" "$file"
      progress=$((progress + 1))
      progress_draw "Step ${CURRENT_STEP} Recompress" "$progress" "$total"
    done
  fi

  log_info "Step ${CURRENT_STEP} recompress summary:"
  summary_item "Format" "$target"
  if [[ "$target" == "avif" ]]; then
    summary_item "Encoder" "avifenc q${STEP12_AVIF_QUALITY} s${STEP12_AVIF_SPEED} 4:2:0"
    if [[ "${MAX_MEDIA_PIXELS:-0}" -gt 0 ]]; then
      summary_item "Resize limit" "${MAX_MEDIA_PIXELS} pixels"
    else
      summary_item "Resize filter" "Lanczos3 (max ${MAX_MEDIA_HEIGHT}px)"
    fi
  fi
  if [[ "${STEP15_RECOMPRESS_PACE:-slow}" == "ultra" ]]; then
    summary_item "Pace" "ultra (${jobs} at a time)"
  else
    summary_item "Pace" "slow"
  fi
  summary_item "Converted" "$RC_CONVERTED"
  summary_item "No size gain (kept)" "$RC_NOGAIN"
  summary_item "Already ${target}" "$RC_SAME"
  summary_item "Name conflict (kept)" "$RC_EXISTS"
  summary_item "Failed" "$RC_FAILED"
  summary_item "Approx. saved" "$(human_size "$RC_SAVED")"
}

# GIF-to-MP4 sub-pass of the video conversion step (no longer a standalone
# menu step). Animated GIFs become muted MP4; static GIFs are left alone.
# Prints "<outcome> <bytes saved>".
gif_convert_one() {
  local file="$1"
  local base out tmp frames oldsize newsize enc_ok=1
  local threads=()
  base="${file%.*}"
  out="${base}.mp4"

  frames=$(ffprobe -v error -select_streams v:0 -count_frames \
    -show_entries stream=nb_read_frames -of csv=p=0 "$file" 2>/dev/null | head -n 1)
  if ! is_int "$frames" || [[ "$frames" -le 1 ]]; then
    printf "static 0"
    return 0
  fi

  if [[ -e "$out" ]]; then
    printf "exists 0"
    return 0
  fi

  if turbo_on; then
    threads=(-threads "${TURBO_JOB_THREADS:-1}")
  fi
  tmp="${base}.gifconv-tmp.$$.mp4"
  rm -f "$tmp"
  ffmpeg -nostdin -hide_banner -loglevel error -y -i "$file" \
    -vf "scale=trunc(iw/2)*2:trunc(ih/2)*2" -pix_fmt yuv420p \
    -c:v libx264 -crf 23 -preset medium "${threads[@]+"${threads[@]}"}" \
    -an -movflags +faststart "$tmp" >/dev/null 2>&1 || enc_ok=0

  if [[ "$enc_ok" -ne 1 || ! -s "$tmp" ]]; then
    rm -f "$tmp"
    printf "failed 0"
    return 0
  fi

  oldsize=$(file_size "$file")
  newsize=$(file_size "$tmp")
  if is_int "$oldsize" && is_int "$newsize" && [[ "$newsize" -ge "$oldsize" ]]; then
    rm -f "$tmp"
    printf "nogain 0"
    return 0
  fi

  mv -f "$tmp" "$out"
  rm -f "$file"
  if is_int "$oldsize" && is_int "$newsize"; then
    printf "converted %s" "$(( oldsize - newsize ))"
  else
    printf "converted 0"
  fi
}

GC_CONVERTED=0
GC_STATIC=0
GC_NOGAIN=0
GC_EXISTS=0
GC_FAILED=0
GC_SAVED=0

gif_convert_tally() {
  local outcome="${1%% *}" saved="${1##* }"
  case "$outcome" in
    converted)
      GC_CONVERTED=$((GC_CONVERTED + 1))
      if is_int "$saved"; then
        GC_SAVED=$((GC_SAVED + saved))
      fi
      ;;
    static) GC_STATIC=$((GC_STATIC + 1)) ;;
    nogain) GC_NOGAIN=$((GC_NOGAIN + 1)) ;;
    exists) GC_EXISTS=$((GC_EXISTS + 1)) ;;
    *)
      GC_FAILED=$((GC_FAILED + 1))
      log_err "GIF conversion failed: $2"
      ;;
  esac
}

convert_gifs_to_mp4() {
  local files=()
  local file
  local i total jobs

  while IFS= read -r -d '' file; do
    files+=("$file")
  done < <(find . -type f -iname "*.gif" -print0)

  total=${#files[@]}
  if [[ "$total" -eq 0 ]]; then
    log_warn "No GIF files found."
    return 0
  fi

  GC_CONVERTED=0
  GC_STATIC=0
  GC_NOGAIN=0
  GC_EXISTS=0
  GC_FAILED=0
  GC_SAVED=0

  log_info "Evaluating $total GIF(s). Animated GIFs become muted MP4; static GIFs are skipped."

  if turbo_on; then
    # A GIF job is small and nearly serial, so it gets a core each.
    jobs="$(turbo_width image)"
    turbo_pool "$jobs" "Step ${CURRENT_STEP} GIF-MP4" gif_convert_one gif_convert_tally "${files[@]}"
  else
    for (( i=0; i<total; i++ )); do
      file="${files[$i]}"
      gif_convert_tally "$(gif_convert_one "$file")" "$file"
      progress_draw "Step ${CURRENT_STEP} GIF-MP4" "$(( i + 1 ))" "$total"
    done
  fi

  log_info "Step ${CURRENT_STEP} GIF conversion summary:"
  summary_item "Converted to MP4" "$GC_CONVERTED"
  summary_item "Static (skipped)" "$GC_STATIC"
  summary_item "No size gain (kept)" "$GC_NOGAIN"
  summary_item "MP4 exists (skipped)" "$GC_EXISTS"
  summary_item "Failed" "$GC_FAILED"
  summary_item "Approx. saved" "$(human_size "$GC_SAVED")"
}

video_unique_frame_count_after_decimate() {
  local file="$1"
  local count

  if ! count="$(ffmpeg -nostdin -hide_banner -nostats -loglevel error -i "$file" -map 0:v:0 \
      -vf mpdecimate -an -f null - -progress pipe:1 2>/dev/null \
      | awk -F= '/^frame=/{v=$2} END{if (v ~ /^[0-9]+$/) print v}')"; then
    return 1
  fi
  if ! is_int "$count"; then
    return 1
  fi
  printf "%s" "$count"
}

video_is_single_frame_or_static() {
  local file="$1"
  local frames unique_frames

  frames="$(ffprobe -v error -select_streams v:0 -count_frames \
    -show_entries stream=nb_read_frames -of csv=p=0 "$file" 2>/dev/null | head -n 1 || true)"
  if is_int "$frames" && [[ "$frames" -le 1 ]]; then
    return 0
  fi

  if ! unique_frames="$(video_unique_frame_count_after_decimate "$file")"; then
    return 2
  fi
  if [[ "$unique_frames" -le 1 ]]; then
    return 0
  fi
  return 1
}

media_first_frame_hash() {
  local file="$1"
  local hash

  hash="$(ffmpeg -nostdin -hide_banner -loglevel error -i "$file" -map 0:v:0 -frames:v 1 \
    -vf "format=rgb24,scale=16:16:flags=area,format=gray" -f framehash -hash MD5 - 2>/dev/null \
    | awk -F, '/^[0-9]/{gsub(/[[:space:]]/, "", $NF); print $NF; exit}' || true)"
  if [[ -z "$hash" ]]; then
    return 1
  fi
  printf "%s" "$hash"
}

append_video_frame_hashes() {
  local file="$1"
  local output_file="$2"

  ffmpeg -nostdin -hide_banner -loglevel error -i "$file" -map 0:v:0 \
    -vf "format=rgb24,scale=16:16:flags=area,format=gray" -an -f framehash -hash MD5 - 2>/dev/null \
    | awk -F, '/^[0-9]/{gsub(/[[:space:]]/, "", $NF); if ($NF != "") print $NF}' >> "$output_file"
}

quarantine_video_frame_images() {
  local bucket_root="./${SIMILAR_ITEMS_BUCKET_NAME}"
  local empty_bucket_root="./${EMPTY_ITEMS_BUCKET_NAME}"
  local videos=()
  local images=()
  local video image hash
  local video_hashes video_hashes_sorted
  local i total progress=0
  local scanned_videos=0 video_probe_failed=0 frame_hashes=0
  local quarantined=0 kept=0 unreadable=0 failed=0

  while IFS= read -r -d '' video; do
    videos+=("$video")
  done < <(
    find . \
      \( -path "$bucket_root" -o -path "$empty_bucket_root" \) -prune -o \
      -type f \( -iname "*.mp4" -o -iname "*.m4v" -o -iname "*.mov" -o -iname "*.wmv" \
                 -o -iname "*.flv" -o -iname "*.avi" -o -iname "*.webm" -o -iname "*.mkv" \
                 -o -iname "*.mpg" -o -iname "*.mpeg" -o -iname "*.3gp" -o -iname "*.m2ts" \
                 -o -iname "*.vob" -o -iname "*.ogv" -o -iname "*.gifv" \) -print0
  )

  while IFS= read -r -d '' image; do
    images+=("$image")
  done < <(
    find . \
      \( -path "$bucket_root" -o -path "$empty_bucket_root" \) -prune -o \
      -type f \( -iname "*.jpg" -o -iname "*.jpeg" -o -iname "*.png" -o -iname "*.webp" \
                 -o -iname "*.bmp" -o -iname "*.tif" -o -iname "*.tiff" -o -iname "*.heic" \
                 -o -iname "*.heif" -o -iname "*.avif" \) -print0
  )

  if [[ "${#videos[@]}" -eq 0 || "${#images[@]}" -eq 0 ]]; then
    log_warn "No videos or still images found for video-frame image quarantine."
    return 0
  fi

  video_hashes="$(mktemp)"
  video_hashes_sorted="$(mktemp)"
  : > "$video_hashes"

  log_info "Indexing frames from ${#videos[@]} video file(s)."
  for (( i=0; i<${#videos[@]}; i++ )); do
    video="${videos[$i]}"
    if append_video_frame_hashes "$video" "$video_hashes"; then
      scanned_videos=$((scanned_videos + 1))
    else
      video_probe_failed=$((video_probe_failed + 1))
    fi
    progress=$((progress + 1))
    progress_draw "Step ${CURRENT_STEP} Video index" "$progress" "${#videos[@]}"
  done

  sort -u "$video_hashes" > "$video_hashes_sorted"
  frame_hashes="$(wc -l < "$video_hashes_sorted" | tr -d ' ')"
  if ! is_int "$frame_hashes"; then frame_hashes=0; fi
  if [[ "$frame_hashes" -eq 0 ]]; then
    rm -f "$video_hashes" "$video_hashes_sorted"
    log_warn "No readable video frames found for image comparison."
    return 0
  fi

  log_info "Comparing ${#images[@]} still image file(s) against ${frame_hashes} video frame hash(es)."
  mkdir -p "$bucket_root/video_frame_images"

  progress=0
  total=${#images[@]}
  for (( i=0; i<total; i++ )); do
    image="${images[$i]}"
    if ! hash="$(media_first_frame_hash "$image")"; then
      unreadable=$((unreadable + 1))
    elif grep -F -x -q -- "$hash" "$video_hashes_sorted"; then
      if move_item_into_bucket "$image" "$bucket_root" "video_frame_images"; then
        quarantined=$((quarantined + 1))
      else
        failed=$((failed + 1))
        log_err "Failed to quarantine video-frame image: $image"
      fi
    else
      kept=$((kept + 1))
    fi
    progress=$((progress + 1))
    progress_draw "Step ${CURRENT_STEP} Frame images" "$progress" "$total"
  done

  rm -f "$video_hashes" "$video_hashes_sorted"
  log_info "Step ${CURRENT_STEP} video-frame image quarantine summary:"
  summary_item "Videos indexed" "$scanned_videos"
  summary_item "Video probe failed" "$video_probe_failed"
  summary_item "Images quarantined" "$quarantined"
  summary_item "Images kept" "$kept"
  summary_item "Unreadable images" "$unreadable"
  summary_item "Failed" "$failed"
  summary_item "Bucket" "$bucket_root"
}

quarantine_single_frame_videos() {
  local bucket_root="./${SIMILAR_ITEMS_BUCKET_NAME}"
  local empty_bucket_root="./${EMPTY_ITEMS_BUCKET_NAME}"
  local files=()
  local file
  local i total progress=0
  local quarantined=0 kept_animated=0 unreadable=0 failed=0
  local rc

  while IFS= read -r -d '' file; do
    files+=("$file")
  done < <(
    find . \
      \( -path "$bucket_root" -o -path "$empty_bucket_root" \) -prune -o \
      -type f \( -iname "*.mp4" -o -iname "*.m4v" -o -iname "*.mov" -o -iname "*.wmv" \
                 -o -iname "*.flv" -o -iname "*.avi" -o -iname "*.webm" -o -iname "*.mkv" \
                 -o -iname "*.mpg" -o -iname "*.mpeg" -o -iname "*.3gp" -o -iname "*.m2ts" \
                 -o -iname "*.vob" -o -iname "*.ogv" -o -iname "*.gifv" \) -print0
  )

  total=${#files[@]}
  if [[ "$total" -eq 0 ]]; then
    log_warn "No video files found for static-video quarantine."
    return 0
  fi

  log_info "Checking $total video file(s) for single-frame/no-animation content."
  mkdir -p "$bucket_root/single_frame_videos"

  for (( i=0; i<total; i++ )); do
    file="${files[$i]}"
    rc=0
    video_is_single_frame_or_static "$file" || rc=$?
    case "$rc" in
      0)
        if move_item_into_bucket "$file" "$bucket_root" "single_frame_videos"; then
          quarantined=$((quarantined + 1))
        else
          failed=$((failed + 1))
          log_err "Failed to quarantine static video: $file"
        fi
        ;;
      1)
        kept_animated=$((kept_animated + 1))
        ;;
      *)
        unreadable=$((unreadable + 1))
        ;;
    esac
    progress=$((progress + 1))
    progress_draw "Step ${CURRENT_STEP} Static videos" "$progress" "$total"
  done

  log_info "Step ${CURRENT_STEP} static-video quarantine summary:"
  summary_item "Videos quarantined" "$quarantined"
  summary_item "Animated/kept" "$kept_animated"
  summary_item "Unreadable" "$unreadable"
  summary_item "Failed" "$failed"
  summary_item "Bucket" "$bucket_root"
}

step13_quarantine_static_media() {
  quarantine_video_frame_images
  quarantine_single_frame_videos
}

# Combined recompression pass: still images to AVIF/WebP, then videos to AV1.
step_recompress_media() {
  step11_recompress_images
  step13_reencode_videos_av1
}

# Step 15 video half: re-encode videos to AV1 (libsvtav1) with Opus audio in an
# MP4 container. Already-AV1 videos are skipped; originals are replaced only
# when the AV1 version is smaller.
step13_reencode_videos_av1() {
  local files=()
  local file workdir jobs=1
  local i total progress=0

  recompress_reset_counters

  while IFS= read -r -d '' file; do
    files+=("$file")
  done < <(
    find . \( -path "./${EMPTY_ITEMS_BUCKET_NAME}" -o -path "./${SIMILAR_ITEMS_BUCKET_NAME}" \
       -o -path "./${VHS_TEST_FOLDER_NAME}" -o -path "./${JXL_ORIGINALS_FOLDER_NAME}" \) -prune -o \
      -type f \( -iname "*.mp4" -o -iname "*.m4v" -o -iname "*.mov" \
                      -o -iname "*.mkv" -o -iname "*.webm" -o -iname "*.avi" \) -print0
  )

  total=${#files[@]}
  if [[ "$total" -eq 0 ]]; then
    log_warn "No videos found to re-encode."
    return 0
  fi

  log_info "Re-encoding $total video(s) to AV1 (CRF ${STEP14_AV1_CRF}, preset ${STEP14_AV1_PRESET}). Originals replaced only when smaller."

  if [[ "${STEP15_RECOMPRESS_PACE:-slow}" == "ultra" ]]; then
    jobs="$(step15_ultra_jobs video)"
    log_info "Ultra pace: ${jobs} video(s) at a time."
    workdir="$(mktemp -d "${TMPDIR:-/tmp}/local_gallery_av1.XXXXXX")"
    step15_run_pool video "$jobs" "" "$workdir" "Step ${CURRENT_STEP} AV1" "${files[@]}"
    rm -rf "$workdir"
  else
    for (( i=0; i<total; i++ )); do
      file="${files[$i]}"
      recompress_tally "$(recompress_video_one "$file")" "$file"
      progress=$((progress + 1))
      progress_draw "Step ${CURRENT_STEP} AV1" "$progress" "$total"
    done
  fi

  log_info "Step ${CURRENT_STEP} AV1 re-encode summary:"
  if [[ "${STEP15_RECOMPRESS_PACE:-slow}" == "ultra" ]]; then
    summary_item "Pace" "ultra (${jobs} at a time)"
  else
    summary_item "Pace" "slow"
  fi
  summary_item "Re-encoded" "$RC_CONVERTED"
  summary_item "Already AV1" "$RC_AV1"
  summary_item "Probe failed" "$RC_PROBE"
  summary_item "No size gain (kept)" "$RC_NOGAIN"
  summary_item "Name conflict (kept)" "$RC_EXISTS"
  summary_item "Failed" "$RC_FAILED"
  summary_item "Approx. saved" "$(human_size "$RC_SAVED")"
}

# ── Step 10: open archives in place ──────────────────────────────────
# Every archive anywhere below the working directory is expanded next to
# itself and then deleted. Unpacking can reveal further archives (an
# archive of archives), so the scan repeats until a pass finds nothing
# new; STEP11_ARCHIVE_MAX_PASSES stops a self-nesting archive from
# looping forever. An archive that fails to open is left on disk and is
# never retried in a later pass, so a broken or password-locked file
# cannot stall the loop.

is_archive_path() {
  local lower
  lower="$(printf "%s" "${1##*/}" | tr '[:upper:]' '[:lower:]')"
  case "$lower" in
    *.tar.gz|*.tar.bz2|*.tar.xz|*.tar.zst|*.tar.lzma|*.tar.lz|*.tar) return 0 ;;
    *.tgz|*.tbz|*.tbz2|*.txz|*.tzst) return 0 ;;
    *.zip|*.zipx|*.cbz|*.rar|*.cbr|*.7z|*.cb7) return 0 ;;
    *.gz|*.bz2|*.xz|*.zst|*.lzma) return 0 ;;
    *.cab|*.arj|*.lha|*.lzh|*.sit|*.sitx) return 0 ;;
    *) return 1 ;;
  esac
}

# Archive name minus its extension, treating the two-part tarball suffixes
# as one extension so "album.tar.gz" yields "album" and not "album.tar".
archive_stem_name() {
  local base="$1" lower
  lower="$(printf "%s" "$base" | tr '[:upper:]' '[:lower:]')"
  case "$lower" in
    *.tar.gz|*.tar.bz2|*.tar.xz|*.tar.zst|*.tar.lzma|*.tar.lz)
      base="${base%.*}"
      base="${base%.*}"
      ;;
    *.*)
      base="${base%.*}"
      ;;
  esac
  if [[ -z "$base" ]]; then
    base="archive"
  fi
  printf "%s" "$base"
}

# unar reads every format we look for, so it is the preferred opener; the
# per-format fallbacks below keep zip and tar files working on a machine
# that never installed it. stdin is closed for every opener: a
# password-protected archive would otherwise sit at a prompt forever.
extract_archive_into_dir() {
  local file="$1" dest="$2"
  local lower base seven_cmd
  base="${file##*/}"
  lower="$(printf "%s" "$base" | tr '[:upper:]' '[:lower:]')"

  if command -v unar >/dev/null 2>&1; then
    if unar -q -f -D -o "$dest" "$file" </dev/null >/dev/null 2>&1; then
      return 0
    fi
  fi

  seven_cmd=""
  if command -v 7zz >/dev/null 2>&1; then
    seven_cmd="7zz"
  elif command -v 7z >/dev/null 2>&1; then
    seven_cmd="7z"
  fi

  case "$lower" in
    *.tar|*.tar.gz|*.tgz|*.tar.bz2|*.tbz|*.tbz2|*.tar.xz|*.txz|*.tar.zst|*.tzst|*.tar.lzma|*.tar.lz)
      if tar -xf "$file" -C "$dest" </dev/null >/dev/null 2>&1; then
        return 0
      fi
      ;;
    *.zip|*.zipx|*.cbz)
      if command -v unzip >/dev/null 2>&1; then
        if unzip -qq -o "$file" -d "$dest" </dev/null >/dev/null 2>&1; then
          return 0
        fi
      fi
      ;;
    *.rar|*.cbr)
      if command -v unrar >/dev/null 2>&1; then
        if unrar x -o+ -idq "$file" "$dest/" </dev/null >/dev/null 2>&1; then
          return 0
        fi
      fi
      ;;
    *.gz|*.bz2|*.xz|*.zst|*.lzma)
      if extract_single_stream_archive "$file" "$dest" "$lower"; then
        return 0
      fi
      ;;
  esac

  if [[ -n "$seven_cmd" ]]; then
    if "$seven_cmd" x -y -bso0 -bsp0 -o"$dest" "$file" </dev/null >/dev/null 2>&1; then
      return 0
    fi
  fi

  return 1
}

# A bare .gz/.bz2/.xz/.zst/.lzma holds one file rather than a directory, so
# it is decompressed to a single output named after the archive.
extract_single_stream_archive() {
  local file="$1" dest="$2" lower="$3"
  local out
  out="$dest/$(archive_stem_name "${file##*/}")"
  case "$lower" in
    *.gz)   command -v gzip  >/dev/null 2>&1 || return 1; gzip  -cd "$file" >"$out" 2>/dev/null || return 1 ;;
    *.bz2)  command -v bzip2 >/dev/null 2>&1 || return 1; bzip2 -cd "$file" >"$out" 2>/dev/null || return 1 ;;
    *.xz|*.lzma) command -v xz >/dev/null 2>&1 || return 1; xz -cd "$file" >"$out" 2>/dev/null || return 1 ;;
    *.zst)  command -v zstd  >/dev/null 2>&1 || return 1; zstd  -cdq "$file" -o "$out" >/dev/null 2>&1 || return 1 ;;
    *) return 1 ;;
  esac
  if [[ -s "$out" ]]; then
    return 0
  fi
  rm -f "$out" 2>/dev/null || true
  return 1
}

# Offer to install unar, which reads rar/7z/cab/sit as well as zip and tar.
# Declining is allowed: the step still runs, using the zip and tar tools
# macOS ships with, and says which formats it will have to skip.
ensure_unarchive_ready() {
  local ans
  if command -v unar >/dev/null 2>&1; then
    return 0
  fi
  ui_section "UNARCHIVER RECOMMENDED"
  printf "   Opening rar, 7z, cab and sit archives needs the 'unar' tool (Homebrew formula: unar).\n"
  printf "   Without it this step still opens zip and tar archives.\n"
  read -r -p "$(ui_prompt 'Install unar via Homebrew now? [Y/n]')" ans
  ans="${ans:-Y}"
  if [[ ! "$ans" =~ ^[Yy]$ ]]; then
    log_warn "Continuing without unar; rar/7z/cab/sit archives will be reported as failed and left in place."
    return 0
  fi
  load_homebrew_env || true
  if ! command -v brew >/dev/null 2>&1; then
    log_warn "Homebrew not available; continuing with zip and tar support only."
    return 0
  fi
  brew install unar || log_warn "unar install failed; continuing with zip and tar support only."
  load_homebrew_env || true
  return 0
}

step11_unpack_archives() {
  local pass=0 worked_passes=0 stage_seq=0
  local opened=0 failed=0
  local failed_list archives file total i progress
  local parent stage entries target label

  failed_list="$(mktemp)"

  while :; do
    pass=$((pass + 1))
    archives=()
    while IFS= read -r -d '' file; do
      if ! is_archive_path "$file"; then
        continue
      fi
      if grep -qxF -- "$file" "$failed_list" 2>/dev/null; then
        continue
      fi
      archives+=("$file")
    done < <(
      find . -type f \
        -not -path "./${EMPTY_ITEMS_BUCKET_NAME}/*" \
        -not -path "./${SIMILAR_ITEMS_BUCKET_NAME}/*" \
        -not -path "./${VHS_TEST_FOLDER_NAME}/*" \
        -not -path "./${JXL_ORIGINALS_FOLDER_NAME}/*" \
        -not -path "*/.lg_unpack.*" \
        -print0
    )

    total=${#archives[@]}
    if [[ "$total" -eq 0 ]]; then
      if [[ "$pass" -eq 1 ]]; then
        log_warn "No archive files found."
        rm -f "$failed_list"
        return 0
      fi
      break
    fi

    worked_passes=$((worked_passes + 1))
    if [[ "$pass" -eq 1 ]]; then
      log_info "Opening $total archive file(s) in place."
      label="Step ${CURRENT_STEP} Archives"
    else
      log_info "Pass $pass: $total archive(s) revealed by the previous pass."
      label="Step ${CURRENT_STEP} Archives (pass $pass)"
    fi

    progress=0
    progress_draw "$label" "$progress" "$total"

    for (( i=0; i<total; i++ )); do
      file="${archives[$i]}"
      parent="$(dirname "$file")"
      stage_seq=$((stage_seq + 1))
      stage="${parent}/.lg_unpack.$$.${stage_seq}"
      rm -rf "$stage"
      mkdir -p "$stage"

      if ! extract_archive_into_dir "$file" "$stage"; then
        rm -rf "$stage"
        printf "%s\n" "$file" >> "$failed_list"
        failed=$((failed + 1))
        log_err "Could not open archive: $file"
        progress=$((progress + 1))
        progress_draw "$label" "$progress" "$total"
        continue
      fi

      entries=()
      while IFS= read -r -d '' target; do
        entries+=("$target")
      done < <(find "$stage" -mindepth 1 -maxdepth 1 -print0)

      if [[ "${#entries[@]}" -eq 0 ]]; then
        rm -rf "$stage"
        printf "%s\n" "$file" >> "$failed_list"
        failed=$((failed + 1))
        log_err "Archive opened to nothing, left in place: $file"
        progress=$((progress + 1))
        progress_draw "$label" "$progress" "$total"
        continue
      fi

      # An archive holding exactly one item is unwrapped straight into the
      # folder it sat in; anything else gets a folder named after it, so
      # loose contents never scatter across their neighbours.
      if [[ "${#entries[@]}" -eq 1 ]]; then
        target="$(unique_target_path "${parent}/$(basename "${entries[0]}")")"
        mv "${entries[0]}" "$target"
        rm -rf "$stage"
      else
        target="$(unique_target_path "${parent}/$(archive_stem_name "${file##*/}")")"
        mv "$stage" "$target"
      fi

      if [[ ! -e "$target" ]]; then
        rm -rf "$stage"
        printf "%s\n" "$file" >> "$failed_list"
        failed=$((failed + 1))
        log_err "Unpacked contents did not appear, archive left in place: $file"
        progress=$((progress + 1))
        progress_draw "$label" "$progress" "$total"
        continue
      fi

      rm -f "$file"
      opened=$((opened + 1))
      progress=$((progress + 1))
      progress_draw "$label" "$progress" "$total"
    done

    if [[ "$pass" -ge "$STEP11_ARCHIVE_MAX_PASSES" ]]; then
      log_warn "Stopped after $pass passes; any archives still nested inside are left in place."
      break
    fi
  done

  rm -f "$failed_list"

  log_info "Step ${CURRENT_STEP} archive summary:"
  summary_item "Archives opened" "$opened"
  summary_item "Archives failed" "$failed"
  summary_item "Scan passes" "$worked_passes"
}

# ── Step 11: recursive file deletion ─────────────────────────────────
# This step removes files, never folders. The scan starts at the current
# working directory and skips .git metadata so running the cleaner from a
# repository cannot destroy its history by accident.

step12_print_delete_menu() {
  ui_section "STEP ${CURRENT_STEP} OPTIONS  -  DELETE FILES RECURSIVELY"
  printf "   Which files should be deleted?\n"
  printf "   %2s  %s\n" "0"  "None (skip this step)"
  printf "   %2s  %s\n" "1"  "All video files"
  printf "   %2s  %s\n" "2"  "All image files"
  printf "   %2s  %s\n" "3"  "All audio files"
  printf "   %2s  %s\n" "4"  "All archive files"
  printf "   %2s  %s\n" "5"  "Documents and text files"
  printf "   %2s  %s\n" "6"  "Metadata, subtitle, and sidecar files"
  printf "   %2s  %s\n" "7"  "Zero-byte files"
  printf "   %2s  %s\n" "8"  "Files larger than a size"
  printf "   %2s  %s\n" "9"  "Files smaller than a size"
  printf "   %2s  %s\n" "10" "Files older than N days"
  printf "   %2s  %s\n" "11" "Files newer than N days"
  printf "   %2s  %s\n" "12" "Specific extension list"
  printf "   %2s  %s\n" "13" "Filename contains text"
  printf "   %2s  %s\n" "14" "Temporary/cache/download leftovers"
  printf "   %2s  %s\n" "15" "Every regular file"
  printf "   %2s  %s\n" "16" "Broken media (pictures, videos, audio that won't open or play)"
}

step12_find_all_files() {
  find . -name .git -type d -prune -o -type f -print0
}

step12_ext_lower() {
  printf "%s" "${1##*.}" | tr '[:upper:]' '[:lower:]'
}

is_audio_media_ext() {
  local ext
  ext="$(step12_ext_lower "$1")"
  case "$ext" in
    mp3|m4a|aac|flac|wav|aiff|aif|ogg|oga|opus|wma|alac|ape|mka|mid|midi)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

is_document_media_ext() {
  local ext
  ext="$(step12_ext_lower "$1")"
  case "$ext" in
    pdf|txt|md|markdown|rtf|doc|docx|odt|pages|xls|xlsx|ods|csv|tsv|ppt|pptx|odp|epub|mobi|azw|azw3)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

is_sidecar_metadata_ext() {
  local ext
  ext="$(step12_ext_lower "$1")"
  case "$ext" in
    xmp|json|xml|nfo|srt|vtt|ass|ssa|sub|idx|cue|m3u|m3u8|pls|sfv|md5|sha1|sha256)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

is_temp_cache_path() {
  local lower base
  lower="$(printf "%s" "$1" | tr '[:upper:]' '[:lower:]')"
  base="${lower##*/}"
  case "$base" in
    .ds_store|thumbs.db|desktop.ini) return 0 ;;
    *.tmp|*.temp|*.bak|*.old|*.orig|*.swp|*.swo|*.part|*.download|*.crdownload|*.cache) return 0 ;;
    *~) return 0 ;;
  esac
  case "$lower" in
    */__macosx/*|*/.cache/*|*/cache/*|*/tmp/*|*/temp/*|*/.trash/*)
      return 0
      ;;
  esac
  return 1
}

step12_size_to_bytes() {
  local raw lower number unit mult
  raw="$(printf "%s" "$1" | tr -d '[:space:]')"
  lower="$(printf "%s" "$raw" | tr '[:upper:]' '[:lower:]')"

  if [[ "$lower" =~ ^([0-9]+([.][0-9]+)?)(b|byte|bytes|k|kb|kib|m|mb|mib|g|gb|gib|t|tb|tib)?$ ]]; then
    number="${BASH_REMATCH[1]}"
    unit="${BASH_REMATCH[3]:-b}"
  else
    return 1
  fi

  case "$unit" in
    b|byte|bytes) mult=1 ;;
    k|kb|kib) mult=1024 ;;
    m|mb|mib) mult=$((1024 * 1024)) ;;
    g|gb|gib) mult=$((1024 * 1024 * 1024)) ;;
    t|tb|tib) mult=$((1024 * 1024 * 1024 * 1024)) ;;
    *) return 1 ;;
  esac

  awk -v n="$number" -v m="$mult" 'BEGIN { printf "%.0f", n * m }'
}

step12_parse_extension_list() {
  local input="$1"
  local raw ext
  STEP12_EXTENSIONS=()
  IFS=',' read -r -a STEP12_RAW_EXTENSIONS <<< "$input"
  for raw in "${STEP12_RAW_EXTENSIONS[@]+"${STEP12_RAW_EXTENSIONS[@]}"}"; do
    ext="$(printf "%s" "$raw" | tr -d '[:space:]' | sed 's/^\.*//' | tr '[:upper:]' '[:lower:]')"
    if [[ -n "$ext" ]]; then
      STEP12_EXTENSIONS+=("$ext")
    fi
  done
  [[ "${#STEP12_EXTENSIONS[@]}" -gt 0 ]]
}

step12_extension_in_list() {
  local path="$1"
  local ext wanted
  ext="$(step12_ext_lower "$path")"
  for wanted in "${STEP12_EXTENSIONS[@]+"${STEP12_EXTENSIONS[@]}"}"; do
    if [[ "$ext" == "$wanted" ]]; then
      return 0
    fi
  done
  return 1
}

# One source for the wording of a delete criterion: the chooser echoes it,
# the no-match warning names it and the summary reports it.
step12_delete_choice_label() {
  case "${1:-}" in
    1)  printf "%s" "All video files" ;;
    2)  printf "%s" "All image files" ;;
    3)  printf "%s" "All audio files" ;;
    4)  printf "%s" "All archive files" ;;
    5)  printf "%s" "Documents and text files" ;;
    6)  printf "%s" "Metadata, subtitle, and sidecar files" ;;
    7)  printf "%s" "Zero-byte files" ;;
    8)  printf "%s" "Files larger than $(human_size "$STEP12_LARGER_BYTES")" ;;
    9)  printf "%s" "Files smaller than $(human_size "$STEP12_SMALLER_BYTES")" ;;
    10) printf "%s" "Files older than ${STEP12_OLDER_DAYS} day(s)" ;;
    11) printf "%s" "Files newer than ${STEP12_NEWER_DAYS} day(s)" ;;
    12) printf "%s" "Extensions: ${STEP12_EXTENSIONS[*]}" ;;
    13) printf "%s" "Filename contains: ${STEP12_NAME_NEEDLE}" ;;
    14) printf "%s" "Temporary/cache/download leftovers" ;;
    15) printf "%s" "Every regular file" ;;
    16) printf "%s" "Broken media (won't open or play)" ;;
    0)  printf "%s" "Nothing (skipped)" ;;
    *)  printf "%s" "Unknown criteria" ;;
  esac
}

# The label for a whole list of criteria, joined with "; ".
step12_delete_choices_label() {
  local c out=""
  for c in $1; do
    if [[ -n "$out" ]]; then
      out="${out}; "
    fi
    out="${out}$(step12_delete_choice_label "$c")"
  done
  printf "%s" "${out:-$(step12_delete_choice_label 0)}"
}

STEP12_CHOICE_ERROR=""

# step12_parse_delete_choices INPUT: reads a list like "1,7" or "4-6 14"
# (commas or spaces between items, a-b a range in either direction) into
# STEP12_DELETE_CHOICE, ascending with repeats dropped. Empty, 0 or "none"
# is none. On a bad list it fails with the reason in STEP12_CHOICE_ERROR.
step12_parse_delete_choices() {
  local input word start end n picked=" " out=""
  STEP12_CHOICE_ERROR=""
  input="$(printf "%s" "$1" | tr ',;\t' '   ' | tr '[:upper:]' '[:lower:]')"
  case "${input// /}" in
    ""|0|n|none)
      STEP12_DELETE_CHOICE=0
      return 0
      ;;
  esac
  for word in $input; do
    if [[ "$word" =~ ^([0-9]+)-([0-9]+)$ ]]; then
      start="$((10#${BASH_REMATCH[1]}))"
      end="$((10#${BASH_REMATCH[2]}))"
    elif is_int "$word"; then
      start="$((10#$word))"
      end="$start"
    else
      STEP12_CHOICE_ERROR="\"${word}\" is not an option or a range (like 4-6)."
      return 1
    fi
    if [[ "$start" -gt "$end" ]]; then
      n="$start"; start="$end"; end="$n"
    fi
    if [[ "$start" -lt 1 || "$end" -gt 16 ]]; then
      if [[ "$start" -eq 0 ]]; then
        STEP12_CHOICE_ERROR="0 means none, so it cannot go with other options."
      else
        STEP12_CHOICE_ERROR="\"${word}\" is outside the options (1 through 16)."
      fi
      return 1
    fi
    for (( n=start; n<=end; n++ )); do
      picked="${picked}${n} "
    done
  done
  for (( n=1; n<=16; n++ )); do
    if [[ "$picked" == *" $n "* ]]; then
      out="${out:+$out }$n"
    fi
  done
  STEP12_DELETE_CHOICE="$out"
}

# Every file matching any of the chosen criteria, each listed once, in path
# order.
step12_collect_delete_candidates() {
  local choices="$1"
  local c file sorted=()
  STEP12_DELETE_FILES=()
  STEP12_DELETE_LABEL="$(step12_delete_choices_label "$choices")"

  for c in $choices; do
    step12_collect_criterion_matches "$c" || return 1
  done

  if [[ "${#STEP12_DELETE_FILES[@]}" -gt 1 ]]; then
    while IFS= read -r -d '' file; do
      sorted+=("$file")
    done < <(printf '%s\0' "${STEP12_DELETE_FILES[@]}" | sort -zu)
    STEP12_DELETE_FILES=("${sorted[@]}")
  fi
  return 0
}

# Adds one criterion's matches to STEP12_DELETE_FILES.
step12_collect_criterion_matches() {
  local choice="$1"
  local file size lower_path

  case "$choice" in
    1)
      while IFS= read -r -d '' file; do
        is_video_media_ext "$file" && STEP12_DELETE_FILES+=("$file")
      done < <(step12_find_all_files)
      ;;
    2)
      while IFS= read -r -d '' file; do
        is_image_media_ext "$file" && STEP12_DELETE_FILES+=("$file")
      done < <(step12_find_all_files)
      ;;
    3)
      while IFS= read -r -d '' file; do
        is_audio_media_ext "$file" && STEP12_DELETE_FILES+=("$file")
      done < <(step12_find_all_files)
      ;;
    4)
      while IFS= read -r -d '' file; do
        is_archive_path "$file" && STEP12_DELETE_FILES+=("$file")
      done < <(step12_find_all_files)
      ;;
    5)
      while IFS= read -r -d '' file; do
        is_document_media_ext "$file" && STEP12_DELETE_FILES+=("$file")
      done < <(step12_find_all_files)
      ;;
    6)
      while IFS= read -r -d '' file; do
        is_sidecar_metadata_ext "$file" && STEP12_DELETE_FILES+=("$file")
      done < <(step12_find_all_files)
      ;;
    7)
      while IFS= read -r -d '' file; do
        [[ ! -s "$file" ]] && STEP12_DELETE_FILES+=("$file")
      done < <(step12_find_all_files)
      ;;
    8)
      while IFS= read -r -d '' file; do
        size="$(file_size_bytes "$file")"
        if is_int "$size" && [[ "$size" -gt "$STEP12_LARGER_BYTES" ]]; then
          STEP12_DELETE_FILES+=("$file")
        fi
      done < <(step12_find_all_files)
      ;;
    9)
      while IFS= read -r -d '' file; do
        size="$(file_size_bytes "$file")"
        if is_int "$size" && [[ "$size" -lt "$STEP12_SMALLER_BYTES" ]]; then
          STEP12_DELETE_FILES+=("$file")
        fi
      done < <(step12_find_all_files)
      ;;
    10)
      while IFS= read -r -d '' file; do
        STEP12_DELETE_FILES+=("$file")
      done < <(find . -name .git -type d -prune -o -type f -mtime +"$STEP12_OLDER_DAYS" -print0)
      ;;
    11)
      while IFS= read -r -d '' file; do
        STEP12_DELETE_FILES+=("$file")
      done < <(find . -name .git -type d -prune -o -type f -mtime -"${STEP12_NEWER_DAYS}" -print0)
      ;;
    12)
      while IFS= read -r -d '' file; do
        step12_extension_in_list "$file" && STEP12_DELETE_FILES+=("$file")
      done < <(step12_find_all_files)
      ;;
    13)
      while IFS= read -r -d '' file; do
        lower_path="$(printf "%s" "$file" | tr '[:upper:]' '[:lower:]')"
        [[ "$lower_path" == *"$STEP12_NAME_NEEDLE"* ]] && STEP12_DELETE_FILES+=("$file")
      done < <(step12_find_all_files)
      ;;
    14)
      while IFS= read -r -d '' file; do
        is_temp_cache_path "$file" && STEP12_DELETE_FILES+=("$file")
      done < <(step12_find_all_files)
      ;;
    15)
      while IFS= read -r -d '' file; do
        STEP12_DELETE_FILES+=("$file")
      done < <(step12_find_all_files)
      ;;
    16)
      step12_collect_broken_media
      ;;
    *)
      return 1
      ;;
  esac
  # Each branch ends in a filtering loop whose status is that of its last
  # test, so a final non-match would otherwise make this function -- and
  # under `set -e` the whole run -- fail.
  return 0
}

step12_collect_parameters() {
  local choice="$1"
  local value

  case "$choice" in
    8|9)
      local label="Delete files larger than" bytes=""
      if [[ "$choice" -eq 9 ]]; then label="Delete files smaller than"; fi
      read -r -p "$(ui_prompt "${label} (examples: 500M, 2GB, 120KB)")" value
      while ! bytes="$(step12_size_to_bytes "$value" 2>/dev/null)" || [[ "$bytes" -le 0 ]]; do
        log_warn "Enter a valid positive size, like 500M or 2GB."
        read -r -p "$(ui_prompt "${label}")" value
      done
      if [[ "$choice" -eq 8 ]]; then
        STEP12_LARGER_BYTES="$bytes"
      else
        STEP12_SMALLER_BYTES="$bytes"
      fi
      ;;
    10|11)
      local label="Delete files older than how many days"
      if [[ "$choice" -eq 11 ]]; then label="Delete files newer than how many days"; fi
      read -r -p "$(ui_prompt "$label")" value
      while ! is_int "$value" || [[ "$value" -le 0 ]]; do
        log_warn "Enter a whole number of days greater than 0."
        read -r -p "$(ui_prompt "$label")" value
      done
      if [[ "$choice" -eq 10 ]]; then
        STEP12_OLDER_DAYS="$((10#$value))"
      else
        STEP12_NEWER_DAYS="$((10#$value))"
      fi
      ;;
    12)
      read -r -p "$(ui_prompt 'Extensions to delete (comma-separated)')" value
      while ! step12_parse_extension_list "$value"; do
        log_warn "Enter at least one extension, like mov,webm,gif."
        read -r -p "$(ui_prompt 'Extensions to delete (comma-separated)')" value
      done
      ;;
    13)
      read -r -p "$(ui_prompt 'Filename text to match')" value
      value="$(printf "%s" "$value" | tr '[:upper:]' '[:lower:]')"
      while [[ -z "$value" ]]; do
        log_warn "Enter text to match in the filename or path."
        read -r -p "$(ui_prompt 'Filename text to match')" value
        value="$(printf "%s" "$value" | tr '[:upper:]' '[:lower:]')"
      done
      STEP12_NAME_NEEDLE="$value"
      ;;
    16)
      # The tools are checked the moment the option is chosen, as step 9's
      # methods are: ensure_step_requirements ran before the choice existed.
      require_cmd ffmpeg || exit 1
      require_cmd ffprobe || exit 1
      require_cmd sips || exit 1
      ;;
  esac
}

# ── Option 16: broken media ──────────────────────────────────────────
# A picture, video or audio file is broken when nothing can be shown or
# heard from it at all, whatever its size: empty, cut off before its first
# frame, or not the kind of file its name says. "Can be shown" is asked by
# actually decoding, not by reading the header -- a header can be intact in
# front of nothing. The test is deliberately generous: one decoded frame is
# enough, so a video cut off halfway, which still plays up to the cut, and a
# picture missing its bottom rows, which still shows the rest, are kept.
#
#   picture  ffmpeg decodes one frame, or else macOS (sips, the same image
#            reader Preview uses) can convert it. Both have to fail, so a
#            format one of them lacks is never called broken.
#   video    ffmpeg decodes one frame of picture (cover art does not count:
#            0:V, not 0:v), or else one frame of sound, so a video file that
#            only holds sound still plays and is kept.
#   audio    ffmpeg decodes one frame of sound.

# step12_decodes_one_frame FILE STREAM FRAMES_FLAG: does ffmpeg get one
# decoded frame out of that stream? framemd5 prints a line per frame it
# actually decoded, after its own "#" header lines.
step12_decodes_one_frame() {
  local frames
  frames="$(ffmpeg -nostdin -v quiet -threads 1 -i "$1" -map "$2" "$3" 1 -f framemd5 - 2>/dev/null | grep -cv '^#' || true)"
  is_int "$frames" && [[ "$frames" -gt 0 ]]
}

# Prints "broken" or "ok" for one file. Read-only: it writes nothing but a
# throwaway picture in its own temp folder.
step12_media_check() {
  local file="$1" kind frames tmpdir

  if is_image_media_ext "$file"; then
    kind="image"
  elif is_video_media_ext "$file"; then
    kind="video"
  elif is_audio_media_ext "$file"; then
    kind="audio"
  else
    printf "ok"
    return 0
  fi

  if [[ ! -s "$file" ]]; then
    printf "broken"
    return 0
  fi

  if [[ "$kind" != "audio" ]] && step12_decodes_one_frame "$file" 0:V:0 -frames:v; then
    printf "ok"
    return 0
  fi
  if [[ "$kind" != "image" ]] && step12_decodes_one_frame "$file" 0:a:0 -frames:a; then
    printf "ok"
    return 0
  fi

  if [[ "$kind" == "image" ]]; then
    tmpdir="$(mktemp -d)"
    if sips -s format png "$file" --out "$tmpdir/check.png" >/dev/null 2>&1 && [[ -s "$tmpdir/check.png" ]]; then
      rm -rf "$tmpdir"
      printf "ok"
      return 0
    fi
    rm -rf "$tmpdir"
  fi

  printf "broken"
}

step12_broken_media_tally() {
  if [[ "$1" == "broken" ]]; then
    STEP12_DELETE_FILES+=("$2")
  fi
}

# Every picture, video and audio file is decoded once, several at a time
# (one per core) since nothing is written; the gentle pace checks one at a
# time. The checks finish out of order; step12_collect_delete_candidates
# sorts the list afterwards.
step12_collect_broken_media() {
  local file jobs
  local media=()

  while IFS= read -r -d '' file; do
    if is_image_media_ext "$file" || is_video_media_ext "$file" || is_audio_media_ext "$file"; then
      media+=("$file")
    fi
  done < <(step12_find_all_files)

  if [[ "${#media[@]}" -eq 0 ]]; then
    return 0
  fi

  jobs="$(turbo_width image)"
  if [[ "${RUN_PACE:-normal}" == "gentle" ]]; then
    jobs=1
  fi
  turbo_pool "$jobs" "Step ${CURRENT_STEP} Checking media" step12_media_check step12_broken_media_tally "${media[@]}"
}

# Asked up front from main(), with the other steps' options, so a run is
# decided before it starts. Only the final DELETE gate is left for run time:
# it confirms the actual match list, which earlier steps in the same run can
# still change.
choose_step12_delete_criteria() {
  local input c

  step12_print_delete_menu
  printf "   Pick one or several: 7   1,7   4-6   2,8-9,14\n"
  # 0, "none" or just Enter skips the step: nothing is deleted.
  read -r -p "$(ui_prompt 'Delete options [0 = none]')" input
  while ! step12_parse_delete_choices "$input"; do
    log_warn "${STEP12_CHOICE_ERROR} Choose from 1 through 16, or 0 for none."
    read -r -p "$(ui_prompt 'Delete options [0 = none]')" input
  done

  if [[ "$STEP12_DELETE_CHOICE" == "0" ]]; then
    log_info "Step ${CURRENT_STEP} will be skipped: nothing is deleted."
    return 0
  fi
  for c in $STEP12_DELETE_CHOICE; do
    step12_collect_parameters "$c"
  done
  log_info "Step ${CURRENT_STEP} will delete any file that is: $(step12_delete_choices_label "$STEP12_DELETE_CHOICE")."
  log_warn "Step ${CURRENT_STEP} asks you to type DELETE against the matched files before removing anything."
}

step12_delete_files_recursive() {
  local confirm file
  local total i progress=0
  local deleted=0 missing=0 failed=0

  if [[ -z "${STEP12_DELETE_CHOICE// /}" ]]; then
    log_err "Step ${CURRENT_STEP} has no delete criteria selected."
    return 1
  fi
  if [[ "$STEP12_DELETE_CHOICE" == "0" ]]; then
    log_info "Step ${CURRENT_STEP} skipped: None was chosen, so nothing is deleted."
    return 0
  fi

  step12_collect_delete_candidates "$STEP12_DELETE_CHOICE"

  total=${#STEP12_DELETE_FILES[@]}
  if [[ "$total" -eq 0 ]]; then
    log_warn "No files matched: ${STEP12_DELETE_LABEL}"
    return 0
  fi

  log_warn "Step ${CURRENT_STEP} will permanently delete ${total} file(s): ${STEP12_DELETE_LABEL}"
  printf "   Examples:\n"
  for ((i=0; i<total && i<10; i++)); do
    printf "   %s %s\n" "$G_BULL" "${STEP12_DELETE_FILES[$i]}"
  done
  if [[ "$total" -gt 10 ]]; then
    printf "   %s ...and %d more\n" "$G_BULL" "$((total - 10))"
  fi

  read -r -p "$(ui_prompt 'Type DELETE to permanently delete these files')" confirm
  if [[ "$confirm" != "DELETE" ]]; then
    log_warn "Step ${CURRENT_STEP} cancelled."
    return 0
  fi

  for ((i=0; i<total; i++)); do
    file="${STEP12_DELETE_FILES[$i]}"
    if [[ ! -e "$file" ]]; then
      missing=$((missing + 1))
    elif rm -f -- "$file"; then
      deleted=$((deleted + 1))
    else
      failed=$((failed + 1))
      log_err "Delete failed: $file"
    fi
    progress=$((progress + 1))
    progress_draw "Step ${CURRENT_STEP} Delete" "$progress" "$total"
  done

  step12_remove_emptied_folders

  log_info "Step ${CURRENT_STEP} recursive delete summary:"
  summary_item "Criteria" "$STEP12_DELETE_LABEL"
  summary_item "Deleted" "$deleted"
  summary_item "Already missing" "$missing"
  summary_item "Failed" "$failed"
  summary_item "Empty folders removed" "$STEP12_FOLDERS_REMOVED"
}

# After the delete, the folders it left empty go too: from each deleted
# file's folder upward, a folder with nothing left in it but Finder's
# .DS_Store is removed, stopping at the first one that still holds anything.
# Only folders this delete emptied are touched -- a folder that was already
# empty before the step ran is the empty-item quarantine's business (step 4),
# not this one's. rmdir refuses a folder with anything in it, so a folder is
# never removed with content inside.
STEP12_FOLDERS_REMOVED=0

step12_folder_is_empty_but_ds_store() {
  [[ -z "$(find "$1" -mindepth 1 -maxdepth 1 ! -name .DS_Store -print -quit 2>/dev/null)" ]]
}

step12_remove_emptied_folders() {
  local file dir
  STEP12_FOLDERS_REMOVED=0
  for file in "${STEP12_DELETE_FILES[@]+"${STEP12_DELETE_FILES[@]}"}"; do
    [[ -e "$file" ]] && continue
    dir="$(dirname "$file")"
    while [[ -n "$dir" && "$dir" != "." && "$dir" != "/" && -d "$dir" ]]; do
      if ! step12_folder_is_empty_but_ds_store "$dir"; then
        break
      fi
      rm -f -- "$dir/.DS_Store"
      if ! rmdir -- "$dir" 2>/dev/null; then
        break
      fi
      STEP12_FOLDERS_REMOVED=$((STEP12_FOLDERS_REMOVED + 1))
      dir="$(dirname "$dir")"
    done
  done
}

# ── Step 12: VHS look (ntsc-rs) ──────────────────────────────────────
# Standalone predecessor: safekeeping/VHS.sh. Images and MP4s are resized
# to a chosen height, run through the NTSC/VHS filter, then written back
# over the original. Stills render one frame of the effect instead of a
# throwaway 3-second video; the filter itself does the resize.

is_step13_vhs_height() {
  local h="$1" x
  for x in "${STEP13_VHS_HEIGHTS[@]+"${STEP13_VHS_HEIGHTS[@]}"}"; do
    if [[ "$x" == "$h" ]]; then
      return 0
    fi
  done
  return 1
}

choose_step13_vhs_scale() {
  local choice default_choice="" i=1 h count
  count=${#STEP13_VHS_HEIGHTS[@]}

  for h in "${STEP13_VHS_HEIGHTS[@]+"${STEP13_VHS_HEIGHTS[@]}"}"; do
    if [[ "$h" == "$STEP13_VHS_HEIGHT" ]]; then
      default_choice="$i"
      break
    fi
    i=$((i + 1))
  done
  if [[ -z "$default_choice" ]]; then
    default_choice=1
  fi

  ui_section "STEP ${CURRENT_STEP} OPTIONS  -  VHS EFFECT"
  printf "   How tall should each picture be?\n"
  i=1
  for h in "${STEP13_VHS_HEIGHTS[@]+"${STEP13_VHS_HEIGHTS[@]}"}"; do
    printf "   %2d  %s\n" "$i" "$h"
    i=$((i + 1))
  done
  printf "   %2s  %s\n" "T" "Test: render the first three files at every height, then ask again"
  read -r -p "$(ui_prompt "Height [${default_choice}]")" choice
  choice="${choice:-$default_choice}"
  while true; do
    case "$choice" in
      t|T|test|Test|TEST)
        step13_vhs_height_test || true
        printf "\n"
        read -r -p "$(ui_prompt "Height [${default_choice}]")" choice
        choice="${choice:-$default_choice}"
        continue
        ;;
    esac
    if is_int "$choice" && [[ "$choice" -ge 1 && "$choice" -le "$count" ]]; then
      STEP13_VHS_HEIGHT="${STEP13_VHS_HEIGHTS[$((choice - 1))]}"
      break
    fi
    if is_step13_vhs_height "$choice"; then
      STEP13_VHS_HEIGHT="$choice"
      break
    fi
    log_warn "Choose a number from 1 through ${count}, or T to test."
    read -r -p "$(ui_prompt "Height [${default_choice}]")" choice
    choice="${choice:-$default_choice}"
  done
  log_info "Step ${CURRENT_STEP} VHS height set to ${STEP13_VHS_HEIGHT}px."
}

# ── How wide to open a pool ───────────────────────────────────────────
# Two numbers decide it, and both are read from the machine rather than
# guessed: how many cores are worth scheduling on, and how much memory there
# is to hold that many jobs at once. Step 12 and step 15 both size their ultra
# pools off these.

machine_cpu_total() {
  local n=""
  if command -v sysctl >/dev/null 2>&1; then
    n="$(sysctl -n hw.logicalcpu 2>/dev/null || true)"
  fi
  if ! is_int "${n:-}"; then
    n="$(getconf _NPROCESSORS_ONLN 2>/dev/null || true)"
  fi
  if ! is_int "${n:-}" || [[ "$n" -lt 1 ]]; then
    n=4
  fi
  printf "%s" "$n"
}

machine_mem_gb() {
  local bytes=""
  if command -v sysctl >/dev/null 2>&1; then
    bytes="$(sysctl -n hw.memsize 2>/dev/null || true)"
  fi
  if ! is_int "${bytes:-}" || [[ "$bytes" -lt 1073741824 ]]; then
    printf "8"
    return 0
  fi
  printf "%s" "$(( bytes / 1073741824 ))"
}

# How many files ultra keeps in flight. Both numbers were measured rather than
# reasoned about, on an M4 Pro (10 performance + 4 efficiency cores, 48 GB),
# by timing the real pipeline over a fixed set at every width:
#
#   images   1 job 20.0s | 5 jobs 4.5s | 10 jobs 3.4s | *14 jobs 2.6s* | 16 jobs 2.9s
#   videos   1 job 57.2s | 2 jobs 31.7s | 4 jobs 19.8s | *6 jobs 16.1s* | 10 jobs 18.4s
#
# Two things came out of that, and both contradict the obvious guess.
#
# An image job is nearly *serial* — 0.73s wall for 0.83s of CPU, split evenly
# between an ffmpeg decode, a single-frame ntsc-rs render and an encode, none
# of which threads far. So the right width is one job per logical core, not
# per pair of them, and the efficiency cores must be counted in: they are
# slower per job, but a short single-threaded job on a slow core is still
# throughput, and the peak sits exactly at the full core count.
#
# A video job self-parallelizes to about 2x (5.2s wall for 10.4s of CPU),
# since the ntsc-rs pass and the x264 re-encode both thread. Divide the
# machine by that and the peak lands at half the cores, which is what the
# sweep found: 6 measured best and 7 was within noise of it.
#
# Past the peak both curves turn back up — 16 image jobs are slower than 14,
# 10 video jobs slower than 6 — which is the whole reason this is a measured
# number and not simply "as many as possible".
step13_vhs_ultra_jobs() {
  local kind="$1" jobs cores mem mem_cap override

  cores="$(machine_cpu_total)"
  mem="$(machine_mem_gb)"

  # The memory caps come from measured peak RSS per job — 192 MB for an image,
  # 537 MB for a video, on 1080p sources — budgeted at 1 GB and 2 GB so a 4K
  # source has room. On any machine with memory to match its cores neither cap
  # binds; they are here so a small one degrades instead of swapping.
  if [[ "$kind" == "video" ]]; then
    override="${STEP13_VHS_ULTRA_VIDEO_JOBS:-0}"
    jobs=$(( cores / 2 ))
    mem_cap=$(( mem / 2 ))
  else
    override="${STEP13_VHS_ULTRA_IMAGE_JOBS:-0}"
    jobs="$cores"
    mem_cap="$mem"
  fi

  if is_int "$override" && [[ "$override" -gt 0 ]]; then
    printf "%s" "$override"
    return 0
  fi

  # Two is the floor: ultra that runs one file at a time is just fast.
  if [[ "$jobs" -lt 2 ]]; then jobs=2; fi
  if [[ "$mem_cap" -lt 2 ]]; then mem_cap=2; fi
  if [[ "$jobs" -gt "$mem_cap" ]]; then jobs="$mem_cap"; fi
  if [[ "$jobs" -gt "$STEP13_VHS_ULTRA_MAX_JOBS" ]]; then
    jobs="$STEP13_VHS_ULTRA_MAX_JOBS"
  fi
  printf "%s" "$jobs"
}

# Each job is told how many threads it may use, so the slots add up to the
# machine instead of every one of them trying to take the whole of it. That
# is the difference between ultra being wider and ultra being slower than
# fast: N jobs each spawning a core's worth of threads is N times the
# contention for the same work.
step13_vhs_ultra_threads() {
  local jobs="$1" cores threads
  cores="$(machine_cpu_total)"
  if ! is_int "$jobs" || [[ "$jobs" -lt 1 ]]; then
    jobs=1
  fi
  threads=$(( cores / jobs ))
  if [[ "$threads" -lt 1 ]]; then threads=1; fi
  printf "%s" "$threads"
}

# Run a command at background priority so slow mode does not fight the rest
# of the machine. Children inherit the policy.
step13_vhs_low_priority() {
  if command -v taskpolicy >/dev/null 2>&1; then
    nice -n 19 taskpolicy -b -d throttle \
      env RAYON_NUM_THREADS=1 OMP_NUM_THREADS=1 MAGICK_THREAD_LIMIT=1 "$@"
  else
    nice -n 19 env RAYON_NUM_THREADS=1 OMP_NUM_THREADS=1 MAGICK_THREAD_LIMIT=1 "$@"
  fi
}

step13_vhs_run() {
  case "${STEP13_VHS_PACE:-fast}" in
    slow)
      step13_vhs_low_priority "$@"
      ;;
    ultra)
      env "RAYON_NUM_THREADS=${STEP13_VHS_JOB_THREADS:-1}" \
          "OMP_NUM_THREADS=${STEP13_VHS_JOB_THREADS:-1}" \
          "MAGICK_THREAD_LIMIT=${STEP13_VHS_JOB_THREADS:-1}" "$@"
      ;;
    *)
      "$@"
      ;;
  esac
}

step13_vhs_ffmpeg() {
  case "${STEP13_VHS_PACE:-fast}" in
    slow)
      step13_vhs_run ffmpeg -nostdin -hide_banner -loglevel error -y \
        -threads 1 -filter_threads 1 "$@"
      ;;
    ultra)
      ffmpeg -nostdin -hide_banner -loglevel error -y \
        -threads "${STEP13_VHS_JOB_THREADS:-2}" \
        -filter_threads "${STEP13_VHS_JOB_THREADS:-2}" "$@"
      ;;
    *)
      ffmpeg -nostdin -hide_banner -loglevel error -y "$@"
      ;;
  esac
}

step13_vhs_scale_filter() {
  if [[ "${STEP13_VHS_PACE:-fast}" == "slow" ]]; then
    printf "bilinear"
  else
    printf "bicubic"
  fi
}

step13_vhs_rest() {
  if [[ "${STEP13_VHS_PACE:-fast}" == "slow" ]]; then
    sleep 0.5
  fi
}

step13_write_vhs_preset() {
  local dest="$1"
  cat > "$dest" << 'EOF'
{"random_seed":0,"use_field":4,"filter_type":1,"input_luma_filter":2,"chroma_lowpass_in":2,"composite_preemphasis":1.0,"composite_noise":true,"composite_noise_intensity":0.05,"composite_noise_frequency":0.5,"composite_noise_detail":1,"snow_intensity":0.00025,"snow_anisotropy":0.5,"video_scanline_phase_shift":2,"video_scanline_phase_shift_offset":0,"chroma_demodulation":1,"luma_smear":0.455,"head_switching":false,"head_switching_height":8,"head_switching_offset":3,"head_switching_horizontal_shift":72.0,"head_switching_start_mid_line":true,"head_switching_mid_line_position":0.95,"head_switching_mid_line_jitter":0.03,"tracking_noise":false,"tracking_noise_height":12,"tracking_noise_wave_intensity":15.0,"tracking_noise_snow_intensity":0.025,"tracking_noise_snow_anisotropy":0.25,"tracking_noise_noise_intensity":0.25,"ringing":true,"ringing_frequency":0.45,"ringing_power":4.0,"ringing_scale":4.0,"luma_noise":true,"luma_noise_intensity":0.01,"luma_noise_frequency":0.5,"luma_noise_detail":1,"chroma_noise":true,"chroma_noise_intensity":0.1,"chroma_noise_frequency":0.05,"chroma_noise_detail":2,"chroma_phase_error":0.0,"chroma_phase_noise_intensity":0.001,"chroma_delay_horizontal":0.0,"chroma_delay_vertical":0,"vhs_settings":true,"vhs_tape_speed":2,"vhs_chroma_loss":0.000025,"vhs_sharpen_enabled":true,"vhs_sharpen":0.25,"vhs_sharpen_frequency":1.0,"vhs_edge_wave_enabled":true,"vhs_edge_wave":0.5,"vhs_edge_wave_speed":4.0,"vhs_edge_wave_frequency":0.05,"vhs_edge_wave_detail":2,"vhs_chroma_vert_blend":false,"chroma_lowpass_out":2,"scale_settings":true,"bandwidth_scale":1.0,"vertical_scale":1.0,"scale_with_video_size":false,"version":1}
EOF
}

# Expand TV-range filter output to full computer range and force even
# width/height so H.264 / JPEG / AVIF will take the frame.
STEP13_VHS_VF="scale=in_range=tv:out_range=pc,scale=trunc(iw/2)*2:trunc(ih/2)*2"

step13_vhs_process_image() {
  local file="$1"
  local height="$2"
  local ntsc="$3"
  local preset="$4"
  local workdir="$5"
  local ext src_png vhs_png final

  ext="$(printf "%s" "${file##*.}" | tr '[:upper:]' '[:lower:]')"
  src_png="${workdir}/in.png"
  vhs_png="${workdir}/vhs.png"
  final="${workdir}/out.${ext}"
  rm -f "$src_png" "$vhs_png" "$final"

  if ! step13_vhs_ffmpeg -i "$file" -frames:v 1 "$src_png" \
     || [[ ! -s "$src_png" ]]; then
    return 1
  fi

  if ! step13_vhs_run "$ntsc" -i "$src_png" -o "$vhs_png" -p "$preset" -y \
        --codec png --single-frame-time 00:01.50 --duration 00:02.00 --fps 24 \
        --scale "$height" --scale-filter "$(step13_vhs_scale_filter)" --compression-level 1 \
        >/dev/null 2>&1 \
     || [[ ! -s "$vhs_png" ]]; then
    return 1
  fi

  case "$ext" in
    jpg|jpeg)
      if ! step13_vhs_ffmpeg -i "$vhs_png" \
            -vf "$STEP13_VHS_VF" -frames:v 1 -q:v 2 "$final" \
         || [[ ! -s "$final" ]]; then
        return 1
      fi
      ;;
    png)
      if ! step13_vhs_ffmpeg -i "$vhs_png" \
            -vf "$STEP13_VHS_VF" -frames:v 1 "$final" \
         || [[ ! -s "$final" ]]; then
        return 1
      fi
      ;;
    avif)
      if command -v avifenc >/dev/null 2>&1; then
        if ! step13_vhs_ffmpeg -i "$vhs_png" \
              -vf "$STEP13_VHS_VF" -frames:v 1 "${workdir}/pc.png" \
           || [[ ! -s "${workdir}/pc.png" ]]; then
          return 1
        fi
        case "${STEP13_VHS_PACE:-fast}" in
          slow)
            if ! step13_vhs_run avifenc -j 1 -q 70 -s 6 "${workdir}/pc.png" "$final" >/dev/null 2>&1 \
               || [[ ! -s "$final" ]]; then
              return 1
            fi
            ;;
          ultra)
            if ! step13_vhs_run avifenc -j "${STEP13_VHS_JOB_THREADS:-2}" -q 70 -s 6 "${workdir}/pc.png" "$final" >/dev/null 2>&1 \
               || [[ ! -s "$final" ]]; then
              return 1
            fi
            ;;
          *)
            if ! avifenc -q 70 -s 6 "${workdir}/pc.png" "$final" >/dev/null 2>&1 \
               || [[ ! -s "$final" ]]; then
              return 1
            fi
            ;;
        esac
      else
        if ! step13_vhs_ffmpeg -i "$vhs_png" \
              -vf "$STEP13_VHS_VF" -frames:v 1 -q:v 2 "$final" \
           || [[ ! -s "$final" ]]; then
          return 1
        fi
      fi
      ;;
    *)
      return 1
      ;;
  esac

  mv -f "$final" "$file"
  rm -f "$src_png" "$vhs_png" "${workdir}/pc.png"
  return 0
}

step13_vhs_process_video() {
  local file="$1"
  local height="$2"
  local ntsc="$3"
  local preset="$4"
  local workdir="$5"
  local vhs_mp4 final

  vhs_mp4="${workdir}/vhs.mp4"
  final="${workdir}/out.mp4"
  rm -f "$vhs_mp4" "$final"

  if ! step13_vhs_run "$ntsc" -i "$file" -o "$vhs_mp4" -p "$preset" -y \
        --scale "$height" --scale-filter "$(step13_vhs_scale_filter)" \
        --quality 40 --encoding-speed 8 --chroma-subsampling \
        >/dev/null 2>&1 \
     || [[ ! -s "$vhs_mp4" ]]; then
    return 1
  fi

  if step13_vhs_ffmpeg -i "$vhs_mp4" \
        -map 0:v:0 -map 0:a? \
        -vf "$STEP13_VHS_VF" \
        -c:v libx264 -crf 18 -pix_fmt yuv420p -color_range pc \
        -c:a copy -movflags +faststart "$final" \
     && [[ -s "$final" ]]; then
    mv -f "$final" "$file"
    rm -f "$vhs_mp4"
    return 0
  fi

  rm -f "$final"
  if step13_vhs_ffmpeg -i "$vhs_mp4" \
        -map 0:v:0 -map 0:a? \
        -vf "$STEP13_VHS_VF" \
        -c:v libx264 -crf 18 -pix_fmt yuv420p -color_range pc \
        -c:a aac -b:a 192k -movflags +faststart "$final" \
     && [[ -s "$final" ]]; then
    mv -f "$final" "$file"
    rm -f "$vhs_mp4"
    return 0
  fi

  rm -f "$vhs_mp4" "$final"
  return 1
}

# Ultra pace: keep several files in flight at once.
#
# Bash 3.2 (the macOS system bash this may run under) has no `wait -n`, so the
# pool is polled rather than woken: each slot holds one child pid, its own
# scratch folder — the per-file temp names are fixed, so two slots sharing one
# would overwrite each other mid-render — and a status file the child writes
# its exit code into, since a child cannot reach the parent's counters. A
# child that dies without writing one is counted as a failure, which is what
# an out-of-memory kill looks like from here.
#
# Sets STEP13_VHS_POOL_DONE / STEP13_VHS_POOL_FAILED for the caller.
step13_vhs_run_pool() {
  local kind="$1" jobs="$2" workdir="$3" ntsc="$4" preset="$5"
  local base="$6" grand_total="$7"
  shift 7
  local files=( "$@" )
  local count=${#files[@]}
  local next=0 finished=0 reaped slot pid rc file slotdir statusfile display
  local pids=() slotfiles=()
  local plabel="Step ${CURRENT_STEP} VHS"

  if [[ "$kind" == "test" ]]; then
    plabel="Step ${CURRENT_STEP} height test"
  fi

  STEP13_VHS_POOL_DONE=0
  STEP13_VHS_POOL_FAILED=0
  if [[ "$count" -eq 0 ]]; then
    return 0
  fi

  # No point opening more slots than there are files to put in them.
  if [[ "$jobs" -gt "$count" ]]; then
    jobs="$count"
  fi
  if [[ "$jobs" -lt 1 ]]; then
    jobs=1
  fi
  STEP13_VHS_JOB_THREADS="$(step13_vhs_ultra_threads "$jobs")"

  for (( slot=0; slot<jobs; slot++ )); do
    pids[$slot]=0
    slotfiles[$slot]=""
    mkdir -p "${workdir}/slot${slot}"
  done

  while [[ "$finished" -lt "$count" ]]; do
    # Fill every free slot.
    for (( slot=0; slot<jobs; slot++ )); do
      if [[ "${pids[$slot]}" -ne 0 ]]; then
        continue
      fi
      if [[ "$next" -ge "$count" ]]; then
        break
      fi
      file="${files[$next]}"
      next=$(( next + 1 ))
      slotdir="${workdir}/slot${slot}"
      statusfile="${slotdir}/status"
      rm -f "$statusfile"
      (
        rc=0
        case "$kind" in
          video)
            step13_vhs_process_video "$file" "$STEP13_VHS_HEIGHT" "$ntsc" "$preset" "$slotdir" || rc=$?
            ;;
          test)
            # A test item is "<height>|<path>": one pool renders the sample at
            # every height at once, so the height cannot come from the global.
            step13_vhs_process_image "${file#*|}" "${file%%|*}" "$ntsc" "$preset" "$slotdir" || rc=$?
            ;;
          *)
            step13_vhs_process_image "$file" "$STEP13_VHS_HEIGHT" "$ntsc" "$preset" "$slotdir" || rc=$?
            ;;
        esac
        printf "%s" "$rc" > "$statusfile"
        exit 0
      ) >/dev/null 2>&1 &
      pids[$slot]=$!
      slotfiles[$slot]="$file"
    done

    # Collect whatever has landed.
    reaped=0
    for (( slot=0; slot<jobs; slot++ )); do
      pid="${pids[$slot]}"
      if [[ "$pid" -eq 0 ]]; then
        continue
      fi
      if kill -0 "$pid" 2>/dev/null; then
        continue
      fi
      wait "$pid" >/dev/null 2>&1 || true
      statusfile="${workdir}/slot${slot}/status"
      rc=1
      if [[ -s "$statusfile" ]]; then
        rc="$(cat "$statusfile" 2>/dev/null || printf "1")"
      fi
      if ! is_int "$rc"; then
        rc=1
      fi
      if [[ "$rc" -eq 0 ]]; then
        STEP13_VHS_POOL_DONE=$(( STEP13_VHS_POOL_DONE + 1 ))
      else
        STEP13_VHS_POOL_FAILED=$(( STEP13_VHS_POOL_FAILED + 1 ))
        display="${slotfiles[$slot]}"
        if [[ "$kind" == "test" ]]; then
          display="${display#*|}"
        fi
        log_err "VHS effect failed: $display"
      fi
      pids[$slot]=0
      slotfiles[$slot]=""
      finished=$(( finished + 1 ))
      reaped=1
      progress_draw "$plabel" "$(( base + finished ))" "$grand_total"
    done

    if [[ "$reaped" -eq 0 && "$finished" -lt "$count" ]]; then
      sleep 0.2
    fi
  done

  for (( slot=0; slot<jobs; slot++ )); do
    rm -rf "${workdir}/slot${slot}"
  done
  return 0
}

# The height prompt's Test option: render the first three files of the set at
# every height into a folder of their own, so the choice is made by looking
# instead of by guessing what 800 means for this particular material.
#
# It is real work where every other choose_* option is only a question, which
# is a deliberate exception rather than an oversight: what it produces is the
# answer to the question being asked one line further down, and after the
# Proceed? gate would be far too late to be of any use. Nothing outside the
# test folder is touched — the samples are copies, and the originals are never
# opened for writing.
step13_vhs_height_test() {
  local ntsc preset workdir root saved_pace
  local sample=() stills=() items=()
  local file base ext name h i=0 n=0 total

  if ! ntsc="$(find_ntsc_rs_command)"; then
    log_err "ntsc-rs-cli not found. Install the ntsc-rs app in /Applications."
    return 1
  fi

  root="./${VHS_TEST_FOLDER_NAME}"

  # The same finds, in the same order, that the step itself walks, so the
  # sample really is the first three files of the run rather than three
  # arbitrary ones.
  while IFS= read -r -d '' file; do
    sample+=("$file")
    n=$((n + 1))
    if [[ "$n" -ge 3 ]]; then break; fi
  done < <(
    find . \( -path "./${EMPTY_ITEMS_BUCKET_NAME}" -o -path "./${SIMILAR_ITEMS_BUCKET_NAME}" \
              -o -path "./${VHS_TEST_FOLDER_NAME}" -o -path "./${JXL_ORIGINALS_FOLDER_NAME}" \
              -o -path "./.local-gallery" -o -path "./.git" \) -prune -o \
      -type f \( -iname "*.png" -o -iname "*.jpg" -o -iname "*.jpeg" -o -iname "*.avif" \) \
      ! -name "*_temp*" ! -name "*_scaled_temp*" ! -name "*_vhs_temp*" ! -name "*_final_temp*" \
      -print0
  )

  if [[ "$n" -lt 3 ]]; then
    while IFS= read -r -d '' file; do
      sample+=("$file")
      n=$((n + 1))
      if [[ "$n" -ge 3 ]]; then break; fi
    done < <(
      find . \( -path "./${EMPTY_ITEMS_BUCKET_NAME}" -o -path "./${SIMILAR_ITEMS_BUCKET_NAME}" \
                -o -path "./${VHS_TEST_FOLDER_NAME}" -o -path "./${JXL_ORIGINALS_FOLDER_NAME}" \
                -o -path "./.local-gallery" -o -path "./.git" \) -prune -o \
        -type f -iname "*.mp4" \
        ! -name "*_temp*" ! -name "*_scaled_temp*" ! -name "*_vhs_temp*" ! -name "*_final_temp*" \
        -print0
    )
  fi

  if [[ "$n" -eq 0 ]]; then
    log_warn "No images or MP4 videos here to test with."
    return 1
  fi

  mkdir -p "${root}/original"

  # A video is sampled as a single frame. The question a height answers is
  # what the picture looks like at that size, and a still answers it exactly
  # as well as a clip would — where re-encoding three videos twelve times over
  # would take long enough that nobody would run the test twice.
  for file in "${sample[@]+"${sample[@]}"}"; do
    i=$((i + 1))
    base="$(basename "$file")"
    ext="$(printf "%s" "${base##*.}" | tr '[:upper:]' '[:lower:]')"
    if [[ "$ext" == "mp4" ]]; then
      name="$(printf "%02d_%s.png" "$i" "${base%.*}")"
      if ! ffmpeg -nostdin -hide_banner -loglevel error -y \
            -i "$file" -frames:v 1 "${root}/original/${name}" >/dev/null 2>&1; then
        log_warn "Could not read a frame from: $file"
        continue
      fi
    else
      name="$(printf "%02d_%s" "$i" "$base")"
      if ! cp -f "$file" "${root}/original/${name}"; then
        log_warn "Could not copy: $file"
        continue
      fi
    fi
    stills+=("$name")
  done

  if [[ "${#stills[@]}" -eq 0 ]]; then
    log_warn "None of the sample files could be read."
    return 1
  fi

  for h in "${STEP13_VHS_HEIGHTS[@]+"${STEP13_VHS_HEIGHTS[@]}"}"; do
    rm -rf "${root}/${h}"
    mkdir -p "${root}/${h}"
    for name in "${stills[@]+"${stills[@]}"}"; do
      cp -f "${root}/original/${name}" "${root}/${h}/${name}"
      items+=("${h}|${root}/${h}/${name}")
    done
  done

  workdir="$(mktemp -d "${TMPDIR:-/tmp}/local_gallery_vhs_test.XXXXXX")"
  preset="${workdir}/preset.json"
  step13_write_vhs_preset "$preset"

  total=${#items[@]}
  log_info "Rendering ${#stills[@]} file(s) at ${#STEP13_VHS_HEIGHTS[@]} heights: $total renders."

  # Run wide whatever pace the step is set to. The pace is a choice about how
  # hard to lean on the machine during a long unattended run; this is a short
  # one with somebody sitting in front of it waiting for the answer.
  saved_pace="${STEP13_VHS_PACE:-fast}"
  STEP13_VHS_PACE="ultra"
  step13_vhs_run_pool test "$(step13_vhs_ultra_jobs image)" "$workdir" \
    "$ntsc" "$preset" 0 "$total" "${items[@]}"
  STEP13_VHS_PACE="$saved_pace"
  rm -rf "$workdir"

  log_info "Height test written to ${VHS_TEST_FOLDER_NAME}/"
  summary_item "Files sampled" "${#stills[@]}"
  summary_item "Heights" "${#STEP13_VHS_HEIGHTS[@]}"
  summary_item "Rendered" "$STEP13_VHS_POOL_DONE"
  summary_item "Failed" "$STEP13_VHS_POOL_FAILED"
  summary_item "Untouched copies in" "${VHS_TEST_FOLDER_NAME}/original"

  if [[ "${UI_TTY:-0}" -eq 1 ]] && command -v open >/dev/null 2>&1; then
    open "$root" >/dev/null 2>&1 || true
  fi
  return 0
}

step13_apply_vhs_effect() {
  local images=() videos=()
  local file ntsc preset workdir
  local i total all_total=0 all_done=0
  local img_done=0 img_failed=0
  local vid_done=0 vid_failed=0
  local image_jobs=1 video_jobs=1

  if ! ntsc="$(find_ntsc_rs_command)"; then
    log_err "ntsc-rs-cli not found. Install the ntsc-rs app in /Applications."
    return 1
  fi

  workdir="$(mktemp -d "${TMPDIR:-/tmp}/local_gallery_vhs.XXXXXX")"
  preset="${workdir}/preset.json"
  step13_write_vhs_preset "$preset"

  while IFS= read -r -d '' file; do
    images+=("$file")
  done < <(
    find . \( -path "./${EMPTY_ITEMS_BUCKET_NAME}" -o -path "./${SIMILAR_ITEMS_BUCKET_NAME}" \
              -o -path "./${VHS_TEST_FOLDER_NAME}" -o -path "./${JXL_ORIGINALS_FOLDER_NAME}" \
              -o -path "./.local-gallery" -o -path "./.git" \) -prune -o \
      -type f \( -iname "*.png" -o -iname "*.jpg" -o -iname "*.jpeg" -o -iname "*.avif" \) \
      ! -name "*_temp*" ! -name "*_scaled_temp*" ! -name "*_vhs_temp*" ! -name "*_final_temp*" \
      -print0
  )

  while IFS= read -r -d '' file; do
    videos+=("$file")
  done < <(
    find . \( -path "./${EMPTY_ITEMS_BUCKET_NAME}" -o -path "./${SIMILAR_ITEMS_BUCKET_NAME}" \
              -o -path "./${VHS_TEST_FOLDER_NAME}" -o -path "./${JXL_ORIGINALS_FOLDER_NAME}" \
              -o -path "./.local-gallery" -o -path "./.git" \) -prune -o \
      -type f -iname "*.mp4" \
      ! -name "*_temp*" ! -name "*_scaled_temp*" ! -name "*_vhs_temp*" ! -name "*_final_temp*" \
      -print0
  )

  all_total=$(( ${#images[@]} + ${#videos[@]} ))
  if [[ "$all_total" -eq 0 ]]; then
    rm -rf "$workdir"
    log_warn "No images or MP4 videos found for the VHS effect."
    return 0
  fi

  case "${STEP13_VHS_PACE:-fast}" in
    slow)
      log_info "Applying VHS look to $all_total file(s) at height ${STEP13_VHS_HEIGHT}px, slow (one at a time, easy on the computer)."
      ;;
    ultra)
      image_jobs="$(step13_vhs_ultra_jobs image)"
      video_jobs="$(step13_vhs_ultra_jobs video)"
      log_info "Applying VHS look to $all_total file(s) at height ${STEP13_VHS_HEIGHT}px, ultra (${image_jobs} pictures or ${video_jobs} videos at a time)."
      ;;
    *)
      log_info "Applying VHS look to $all_total file(s) at height ${STEP13_VHS_HEIGHT}px, fast."
      ;;
  esac

  # The two kinds are run in separate passes, ultra included: their pools are
  # sized differently, and mixing them would put a video's whole re-encode in
  # a slot sized for a still.
  total=${#images[@]}
  if [[ "$total" -gt 0 ]]; then
    if [[ "${STEP13_VHS_PACE:-fast}" == "ultra" ]]; then
      step13_vhs_run_pool image "$image_jobs" "$workdir" "$ntsc" "$preset" \
        "$all_done" "$all_total" "${images[@]}"
      img_done="$STEP13_VHS_POOL_DONE"
      img_failed="$STEP13_VHS_POOL_FAILED"
      all_done=$(( all_done + total ))
    else
      for (( i=0; i<total; i++ )); do
        file="${images[$i]}"
        if step13_vhs_process_image "$file" "$STEP13_VHS_HEIGHT" "$ntsc" "$preset" "$workdir"; then
          img_done=$((img_done + 1))
        else
          img_failed=$((img_failed + 1))
          log_err "VHS effect failed: $file"
        fi
        all_done=$((all_done + 1))
        progress_draw "Step ${CURRENT_STEP} VHS" "$all_done" "$all_total"
        if [[ "$all_done" -lt "$all_total" ]]; then
          step13_vhs_rest
        fi
      done
    fi
  fi

  total=${#videos[@]}
  if [[ "$total" -gt 0 ]]; then
    if [[ "${STEP13_VHS_PACE:-fast}" == "ultra" ]]; then
      step13_vhs_run_pool video "$video_jobs" "$workdir" "$ntsc" "$preset" \
        "$all_done" "$all_total" "${videos[@]}"
      vid_done="$STEP13_VHS_POOL_DONE"
      vid_failed="$STEP13_VHS_POOL_FAILED"
      all_done=$(( all_done + total ))
    else
      for (( i=0; i<total; i++ )); do
        file="${videos[$i]}"
        if step13_vhs_process_video "$file" "$STEP13_VHS_HEIGHT" "$ntsc" "$preset" "$workdir"; then
          vid_done=$((vid_done + 1))
        else
          vid_failed=$((vid_failed + 1))
          log_err "VHS effect failed: $file"
        fi
        all_done=$((all_done + 1))
        progress_draw "Step ${CURRENT_STEP} VHS" "$all_done" "$all_total"
        if [[ "$all_done" -lt "$all_total" ]]; then
          step13_vhs_rest
        fi
      done
    fi
  fi

  rm -rf "$workdir"

  log_info "Step ${CURRENT_STEP} VHS summary:"
  summary_item "Height" "${STEP13_VHS_HEIGHT}px"
  if [[ "${STEP13_VHS_PACE:-fast}" == "ultra" ]]; then
    summary_item "Pace" "ultra (${image_jobs} pictures / ${video_jobs} videos at a time)"
  else
    summary_item "Pace" "$STEP13_VHS_PACE"
  fi
  summary_item "Images processed" "$img_done"
  summary_item "Images failed" "$img_failed"
  summary_item "Videos processed" "$vid_done"
  summary_item "Videos failed" "$vid_failed"
}

# ── Step 13: colour grade ─────────────────────────────────────────────
#
# Five dials, each a percentage from -100 to 100, zero meaning "leave it
# alone". They are the gallery app's own filter controls under the same
# names, computed the same way and applied in the same order, so a grade set
# here lands on the pixels the app would have shown for the same numbers.
#
# No new tool. Every one of the five is a linear operation on the pixel, and
# ffmpeg — already required by half this script — can carry all five in three
# filters. See color_grade_filter_chain for the arithmetic.

color_grade_percent_valid() {
  local v="${1:-}"
  [[ "$v" =~ ^[+-]?[0-9]+$ ]] || return 1
  v="${v#+}"
  [[ "$v" -ge -100 && "$v" -le 100 ]]
}

# Build the ffmpeg filter chain for the five dials. Prints nothing at all when
# every dial is at zero, which is how the step knows there is no work.
#
# The app's pipeline, in the app's order:
#
#   brightness   c *= 1 + b
#   contrast     c  = (c - 0.5) * (1 + k) + 0.5
#   saturation   c  = luma + (c - luma) * (1 + s),  luma is Rec.709
#   temperature  c *= (1 + t*0.22, 1 + t*0.05, 1 - t*0.24), and then the luma
#                the tint just cost is added back, so only the colour moves
#   hue          the standard hue-rotation matrix, in degrees
#
# A percentage maps to the app's own amount directly: +10% saturation is the
# app's 0.10, and hue shift takes a percentage of a half turn, so -100%/+100%
# is the whole colour wheel. The zero end of each dial is the meaningful one
# and is the same in both directions -- -100% is black, flat grey, greyscale,
# fully cold, half a turn back.
#
# Three filters carry it. Brightness is a diagonal mixer. Contrast is an
# affine ramp, which colorlevels does -- raising it moves the input levels in,
# lowering it moves the output levels in, because doing either the other way
# round would need a level outside 0..1. Saturation, temperature and hue are
# each a 3x3 matrix (temperature included: the luma it adds back is a linear
# function of the pixel), so their product is one more mixer.
color_grade_filter_chain() {
  awk -v b="$COLOR_GRADE_BRIGHTNESS" -v k="$COLOR_GRADE_CONTRAST" \
      -v s="$COLOR_GRADE_SATURATION" -v t="$COLOR_GRADE_TEMPERATURE" \
      -v hp="$COLOR_GRADE_HUE" '
    function levels(imn, imx, omn, omx) {
      return sprintf("colorlevels=rimin=%.6f:gimin=%.6f:bimin=%.6f" \
                     ":rimax=%.6f:gimax=%.6f:bimax=%.6f" \
                     ":romin=%.6f:gomin=%.6f:bomin=%.6f" \
                     ":romax=%.6f:gomax=%.6f:bomax=%.6f",
                     imn, imn, imn, imx, imx, imx, omn, omn, omn, omx, omx, omx)
    }
    function mixer(A,   i, j) {
      return sprintf("colorchannelmixer=rr=%.6f:rg=%.6f:rb=%.6f" \
                     ":gr=%.6f:gg=%.6f:gb=%.6f:br=%.6f:bg=%.6f:bb=%.6f",
                     A[0, 0], A[0, 1], A[0, 2],
                     A[1, 0], A[1, 1], A[1, 2],
                     A[2, 0], A[2, 1], A[2, 2])
    }
    function matmul(A, B, R,   i, j, n) {
      for (i = 0; i < 3; i++) for (j = 0; j < 3; j++) {
        R[i, j] = 0
        for (n = 0; n < 3; n++) R[i, j] += A[i, n] * B[n, j]
      }
    }
    function copymat(A, R,   i, j) {
      for (i = 0; i < 3; i++) for (j = 0; j < 3; j++) R[i, j] = A[i, j]
    }
    function peak(A,   i, j, m) {
      m = 0
      for (i = 0; i < 3; i++) for (j = 0; j < 3; j++)
        if (A[i, j] > m) m = A[i, j]; else if (-A[i, j] > m) m = -A[i, j]
      return m
    }
    BEGIN {
      LR = 0.2126; LG = 0.7152; LB = 0.0722
      bm = 1 + b / 100;  if (bm < 0) bm = 0
      cm = 1 + k / 100;  if (cm < 0) cm = 0
      sm = 1 + s / 100;  if (sm < 0) sm = 0
      tt = t / 100
      hd = hp / 100 * 180

      n = 0

      # Brightness and contrast are one affine ramp per channel:
      #   out = (cm * bm) * v + (0.5 - 0.5 * cm)
      # and one colorlevels draws it, so both dials ride in a single filter.
      # That is not tidiness. Every ffmpeg filter clips its output to 0..1
      # where the app clips only at the end, so a brightness lift followed by
      # a contrast drop would otherwise come back with the highlights ffmpeg
      # had already flattened to white.
      #
      # The levels are read off the ramp rather than set to 0 and 1: ffmpeg
      # takes an input level below zero and silently treats it as zero, so the
      # window handed over has to be the part of the ramp that already lands
      # inside 0..1. Outside that window colorlevels extends the same line and
      # clips, which is what is wanted.
      slope = cm * bm
      icept = 0.5 - 0.5 * cm
      if (slope < 0.9999 || slope > 1.0001 || icept < -0.0001 || icept > 0.0001) {
        lo = 0; hi = 1
        if (slope > 0.000001) {
          lo = -icept / slope;      if (lo < 0) lo = 0
          hi = (1 - icept) / slope; if (hi > 1) hi = 1
        }
        if (slope <= 0.000001 || hi - lo < 0.000001) {
          # The ramp leaves none of the picture behind -- a flat field, which
          # is one output level with the input window left wide. The app,
          # having no floor under it until the very end, can still get a faint
          # cast out of a frame driven below black, because saturation applied
          # to two negative channels can lift one back over zero. ffmpeg
          # floors at the filter, so this is the one setting where the two
          # part company -- both give a black frame, and only one of them has
          # a tint in it.
          flat = icept + slope * 0.5
          if (flat < 0) flat = 0
          if (flat > 1) flat = 1
          parts[++n] = levels(0, 1, flat, flat)
        } else {
          parts[++n] = levels(lo, hi, icept + slope * lo, icept + slope * hi)
        }
      }

      # Saturation, temperature and hue are each a 3x3 matrix -- temperature
      # included, because the luma it hands back after tinting is itself a
      # linear function of the pixel -- so their product is a single mixer.
      count = 0

      if (sm < 0.9999 || sm > 1.0001) {
        L[0] = LR; L[1] = LG; L[2] = LB
        for (i = 0; i < 3; i++) for (j = 0; j < 3; j++)
          Sm[i, j] = L[j] * (1 - sm) + ((i == j) ? sm : 0)
        stage[++count] = "s"
      }

      if (tt < -0.0001 || tt > 0.0001) {
        mr = 1 + tt * 0.22; mg = 1 + tt * 0.05; mb = 1 - tt * 0.24
        d0 = LR * (1 - mr); d1 = LG * (1 - mg); d2 = LB * (1 - mb)
        Tm[0, 0] = mr + d0; Tm[0, 1] = d1;      Tm[0, 2] = d2
        Tm[1, 0] = d0;      Tm[1, 1] = mg + d1; Tm[1, 2] = d2
        Tm[2, 0] = d0;      Tm[2, 1] = d1;      Tm[2, 2] = mb + d2
        stage[++count] = "t"
      }

      if (hd < -0.0001 || hd > 0.0001) {
        a = hd * 3.14159265358979 / 180
        c1 = cos(a); s1 = sin(a)
        Hm[0, 0] = 0.213 + c1 * 0.787 - s1 * 0.213
        Hm[0, 1] = 0.715 - c1 * 0.715 - s1 * 0.715
        Hm[0, 2] = 0.072 - c1 * 0.072 + s1 * 0.928
        Hm[1, 0] = 0.213 - c1 * 0.213 + s1 * 0.143
        Hm[1, 1] = 0.715 + c1 * 0.285 + s1 * 0.140
        Hm[1, 2] = 0.072 - c1 * 0.072 - s1 * 0.283
        Hm[2, 0] = 0.213 - c1 * 0.213 - s1 * 0.787
        Hm[2, 1] = 0.715 - c1 * 0.715 + s1 * 0.715
        Hm[2, 2] = 0.072 + c1 * 0.928 + s1 * 0.072
        stage[++count] = "h"
      }

      if (count > 0) {
        for (i = 0; i < 3; i++) for (j = 0; j < 3; j++) M[i, j] = (i == j) ? 1 : 0
        for (i = 1; i <= count; i++) {
          if (stage[i] == "s") matmul(Sm, M, R)
          else if (stage[i] == "t") matmul(Tm, M, R)
          else matmul(Hm, M, R)
          copymat(R, M)
        }
        # A mixer coefficient may not leave -2..2. The product can, at the far
        # corner of saturation and hue together; no single one of the three
        # ever does. So when the product will not fit, they go over as one
        # mixer each -- a clip between them, which the combined form avoids,
        # but a far smaller error than a coefficient quietly cut to 2.
        if (peak(M) <= 2) {
          parts[++n] = mixer(M)
        } else {
          for (i = 1; i <= count; i++) {
            if (stage[i] == "s") parts[++n] = mixer(Sm)
            else if (stage[i] == "t") parts[++n] = mixer(Tm)
            else parts[++n] = mixer(Hm)
          }
        }
      }

      out = ""
      for (i = 1; i <= n; i++) out = (i == 1) ? parts[i] : out "," parts[i]
      printf "%s", out
    }
  '
}

color_grade_summary_text() {
  printf "brightness %+d%%, contrast %+d%%, saturation %+d%%, temperature %+d%%, hue shift %+d%%" \
    "$COLOR_GRADE_BRIGHTNESS" "$COLOR_GRADE_CONTRAST" "$COLOR_GRADE_SATURATION" \
    "$COLOR_GRADE_TEMPERATURE" "$COLOR_GRADE_HUE"
}

# Asks for one dial. The answer comes back in COLOR_GRADE_DIAL_VALUE rather
# than on stdout, because the prompt shares that stream.
COLOR_GRADE_DIAL_VALUE=0
color_grade_ask_dial() {
  local label="$1" current="$2" answer
  read -r -p "$(ui_prompt "${label} % [${current}]")" answer
  answer="${answer:-$current}"
  while ! color_grade_percent_valid "$answer"; do
    log_warn "Enter a whole number from -100 to 100."
    read -r -p "$(ui_prompt "${label} % [${current}]")" answer
    answer="${answer:-$current}"
  done
  COLOR_GRADE_DIAL_VALUE="${answer#+}"
}

choose_color_grade() {
  local choice

  ui_section "STEP ${CURRENT_STEP} OPTIONS  -  COLOR GRADE"
  printf "   Five dials, each from -100%% to 100%%. Zero leaves it alone.\n"
  printf "   %2d  %s\n" 1 "Enhance (contrast +5%, saturation +10%, hue shift +5%)"
  printf "   %2d  %s\n" 2 "Set each dial myself"
  read -r -p "$(ui_prompt 'Grade [1]')" choice
  choice="${choice:-1}"
  while true; do
    case "$choice" in
      1|e|E|enhance|Enhance|ENHANCE)
        COLOR_GRADE_BRIGHTNESS="${COLOR_GRADE_ENHANCE[0]}"
        COLOR_GRADE_CONTRAST="${COLOR_GRADE_ENHANCE[1]}"
        COLOR_GRADE_SATURATION="${COLOR_GRADE_ENHANCE[2]}"
        COLOR_GRADE_TEMPERATURE="${COLOR_GRADE_ENHANCE[3]}"
        COLOR_GRADE_HUE="${COLOR_GRADE_ENHANCE[4]}"
        break
        ;;
      2|c|C|custom|Custom|CUSTOM)
        while true; do
          printf "\n"
          color_grade_ask_dial "Brightness" "$COLOR_GRADE_BRIGHTNESS"
          COLOR_GRADE_BRIGHTNESS="$COLOR_GRADE_DIAL_VALUE"
          color_grade_ask_dial "Contrast" "$COLOR_GRADE_CONTRAST"
          COLOR_GRADE_CONTRAST="$COLOR_GRADE_DIAL_VALUE"
          color_grade_ask_dial "Saturation" "$COLOR_GRADE_SATURATION"
          COLOR_GRADE_SATURATION="$COLOR_GRADE_DIAL_VALUE"
          color_grade_ask_dial "Hue shift" "$COLOR_GRADE_HUE"
          COLOR_GRADE_HUE="$COLOR_GRADE_DIAL_VALUE"
          color_grade_ask_dial "Temperature" "$COLOR_GRADE_TEMPERATURE"
          COLOR_GRADE_TEMPERATURE="$COLOR_GRADE_DIAL_VALUE"
          if [[ -n "$(color_grade_filter_chain)" ]]; then
            break
          fi
          log_warn "Every dial is at zero, which would re-encode every file and change nothing."
        done
        break
        ;;
      *)
        log_warn "Choose 1 for Enhance or 2 to set the dials."
        read -r -p "$(ui_prompt 'Grade [1]')" choice
        choice="${choice:-1}"
        ;;
    esac
  done

  log_info "Step ${CURRENT_STEP} color grade set: $(color_grade_summary_text)."
}

color_grade_ffmpeg() {
  if [[ "${COLOR_GRADE_PACE:-slow}" == "ultra" ]]; then
    ffmpeg -nostdin -hide_banner -loglevel error -y \
      -threads "${COLOR_GRADE_JOB_THREADS:-1}" \
      -filter_threads "${COLOR_GRADE_JOB_THREADS:-1}" "$@"
  else
    ffmpeg -nostdin -hide_banner -loglevel error -y "$@"
  fi
}

# avifenc takes its width from a flag rather than the environment. At the slow
# pace one encode owns the machine, which is what "all" means; under the pool
# it has to be told its share or every slot spawns a core's worth of threads.
color_grade_avif_jobs() {
  if [[ "${COLOR_GRADE_PACE:-slow}" == "ultra" ]]; then
    printf "%s" "${COLOR_GRADE_JOB_THREADS:-1}"
  else
    printf "all"
  fi
}

# The chain is computed in floating point (see COLOR_GRADE_WORK_FMT below),
# and a float frame handed to an encoder comes out at whatever depth that
# encoder likes best -- which for PNG is 16-bit, and with an alpha plane in
# play, RGBA. Neither is what went in. So the frame is pinned back to the
# depth and the channels the source actually had, read off it here.
COLOR_GRADE_WORK_FMT="gbrpf32le"
COLOR_GRADE_OUT_FMT="rgb24"
color_grade_pixel_formats() {
  local file="$1" pf
  pf="$(ffprobe -v error -select_streams v:0 -show_entries stream=pix_fmt \
        -of csv=p=0 "$file" 2>/dev/null | head -n 1 || true)"
  case "$pf" in
    rgba|bgra|argb|abgr|ya8|pal8|rgba64*|bgra64*|ya16*|yuva*|gbrap*)
      COLOR_GRADE_WORK_FMT="gbrapf32le"
      case "$pf" in
        *64*|*16*) COLOR_GRADE_OUT_FMT="rgba64le" ;;
        *) COLOR_GRADE_OUT_FMT="rgba" ;;
      esac
      ;;
    *)
      COLOR_GRADE_WORK_FMT="gbrpf32le"
      case "$pf" in
        *48*|*16*) COLOR_GRADE_OUT_FMT="rgb48le" ;;
        *) COLOR_GRADE_OUT_FMT="rgb24" ;;
      esac
      ;;
  esac
}

color_grade_process_image() {
  local file="$1" chain="$2" workdir="$3"
  local ext final staged

  ext="$(printf "%s" "${file##*.}" | tr '[:upper:]' '[:lower:]')"
  final="${workdir}/out.${ext}"
  staged="${workdir}/graded.png"
  rm -f "$final" "$staged"

  # -threads before -i limits the *decoder* only. An encoder takes its count
  # from the output options, which is where a pooled job actually has to be
  # held back: without this a video job runs about six times parallel whatever
  # the pool was told, and N of them oversubscribe the machine badly.
  local tf=()
  if [[ "${COLOR_GRADE_PACE:-slow}" == "ultra" ]]; then
    tf=(-threads "${COLOR_GRADE_JOB_THREADS:-1}")
  fi

  # Every ffmpeg filter clips its output to the range of the format it is
  # working in, and the app's does not clip until the end -- so an 8-bit chain
  # loses a highlight that brightness pushed past white and contrast or hue
  # would have brought back. Running the chain in float keeps that headroom,
  # which is the whole reason for the two format filters wrapped around it.
  color_grade_pixel_formats "$file"
  local vf="format=${COLOR_GRADE_WORK_FMT},${chain},format=${COLOR_GRADE_OUT_FMT}"

  case "$ext" in
    jpg|jpeg)
      if ! color_grade_ffmpeg -i "$file" -vf "$vf" "${tf[@]+"${tf[@]}"}" -frames:v 1 -q:v 2 "$final" \
         || [[ ! -s "$final" ]]; then
        return 1
      fi
      ;;
    png)
      if ! color_grade_ffmpeg -i "$file" -vf "$vf" "${tf[@]+"${tf[@]}"}" -frames:v 1 "$final" \
         || [[ ! -s "$final" ]]; then
        return 1
      fi
      ;;
    webp)
      # cwebp, the same encoder the recompress step uses -- ffmpeg is often
      # built without libwebp, so its own WebP encoder cannot be relied on.
      if command -v cwebp >/dev/null 2>&1; then
        if ! color_grade_ffmpeg -i "$file" -vf "$vf" "${tf[@]+"${tf[@]}"}" -frames:v 1 "$staged" \
           || [[ ! -s "$staged" ]]; then
          return 1
        fi
        if ! cwebp -quiet -q 90 "$staged" -o "$final" >/dev/null 2>&1 \
           || [[ ! -s "$final" ]]; then
          return 1
        fi
      else
        if ! color_grade_ffmpeg -i "$file" -vf "$vf" "${tf[@]+"${tf[@]}"}" -frames:v 1 \
              -c:v libwebp -quality 90 "$final" \
           || [[ ! -s "$final" ]]; then
          return 1
        fi
      fi
      ;;
    avif)
      # Same split the VHS step makes: avifenc when it is there, because it is
      # the better encoder, and ffmpeg's own AVIF muxer when it is not.
      if command -v avifenc >/dev/null 2>&1; then
        if ! color_grade_ffmpeg -i "$file" -vf "$vf" "${tf[@]+"${tf[@]}"}" -frames:v 1 "$staged" \
           || [[ ! -s "$staged" ]]; then
          return 1
        fi
        if ! avifenc -j "$(color_grade_avif_jobs)" -q 70 -s 6 "$staged" "$final" >/dev/null 2>&1 \
           || [[ ! -s "$final" ]]; then
          return 1
        fi
      else
        if ! color_grade_ffmpeg -i "$file" -vf "$vf" "${tf[@]+"${tf[@]}"}" -frames:v 1 -q:v 2 "$final" \
           || [[ ! -s "$final" ]]; then
          return 1
        fi
      fi
      ;;
    *)
      return 1
      ;;
  esac

  mv -f "$final" "$file"
  rm -f "$staged"
  return 0
}

color_grade_process_video() {
  local file="$1" chain="$2" workdir="$3"
  local final="${workdir}/out.mp4"
  # Float for the same reason as the still path; the encoder settles the
  # output format, so only the working one has to be asked for.
  local vf="format=gbrpf32le,${chain}"

  # -threads before -i limits the *decoder* only. An encoder takes its count
  # from the output options, which is where a pooled job actually has to be
  # held back: without this a video job runs about six times parallel whatever
  # the pool was told, and N of them oversubscribe the machine badly.
  local tf=()
  if [[ "${COLOR_GRADE_PACE:-slow}" == "ultra" ]]; then
    tf=(-threads "${COLOR_GRADE_JOB_THREADS:-1}")
  fi

  rm -f "$final"
  if color_grade_ffmpeg -i "$file" -map 0:v:0 -map 0:a? -vf "$vf" "${tf[@]+"${tf[@]}"}" \
        -c:v libx264 -crf 18 -pix_fmt yuv420p \
        -c:a copy -movflags +faststart "$final" \
     && [[ -s "$final" ]]; then
    mv -f "$final" "$file"
    return 0
  fi

  # An audio stream the MP4 container will not take has to be re-encoded.
  rm -f "$final"
  if color_grade_ffmpeg -i "$file" -map 0:v:0 -map 0:a? -vf "$vf" "${tf[@]+"${tf[@]}"}" \
        -c:v libx264 -crf 18 -pix_fmt yuv420p \
        -c:a aac -b:a 192k -movflags +faststart "$final" \
     && [[ -s "$final" ]]; then
    mv -f "$final" "$file"
    return 0
  fi

  rm -f "$final"
  return 1
}

# ── Step 13 ultra pace: how wide to open the pool ─────────────────────
# Measured rather than reasoned about, on an M4 Pro (10 performance + 4
# efficiency cores, 48 GB), by timing the real pipeline over a fixed set at
# every width:
#
#   images (24 x 4000x3000 PNG)
#     slow 40.5s | 4 jobs 11.6s | 7 jobs 7.9s | 10 jobs 6.3s
#     *14 jobs 5.9s* | 18 jobs 14.7s
#
#   videos (20 x 4s 1080p)
#     slow 183.3s | 2 jobs 70.0s | 4 jobs 59.1s | *7 jobs 56.8s*
#     10 jobs 58.9s | 14 jobs 63.0s
#
# Both curves have a real peak and both turn back up past it, so both numbers
# are the measurement rather than "as many as possible" -- and 18 image jobs
# is not a gentle regression but 2.5x worse than 14, which is what running a
# float-pipeline encode per core plus four more looks like.
#
# The two peaks differ because the two jobs do. A still is nearly *serial*
# (2.11s of CPU for 2.19s of wall -- the decode, the float filter chain and
# the encode none of them thread far), so it wants one job per logical core,
# efficiency cores counted in: a short single-threaded job on a slow core is
# still throughput. A video job is not: x264 threads well enough to give about
# 4.9x on its own, so there is less left for the pool to recover and the peak
# lands at half the cores. Images win about 6.9x, videos about 3.2x.
color_grade_ultra_jobs() {
  local kind="$1" jobs cores mem mem_cap override

  cores="$(machine_cpu_total)"
  mem="$(machine_mem_gb)"

  # The memory caps come from measured peak RSS per job -- 278 MB for a still,
  # 449 MB for a video -- budgeted at 1 GB and 2 GB so a 4K source has room.
  # On any machine with memory to match its cores neither cap binds; they are
  # here so a small one degrades instead of swapping.
  if [[ "$kind" == "video" ]]; then
    override="${COLOR_GRADE_ULTRA_VIDEO_JOBS:-0}"
    jobs=$(( cores / 2 ))
    mem_cap=$(( mem / 2 ))
  else
    override="${COLOR_GRADE_ULTRA_IMAGE_JOBS:-0}"
    jobs="$cores"
    mem_cap="$mem"
  fi

  if is_int "$override" && [[ "$override" -gt 0 ]]; then
    printf "%s" "$override"
    return 0
  fi

  # Two is the floor: an ultra that runs one file at a time is just slow.
  if [[ "$jobs" -lt 2 ]]; then jobs=2; fi
  if [[ "$mem_cap" -lt 2 ]]; then mem_cap=2; fi
  if [[ "$jobs" -gt "$mem_cap" ]]; then jobs="$mem_cap"; fi
  if [[ "$jobs" -gt "$COLOR_GRADE_ULTRA_MAX_JOBS" ]]; then
    jobs="$COLOR_GRADE_ULTRA_MAX_JOBS"
  fi
  printf "%s" "$jobs"
}

color_grade_ultra_threads() {
  local jobs="$1" cores threads
  cores="$(machine_cpu_total)"
  if ! is_int "$jobs" || [[ "$jobs" -lt 1 ]]; then
    jobs=1
  fi
  threads=$(( cores / jobs ))
  if [[ "$threads" -lt 1 ]]; then threads=1; fi
  printf "%s" "$threads"
}

# Ultra pace: keep several files in flight at once.
#
# Bash 3.2 has no `wait -n`, so the pool is polled rather than woken: each
# slot holds one child pid, its own scratch folder — color_grade_process_image
# names its temp files after the extension, not the source, so two slots
# sharing one folder would overwrite each other mid-encode — and a status file
# the child writes its exit code into, since a child cannot reach the parent's
# counters. A child that dies without writing one is counted as a failure,
# which is what an out-of-memory kill looks like from here.
#
# Sets COLOR_GRADE_POOL_DONE / COLOR_GRADE_POOL_FAILED for the caller.
color_grade_run_pool() {
  local kind="$1" jobs="$2" chain="$3" workdir="$4"
  local base="$5" grand_total="$6"
  shift 6
  local files=( "$@" )
  local count=${#files[@]}
  local next=0 finished=0 reaped slot pid rc file slotdir statusfile

  COLOR_GRADE_POOL_DONE=0
  COLOR_GRADE_POOL_FAILED=0
  if [[ "$count" -eq 0 ]]; then
    return 0
  fi

  # No point opening more slots than there are files to put in them.
  if [[ "$jobs" -gt "$count" ]]; then
    jobs="$count"
  fi
  if [[ "$jobs" -lt 1 ]]; then
    jobs=1
  fi
  COLOR_GRADE_JOB_THREADS="$(color_grade_ultra_threads "$jobs")"

  local pids=() slotfiles=()
  for (( slot=0; slot<jobs; slot++ )); do
    pids[$slot]=0
    slotfiles[$slot]=""
    mkdir -p "${workdir}/slot${slot}"
  done

  while [[ "$finished" -lt "$count" ]]; do
    for (( slot=0; slot<jobs; slot++ )); do
      if [[ "${pids[$slot]}" -ne 0 ]]; then
        continue
      fi
      if [[ "$next" -ge "$count" ]]; then
        break
      fi
      file="${files[$next]}"
      next=$(( next + 1 ))
      slotdir="${workdir}/slot${slot}"
      statusfile="${slotdir}/status"
      rm -f "$statusfile"
      (
        rc=0
        if [[ "$kind" == "video" ]]; then
          color_grade_process_video "$file" "$chain" "$slotdir" || rc=$?
        else
          color_grade_process_image "$file" "$chain" "$slotdir" || rc=$?
        fi
        printf "%s" "$rc" > "$statusfile"
        exit 0
      ) >/dev/null 2>&1 &
      pids[$slot]=$!
      slotfiles[$slot]="$file"
    done

    reaped=0
    for (( slot=0; slot<jobs; slot++ )); do
      pid="${pids[$slot]}"
      if [[ "$pid" -eq 0 ]]; then
        continue
      fi
      if kill -0 "$pid" 2>/dev/null; then
        continue
      fi
      wait "$pid" >/dev/null 2>&1 || true
      statusfile="${workdir}/slot${slot}/status"
      rc=1
      if [[ -s "$statusfile" ]]; then
        rc="$(cat "$statusfile" 2>/dev/null || printf "1")"
      fi
      if ! is_int "$rc"; then
        rc=1
      fi
      if [[ "$rc" -eq 0 ]]; then
        COLOR_GRADE_POOL_DONE=$(( COLOR_GRADE_POOL_DONE + 1 ))
      else
        COLOR_GRADE_POOL_FAILED=$(( COLOR_GRADE_POOL_FAILED + 1 ))
        log_err "Color grade failed: ${slotfiles[$slot]}"
      fi
      pids[$slot]=0
      slotfiles[$slot]=""
      finished=$(( finished + 1 ))
      reaped=1
      progress_draw "Step ${CURRENT_STEP} Color" "$(( base + finished ))" "$grand_total"
    done

    if [[ "$reaped" -eq 0 && "$finished" -lt "$count" ]]; then
      sleep 0.2
    fi
  done

  for (( slot=0; slot<jobs; slot++ )); do
    rm -rf "${workdir}/slot${slot}"
  done
  return 0
}

step_color_grade() {
  local images=() videos=()
  local file chain workdir
  local i total all_total=0 all_done=0
  local img_done=0 img_failed=0
  local vid_done=0 vid_failed=0
  local image_jobs=1 video_jobs=1

  chain="$(color_grade_filter_chain)"
  if [[ -z "$chain" ]]; then
    log_warn "Every color dial is at zero. Nothing to grade."
    return 0
  fi

  while IFS= read -r -d '' file; do
    images+=("$file")
  done < <(
    find . \( -path "./${EMPTY_ITEMS_BUCKET_NAME}" -o -path "./${SIMILAR_ITEMS_BUCKET_NAME}" \
              -o -path "./${VHS_TEST_FOLDER_NAME}" -o -path "./${JXL_ORIGINALS_FOLDER_NAME}" \
              -o -path "./.local-gallery" -o -path "./.git" \) -prune -o \
      -type f \( -iname "*.png" -o -iname "*.jpg" -o -iname "*.jpeg" \
                 -o -iname "*.webp" -o -iname "*.avif" \) \
      ! -name "*_temp*" ! -name "*_scaled_temp*" ! -name "*_vhs_temp*" ! -name "*_final_temp*" \
      -print0
  )

  while IFS= read -r -d '' file; do
    videos+=("$file")
  done < <(
    find . \( -path "./${EMPTY_ITEMS_BUCKET_NAME}" -o -path "./${SIMILAR_ITEMS_BUCKET_NAME}" \
              -o -path "./${VHS_TEST_FOLDER_NAME}" -o -path "./${JXL_ORIGINALS_FOLDER_NAME}" \
              -o -path "./.local-gallery" -o -path "./.git" \) -prune -o \
      -type f -iname "*.mp4" \
      ! -name "*_temp*" ! -name "*_scaled_temp*" ! -name "*_vhs_temp*" ! -name "*_final_temp*" \
      -print0
  )

  all_total=$(( ${#images[@]} + ${#videos[@]} ))
  if [[ "$all_total" -eq 0 ]]; then
    log_warn "No images or MP4 videos found to color grade."
    return 0
  fi

  workdir="$(mktemp -d "${TMPDIR:-/tmp}/local_gallery_grade.XXXXXX")"
  if [[ "${COLOR_GRADE_PACE:-slow}" == "ultra" ]]; then
    image_jobs="$(color_grade_ultra_jobs image)"
    video_jobs="$(color_grade_ultra_jobs video)"
    log_info "Color grading $all_total file(s), ultra (${image_jobs} pictures or ${video_jobs} videos at a time): $(color_grade_summary_text)."
  else
    log_info "Color grading $all_total file(s): $(color_grade_summary_text)."
  fi

  # The two kinds run in separate passes, ultra included: their pools are
  # sized differently, and mixing them would put a whole video re-encode in a
  # slot sized for a still.
  total=${#images[@]}
  if [[ "$total" -gt 0 ]]; then
    if [[ "${COLOR_GRADE_PACE:-slow}" == "ultra" ]]; then
      color_grade_run_pool image "$image_jobs" "$chain" "$workdir" \
        "$all_done" "$all_total" "${images[@]}"
      img_done="$COLOR_GRADE_POOL_DONE"
      img_failed="$COLOR_GRADE_POOL_FAILED"
      all_done=$(( all_done + total ))
    else
      for (( i=0; i<total; i++ )); do
        file="${images[$i]}"
        if color_grade_process_image "$file" "$chain" "$workdir"; then
          img_done=$((img_done + 1))
        else
          img_failed=$((img_failed + 1))
          log_err "Color grade failed: $file"
        fi
        all_done=$((all_done + 1))
        progress_draw "Step ${CURRENT_STEP} Color" "$all_done" "$all_total"
      done
    fi
  fi

  total=${#videos[@]}
  if [[ "$total" -gt 0 ]]; then
    if [[ "${COLOR_GRADE_PACE:-slow}" == "ultra" ]]; then
      color_grade_run_pool video "$video_jobs" "$chain" "$workdir" \
        "$all_done" "$all_total" "${videos[@]}"
      vid_done="$COLOR_GRADE_POOL_DONE"
      vid_failed="$COLOR_GRADE_POOL_FAILED"
      all_done=$(( all_done + total ))
    else
      for (( i=0; i<total; i++ )); do
        file="${videos[$i]}"
        if color_grade_process_video "$file" "$chain" "$workdir"; then
          vid_done=$((vid_done + 1))
        else
          vid_failed=$((vid_failed + 1))
          log_err "Color grade failed: $file"
        fi
        all_done=$((all_done + 1))
        progress_draw "Step ${CURRENT_STEP} Color" "$all_done" "$all_total"
      done
    fi
  fi

  rm -rf "$workdir"

  log_info "Step ${CURRENT_STEP} color grade summary:"
  summary_item "Brightness" "$(printf '%+d%%' "$COLOR_GRADE_BRIGHTNESS")"
  summary_item "Contrast" "$(printf '%+d%%' "$COLOR_GRADE_CONTRAST")"
  summary_item "Saturation" "$(printf '%+d%%' "$COLOR_GRADE_SATURATION")"
  summary_item "Temperature" "$(printf '%+d%%' "$COLOR_GRADE_TEMPERATURE")"
  summary_item "Hue shift" "$(printf '%+d%%' "$COLOR_GRADE_HUE")"
  if [[ "${COLOR_GRADE_PACE:-slow}" == "ultra" ]]; then
    summary_item "Pace" "ultra (${image_jobs} pictures / ${video_jobs} videos at a time)"
  else
    summary_item "Pace" "slow"
  fi
  summary_item "Images processed" "$img_done"
  summary_item "Images failed" "$img_failed"
  summary_item "Videos processed" "$vid_done"
  summary_item "Videos failed" "$vid_failed"
}

# ── The step queue ────────────────────────────────────────────────────
# What you type at the prompt is a queue, run left to right exactly as
# written. Steps may come in any order and any number of times.
#
#   0,12         the core cleanup, then step 12
#   3-1          a range, either direction (3, 2, 1)
#   0 / core     the core cleanup (steps 1-8); `all` is every step
#   8x2  8*2     a step (or range, or core) repeated
#   (3,5)x3      a group, repeated; groups nest
#
# Commas and spaces both separate. queue_parse fills QUEUE_STEPS or leaves a
# message in QUEUE_ERROR. The parser is recursive descent over the string in
# QP_S at position QP_I; each level returns its expansion as a space-separated
# list in QP_RESULT, which is safe because every item is a step number.

QUEUE_STEPS=()
QUEUE_ERROR=""
QP_S=""
QP_I=0
QP_RESULT=""
QUEUE_MAX_LENGTH=500

queue_step_is_valid() {
  is_int "$1" && [[ -n "$(step_function_name "$((10#$1))")" ]]
}

queue_repeat() {
  local list="$1" count="$2" out="" n
  for (( n=0; n<count; n++ )); do
    out="${out} ${list}"
  done
  printf "%s" "$out"
}

# One item, with its repeat if it has one.
queue_parse_item() {
  local c word base="" start end n count lower

  c="${QP_S:QP_I:1}"
  if [[ "$c" == "(" ]]; then
    QP_I=$((QP_I + 1))
    queue_parse_list || return 1
    base="$QP_RESULT"
    if [[ "${QP_S:QP_I:1}" != ")" ]]; then
      QUEUE_ERROR="A group opened with ( is never closed."
      return 1
    fi
    QP_I=$((QP_I + 1))
    if [[ -z "${base// /}" ]]; then
      QUEUE_ERROR="There is an empty group ()."
      return 1
    fi
  fi

  # A word runs until a separator or a bracket.
  word=""
  while [[ "$QP_I" -lt "${#QP_S}" ]]; do
    c="${QP_S:QP_I:1}"
    case "$c" in
      ","|" "|"("|")") break ;;
    esac
    word="${word}${c}"
    QP_I=$((QP_I + 1))
  done
  lower="$(printf "%s" "$word" | tr '[:upper:]' '[:lower:]')"

  if [[ -n "$base" ]]; then
    # After a group, only a repeat may follow.
    if [[ -z "$lower" ]]; then
      QP_RESULT="$base"
      return 0
    fi
    if [[ "$lower" =~ ^[x*]([0-9]+)$ ]]; then
      count="$((10#${BASH_REMATCH[1]}))"
    else
      QUEUE_ERROR="\"${word}\" after a group is not a repeat (use x2, x3, ...)."
      return 1
    fi
  else
    if [[ -z "$lower" ]]; then
      if [[ "$c" == ")" ]]; then
        QUEUE_ERROR="There is a ) with no ( before it."
      else
        QUEUE_ERROR="Something is missing near \"${QP_S:QP_I:10}\"."
      fi
      return 1
    fi
    count=1
    if [[ "$lower" =~ ^([^x*]+)[x*]([0-9]+)$ ]]; then
      count="$((10#${BASH_REMATCH[2]}))"
      lower="${BASH_REMATCH[1]}"
    fi
    case "$lower" in
      0|c|core)
        base="${CORE_STEPS[*]}"
        ;;
      a|all)
        base="${STEP_ORDER[*]}"
        ;;
      *)
        if [[ "$lower" =~ ^([0-9]+)-([0-9]+)$ ]]; then
          start="$((10#${BASH_REMATCH[1]}))"
          end="$((10#${BASH_REMATCH[2]}))"
          if ! queue_step_is_valid "$start" || ! queue_step_is_valid "$end"; then
            QUEUE_ERROR="The range \"${word}\" has an end that is not a step (steps are ${STEP_ORDER[0]}-${STEP_ORDER[${#STEP_ORDER[@]}-1]})."
            return 1
          fi
          if [[ "$start" -le "$end" ]]; then
            for (( n=start; n<=end; n++ )); do base="${base} ${n}"; done
          else
            for (( n=start; n>=end; n-- )); do base="${base} ${n}"; done
          fi
        elif is_int "$lower"; then
          if ! queue_step_is_valid "$lower"; then
            QUEUE_ERROR="There is no step ${lower} (steps are ${STEP_ORDER[0]}-${STEP_ORDER[${#STEP_ORDER[@]}-1]}, or 0 for the core cleanup)."
            return 1
          fi
          base="$((10#$lower))"
        else
          QUEUE_ERROR="\"${word}\" is not a step, a range, or a repeat."
          return 1
        fi
        ;;
    esac
  fi

  if [[ "$count" -lt 1 ]]; then
    QUEUE_ERROR="\"${word}\" repeats zero times."
    return 1
  fi
  # Guard the multiplication before doing it, so a typo like x99999 is an
  # error rather than a very long wait.
  set -- $base
  if [[ $(( $# * count )) -gt "$QUEUE_MAX_LENGTH" ]]; then
    QUEUE_ERROR="That queue would be more than ${QUEUE_MAX_LENGTH} steps long."
    return 1
  fi
  QP_RESULT="$(queue_repeat "$base" "$count")"
}

# Items up to the end of the string or a closing bracket.
queue_parse_list() {
  local out="" c
  set --
  while true; do
    while [[ "$QP_I" -lt "${#QP_S}" ]]; do
      c="${QP_S:QP_I:1}"
      if [[ "$c" == "," || "$c" == " " ]]; then
        QP_I=$((QP_I + 1))
      else
        break
      fi
    done
    if [[ "$QP_I" -ge "${#QP_S}" || "${QP_S:QP_I:1}" == ")" ]]; then
      break
    fi
    queue_parse_item || return 1
    out="${out} ${QP_RESULT}"
    set -- $out
    if [[ "$#" -gt "$QUEUE_MAX_LENGTH" ]]; then
      QUEUE_ERROR="That queue would be more than ${QUEUE_MAX_LENGTH} steps long."
      return 1
    fi
  done
  QP_RESULT="$out"
}

queue_parse() {
  local n
  QUEUE_STEPS=()
  QUEUE_ERROR=""
  # Tabs and semicolons are read as separators too.
  QP_S="$(printf "%s" "$1" | tr '\t;' '  ')"
  QP_I=0
  QP_RESULT=""
  queue_parse_list || return 1
  if [[ "$QP_I" -lt "${#QP_S}" ]]; then
    QUEUE_ERROR="There is a ) with no ( before it."
    return 1
  fi
  for n in $QP_RESULT; do
    QUEUE_STEPS+=("$n")
  done
  if [[ "${#QUEUE_STEPS[@]}" -eq 0 ]]; then
    QUEUE_ERROR="No steps were entered."
    return 1
  fi
  return 0
}

# ── Per-run options ───────────────────────────────────────────────────
# A step that has options is asked for them where it sits in the queue. When
# it comes up again, the last answer can be kept or changed, so the same step
# can run twice with different settings (trim 5s, then 2s). The answers are
# kept per queue position as a line of shell that sets the variables back.

step_option_vars() {
  case "$1" in
    6)  printf "%s" "STEP12_DELETE_CHOICE STEP12_LARGER_BYTES STEP12_SMALLER_BYTES STEP12_OLDER_DAYS STEP12_NEWER_DAYS STEP12_NAME_NEEDLE STEP12_EXTENSIONS[@]" ;;
    9)  printf "%s" "COMPRESS_METHOD" ;;
    10) printf "%s" "STEP8_TRIM_SECONDS" ;;
    11) printf "%s" "STEP9_TRIM_END_SECONDS" ;;
    14) printf "%s" "STEP13_VHS_HEIGHT" ;;
    15) printf "%s" "COLOR_GRADE_BRIGHTNESS COLOR_GRADE_CONTRAST COLOR_GRADE_SATURATION COLOR_GRADE_TEMPERATURE COLOR_GRADE_HUE" ;;
    17) printf "%s" "JXL_KEEP_ORIGINALS" ;;
    *)  printf "" ;;
  esac
}

step_choose_options() {
  case "$1" in
    6)  choose_step12_delete_criteria ;;
    9)  choose_compress_method ;;
    10) choose_step8_trim_seconds ;;
    11) choose_step9_trim_end_seconds ;;
    14) choose_step13_vhs_scale ;;
    15) choose_color_grade ;;
    17) choose_jxl_keep_originals ;;
  esac
}

# Prints shell that restores the given variables to their current values.
# Arrays are written out element by element: `declare -p` would do it, but
# evaluated inside a function its `declare` makes the variable local.
snapshot_vars() {
  local name vals=() v out=""
  for name in "$@"; do
    if [[ "$name" == *"[@]" ]]; then
      name="${name%\[@\]}"
      eval "vals=( \"\${${name}[@]+\"\${${name}[@]}\"}\" )"
      out="${out}${name}=("
      for v in "${vals[@]+"${vals[@]}"}"; do
        out="${out} $(printf "%q" "$v")"
      done
      out="${out} ); "
    else
      eval "v=\"\${${name}-}\""
      out="${out}${name}=$(printf "%q" "$v"); "
    fi
  done
  printf "%s" "$out"
}

STEP12_LARGER_BYTES=0
STEP12_SMALLER_BYTES=0
STEP12_OLDER_DAYS=0
STEP12_NEWER_DAYS=0
STEP12_NAME_NEEDLE=""
STEP12_EXTENSIONS=()

main() {
  local input confirm
  local num fn desc i k total
  local distinct=" " pace_needed=0 answer
  local queue_opts=()
  local last_opts_step=() last_opts_value=()
  local found

  printf "\n"
  ui_banner "LOCAL GALLERY CLEANER" "v${SCRIPT_VERSION}"
  printf "  %sworking directory%s  %s%s%s\n" "$C_DIM" "$C_RESET" "$C_BOLD" "$PWD" "$C_RESET"
  ensure_prerequisites

  ui_box_top
  ui_box_line "SELECT STEPS TO RUN" "$C_BOLD$C_WHITE"
  ui_box_sep
  ui_box_line "$(printf '  %2s   %s' "0" "Core cleanup (steps ${CORE_STEPS[0]}-${CORE_STEPS[${#CORE_STEPS[@]}-1]})")"
  for num in "${STEP_ORDER[@]}"; do
    ui_box_line "$(printf '  %2d   %s' "$num" "$(step_description "$num")")"
  done
  ui_box_sep
  ui_box_line "  Runs in the order typed; repeats are fine." "$C_DIM"
  ui_box_line "  0   1-5,7   3-1   8x2   (3,5)x3   all" "$C_DIM"
  ui_box_bottom

  while true; do
    read -r -p "$(ui_prompt 'Steps, in order (example: 0 or 1-5,7)')" input
    if queue_parse "$input"; then
      break
    fi
    log_warn "$QUEUE_ERROR"
  done

  total=${#QUEUE_STEPS[@]}
  ui_section "RUN PLAN"
  for (( i=0; i<total; i++ )); do
    num="${QUEUE_STEPS[$i]}"
    printf "   %s%3d.%s %s%2d%s  %s\n" "$C_DIM" "$(( i + 1 ))" "$C_RESET" \
      "$C_BOLD$C_CYAN" "$num" "$C_RESET" "$(step_description "$num")"
    if [[ "$distinct" != *" $num "* ]]; then
      distinct="${distinct}${num} "
    fi
    if step_has_pace "$num"; then
      pace_needed=1
    fi
  done

  # Tools first: a step that cannot run should say so before you answer its
  # questions and before the earlier steps have already reshaped the folder.
  # (ntsc-rs for step 14 and Optimage for step 9 are apps, not formulas, so
  # ensure_prerequisites above cannot have caught them.)
  for num in $distinct; do
    ensure_step_requirements "$num"
  done

  # One pace question for the whole queue.
  if [[ "$pace_needed" -eq 1 ]]; then
    choose_run_pace "${QUEUE_STEPS[@]}"
  else
    apply_run_pace
  fi

  # Options, in queue order. A step met again offers its last answer.
  for (( i=0; i<total; i++ )); do
    num="${QUEUE_STEPS[$i]}"
    queue_opts[$i]=""
    if [[ -z "$(step_option_vars "$num")" ]]; then
      continue
    fi
    found=-1
    for (( k=0; k<${#last_opts_step[@]}; k++ )); do
      if [[ "${last_opts_step[$k]}" == "$num" ]]; then
        found="$k"
      fi
    done
    if [[ "$found" -ge 0 ]]; then
      printf "\n"
      read -r -p "$(ui_prompt "Step ${num} again (queue item $(( i + 1 ))). Same settings as before? [Y/n]")" answer
      answer="${answer:-Y}"
      if [[ "$answer" =~ ^[Yy] ]]; then
        queue_opts[$i]="${last_opts_value[$found]}"
        continue
      fi
      eval "${last_opts_value[$found]}"
    fi
    CURRENT_STEP="$num"
    step_choose_options "$num"
    # shellcheck disable=SC2046
    queue_opts[$i]="$(snapshot_vars $(step_option_vars "$num"))"
    if [[ "$found" -ge 0 ]]; then
      last_opts_value[$found]="${queue_opts[$i]}"
    else
      last_opts_step+=("$num")
      last_opts_value+=("${queue_opts[$i]}")
    fi
  done

  printf "\n"
  read -r -p "$(ui_prompt 'Proceed? [y/N]')" confirm
  confirm="${confirm:-N}"
  if [[ ! "$confirm" =~ ^[Yy]$ ]]; then
    log_warn "Cancelled."
    exit 0
  fi

  for (( i=0; i<total; i++ )); do
    num="${QUEUE_STEPS[$i]}"
    desc="$(step_description "$num")"
    fn="$(step_function_name "$num")"
    if [[ -z "$fn" ]]; then
      log_err "Internal error: no function mapped for step $num"
      exit 1
    fi
    if [[ -n "${queue_opts[$i]}" ]]; then
      eval "${queue_opts[$i]}"
    fi
    if [[ "$total" -gt 1 ]]; then
      desc="${desc}  [$(( i + 1 ))/${total}]"
    fi
    run_step "$num" "$fn" "$desc"
  done

  printf "\n"
  ui_banner "DONE" "all queued steps finished"
}

main "$@"
