import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { compilePatterns, hasFileCreateIntent, isExploratoryQuestion, matchesAnyGlob } from '../src/detector.js'

describe('isExploratoryQuestion', () => {
  it('triggers on Chinese exploratory questions', () => {
    assert.equal(isExploratoryQuestion('是不是改成异步会更好？'), true)
    assert.equal(isExploratoryQuestion('要不要把这段逻辑抽成独立函数'), true)
    assert.equal(isExploratoryQuestion('你觉得有没有必要加一层缓存'), true)
    assert.equal(isExploratoryQuestion('这个方案怎么看？'), true)
  })

  it('triggers on English exploratory questions', () => {
    assert.equal(isExploratoryQuestion('Would it be better to refactor this?'), true)
    assert.equal(isExploratoryQuestion('Should we switch to a streaming parser?'), true)
    assert.equal(isExploratoryQuestion('What if we cache the AST in memory?'), true)
    assert.equal(isExploratoryQuestion('Do you think this is worth optimizing'), true)
    assert.equal(isExploratoryQuestion('Could we consider using WeakMap here'), true)
  })

  it('triggers on multi-sentence inputs when a sentence asks a question', () => {
    assert.equal(isExploratoryQuestion('Would it be better to use Redis? Not sure about memory overhead.'), true)
    assert.equal(isExploratoryQuestion('Is Redis fast enough? Not sure about memory overhead.'), true)
    assert.equal(isExploratoryQuestion('是不是改成异步更好？我有点担心调用链太长。'), true)
    assert.equal(isExploratoryQuestion('内存占用高吗？我看不太准。'), true)
    assert.equal(isExploratoryQuestion('Check https://example.com?a=1 and inspect auth.ts'), false)
    assert.equal(isExploratoryQuestion('Check `a ? b : c` in auth.ts.'), false)
  })

  it('distinguishes read-only organizing polite requests from mutation directives', () => {
    assert.equal(isExploratoryQuestion('帮我把遇到的问题列出来好吗？'), true)
    assert.equal(isExploratoryQuestion('请把这两个方案的优缺点对比一下好吗？'), true)
    assert.equal(isExploratoryQuestion('现在帮我分析一下这个架构是不是合理？'), true)
    assert.equal(isExploratoryQuestion('Can you list the issues in auth.ts?'), true)
    assert.equal(isExploratoryQuestion('帮我把这个函数改成异步好吗？'), false)
    assert.equal(isExploratoryQuestion('请把 config.ts 里的超时时间修改一下'), false)
    assert.equal(isExploratoryQuestion('Why is this slow? Please fix the auth timeout.'), false)
  })

  it('triggers on mixed Chinese-English exploratory questions', () => {
    assert.equal(isExploratoryQuestion('这里是不是用 WeakMap 会更好？'), true)
    assert.equal(isExploratoryQuestion('What if 我们把 config 拆出来？'), true)
  })

  it('does NOT trigger on explicit directives disguised as polite questions', () => {
    assert.equal(isExploratoryQuestion('能不能现在帮我把这个函数改成异步？'), false)
    assert.equal(isExploratoryQuestion('Can you please refactor this function?'), false)
    assert.equal(isExploratoryQuestion('Could you fix this bug now?'), false)
    assert.equal(isExploratoryQuestion('Would you fix this bug?'), false)
    assert.equal(isExploratoryQuestion('帮我实现一下缓存层？'), false)
  })

  it('does NOT trigger on direct commands', () => {
    assert.equal(isExploratoryQuestion('直接改成异步'), false)
    assert.equal(isExploratoryQuestion('Please implement the retry logic'), false)
    assert.equal(isExploratoryQuestion('Go ahead and refactor this'), false)
    assert.equal(isExploratoryQuestion('Refactor this module to use ESM'), false)
    assert.equal(isExploratoryQuestion('写一个解析器'), false)
  })

  it('supports custom question and directive regex patterns and fails loud on invalid regex', () => {
    const patterns = compilePatterns(['\\bbrainstorm\\b'], ['\\bship it\\b'])
    assert.equal(isExploratoryQuestion('Let us brainstorm caching options', patterns), true)
    assert.equal(isExploratoryQuestion('Should we ship it?', patterns), false)

    assert.throws(
      () => compilePatterns(['[unclosed']),
      /question-shield: invalid regex in customQuestionPatterns\[0\]/,
    )
    assert.throws(
      () => compilePatterns([], ['(unclosed']),
      /question-shield: invalid regex in customDirectivePatterns\[0\]/,
    )
  })
})

describe('hasFileCreateIntent', () => {
  it('detects explicit Chinese and English file creation requests', () => {
    assert.equal(hasFileCreateIntent('帮我新建一个 utils.ts', 'src/utils.ts'), true)
    assert.equal(hasFileCreateIntent('写个脚本验证一下', 'scripts/check.mjs'), true)
    assert.equal(hasFileCreateIntent('加个文件放配置', 'src/conf.ts'), true)
    assert.equal(hasFileCreateIntent('你再出一套题，记得要根据之前的题', 'quizJ.html'), true)
    assert.equal(hasFileCreateIntent('生成一份测试报告', 'report.md'), true)
    assert.equal(hasFileCreateIntent('创建一个测试脚本', 'scripts/test.sh'), true)
    assert.equal(hasFileCreateIntent('Please create a new helper module', 'src/helper.ts'), true)
    assert.equal(hasFileCreateIntent('Scaffold the config file', 'config.json'), true)
    assert.equal(hasFileCreateIntent('Export the metrics to a markdown summary', 'summary.md'), true)
    assert.equal(hasFileCreateIntent('Save this as a standalone report', 'out.txt'), true)
  })

  it('allows creating a file explicitly named by the user', () => {
    assert.equal(hasFileCreateIntent('把公共方法拆到 utils.ts 里', 'src/utils.ts'), true)
    assert.equal(hasFileCreateIntent('Put the schema in `src/schema.ts`', 'src/schema.ts'), true)
    assert.equal(hasFileCreateIntent('把配置写进config.ts里', 'src/config.ts'), true)
    assert.equal(hasFileCreateIntent('Put it in config.ts.', 'config.ts'), true)
  })

  it('blocks unsolicited file creation when neither intent nor filename matches', () => {
    assert.equal(hasFileCreateIntent('修复一下登录超时的问题', 'scripts/debug_helper.mjs'), false)
    assert.equal(hasFileCreateIntent('Fix the timeout bug in auth', 'NOTES.md'), false)
    // Boundary check: "data.ts" must not match "a.ts", and "config.ts.bak" must not match "config.ts"
    assert.equal(hasFileCreateIntent('Update data.ts to fix parsing', 'a.ts'), false)
    assert.equal(hasFileCreateIntent('Check config.ts.bak before editing', 'config.ts'), false)
  })
})

describe('matchesAnyGlob', () => {
  it('matches *, **, and ? glob patterns', () => {
    assert.equal(matchesAnyGlob('src/foo.test.ts', ['**/*.test.ts']), true)
    assert.equal(matchesAnyGlob('foo.test.ts', ['**/*.test.ts']), true)
    assert.equal(matchesAnyGlob('tmp/a/b/c.log', ['tmp/**']), true)
    assert.equal(matchesAnyGlob('src/a1.ts', ['src/a?.ts']), true)
    assert.equal(matchesAnyGlob('src/main.ts', ['**/*.test.ts', 'tmp/**']), false)
  })
})
