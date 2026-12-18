import { basename } from 'node:path'

const CODE_BLOCK_RE = /```[\s\S]*?```|`[^`]*`/g
const QUESTION_MARK_RE = /？|\?(?=[\s'")\]\u201d\u300d]|$)/
const QUESTION_CUES: readonly RegExp[] = [
  /是不是|要不要|能不能|有没有必要|会不会更好|会更好吗|怎么看|你觉得|是否应该|值不值得|可行吗/,
  /\b(should we|would it be better|what if|do you think|is it worth|could we consider|any thoughts on)\b/i,
]
const ZH_MUTATE = '(?:改|修改|重构|实现|写|修复|修一下|修好|加|添加|加上|删|删除|删掉|移除|去掉|创建|新建|生成|调整|替换|拆|拆分|抽|抽取|提取|合并|迁移|移动|重命名|更新|补上|执行|运行|升级|回滚)'
const DIRECTIVES: readonly RegExp[] = [
  new RegExp(`(?:帮我|请(?:你)?|麻烦(?:你)?)(?:${ZH_MUTATE}|把[^?？。\\n]{0,80}?${ZH_MUTATE})`),
  new RegExp(`(?:^|[,，。;；\\s])直接(?:${ZH_MUTATE}|把[^?？。\\n]{0,80}?${ZH_MUTATE})`),
  new RegExp(`(?:^|[,，。;；\\s])现在(?:就)?(?:${ZH_MUTATE}|帮我(?:${ZH_MUTATE}|把[^?？。\\n]{0,80}?${ZH_MUTATE})|把[^?？。\\n]{0,80}?${ZH_MUTATE})`),
  new RegExp(`现在就(?:${ZH_MUTATE}|把[^?？。\\n]{0,80}?${ZH_MUTATE})`),
  new RegExp(`^\\s*(?:写一个|写个|新建|创建|实现|重构|修复|修改|执行|删除|加上|把[^?？。\\n]{0,80}?${ZH_MUTATE})`),
  /\b(?:please|go ahead(?:\s+and)?|just)\s+(?:implement|refactor|fix|write|create|update|edit|change|modify|add|delete|remove)\b/i,
  /\b(?:can|could|would)\s+you\s+(?:please\s+)?(?:now\s+)?(?:implement|refactor|fix|write|create|update|edit|change|modify|add|delete|remove)\b/i,
  /\bhelp\s+me\s+(?:implement|refactor|fix|write|create|update|edit|change|modify)\b/i,
  /^\s*(?:implement|refactor\s+this|fix\s+it|write\s+a|create\s+a|go\s+ahead)\b/i,
]
const CREATE_INTENT: readonly RegExp[] = [
  /新建|创建|生成(?!环境)|导出|保存[为成到]|另存为|输出[为成到]|存[为成到]|新增(?:一?个)?文件|加(?:一?个)?(?:新)?(?:文件|脚本|模块|测试)|写(?:一?[个份篇张])?(?:新)?(?:脚本|文件|模块|测试|报告|文档|示例|demo)|初始化|建(?:一?个|新)(?:文件|脚本|模块|目录)|(?:再)?(?:出|做|写)一?[套份篇张]/i,
  /\b(?:create|new\s+file|add\s+a?\s*(?:new\s+)?file|generate|scaffold|init|initialize|(?:export|save|output)\s+(?:[\w-]+\s+){0,3}(?:to|as)|write\s+to|write\s+a\s+(?:new\s+)?(?:file|script|module|test|report|doc|guide|demo))\b/i,
]

export interface CompiledPatterns { question: RegExp[]; directive: RegExp[] }

function compileCustom(patterns: string[], field: string): RegExp[] {
  return patterns.map((p, i) => {
    try { return new RegExp(p, 'i') }
    catch (cause) {
      throw new Error(
        `question-shield: invalid regex in ${field}[${i}] (${JSON.stringify(p)}): ${cause instanceof Error ? cause.message : String(cause)}`,
        { cause },
      )
    }
  })
}

export function compilePatterns(customQ: string[] = [], customD: string[] = []): CompiledPatterns {
  return {
    question: [...QUESTION_CUES, ...compileCustom(customQ, 'customQuestionPatterns')],
    directive: [...DIRECTIVES, ...compileCustom(customD, 'customDirectivePatterns')],
  }
}

export function isExploratoryQuestion(text: string, patterns: CompiledPatterns = compilePatterns()): boolean {
  const trimmed = text.trim()
  if (!trimmed || patterns.directive.some(re => re.test(trimmed))) return false
  const prose = trimmed.replace(CODE_BLOCK_RE, '')
  return QUESTION_MARK_RE.test(prose) || patterns.question.some(re => re.test(trimmed))
}

export function hasFileCreateIntent(userText: string, targetPath: string): boolean {
  if (!userText.trim()) return false
  if (CREATE_INTENT.some(re => re.test(userText))) return true
  const norm = targetPath.replace(/\\/g, '/').replace(/^\.\//, '')
  const file = basename(norm)
  return (file && file !== norm ? [norm, file] : [norm]).some((candidate) => {
    if (!candidate) return false
    const escaped = candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(?<![a-zA-Z0-9_.-])${escaped}(?![a-zA-Z0-9_-]|\\.[a-zA-Z0-9_])`, 'i').test(userText)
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
