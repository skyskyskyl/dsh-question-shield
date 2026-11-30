import { basename } from 'node:path'

const QUESTION_END_RE = /[?？]\s*$/
const QUESTION_CUES: readonly RegExp[] = [
  /是不是|要不要|能不能|有没有必要|会不会更好|会更好吗|怎么看|你觉得|是否应该|值不值得|可行吗/,
  /\b(should we|would it be better|what if|do you think|is it worth|could we consider|any thoughts on)\b/i,
]
const DIRECTIVES: readonly RegExp[] = [
  /帮我(?:把|改|修改|重构|实现|写|修复|修一下|加|添加|删|删除|创建|新建|生成|调整|替换)/,
  /直接(?:改|修改|重构|实现|写|创建|新建|执行|运行|删|替换)/,
  /现在(?:就)?(?:改|修改|重构|实现|写|执行|帮我|把)/,
  /(?:请|麻烦)(?:你)?(?:把|改|修改|重构|实现|写|修复|创建|新建|执行|删)/,
  /^\s*(?:写一个|写个|新建|创建|实现|重构|修复|修改|执行|删除|加上)/,
  /\b(?:please|go ahead(?:\s+and)?|just)\s+(?:implement|refactor|fix|write|create|update|edit|change|modify|add|delete|remove)\b/i,
  /\b(?:can|could|would)\s+you\s+(?:please\s+)?(?:now\s+)?(?:implement|refactor|fix|write|create|update|edit|change|modify|add|delete|remove)\b/i,
  /\bhelp\s+me\s+(?:implement|refactor|fix|write|create|update|edit|change|modify)\b/i,
  /^\s*(?:implement|refactor\s+this|fix\s+it|write\s+a|create\s+a|go\s+ahead)\b/i,
]
const CREATE_INTENT: readonly RegExp[] = [
  /新建|创建|生成(?!环境)|导出|保存为|另存为|加(?:一个|个)文件|写(?:一个|个)(?:脚本|文件|模块|测试)|初始化|建(?:一个|个)文件|(?:再)?(?:出|做|写)一?[套份篇张]/,
  /\b(?:create|new\s+file|add\s+a?\s*file|generate|scaffold|init|initialize|write\s+a\s+(?:new\s+)?(?:file|script|module|test))\b/i,
]

export interface CompiledPatterns { question: RegExp[]; directive: RegExp[] }

export function compilePatterns(customQ: string[] = [], customD: string[] = []): CompiledPatterns {
  return {
    question: [...QUESTION_CUES, ...customQ.map(p => new RegExp(p, 'i'))],
    directive: [...DIRECTIVES, ...customD.map(p => new RegExp(p, 'i'))],
  }
}

export function isExploratoryQuestion(text: string, patterns: CompiledPatterns = compilePatterns()): boolean {
  const trimmed = text.trim()
  if (!trimmed || patterns.directive.some(re => re.test(trimmed))) return false
  return QUESTION_END_RE.test(trimmed) || patterns.question.some(re => re.test(trimmed))
}

export function hasFileCreateIntent(userText: string, targetPath: string): boolean {
  if (!userText.trim()) return false
  if (CREATE_INTENT.some(re => re.test(userText))) return true
  const norm = targetPath.replace(/\\/g, '/').replace(/^\.\//, '')
  const file = basename(norm)
  return (file && file !== norm ? [norm, file] : [norm]).some((candidate) => {
    if (!candidate) return false
    const escaped = candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(^|[\\s\`'"(\\[/,，。：:；;])${escaped}(?=$|[\\s\`'")\\],，。：:；;?!？！])`, 'i').test(userText)
  })
}

export function matchesAnyGlob(targetPath: string, patterns: readonly string[]): boolean {
  const norm = targetPath.replace(/\\/g, '/').replace(/^\.\//, '')
  return patterns.some((pattern) => {
    const clean = pattern.replace(/\\/g, '/').replace(/^\.\//, '')
    const re = clean.replace(/[.+^${}()|[\]\\]|\*\*\/|\*\*|\*|\?/g, t =>
      t === '**/' ? '(?:.*/)?' : t === '**' ? '.*' : t === '*' ? '[^/]*' : t === '?' ? '[^/]' : `\\${t}`)
    return new RegExp(`^${re}$`).test(norm)
  })
}
