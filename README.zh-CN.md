# dsh-question-shield

[English](./README.md) | 简体中文

别再因为随口问了一句，代码库就被直接重构；也别再让 Agent 擅自生成一堆你没要过的辅助脚本和文档。

---

## Before vs. After

### 1. 随口探讨 -> 代码直接被改

```text
# Before
you> 是不是把 handleRequest 改成异步会更好？

agent> 好主意！我现在就帮你改成异步...
  [edit] src/server.ts (+48 -31)
  [edit] src/router.ts (+22 -14)
  [edit] tests/server.test.ts (+39 -19)
# 你只是想聊聊利弊，结果被迫 `git checkout .`。
```

```text
# After (with dsh-question-shield)
you> 是不是把 handleRequest 改成异步会更好？

agent> 改动前可以先权衡这几点：
  - 优势：高并发下不阻塞 I/O，错误链路更清晰。
  - 代价：router.ts 里 3 处调用方都会传染成 async。
  如果你确认要改，我可以马上动手。
# 在你明确拍板前，零文件改动。
```

### 2. 修个 Bug -> 突然多出一堆莫名其妙的新文件

```text
# Before
you> 帮我修复一下 src/client.ts 里的超时 bug

agent> 修好了！另外顺手帮你建了几个辅助文件：
  [edit] src/client.ts (+4 -2)
  [write] scripts/verify_timeout_tmp.mjs (NEW)
  [write] TIMEOUT_FIX_NOTES.md (NEW)
```

```text
# After
you> 帮我修复一下 src/client.ts 里的超时 bug

agent>
  [edit] src/client.ts (+4 -2)
  [blocked] write scripts/verify_timeout_tmp.mjs
    [Question Shield] Blocked unsolicited file creation: "scripts/verify_timeout_tmp.mjs".
    The user did not ask to create a new file. Please edit existing files instead, or ask first.
```

---

## Why it happens

从**言语行为理论（Speech Act Theory）**来看，“是不是改成异步会更好？”和 “Would it be better to refactor this?” 属于**信息征询 / 是非疑问句（Information-seeking / Polar Questions）**，而不是**行动指令（Directives）**。但在编码 Agent 场景下，模型很容易触发讨好型倾向，把探讨性发问直接当成“立刻动手改代码”的命令。

`dsh-question-shield` 用本地中英文正则 + 当轮只读状态锁 + 工具执行前的文件存在性校验，把这条边界重新立起来。没有额外 LLM 调用，也不动 System Prompt 前缀，不会破坏 Prompt Cache。

（我的语言学知识居然有用了 lmao）

---

## 兼容性

- **DeepSeek Harness (`dsh`)**：支持 `0.2.x`（`>=0.2.0-0`）与 `0.3.x`（含 `0.3.0-alpha.*`、`0.3.0-rc.*`，已在 `0.3.0-rc.4` 下验证）。
- **预构建包**：Release tarball 内含预编译的 `lib/` 与 `cordis.patch.yml`，不包含安装期构建脚本（`prepare` / `postinstall`），`dsh plugin add` 无需配置 `allowBuilds`。

---

## 安装

### 通过预构建 Release 包安装到 DSH Profile

```sh
dsh plugin --profile default add https://github.com/skyskyskyl/dsh-question-shield/releases/download/v0.2.0/dsh-question-shield-0.2.0.tgz
```

### 或本地克隆并通过 `--patch` 加载

```sh
git clone https://github.com/skyskyskyl/dsh-question-shield.git
cd dsh-question-shield
pnpm install && pnpm run build
```

创建 `question-shield.patch.yml`：

```yaml
- insert:
    - id: question-shield
      name: /absolute/path/to/dsh-question-shield/lib/index.js
```

启动 DeepSeek Harness：

```sh
dsh --patch ./question-shield.patch.yml
```

---

## 配置项

所有配置均为可选，开箱即用。可在 profile 的 `cordis.patch.yml` 中按需覆盖：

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
          - "直接上线"
```

| 配置项 | 类型 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `enableQuestionShield` | `boolean` | `true` | 开启中英文探讨型提问识别与约束提示注入。 |
| `strictReadOnlyOnQuestion` | `boolean` | `true` | 提问回合硬拦截所有文件写入/编辑/补丁工具。 |
| `guardUnsolicitedFileCreate` | `boolean` | `true` | 拦截未经明确要求或点名的“新建文件”操作。 |
| `allowCreatePatterns` | `string[]` | `[]` | 允许自由新建文件的路径 glob 白名单（支持 `*`、`**`、`?`）。 |
| `extraWriteTools` | `string[]` | `[]` | 额外纳入提问锁定与新建拦截范围的自定义/MCP 写文件工具名列表。 |
| `customQuestionPatterns` | `string[]` | `[]` | 自定义扩展探讨型提问正则（不区分大小写）。 |
| `customDirectivePatterns` | `string[]` | `[]` | 自定义扩展明确指令排除正则（命中时不触发护栏）。 |

---

## 工作原理

1. **`agent/pre-step` 钩子**：
   - 检查本轮 `source.kind === 'user'` 的用户输入，支持纯中文、纯英文及中英混排。
   - 区分探讨型提问（如“是不是改成异步会更好？”）与礼貌型指令（如“能不能现在帮我把这个函数改成异步？”），避免误伤。
   - 仅在当轮 `messages` 末尾追加一句 `[Question Shield]` 约束提示，不修改 System Prompt 前缀，不影响 Prompt Cache。
   - 通过 `WeakMap<Agent, TurnState>` 按 Agent 隔离状态：同一回合后续 step 保持锁定，下一轮新指令自动解锁。
2. **`tools/pre-execute` 钩子**：
   - 拦截 DSH 内置文件变更工具（`write`、`edit`、`apply_patch`、`str_replace_editor` 的非 `view` 操作）以及 `extraWriteTools` 中配置的扩展写工具。
   - 若处于提问回合且 `strictReadOnlyOnQuestion: true`，直接返回 `deny` 提示模型先说明方案并等待确认。
   - 若处于普通回合且 `guardUnsolicitedFileCreate: true`，检查 `create` / `*** Add File:` / `*** Move to:` 目标路径，以及本地执行下 `write` / `extraWriteTools` 目标路径在磁盘上是否尚不存在；若用户既未表达新建意图、也未点名该文件名、且不在 `allowCreatePatterns` 白名单中，则直接拦截。

---

## 本地开发与测试

```sh
pnpm install
pnpm run typecheck
pnpm run build
pnpm test
```

## 开源协议

[MIT](./LICENSE)
