import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import type { Agent, PreStepDecision } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { PreToolDecision, ToolExecution } from '@deepseek-ai/dsh-tools'
import * as plugin from '../src/index.js'

function makeUserMsg(text: string) {
  return createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
}

function makeAgent(): Agent {
  return { id: `agent-${Math.random()}` } as unknown as Agent
}

function makeExec(name: string, args: unknown, agent: Agent): ToolExecution {
  return {
    name,
    arguments: args,
    agent,
    signal: new AbortController().signal,
  } as unknown as ToolExecution
}

async function runPreStep(ctx: Context, agent: Agent, texts: string[]): Promise<PreStepDecision> {
  const messages = texts.map(makeUserMsg)
  return ctx.waterfall(
    'agent/pre-step',
    { agent, messages, turn: 1, step: 1, signal: new AbortController().signal, modelSelection: {} as never },
    async () => ({ kind: 'enter', messages }),
  )
}

async function runPreTool(ctx: Context, exec: ToolExecution): Promise<PreToolDecision> {
  return ctx.waterfall('tools/pre-execute', exec, async () => ({ kind: 'allow' }))
}

async function mountPlugin(ctx: Context, config?: plugin.Config): Promise<void> {
  ctx.plugin(plugin, config)
  await new Promise<void>(resolve => setImmediate(resolve))
}

describe('dsh-question-shield plugin', () => {
  let tempDir: string
  let ctx: Context

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'dsh-qshield-'))
    writeFileSync(join(tempDir, 'existing.ts'), 'export const x = 1\n')
    ctx = new Context()
  })

  afterEach(() => {
    ctx.registry.delete(plugin)
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('injects Question Shield notice and blocks write/edit/patch tools on exploratory question turns', async () => {
    await mountPlugin(ctx)
    const agent = makeAgent()

    const stepDecision = await runPreStep(ctx, agent, ['是不是改成异步会更好？'])
    assert.equal(stepDecision.kind, 'enter')
    assert.equal(stepDecision.messages.length, 2)
    assert.deepEqual(stepDecision.messages[1].content[0], { type: 'text', text: plugin.QUESTION_SHIELD_NOTICE })

    // Mutating tools are blocked
    const writeRes = await runPreTool(ctx, makeExec('write', { file_path: join(tempDir, 'existing.ts'), content: 'x' }, agent))
    assert.equal(writeRes.kind, 'deny')
    assert.match(writeRes.reason, /\[Question Shield\]/)

    const editRes = await runPreTool(ctx, makeExec('edit', { file_path: join(tempDir, 'existing.ts') }, agent))
    assert.equal(editRes.kind, 'deny')

    const patchRes = await runPreTool(ctx, makeExec('apply_patch', { input: '*** Begin Patch\n*** Update File: existing.ts\n*** End Patch' }, agent))
    assert.equal(patchRes.kind, 'deny')

    const strReplaceRes = await runPreTool(ctx, makeExec('str_replace_editor', { command: 'str_replace', path: join(tempDir, 'existing.ts') }, agent))
    assert.equal(strReplaceRes.kind, 'deny')

    // Read-only tools remain allowed
    const readRes = await runPreTool(ctx, makeExec('read', { file_path: join(tempDir, 'existing.ts') }, agent))
    assert.equal(readRes.kind, 'allow')

    const viewRes = await runPreTool(ctx, makeExec('str_replace_editor', { command: 'view', path: join(tempDir, 'existing.ts') }, agent))
    assert.equal(viewRes.kind, 'allow')
  })

  it('preserves question-turn lock across follow-up steps and resets on next directive turn', async () => {
    await mountPlugin(ctx)
    const agent = makeAgent()

    await runPreStep(ctx, agent, ['Would it be better to refactor this?'])
    // Step 2 in same turn has no new user message
    const step2 = await runPreStep(ctx, agent, [])
    assert.equal(step2.kind, 'enter')
    assert.equal(step2.messages.length, 0)

    assert.equal((await runPreTool(ctx, makeExec('edit', { file_path: join(tempDir, 'existing.ts') }, agent))).kind, 'deny')

    // Next turn: explicit directive clears the lock
    const directiveStep = await runPreStep(ctx, agent, ['能不能现在帮我把这个函数改成异步？'])
    expect_allow: {
      assert.equal(directiveStep.kind, 'enter')
      assert.equal(directiveStep.messages.length, 1)
    }

    assert.equal((await runPreTool(ctx, makeExec('edit', { file_path: join(tempDir, 'existing.ts') }, agent))).kind, 'allow')
  })

  it('deduplicates notice on consecutive question turns while keeping read-only lock', async () => {
    await mountPlugin(ctx)
    const agent = makeAgent()

    const q1 = await runPreStep(ctx, agent, ['是不是改成异步会更好？'])
    assert.equal(q1.kind, 'enter')
    assert.equal(q1.messages.length, 2)

    const q2 = await runPreStep(ctx, agent, ['那内存占用呢？'])
    assert.equal(q2.kind, 'enter')
    assert.equal(q2.messages.length, 1)
    assert.equal((await runPreTool(ctx, makeExec('edit', { file_path: join(tempDir, 'existing.ts') }, agent))).kind, 'deny')

    // After a directive turn resets state, a new question turn injects again
    await runPreStep(ctx, agent, ['帮我改一下 existing.ts'])
    const q3 = await runPreStep(ctx, agent, ['还需要加锁吗？'])
    assert.equal(q3.kind, 'enter')
    assert.equal(q3.messages.length, 2)
  })

  it('allows editing existing files on normal turns but blocks unsolicited new file creation', async () => {
    await mountPlugin(ctx)
    const agent = makeAgent()

    await runPreStep(ctx, agent, ['帮我修复一下 existing.ts 里的逻辑'])

    // Existing file -> allowed
    const existingWrite = await runPreTool(ctx, makeExec('write', { file_path: join(tempDir, 'existing.ts'), content: 'export const x = 2\n' }, agent))
    assert.equal(existingWrite.kind, 'allow')

    // Unsolicited new file -> blocked
    const newPath = join(tempDir, 'helper-script.ts')
    const newWrite = await runPreTool(ctx, makeExec('write', { file_path: newPath, content: '// extra' }, agent))
    assert.equal(newWrite.kind, 'deny')
    assert.match(newWrite.reason, /Blocked unsolicited file creation/)

    // apply_patch adding a new file -> blocked
    const patchAdd = await runPreTool(ctx, makeExec('apply_patch', {
      input: `*** Begin Patch\n*** Add File: ${join(tempDir, 'unsolicited.md')}\n+hi\n*** End Patch`,
    }, agent))
    assert.equal(patchAdd.kind, 'deny')
  })

  it('allows new file creation when user explicitly requests it or names the file', async () => {
    await mountPlugin(ctx)
    const agent = makeAgent()

    await runPreStep(ctx, agent, ['帮我新建一个 utils.ts'])
    const created = await runPreTool(ctx, makeExec('write', { file_path: join(tempDir, 'utils.ts'), content: 'export {}' }, agent))
    assert.equal(created.kind, 'allow')

    await runPreStep(ctx, agent, ['把校验逻辑抽到 validator.ts 里面'])
    const named = await runPreTool(ctx, makeExec('write', { file_path: join(tempDir, 'validator.ts'), content: 'export {}' }, agent))
    assert.equal(named.kind, 'allow')
  })

  it('respects allowCreatePatterns and strictReadOnlyOnQuestion config options', async () => {
    await mountPlugin(ctx, {
      strictReadOnlyOnQuestion: false,
      allowCreatePatterns: ['**/*.test.ts'],
    })
    const agent = makeAgent()

    // Question turn with strictReadOnlyOnQuestion: false -> injects notice, allows edit
    const step = await runPreStep(ctx, agent, ['Should we add tests?'])
    assert.equal(step.kind, 'enter')
    assert.equal(step.messages.length, 2)
    assert.equal((await runPreTool(ctx, makeExec('edit', { file_path: join(tempDir, 'existing.ts') }, agent))).kind, 'allow')

    // Normal turn creating a whitelisted *.test.ts file -> allowed
    await runPreStep(ctx, agent, ['帮我修一下 bug'])
    assert.equal((await runPreTool(ctx, makeExec('write', { file_path: join(tempDir, 'foo.test.ts'), content: '' }, agent))).kind, 'allow')
  })

  it('supports disabling individual guards via config', async () => {
    await mountPlugin(ctx, {
      enableQuestionShield: false,
      guardUnsolicitedFileCreate: false,
    })
    const agent = makeAgent()

    const step = await runPreStep(ctx, agent, ['是不是改成异步会更好？'])
    assert.equal(step.kind, 'enter')
    assert.equal(step.messages.length, 1)

    const created = await runPreTool(ctx, makeExec('write', { file_path: join(tempDir, 'brand-new.ts'), content: 'export {}' }, agent))
    assert.equal(created.kind, 'allow')
  })

  it('skips local existsSync on non-local exec.host while still blocking explicit creates', async () => {
    await mountPlugin(ctx)
    const agent = makeAgent()
    const host = { id: 'ssh-dev' as never, cwd: '/remote/repo' }

    await runPreStep(ctx, agent, ['帮我修改一下 remote.ts'])

    const remoteWrite = await runPreTool(ctx, {
      ...makeExec('write', { file_path: 'remote.ts', content: 'export const ok = true\n' }, agent),
      host,
    })
    assert.equal(remoteWrite.kind, 'allow')

    const remoteAdd = await runPreTool(ctx, {
      ...makeExec('apply_patch', { input: '*** Begin Patch\n*** Add File: unsolicited.ts\n+x\n*** End Patch' }, agent),
      host,
    })
    assert.equal(remoteAdd.kind, 'deny')
    assert.match(remoteAdd.reason, /Ask the user for confirmation before creating it/)
  })

  it('blocks custom extraWriteTools on question turns and guards unsolicited creates', async () => {
    await mountPlugin(ctx, { extraWriteTools: ['mcp_fs_write'] })
    const agent = makeAgent()

    await runPreStep(ctx, agent, ['帮我把遇到的问题列出来好吗？'])
    const blockedOnQ = await runPreTool(ctx, makeExec('mcp_fs_write', { path: join(tempDir, 'existing.ts') }, agent))
    assert.equal(blockedOnQ.kind, 'deny')
    assert.match(blockedOnQ.reason, /\[Question Shield\]/)

    await runPreStep(ctx, agent, ['帮我修复 existing.ts'])
    const existingAllowed = await runPreTool(ctx, makeExec('mcp_fs_write', { path: join(tempDir, 'existing.ts') }, agent))
    assert.equal(existingAllowed.kind, 'allow')

    const newBlocked = await runPreTool(ctx, makeExec('mcp_fs_write', { path: join(tempDir, 'NOTES.md') }, agent))
    assert.equal(newBlocked.kind, 'deny')
    assert.match(newBlocked.reason, /Ask the user for confirmation before creating it/)
  })

  it('guards apply_patch *** Move to: against unsolicited new file creation', async () => {
    await mountPlugin(ctx)
    const agent = makeAgent()

    await runPreStep(ctx, agent, ['帮我修复一下 existing.ts 里的逻辑'])
    const unsolicitedMove = await runPreTool(ctx, makeExec('apply_patch', {
      input: `*** Begin Patch\n*** Update File: existing.ts\n*** Move to: ${join(tempDir, 'renamed-unsolicited.ts')}\n*** End Patch`,
    }, agent))
    assert.equal(unsolicitedMove.kind, 'deny')
    assert.match(unsolicitedMove.reason, /Ask the user for confirmation before creating it/)

    await runPreStep(ctx, agent, ['帮我把 existing.ts 重命名为 moved.ts'])
    const requestedMove = await runPreTool(ctx, makeExec('apply_patch', {
      input: `*** Begin Patch\n*** Update File: existing.ts\n*** Move to: ${join(tempDir, 'moved.ts')}\n*** End Patch`,
    }, agent))
    assert.equal(requestedMove.kind, 'allow')
  })
})
