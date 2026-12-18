import { existsSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent, PreStepDecision } from '@deepseek-ai/dsh-agent'
import { createUserMessage, type ContextFormed } from '@deepseek-ai/dsh-llm'
import type { PreToolDecision, ToolExecution } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-working-directory'
import { Config, resolveConfig } from './config.js'
import { compilePatterns, hasFileCreateIntent, isExploratoryQuestion, matchesAnyGlob } from './detector.js'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'question-shield': { kind: 'question-shield' } & ContextFormed
  }
}

export { Config, resolveConfig, type ResolvedConfig } from './config.js'
export { compilePatterns, hasFileCreateIntent, isExploratoryQuestion, matchesAnyGlob } from './detector.js'

export const name = 'question-shield'
export const QUESTION_SHIELD_NOTICE =
  '[Question Shield] The user is asking an exploratory question, not issuing a modification command. '
  + 'Analyze trade-offs and answer objectively. Do NOT modify or create files unless explicitly confirmed.'

interface TurnState { isQuestionTurn: boolean; userText: string; noticeInjected: boolean }
interface MutationInfo { mutates: boolean; createCandidates: string[]; explicitCreate: boolean }

const pickPath = (raw: unknown): string | undefined => {
  if (!raw || typeof raw !== 'object') return undefined
  const val = (raw as Record<string, unknown>).file_path ?? (raw as Record<string, unknown>).path
  return typeof val === 'string' && val.trim() ? val.trim() : undefined
}

export function inspectFileMutation(
  toolName: string,
  rawArgs: unknown,
  extraWriteTools: readonly string[] = [],
): MutationInfo {
  if (toolName === 'write' || toolName === 'write_file' || toolName === 'create_file' || extraWriteTools.includes(toolName)) {
    const p = pickPath(rawArgs)
    return { mutates: true, createCandidates: p ? [p] : [], explicitCreate: toolName === 'create_file' }
  }
  if (toolName === 'edit' || toolName === 'edit_file') {
    return { mutates: true, createCandidates: [], explicitCreate: false }
  }
  if (toolName === 'apply_patch') {
    const input = rawArgs && typeof rawArgs === 'object' && typeof (rawArgs as Record<string, unknown>).input === 'string'
      ? (rawArgs as Record<string, string>).input : ''
    const added = [...input.matchAll(/^\*\*\*\s+Add File:\s*(.+)$/gm)].map(m => m[1].trim()).filter(Boolean)
    const moved = [...input.matchAll(/^\*\*\*\s+Move to:\s*(.+)$/gm)].map(m => m[1].trim()).filter(Boolean)
    return { mutates: true, createCandidates: [...added, ...moved], explicitCreate: added.length > 0 }
  }
  if (toolName === 'str_replace_editor') {
    const cmd = rawArgs && typeof rawArgs === 'object' ? (rawArgs as Record<string, unknown>).command : ''
    if (cmd === 'view') return { mutates: false, createCandidates: [], explicitCreate: false }
    const p = pickPath(rawArgs)
    const isCreate = cmd === 'create'
    return { mutates: true, createCandidates: isCreate && p ? [p] : [], explicitCreate: isCreate }
  }
  return { mutates: false, createCandidates: [], explicitCreate: false }
}

export function apply(ctx: Context, rawConfig: Config = {}): void {
  const cfg = resolveConfig(rawConfig)
  const extraWriteTools = cfg.extraWriteTools.map(t => t.trim()).filter(Boolean)
  const patterns = compilePatterns(cfg.customQuestionPatterns, cfg.customDirectivePatterns)
  const turnStates = new WeakMap<Agent, TurnState>()

  ctx.on('agent/pre-step', async ({ agent, messages }, next): Promise<PreStepDecision> => {
    const userText = messages.filter(m => m.source.kind === 'user')
      .flatMap(m => m.content).filter(b => b.type === 'text').map(b => b.text).join('\n').trim()
    let injectNotice = false
    if (userText) {
      const isQuestionTurn = cfg.enableQuestionShield && isExploratoryQuestion(userText, patterns)
      const prev = turnStates.get(agent)
      injectNotice = isQuestionTurn && !(prev?.isQuestionTurn && prev.noticeInjected)
      turnStates.set(agent, { isQuestionTurn, userText, noticeInjected: isQuestionTurn })
    }
    const decision = await next()
    if (!injectNotice || decision.kind !== 'enter') return decision
    return {
      ...decision,
      messages: [
        ...decision.messages,
        createUserMessage({
          content: [{ type: 'text', text: QUESTION_SHIELD_NOTICE }],
          source: { kind: 'question-shield', form: 'notice', summary: 'Exploratory question turn' },
        }),
      ],
    }
  })

  ctx.on('tools/pre-execute', async (exec: ToolExecution, next): Promise<PreToolDecision> => {
    const mutation = inspectFileMutation(exec.name, exec.arguments, extraWriteTools)
    if (!mutation.mutates) return next()

    const state = exec.agent ? turnStates.get(exec.agent) : undefined
    if (cfg.enableQuestionShield && cfg.strictReadOnlyOnQuestion && state?.isQuestionTurn) {
      return {
        kind: 'deny',
        reason: `[Question Shield] Blocked "${exec.name}" during an exploratory question turn. `
          + 'Analyze trade-offs and explain your proposal first, then wait for explicit user confirmation.',
      }
    }

    if (cfg.guardUnsolicitedFileCreate && mutation.createCandidates.length > 0) {
      let cwd: string | undefined
      for (const target of mutation.createCandidates) {
        if (matchesAnyGlob(target, cfg.allowCreatePatterns)) continue
        let isNewFile = mutation.explicitCreate
        if (!isNewFile && !exec.host) {
          if (cwd === undefined) {
            const wd = ctx.get('workingDirectory')
            cwd = (wd && exec.agent ? await wd.ensure(exec.agent, exec.signal) : undefined) ?? process.cwd()
          }
          const fullPath = isAbsolute(target) ? target : resolve(cwd, target)
          isNewFile = !existsSync(fullPath)
        }
        if (isNewFile && !hasFileCreateIntent(state?.userText ?? '', target)) {
          return {
            kind: 'deny',
            reason: `[Question Shield] Blocked unsolicited file creation: "${target}". `
              + 'The user did not ask to create a new file. Ask the user for confirmation before creating it, or edit the relevant existing file if appropriate.',
          }
        }
      }
    }
    return next()
  })
}
