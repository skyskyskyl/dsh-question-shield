# dsh-question-shield

English | [简体中文](./README.zh-CN.md)

Stop your coding agent from refactoring your repo when you're just thinking out loud — and stop it from spawning random helper files you never asked for.

---

## Before vs. After

### 1. Casual Question -> Accidental Refactor

```text
# Before
you> Would it be better to make handleRequest() async?

agent> Great idea! Making it async right now...
  [edit] src/server.ts (+48 -31)
  [edit] src/router.ts (+22 -14)
  [edit] tests/server.test.ts (+39 -19)
# You only wanted to discuss trade-offs. Now you're running `git checkout .`.
```

```text
# After (with dsh-question-shield)
you> Would it be better to make handleRequest() async?

agent> Trade-offs to consider before changing handleRequest():
  - Pros: non-blocking I/O under concurrent load, cleaner error propagation.
  - Cons: viral async coloring across 3 callers in router.ts.
  Want me to go ahead and refactor it?
# Zero files touched until you say the word.
```

### 2. Bug Fix -> Unsolicited File Sprawl

```text
# Before
you> Fix the timeout bug in src/client.ts

agent> Fixed! Also created a few helper files for you:
  [edit] src/client.ts (+4 -2)
  [write] scripts/verify_timeout_tmp.mjs (NEW)
  [write] TIMEOUT_FIX_NOTES.md (NEW)
```

```text
# After
you> Fix the timeout bug in src/client.ts

agent>
  [edit] src/client.ts (+4 -2)
  [blocked] write scripts/verify_timeout_tmp.mjs
    [Question Shield] Blocked unsolicited file creation: "scripts/verify_timeout_tmp.mjs".
    The user did not ask to create a new file. Please edit existing files instead, or ask first.
```

---

## Why it happens

In **Speech Act Theory**, *"Would it be better to refactor this?"* and *"是不是改成异步会更好？"* are **Information-seeking / Polar Questions**, not **Directives**. Coding agents trained to be eagerly helpful often collapse that distinction and treat every hypothetical question as an implicit order to start editing files.

`dsh-question-shield` restores that boundary locally using bilingual regex heuristics, a per-turn read-only lock, and a pre-execution file-creation guard. No extra LLM calls, and no system-prompt edits that bust your Prompt Cache.

(Never thought my linguistics knowledge would actually come in handy here lmao.)

---

## Compatibility

- **DeepSeek Harness (`dsh`)**: `0.2.x` (`>=0.2.0-0`) and `0.3.x` (including `0.3.0-alpha.*` and `0.3.0-rc.*`, verified against `0.3.0-rc.4`).
- **Prebuilt tarball**: Ships compiled `lib/` and `cordis.patch.yml` with no install-time build scripts (`prepare` / `postinstall`), so `dsh plugin add` works without `allowBuilds`.

---

## Installation

### Install prebuilt tarball into a DSH profile

```sh
dsh plugin --profile default add https://github.com/skyskyskyl/dsh-question-shield/releases/download/v0.2.0/dsh-question-shield-0.2.0.tgz
```

### Or load locally via `--patch`

```sh
git clone https://github.com/skyskyskyl/dsh-question-shield.git
cd dsh-question-shield
pnpm install && pnpm run build
```

Create a patch file `question-shield.patch.yml`:

```yaml
- insert:
    - id: question-shield
      name: /absolute/path/to/dsh-question-shield/lib/index.js
```

Run DeepSeek Harness with the overlay:

```sh
dsh --patch ./question-shield.patch.yml
```

---

## Configuration

All options are optional with sensible defaults. Override them in your profile's `cordis.patch.yml`:

```yaml
- insert:
    - id: question-shield
      name: dsh-question-shield
      config:
        enableQuestionShield: true
        strictReadOnlyOnQuestion: true
        guardUnsolicitedFileCreate: true
        allowCreatePatterns:
          - "**/*.test.ts"
          - "tmp/**"
        extraWriteTools:
          - "mcp_fs_write"
        customQuestionPatterns:
          - "\\bbrainstorm\\b"
        customDirectivePatterns:
          - "\\bship it\\b"
```

| Option | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `enableQuestionShield` | `boolean` | `true` | Detect exploratory questions (EN/ZH) and inject a read-only reminder. |
| `strictReadOnlyOnQuestion` | `boolean` | `true` | Hard-block file mutation tools during a detected question turn. |
| `guardUnsolicitedFileCreate` | `boolean` | `true` | Block creating non-existent files unless explicitly requested or named by the user. |
| `allowCreatePatterns` | `string[]` | `[]` | Glob whitelist (`*`, `**`, `?`) for paths allowed to be created freely. |
| `extraWriteTools` | `string[]` | `[]` | Additional custom or MCP write tool names to include under question-turn and file-creation guards. |
| `customQuestionPatterns` | `string[]` | `[]` | Extra regex patterns (case-insensitive) treated as exploratory question cues. |
| `customDirectivePatterns` | `string[]` | `[]` | Extra regex patterns (case-insensitive) that override question detection as directives. |

---

## How it works

1. **`agent/pre-step` hook**:
   - Inspects incoming `source.kind === 'user'` messages in Chinese, English, or mixed text.
   - Distinguishes exploratory questions (`是不是...`, `Would it be better...`, `?`/`？`) from polite commands (`能不能现在帮我把...改成...？`, `Can you please refactor...`).
   - Appends a short `[Question Shield]` notice at the end of the current turn's `messages` without touching the system prompt prefix, so Prompt Cache stays warm.
   - Tracks per-agent turn state in a `WeakMap<Agent, TurnState>` so follow-up tool steps stay guarded and new directive turns immediately unlock.
2. **`tools/pre-execute` hook**:
   - Intercepts built-in DSH file mutation tools (`write`, `edit`, `apply_patch`, non-`view` `str_replace_editor` commands) plus any tools listed in `extraWriteTools`.
   - During a question turn with `strictReadOnlyOnQuestion: true`, denies mutations and tells the model to explain trade-offs first.
   - During normal turns with `guardUnsolicitedFileCreate: true`, checks `create` / `*** Add File:` / `*** Move to:` targets and (on local executions) whether `write` / `extraWriteTools` targets already exist; unless the user asked to create a file, directly named the file, or the path matches `allowCreatePatterns`, the creation is denied.

---

## Development

```sh
pnpm install
pnpm run typecheck
pnpm run build
pnpm test
```

## License

[MIT](./LICENSE)
