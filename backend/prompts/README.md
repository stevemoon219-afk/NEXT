# NEXT prompt layout

- `../system_prompt.md` — base persona. NEXT can rewrite this itself via
  `update_system_prompt`. Supports placeholders `{{assistant_name}}`,
  `{{callsign}}`, `{{honorific}}`, `{{user_name}}` (filled from config.json).
- `modes/<name>.md` — an optional suffix appended when a request arrives with
  `intent: "<name>"`. Drop a new file here to add a mode; no code change needed.
  The HUD's keyword detector picks workspace / teach / split automatically, and
  any client can pass any mode name explicitly.
- Long-term memory (`AI/memory.md` in the vault, see config `memory_note`) is
  appended as its own system block, so facts NEXT stores with `remember` are
  always in context.
