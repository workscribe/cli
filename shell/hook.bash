# Workscribe — developer work journal
# Do not edit this block manually. Managed by `workscribe init`.
# workscribe:hook:start
# workscribe:hook-version 5
# Sets _workscribe_now to now in milliseconds, or to nothing: bash 5's $EPOCHREALTIME, else `date +%s` (macOS's bash
# 3.2 has no $EPOCHREALTIME, and its BSD date has no %N). It sets a variable rather than printing, so reading the time
# starts no subshell, and it is emptied first so a failed reading is never an earlier one.
_workscribe_now_ms() {
  _workscribe_now=""
  if [[ -n "${EPOCHREALTIME:-}" ]]; then
    local micros=${EPOCHREALTIME//[.,]/}
    [[ $micros =~ ^[0-9]+$ ]] && _workscribe_now=$(( 10#$micros / 1000 ))
    return 0
  fi
  local seconds
  seconds=$(date +%s 2>/dev/null)
  [[ $seconds =~ ^[0-9]+$ ]] && _workscribe_now=$(( seconds * 1000 ))
  return 0
}

# Each line is read from history, which holds it as typed: $BASH_COMMAND is only one simple command of it. The DEBUG
# trap only notes when the line started, what history held then and which commands it ran. It is called with the status
# to return, which an earlier trap that runs after it sees as $?, and with $_ last, which keeps $_ as it was. A failed
# status is returned inside an `&&` list, so it neither fires an `ERR` trap nor closes a `set -e` shell
# The version 3 trap, still set in a shell that sources this over it, passes nothing
_workscribe_preexec() {
  _workscribe_note_command
  return "${1:-0}"
}

_workscribe_note_command() {
  [[ -n "${_workscribe_armed:-}" && -z "${COMP_LINE:-}" ]] || return 0
  # A `bind -x` key binding's commands aren't a typed line. bash 4 and later set READLINE_LINE while one runs
  [[ -z "${READLINE_LINE+set}" ]] || return 0
  # Under `set -T` (or `extdebug`) the trap also fires inside functions, the hook's own included: only the call was typed
  [[ -z "${FUNCNAME[2]:-}" ]] || return 0
  # Fired for the prompt's own first call: no other tool has taken the trap while the line ran
  [[ "$BASH_COMMAND" != _workscribe_precmd ]] || _workscribe_trap_alive=1
  # PS0 hasn't been expanded, so no line has been entered yet: this is still the prompt, whatever was added to it
  [[ -z "${_workscribe_needs_mark:-}" || -n "${_workscribe_typed:-}" ]] || return 0
  # The prompt's own commands, the ones that run while the trap is armed
  [[ "${_workscribe_prompt_list:-}" != *$'\n'"$BASH_COMMAND"$'\n'* ]] || return 0
  if [[ -z "${_workscribe_seq:-}" ]]; then
    _workscribe_now_ms
    _workscribe_cmd_start=$_workscribe_now
    # Read before the line runs: `history -s` or `history -c` in it would change what is there
    _workscribe_entry_at_start=$(_workscribe_history_entry)
  fi
  # Enough commands to tell two lines apart, without growing through a long loop
  [[ ${_workscribe_count:-0} -lt 20 ]] || return 0
  _workscribe_count=$(( ${_workscribe_count:-0} + 1 ))
  _workscribe_seq="${_workscribe_seq:-}$BASH_COMMAND"$'\037'
}

# The newest history line, with its number. Only `history` writes to what is captured: under `set -T` an earlier trap
# runs in the substitution too, and what it prints is dropped
_workscribe_history_entry() {
  { HISTTIMEFORMAT= builtin history 1 >&3; } 3>&1 >/dev/null 2>&1
}

# Sets _workscribe_line to the line that just ran, or to nothing
_workscribe_pick_line() {
  _workscribe_line=""
  # No baseline at the first prompt: the history file's last line is not a command that just ran
  [[ -n "${_workscribe_has_baseline:-}" ]] || return 0
  local entry text
  # What was noted before another tool took the trap may be prompt code, not the line
  # Another tool replaced PS0 after the arm: whether a line was entered is unknown, as when it takes the trap
  [[ -z "${_workscribe_needs_mark:-}" || -n "${_workscribe_typed:-}" || "${PS0-}" == *_workscribe_typed=1* ]] ||
    _workscribe_trap_alive=""
  [[ -n "${_workscribe_trap_alive:-}" ]] || { _workscribe_seq=""; _workscribe_cmd_start=""; }
  if [[ -n "${_workscribe_seq:-}" ]]; then
    entry=$_workscribe_entry_at_start
  else
    entry=$(_workscribe_history_entry)
  fi
  if [[ "$entry" != "$_workscribe_baseline" ]]; then
    # `  501  echo a`: spaces, the number, two characters (`*` or a space, then a space), then the line as typed
    text=${entry#"${entry%%[![:space:]]*}"}
    text=${text#"${text%%[!0-9]*}"}
    text=${text:2}
    if [[ -n "${_workscribe_seq:-}" ]]; then
      _workscribe_line=${text:-${_workscribe_seq%%$'\037'*}}
      _workscribe_kept_line=$_workscribe_line
      _workscribe_kept_seq=$_workscribe_seq
    elif [[ "$text" == "("* ]] || [[ -z "${_workscribe_trap_alive:-}" && "${text#"${text%%[![:space:]]*}"}" != "#"* ]]; then
      # A subshell fires no trap, and no line does once another tool has taken it (the first line after that tool
      # loads). Other lines that fire none (a comment, a syntax error) ran nothing
      _workscribe_line=$text
    fi
  elif [[ -n "${_workscribe_seq:-}" ]]; then
    # History didn't change: a repeat it ignored, else a line it doesn't keep (history off, a leading space)
    if [[ "$_workscribe_seq" == "${_workscribe_kept_seq:-}" ]]; then
      _workscribe_line=$_workscribe_kept_line
    else
      _workscribe_line=${_workscribe_seq%%$'\037'*}
    fi
  fi
}

# A line too long to pass as an argument would be lost whole. A heredoc body cut short has no end to be removed by, so
# only its first line is kept
_workscribe_cap_line() {
  [[ ${#_workscribe_line} -gt 16000 ]] || return 0
  [[ "$_workscribe_line" != *"<<"* ]] || _workscribe_line=${_workscribe_line%%$'\n'*}
  _workscribe_line=${_workscribe_line:0:16000}
}

_workscribe_record() {
  local exit_code=$1
  command -v workscribe &>/dev/null || return 0
  _workscribe_pick_line
  _workscribe_cap_line
  if [[ -n "$_workscribe_line" ]]; then
    # The command is captured even when it can't be timed: no duration rather than no event
    local now duration=""
    _workscribe_now_ms
    now=$_workscribe_now
    if [[ $now =~ ^[0-9]+$ && ${_workscribe_cmd_start:-} =~ ^[0-9]+$ ]]; then
      duration=$(( now - _workscribe_cmd_start ))
    fi
    # Started from a subshell, so it isn't a job of this shell: a prompt that counts jobs (starship) would show it,
    # and `$!` stays the user's own last job
    ( command workscribe _capture \
      --cmd "$_workscribe_line" \
      --cwd "$PWD" \
      --exit "$exit_code" \
      ${duration:+--duration "$duration"} \
      > /dev/null 2>&1 & )
  fi
  # Skip the alert check on the first precmd: it fires before the shell has
  # finished initializing, and that output gets mistaken for a startup error.
  if [[ -n "${_workscribe_primed:-}" ]] && [[ -f "$HOME/.workscribe/alerts.pending" ]]; then
    command workscribe alerts --check
  fi
  _workscribe_primed=1
}

# First in PROMPT_COMMAND, where $? is still the typed line's
_workscribe_precmd() {
  local exit_code=$?
  _workscribe_armed=""
  _workscribe_record "$exit_code"
  _workscribe_seq=""
  _workscribe_count=0
  _workscribe_cmd_start=""
  # Passed on to the prompt commands after this one. PROMPT_COMMAND calls this in an `&&` list, so a failed status
  # neither fires an `ERR` trap nor closes a `set -e` shell
  return "$exit_code"
}

# A command added after `_workscribe_arm` moves it back to the end, from the next prompt on. Sets _workscribe_moved when
# this prompt still runs in the old order
_workscribe_keep_arm_last() {
  _workscribe_moved=""
  # Its shape is read at every prompt, as a tool can make it an array later. One element behaves as a string does
  local indices=("${!PROMPT_COMMAND[@]}")
  if (( ${#indices[@]} < 2 || BASH_VERSINFO[0] * 100 + BASH_VERSINFO[1] < 501 )); then
    [[ "${PROMPT_COMMAND:-}" != *_workscribe_arm ]] || return 0
    PROMPT_COMMAND="${PROMPT_COMMAND//_workscribe_arm/:}"$'\n'"_workscribe_arm"
    _workscribe_moved=1
    return 0
  fi
  # An array may have gaps: its last element is at its last index, not at its length less one
  [[ "${PROMPT_COMMAND[${indices[${#indices[@]} - 1]}]}" != _workscribe_arm ]] || return 0
  local entry
  local entries=()
  for entry in "${PROMPT_COMMAND[@]}"; do
    # The arm may be inside a longer element: the string the hook was added as
    [[ "$entry" == _workscribe_arm ]] || entries+=("${entry//_workscribe_arm/:}")
  done
  PROMPT_COMMAND=("${entries[@]}" _workscribe_arm)
  _workscribe_moved=1
}

# bash 4.4 expands PS0 after a line is entered and before it runs, so the arithmetic in it notes that one was. It prints
# nothing. Only an interactive shell with `promptvars` expands it; without it, being last in PROMPT_COMMAND is relied on.
# Last in PROMPT_COMMAND: the history line now is the one the next is compared with, so nothing another prompt command
# added (`history -n`) is taken for a typed line
_workscribe_arm() {
  local newline=$'\n' list before after
  local IFS=$newline
  list="${PROMPT_COMMAND[*]}"
  list="$newline${list//;/$newline}$newline"
  while [[ "$list" == *"$newline"[[:blank:]]* ]]; do list=${list//"$newline"[[:blank:]]/$newline}; done
  while [[ "$list" == *[[:blank:]]"$newline"* ]]; do list=${list//[[:blank:]]"$newline"/$newline}; done
  # Only what is before `_workscribe_precmd` or after `_workscribe_arm` runs while armed: the entries between them may
  # read like a typed command and are never seen. Read before arm moves, as this prompt still runs in the old order
  before=${list%%"${newline}_workscribe_precmd"*}
  after=""
  [[ "$list" != *"${newline}_workscribe_arm$newline"* ]] || after=${list#*"${newline}_workscribe_arm$newline"}
  _workscribe_prompt_list="$before${newline}_workscribe_precmd$newline$after"
  unset IFS
  _workscribe_keep_arm_last
  _workscribe_baseline=$(_workscribe_history_entry)
  _workscribe_has_baseline=1
  _workscribe_seq=""
  _workscribe_count=0
  _workscribe_trap_alive=""
  _workscribe_armed=1
  _workscribe_typed=""
  _workscribe_needs_mark=""
  if (( BASH_VERSINFO[0] * 100 + BASH_VERSINFO[1] >= 404 )) && [[ $- == *i* ]] && shopt -q promptvars; then
    [[ "${PS0-}" == *"$_workscribe_ps0_mark"* ]] || PS0=$_workscribe_ps0_mark${PS0-}
    _workscribe_needs_mark=1
  elif [[ "${PS0-}" == *"$_workscribe_ps0_mark"* ]]; then
    # Unexpanded it would be printed before every command
    PS0=${PS0//"$_workscribe_ps0_mark"/}
  fi
  if [[ -z "$_workscribe_needs_mark" && -n "$_workscribe_moved" ]]; then
    # Without PS0, a command still behind the arm at this prompt would be taken for the line: leave the line untracked,
    # so history alone gives it
    _workscribe_armed=""
  fi
  # `bash-preexec` (and so atuin) runs its `preexec` for the first command after `__bp_interactive_mode`, which this
  # arm, running after it, would use up: the turn is given back. `force`, as it otherwise ignores a call from a function
  ! declare -F __bp_interactive_mode >/dev/null || __bp_interactive_mode force
}

# Run by PROMPT_COMMAND at the top level, at every prompt: a sourced file or a function can't see a DEBUG trap, and a
# tool that loads later (`bash-preexec`, atuin) replaces it. The one found runs after ours, so what it returns still
# counts (`extdebug`). Only `trap` writes to what is captured, as for `history` above
_workscribe_install_trap='_workscribe_trap_definition=$({ trap -p DEBUG >&3; } 3>&1 >/dev/null 2>&1)
if [[ "$_workscribe_trap_definition" != *_workscribe_preexec* ]]; then
  eval "_workscribe_prior_trap=($_workscribe_trap_definition)"
  if [[ -n "${_workscribe_prior_trap[2]:-}" ]]; then
    trap "_workscribe_preexec \"\$?\" \"\$_\" && : \"\$_\"
${_workscribe_prior_trap[2]}" DEBUG
  else
    trap "_workscribe_preexec 0 \"\$_\"" DEBUG
  fi
fi'
_workscribe_empty=""
_workscribe_ps0_mark='${_workscribe_empty:$((_workscribe_typed=1,0)):0}'
_workscribe_is_array=""
# bash 5.1 runs every element of an array PROMPT_COMMAND; an older one only the first, which the string form sets
if [[ "$(declare -p PROMPT_COMMAND 2>/dev/null)" == "declare -a"* ]] &&
  (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); then
  _workscribe_is_array=1
fi

# Added once, however often the rc file is sourced
if [[ "${PROMPT_COMMAND[*]:-}" != *_workscribe_arm* ]]; then
  # Set before it is read, or `set -u` stops the hook here when nothing has set it
  PROMPT_COMMAND=${PROMPT_COMMAND:-}
  # A version 3 hook already loaded in this shell: its entry is replaced
  PROMPT_COMMAND=${PROMPT_COMMAND//_workscribe_precmd;/}
  PROMPT_COMMAND=${PROMPT_COMMAND//_workscribe_precmd/}
  if [[ -n "$_workscribe_is_array" ]]; then
    PROMPT_COMMAND=('_workscribe_precmd && :' "${PROMPT_COMMAND[@]}" 'eval "$_workscribe_install_trap"' _workscribe_arm)
  else
    _workscribe_newline=$'\n'
    PROMPT_COMMAND="_workscribe_precmd && :$_workscribe_newline${PROMPT_COMMAND:+$PROMPT_COMMAND$_workscribe_newline}eval \"\$_workscribe_install_trap\"${_workscribe_newline}_workscribe_arm"
    unset _workscribe_newline
  fi
fi
# workscribe:hook:end
