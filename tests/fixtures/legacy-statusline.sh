#!/bin/bash
set -euo pipefail

# Helper to run a command with timeout if available
# Falls back to a pure-bash background-kill approach if neither `timeout` nor
# `gtimeout` is installed (common on stock macOS without Homebrew coreutils).
run_with_timeout() {
  local duration=$1
  shift
  if command -v timeout >/dev/null 2>&1; then
    timeout "$duration" "$@"
    return $?
  elif command -v gtimeout >/dev/null 2>&1; then
    gtimeout "$duration" "$@"
    return $?
  fi

  # Pure-bash timeout: run command in background, kill after timeout
  "$@" &
  local cmd_pid=$!
  (
    sleep "${duration%s}" 2>/dev/null || sleep 1
    kill -TERM "$cmd_pid" 2>/dev/null
  ) 2>/dev/null &
  local sleep_pid=$!

  wait "$cmd_pid" 2>/dev/null
  local ret=$?
  # Terminate the sleep killer without blocking on its completion
  kill "$sleep_pid" 2>/dev/null || true
  wait "$sleep_pid" 2>/dev/null || true
  return $ret
}


# Read JSON payload from stdin
DATA=$(cat)


# Use Handoff token_monitor to trigger automatic handoff at 55% context threshold
HANDOFF_MONITOR="$HOME/.gemini/skills/agent-handoff/hooks/token-monitor-agy.js"
if [[ -f "$HANDOFF_MONITOR" ]] && command -v node >/dev/null 2>&1; then
  if ! pgrep -u "$(id -u)" -f "node[[:space:]]+.*token-monitor-agy\.js" >/dev/null 2>&1; then
    printf "%s\n" "$DATA" | node "$HANDOFF_MONITOR" >/dev/null 2>&1 &
  fi
fi

STATUSLINE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SETTINGS_FILE="${AGY_STATUSLINE_SETTINGS:-}"
if [[ -z "$SETTINGS_FILE" ]]; then
  if [[ -f "$STATUSLINE_DIR/statusline_settings.json" ]]; then
    SETTINGS_FILE="$STATUSLINE_DIR/statusline_settings.json"
  else
    SETTINGS_FILE="${HOME}/.gemini/agy/cli/statusline_settings.json"
  fi
fi

if [[ ! -f "$SETTINGS_FILE" ]]; then
  echo "Settings file not found: $SETTINGS_FILE"
  exit 1
fi

# Load settings with fast cache to avoid repeated jq invocations
CACHE_DIR="${XDG_CACHE_HOME:-$HOME/.cache}/agy"
mkdir -p "$CACHE_DIR" 2>/dev/null && chmod 0700 "$CACHE_DIR" 2>/dev/null || true
SETTINGS_CACHE="${CACHE_DIR}/statusline_settings_${UID:-$(id -u)}.cache"

if [[ -f "$SETTINGS_CACHE" ]] && [[ "$SETTINGS_CACHE" -nt "$SETTINGS_FILE" ]]; then
  source "$SETTINGS_CACHE"
else
  CACHE_TMP="${SETTINGS_CACHE}.tmp.$$"
  if {
    jq -r 'to_entries[] | select(.key != "statusline_order") | select(.value.color != null) | "COLOR_\(.key)=\"\(.value.color | gsub("\""; "\\\""))\""' "$SETTINGS_FILE"
    STATUS_ITEMS=$(jq -r '.statusline_order[] as $k | select(.[$k].enabled == true) | $k' "$SETTINGS_FILE" | paste -sd, -)
    echo "STATUSLINE_ORDER=\"$STATUS_ITEMS\""
  } > "$CACHE_TMP" 2>/dev/null && mv "$CACHE_TMP" "$SETTINGS_CACHE" 2>/dev/null; then
    source "$SETTINGS_CACHE"
  else
    rm -f "$CACHE_TMP" 2>/dev/null || true
    # Fallback to in-memory parsing if cache generation fails
    eval "$(jq -r 'to_entries[] | select(.key != "statusline_order") | select(.value.color != null) | "COLOR_\(.key)=\"\(.value.color)\""' "$SETTINGS_FILE")"
    STATUSLINE_ORDER=$(jq -r '.statusline_order[] as $k | select(.[$k].enabled == true) | $k' "$SETTINGS_FILE" | paste -sd, -)
  fi
fi

# Extract fields using jq
eval "$(echo "$DATA" | jq -r '
  "CWD=" + (.cwd // "" | tostring | @sh),
  "SESSION_ID=" + (.session_id // "" | tostring | @sh),
  "CONVERSATION_ID=" + (.conversation_id // "" | tostring | @sh),
  "TRANSCRIPT_PATH=" + (.transcript_path // "" | tostring | @sh),
  "MODEL_ID=" + (.model.id // "" | tostring | @sh),
  "MODEL_NAME=" + (.model.display_name // "" | tostring | @sh),
  "PRODUCT=" + (.product // "" | tostring | @sh),
  "WS_CURRENT=" + (.workspace.current_dir // "" | tostring | @sh),
  "WS_PROJECT=" + (.workspace.project_dir // "" | tostring | @sh),
  "VERSION=" + (.version // "" | tostring | @sh),
  "PLAN_TIER=" + (.plan_tier // "" | tostring | @sh),
  "EMAIL=" + (.email // "" | tostring | @sh),
  "AGENT_NAME=" + (.agent.name // "" | tostring | @sh),
  "IN_TOKENS=" + (.context_window.total_input_tokens // 0 | tostring | @sh),
  "CUR_IN_TOKENS=" + (.context_window.current_usage.input_tokens // 0 | tostring | @sh),
  "CACHE_CREATE=" + (.context_window.current_usage.cache_creation_input_tokens // 0 | tostring | @sh),
  "CACHE_READ=" + (.context_window.current_usage.cache_read_input_tokens // 0 | tostring | @sh),
  "OUT_TOKENS=" + (.context_window.total_output_tokens // 0 | tostring | @sh),
  "CW_SIZE=" + (.context_window.context_window_size // 0 | tostring | @sh),
  "USED_PCT=" + (.context_window.used_percentage // 0 | tostring | @sh),
  "REMAINING_PCT=" + (.context_window.remaining_percentage // 0 | tostring | @sh),
  "REMAINING_QUOTA_PCT=" + (.quota.remaining_percentage // .usage.remaining_percentage // .remaining_quota_percentage // 100 | tostring | @sh),
  "QUOTA_3P_5H=" + (.quota["3p-5h"].remaining_fraction // "" | tostring | @sh),
  "QUOTA_3P_WK=" + (.quota["3p-weekly"].remaining_fraction // "" | tostring | @sh),
  "QUOTA_G_5H=" + (.quota["gemini-5h"].remaining_fraction // "" | tostring | @sh),
  "QUOTA_G_WK=" + (.quota["gemini-weekly"].remaining_fraction // "" | tostring | @sh),
  "QUOTA_ARGON_WK=" + (.quota["gemini-argon-wtu-weekly"].remaining_fraction // .quota["argon-weekly"].remaining_fraction // .quota["argon"].remaining_fraction // "" | tostring | @sh),
  "EXCEEDS_200K=" + (.exceeds_200k_tokens // false | tostring | @sh),
  "STATE=" + (.agent_state // "idle" | tostring | @sh),
  "VCS_TYPE=" + (.vcs.type // "" | tostring | @sh),
  "VCS_BRANCH=" + (.vcs.branch // "" | tostring | @sh),
  "VCS_CLIENT=" + (.vcs.client // "" | tostring | @sh),
  "VCS_DIRTY=" + (.vcs.dirty // false | tostring | @sh),
  "SANDBOX_ENABLED=" + (.sandbox.enabled // false | tostring | @sh),
  "SANDBOX_NET=" + (.sandbox.allow_network // false | tostring | @sh),
  "SUBAGENTS_COUNT=" + (.subagent_count // (.subagents // [] | length) | tostring | @sh),
  "ARTIFACTS_COUNT=" + (.artifact_count // (.artifacts // [] | length) | tostring | @sh),
  "PENDING_INPUT=" + (.pending_input_count // 0 | tostring | @sh),
  "TASKS_COUNT=" + (.task_count // (.background_tasks // [] | length) | tostring | @sh),
  "CONFIRMATION_PENDING=" + (.tool_confirmation_pending // false | tostring | @sh),
  "COLS=" + (.terminal_width // 80 | tostring | @sh)
' 2>/dev/null || echo 'STATE="idle" COLS="80"')"

# Fallback Git resolution if JSON payload has incomplete VCS data
if run_with_timeout 0.1s git -C "$CWD" rev-parse --git-dir &>/dev/null; then
  VCS_TYPE="git"
  if [[ -z "$VCS_BRANCH" ]]; then
    VCS_BRANCH=$(run_with_timeout 0.1s git -C "$CWD" branch --show-current 2>/dev/null || run_with_timeout 0.1s git -C "$CWD" rev-parse --abbrev-ref HEAD 2>/dev/null || echo "")
  fi
  if [[ "$VCS_DIRTY" == "false" ]]; then
    if [[ -n "$(run_with_timeout 0.1s git -C "$CWD" status --porcelain 2>/dev/null || true)" ]]; then
      VCS_DIRTY="true"
    fi
  fi
fi

if [[ -n "$CWD" ]]; then
  if [[ -n "${HOME:-}" && ( "$CWD" == "$HOME" || "$CWD" == "$HOME/" ) ]] || [[ "$CWD" == "~" || "$CWD" == "~/" ]]; then
    CWD_DISPLAY="~"
  elif [[ "$CWD" == "/" ]]; then
    CWD_DISPLAY="/"
  else
    CWD_DISPLAY="$(basename "$CWD")"
  fi
else
  CWD_DISPLAY=""
fi

if [[ -n "$WS_CURRENT" ]]; then
  if [[ -n "${HOME:-}" && ( "$WS_CURRENT" == "$HOME" || "$WS_CURRENT" == "$HOME/" ) ]] || [[ "$WS_CURRENT" == "~" || "$WS_CURRENT" == "~/" ]]; then
    WS_CURRENT="~"
  elif [[ "$WS_CURRENT" == "/" ]]; then
    WS_CURRENT="/"
  else
    WS_CURRENT="$(basename "$WS_CURRENT")"
  fi
fi

if [[ -n "$MODEL_NAME" ]]; then
  MODEL_DISPLAY="$(printf '%s\n' "$MODEL_NAME" | sed -E \
    -e 's/[Gg]emini [0-9.]+ [Aa]rgon/Argon/g' \
    -e 's/[Gg]emini ([0-9.]+( [Ff]lash))/\1/g' \
    -e 's/^[Cc]laude \(([^)]+)\)/\1/' \
    -e 's/^[Cc]laude //')"
else
  MODEL_DISPLAY=""
fi

USED_PCT_FMT=$(LC_NUMERIC=C printf "%.1f" "${USED_PCT:-0}" 2>/dev/null || echo "0.0")
USED_PCT_INT=${USED_PCT%.*}
USED_PCT_INT=${USED_PCT_INT:-0}

C_GREEN="\033[32m"
C_YELLOW="\033[33m"
C_CYAN="\033[36m"
C_MAGENTA="\033[35m"
C_RED="\033[31m"
C_BLUE="\033[34m"
C_GRAY="\033[90m"
C_BOLD_GREEN="\033[1;32m"
C_BOLD_YELLOW="\033[1;33m"
C_BOLD_CYAN="\033[1;36m"
C_BOLD_MAGENTA="\033[1;35m"
C_WHITE="\033[97m"
RESET="\033[0m"

# Helper to get color for an item
get_color() {
  local item=$1
  local default_color=$2
  local var_name="COLOR_$item"
  local color="${!var_name:-$default_color}"
  case "$color" in
    GREEN) echo "$C_GREEN" ;;
    YELLOW) echo "$C_YELLOW" ;;
    CYAN) echo "$C_CYAN" ;;
    MAGENTA) echo "$C_MAGENTA" ;;
    RED) echo "$C_RED" ;;
    BLUE) echo "$C_BLUE" ;;
    GRAY) echo "$C_GRAY" ;;
    BOLD_GREEN) echo "$C_BOLD_GREEN" ;;
    BOLD_YELLOW) echo "$C_BOLD_YELLOW" ;;
    BOLD_CYAN) echo "$C_BOLD_CYAN" ;;
    BOLD_MAGENTA) echo "$C_BOLD_MAGENTA" ;;
    WHITE) echo "$C_WHITE" ;;
    *) echo "$C_WHITE" ;;
  esac
}

# Helper to strip ANSI codes
strip_ansi() {
  echo -e "$1" | sed -E "s/\x1B\[([0-9]{1,2}(;[0-9]{1,2})?)?[mGK]//g"
}

# Helper to generate quota progress bar (context style)
gen_quota_bar() {
  local label=$1
  local val=$2
  
  if [[ -z "$val" ]]; then
    return 0
  fi
  
  local pct
  pct=$(awk -v r="$val" 'BEGIN {printf "%.0f", r * 100}')
  local pct_int=${pct%.*}
  pct_int=${pct_int:-0}
  
  # 百分比數字的顏色 (根據使用狀況顯示綠/黃/紅)
  local pct_color="${C_GREEN}"
  if [[ "$pct_int" -lt 20 ]]; then
    pct_color="${C_RED}"
  elif [[ "$pct_int" -lt 40 ]]; then
    pct_color="${C_YELLOW}"
  fi
  
  # 本來的進度條 (bar) 改為不同顏色：3p 用藍色，Argon 用青色，其他（Gemini等）用洋紅色
  local bar_color="${C_MAGENTA}"
  if [[ "$label" == *"3p"* ]]; then
    bar_color="${C_BLUE}"
  elif [[ "$label" == *"Argon"* || "$label" == *"argon"* ]]; then
    bar_color="${C_CYAN}"
  fi
  
  local bar=""
  local total_bars=5
  local filled_bars=$(( (pct_int + 10) / 20 ))
  (( filled_bars > 5 )) && filled_bars=5
  (( filled_bars < 0 )) && filled_bars=0
  local empty_bars=$((total_bars - filled_bars))
  
  for ((i=0; i<filled_bars; i++)); do bar="${bar}▰"; done
  for ((i=0; i<empty_bars; i++)); do bar="${bar}▱"; done
  
  echo -e "${C_WHITE}${label}${RESET} ${bar_color}${bar}${RESET} ${pct_color}${pct}%${RESET}"
}

rendered_items=()
model_index=-1

IFS=',' read -ra ADDR <<< "$STATUSLINE_ORDER"
for item in "${ADDR[@]}"; do
    case "$item" in
      state)
        color_code=$(get_color "state" "BOLD_GREEN")
        case "$STATE" in
          idle)      VAL="${color_code} READY${RESET}" ;;
          thinking)  VAL="${color_code}󱜙 THINKING${RESET}" ;;
          working)   VAL="${color_code}󱍢 WORKING${RESET}" ;;
          tool_use)  VAL="${color_code}🛠 TOOL USE${RESET}" ;;
          reviewing) VAL="${color_code}󱚞 REVIEWING${RESET}" ;;
          *)         VAL="${color_code}⏳ ${STATE}${RESET}" ;;
        esac
        rendered_items+=("$VAL")
        ;;
      model)
        if [[ -n "$MODEL_DISPLAY" ]]; then
          color_code=$(get_color "model" "MAGENTA")
          model_index=${#rendered_items[@]}
          rendered_items+=("${color_code}${MODEL_DISPLAY}${RESET}")
        fi
        ;;
      cwd)
        if [[ -n "$CWD_DISPLAY" ]]; then
          color_code=$(get_color "cwd" "BLUE")
          rendered_items+=("${color_code}${CWD_DISPLAY}${RESET}")
        fi
        ;;
      vcs)
        VCS_FMT=""
        if [[ -n "$VCS_TYPE" ]]; then
          VCS_FMT="$VCS_TYPE"
          if [[ -n "$VCS_BRANCH" ]]; then
            VCS_FMT+=":$VCS_BRANCH"
          fi
          if [[ "$VCS_DIRTY" == "true" ]]; then
             VCS_FMT+="*"
             color_code=$(get_color "vcs_dirty" "YELLOW")
          else
             color_code=$(get_color "vcs" "WHITE")
          fi
          VCS_FMT="${color_code}${VCS_FMT}${RESET}"
        fi
        rendered_items+=("$VCS_FMT")
        ;;
      sandbox)
        VAL="${C_WHITE}Sandbox:${RESET} ${C_GRAY}OFF${RESET}"
        if [[ "$SANDBOX_ENABLED" == "true" ]]; then
          color_code=$(get_color "sandbox" "GREEN")
          VAL="${C_WHITE}Sandbox:${RESET} ${color_code}ON${RESET}"
        fi
        rendered_items+=("$VAL")
        ;;
      context)
        BAR_COLOR="${C_GREEN}"
        [[ "$USED_PCT_INT" -ge 60 ]] && BAR_COLOR="${C_YELLOW}"
        [[ "$USED_PCT_INT" -ge 85 ]] && BAR_COLOR="${C_RED}"

        BAR=""
        TOTAL_BARS=10
        FILLED_BARS=$((USED_PCT_INT / 10))
        for ((i=0; i<FILLED_BARS; i++)); do BAR="${BAR}▰"; done
        for ((i=FILLED_BARS; i<TOTAL_BARS; i++)); do BAR="${BAR}▱"; done
        
        rendered_items+=("${C_WHITE}Context:${RESET} ${BAR_COLOR}${BAR}${RESET} ${C_YELLOW}${USED_PCT_FMT}%${RESET}")
        ;;
      tasks)
        color_code=$(get_color "tasks" "CYAN")
        rendered_items+=("${C_WHITE}Tasks:${RESET} ${color_code}${TASKS_COUNT}${RESET}")
        ;;
      artifacts)
        color_code=$(get_color "artifacts" "CYAN")
        rendered_items+=("${C_WHITE}Art:${RESET} ${color_code}${ARTIFACTS_COUNT}${RESET}")
        ;;
      cache)
        color_code=$(get_color "cache" "CYAN")
        if [[ "$CACHE_READ" -gt 0 ]]; then
          CACHE_HIT_PCT=$(awk -v cr="$CACHE_READ" -v ci="$CUR_IN_TOKENS" -v cc="$CACHE_CREATE" -v ti="$IN_TOKENS" 'BEGIN {
            cr += 0; ci += 0; cc += 0; ti += 0
            if (ci > 0 || cc > 0) {
              denom = ci + cc + cr
            } else if (ti >= cr) {
              denom = ti
            } else if (ti > 0) {
              denom = ti + cr
            } else {
              denom = cr
            }
            pct = (denom > 0) ? (cr / denom) * 100 : 0
            if (pct > 100) pct = 100
            if (pct < 0) pct = 0
            printf "%.0f", pct
          }')
        else
          CACHE_HIT_PCT="0"
        fi
        rendered_items+=("${C_WHITE}cache:${RESET} ${color_code}${CACHE_HIT_PCT}%${RESET}")
        ;;
      usage)
        part_3p=""
        part_g=""
        part_argon=""
        
        if [[ -n "$QUOTA_3P_5H" ]]; then
          part_3p=$(gen_quota_bar "3p5h" "$QUOTA_3P_5H")
        fi
        if [[ -n "$QUOTA_3P_WK" ]]; then
          bar_3pwk=$(gen_quota_bar "3pwk" "$QUOTA_3P_WK")
          if [[ -n "$part_3p" ]]; then
            part_3p="${part_3p}  ${bar_3pwk}"
          else
            part_3p="$bar_3pwk"
          fi
        fi
        
        if [[ -n "$QUOTA_G_5H" ]]; then
          part_g=$(gen_quota_bar "5h" "$QUOTA_G_5H")
        fi
        if [[ -n "$QUOTA_G_WK" ]]; then
          bar_gwk=$(gen_quota_bar "wk" "$QUOTA_G_WK")
          if [[ -n "$part_g" ]]; then
            part_g="${part_g}  ${bar_gwk}"
          else
            part_g="$bar_gwk"
          fi
        fi

        if [[ -n "$QUOTA_ARGON_WK" ]]; then
          part_argon=$(gen_quota_bar "Argon" "$QUOTA_ARGON_WK")
        fi

        quota_sections=()
        [[ -n "$part_3p" ]] && quota_sections+=("$part_3p")
        [[ -n "$part_argon" ]] && quota_sections+=("$part_argon")
        [[ -n "$part_g" ]] && quota_sections+=("$part_g")

        if [[ ${#quota_sections[@]} -gt 0 ]]; then
          QUOTA_LINE="${quota_sections[0]}"
          for ((i=1; i<${#quota_sections[@]}; i++)); do
            QUOTA_LINE="${QUOTA_LINE}  ${quota_sections[i]}"
          done
        else
          fallback_val=$(awk -v p="$REMAINING_QUOTA_PCT" 'BEGIN {print p / 100}')
          QUOTA_LINE=$(gen_quota_bar "Usage" "$fallback_val")
        fi
        ;;
      session_id)
        if [[ -n "$SESSION_ID" ]]; then
          color_code=$(get_color "session_id" "CYAN")
          rendered_items+=("${C_WHITE}Session:${RESET} ${color_code}${SESSION_ID}${RESET}")
        fi
        ;;
      conversation_id)
        if [[ -n "$CONVERSATION_ID" ]]; then
          color_code=$(get_color "conversation_id" "CYAN")
          rendered_items+=("${C_WHITE}Conv:${RESET} ${color_code}${CONVERSATION_ID}${RESET}")
        fi
        ;;
      transcript_path)
        if [[ -n "$TRANSCRIPT_PATH" ]]; then
          color_code=$(get_color "transcript_path" "CYAN")
          rendered_items+=("${C_WHITE}Transcript:${RESET} ${color_code}${TRANSCRIPT_PATH}${RESET}")
        fi
        ;;
      product)
        if [[ -n "$PRODUCT" ]]; then
          color_code=$(get_color "product" "CYAN")
          rendered_items+=("${color_code}${PRODUCT}${RESET}")
        fi
        ;;
      workspace)
        if [[ -n "$WS_CURRENT" ]]; then
          color_code=$(get_color "workspace" "CYAN")
          rendered_items+=("${C_WHITE}WS:${RESET} ${color_code}${WS_CURRENT}${RESET}")
        fi
        ;;
      version)
        if [[ -n "$VERSION" ]]; then
          color_code=$(get_color "version" "CYAN")
          rendered_items+=("${C_WHITE}Ver:${RESET} ${color_code}${VERSION}${RESET}")
        fi
        ;;
      plan_tier)
        if [[ -n "$PLAN_TIER" ]]; then
          color_code=$(get_color "plan_tier" "CYAN")
          rendered_items+=("${C_WHITE}Tier:${RESET} ${color_code}${PLAN_TIER}${RESET}")
        fi
        ;;
      email)
        if [[ -n "$EMAIL" ]]; then
          color_code=$(get_color "email" "CYAN")
          rendered_items+=("${color_code}${EMAIL}${RESET}")
        fi
        ;;
      agent)
        if [[ -n "$AGENT_NAME" ]]; then
          color_code=$(get_color "agent" "CYAN")
          rendered_items+=("${color_code}${AGENT_NAME}${RESET}")
        fi
        ;;
      subagents)
        color_code=$(get_color "subagents" "CYAN")
        rendered_items+=("${C_WHITE}Subagents:${RESET} ${color_code}${SUBAGENTS_COUNT:-0}${RESET}")
        ;;
      pending_input_count)
        color_code=$(get_color "pending_input_count" "CYAN")
        rendered_items+=("${C_WHITE}Pending Input:${RESET} ${color_code}${PENDING_INPUT}${RESET}")
        ;;
      tool_confirmation_pending)
        color_code=$(get_color "tool_confirmation_pending" "CYAN")
        VAL="${C_WHITE}Confirm:${RESET} ${C_GRAY}NO${RESET}"
        if [[ "$CONFIRMATION_PENDING" == "true" ]]; then
          color_code=$(get_color "tool_confirmation_pending" "RED")
          VAL="${C_WHITE}Confirm:${RESET} ${color_code}YES${RESET}"
        fi
        rendered_items+=("$VAL")
        ;;
      exceeds_200k_tokens)
        VAL=""
        if [[ "$EXCEEDS_200K" == "true" ]]; then
          color_code=$(get_color "exceeds_200k_tokens" "RED")
          VAL="${color_code}>200k${RESET}"
          rendered_items+=("$VAL")
        fi
        ;;
      *)
        color_code=$(get_color "$item" "CYAN")
        rendered_items+=("${color_code}[$item]${RESET}")
        ;;
    esac
done

# Helper to join array with separator
join_items() {
  local items=("$@")
  local output=""
  for item in "${items[@]}"; do
    if [[ -n "$item" ]]; then
      if [[ -n "$output" ]]; then
        output+="${C_GRAY} | ${RESET}"
      fi
      output+="$item"
    fi
  done
  echo -e "$output"
}

set +u
full_line=$(join_items "${rendered_items[@]}")
stripped=$(strip_ansi "$full_line")
visible_len=${#stripped}

if [[ -n "${QUOTA_LINE:-}" ]]; then
  if [[ "$visible_len" -le "$COLS" ]]; then
    echo -ne "╭─ "
    echo -e "$full_line"
    echo -ne "╰─ "
    echo -e "$QUOTA_LINE"
  else
    len=${#rendered_items[@]}
    if [[ "$model_index" -gt 0 ]]; then
      split_idx=$model_index
    else
      split_idx=$((len / 2))
    fi
    echo -ne "╭─ "
    join_items "${rendered_items[@]:0:split_idx}"
    echo -ne "├─ "
    join_items "${rendered_items[@]:split_idx}"
    echo -ne "╰─ "
    echo -e "$QUOTA_LINE"
  fi
else
  if [[ "$visible_len" -le "$COLS" ]]; then
    echo -e "$full_line"
  else
    len=${#rendered_items[@]}
    if [[ "$model_index" -gt 0 ]]; then
      split_idx=$model_index
    else
      split_idx=$((len / 2))
    fi
    echo -ne "╭─ "
    join_items "${rendered_items[@]:0:split_idx}"
    echo -ne "╰─ "
    join_items "${rendered_items[@]:split_idx}"
  fi
fi
