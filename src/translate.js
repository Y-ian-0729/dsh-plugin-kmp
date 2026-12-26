// Pure text transformations shared by the DSH client and host. Never put source
// strings, credentials or provider responses into error messages.
const statuses = new Map(Object.entries({
  thinking: '正在思考', reasoning: '正在推理', planning: '正在规划',
  working: '正在处理', processing: '正在处理', analyzing: '正在分析',
  'reading file': '正在读取文件', 'reading files': '正在读取文件',
  'editing file': '正在编辑文件', 'writing file': '正在写入文件',
  'searching workspace': '正在搜索工作区', 'searching files': '正在搜索文件',
  'searching the web': '正在搜索网页', 'searching web': '正在搜索网页',
  searching: '正在搜索', 'running command': '正在运行命令',
  'running tests': '正在运行测试', 'running test suite': '正在运行测试套件',
  'applying patch': '正在应用补丁', 'checking dependencies': '正在检查依赖',
  'waiting for approval': '正在等待批准', 'waiting for user approval': '正在等待用户批准',
  'waiting for input': '正在等待输入', 'waiting for user input': '正在等待用户输入',
  'waiting for approval to apply the patch': '正在等待批准以应用补丁',
  'no files have been changed': '尚未修改任何文件', 'no changes made': '未进行任何修改',
  'test failed': '测试失败', 'tests failed': '测试失败', 'tests passed': '测试通过',
  'permission denied': '权限不足', 'file not found': '找不到文件',
  'command failed': '命令执行失败', 'command completed': '命令执行完毕',
  'authentication failed': '身份验证失败', 'authorization failed': '授权失败',
  'the authorization failed': '授权失败', 'the api key is missing': '缺少 API 密钥',
  'api key is missing': '缺少 API 密钥', 'the token has expired': '令牌已过期',
  'token expired': '令牌已过期', 'the token is missing': '缺少令牌',
  'checking files': '正在检查文件', 'checking the results': '正在检查结果',
  'loading files': '正在加载文件', 'loading': '正在加载', 'verifying': '正在验证',
  'building': '正在构建', 'testing': '正在测试', 'skipped': '已跳过',
  'in progress': '进行中', 'timed out': '已超时', pending: '等待中',
  running: '运行中', retrying: '正在重试', failed: '失败', completed: '已完成',
  done: '已完成', success: '成功', stopped: '已停止', canceled: '已取消', cancelled: '已取消',
}))

const actions = new Map(Object.entries({
  'reading file': '正在读取文件', 'editing file': '正在编辑文件', 'writing file': '正在写入文件',
  reading: '正在读取', running: '正在运行', 'running command': '正在运行命令',
  editing: '正在编辑', writing: '正在写入', opening: '正在打开', searching: '正在搜索',
  'failed to execute': '执行失败', 'failed to read': '读取失败', reviewing: '正在检查',
}))

// Skip credential-bearing lines in their entirety. A quoted or unquoted value
// can contain spaces, and masking only the first word risks sending the rest.
const credential = /(?:\bbearer\s+\S+|\bbasic\s+[\w+/=]{12,}|(?:authorization|cookie|(?:api|private|secret|access|signing)[ _-]?key|password|passwd|pwd|secret|credential|sessionid|密钥|密码|令牌|口令)["']?\s*(?:[:=：]|\bis\b|\s+\S)|token["']?\s*(?:[:=：]|\bis\b|\s+[\w.-]{10,})|\b(?:sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|AIza|eyJ)[\w.-]{6,}|\b\w+:\/\/[^\s/]*@)/iu
const command = /(?:npm|pnpm|npx|yarn|bun|git|node|python3?|pip3?|cargo|docker|kubectl|bash|pwsh|powershell|curl|wget|rg|grep|ls|cat|cd|mkdir|dotnet|go(?=\s+(?:test|build|run|fmt|get)\b))\s+/
const commandLine = new RegExp('^(?:' + command.source + '|make\\s+|[$>] |PS [^>]+>|[A-Z_][A-Z_0-9]*=)')
// Avoid masking ordinary phrases such as "make sure", "make a change" or
// "the node version". A standalone shell line is still protected in full.
const inlineCommand = new RegExp('\\b(?!(?:node|python3?|git)\\s+(?:version|history|command|repository|module|installation|script|interpreter|environment)\\b)(?:' + command.source + '|make\\s+(?=--?|(?:all|build|test|check|install|clean|lint|docs|format)\\b))' +
  /(?:run\s+)?[a-zA-Z_@./:-]+[\w@./:-]*(?:\s+(?:--?[\w.-]+(?:=\S+)?|[\w.-]+[./:][\w./:-]+))*/.source)
const commandReport = new RegExp('^' + inlineCommand.source +
  /\s+(?:failed|succeeded|passed|finished|exited|returned|reported|shows?|found|timed out|completed|is|was|has|did)\b/.source)
const sourceLine = /^(?:[+-]{3} |@@ |[+-][a-zA-Z_$]|(?:const|let|var|class|function|import|export|def|from\s+[\w.]+\s+import|async function|return)\s+[\w_$[{(]|(?:SELECT|INSERT INTO|UPDATE|CREATE TABLE|DELETE FROM)\s|at\s+\S+\s+\(.*:\d+\)|\s*<\/?[a-zA-Z][^>]*>$)/

// Keep protected spans as opaque pieces until *after* splitting by the
// provider's UTF-16 size limit. A long path never crosses a request boundary.
const protectedSpan = new RegExp([
  /<KMP\d+>/, /\x60+[^\x60]*(?:\x60+|$)/, /\$\$.*?\$\$|\$[^$\r\n]+\$/,
  /\[(?:[A-Z]{2,}|\d[\d:. TZ/-]*)\]/, /\.(?:gitignore|env(?:\.[\w-]+)?|npmrc|editorconfig)\b/,
  inlineCommand,
  /(?:https?|ftp|file):\/\/[^\s<>"'，。]+[^\s<>"'，。).,;!?]/,
  /\b[\w.+-]{1,64}@[\w.-]+\.[a-zA-Z]{2,}/,
  /["'](?:[A-Za-z]:[\\/]|\\\\|\.{0,2}\/|~\/)[^"']+["']/,
  /(?:[A-Za-z]:\\|\\\\)[^\\/:*?"<>|,，。;\r\n]+(?:\\[^\\/:*?"<>|,，。;\r\n]+)*\.[\w-]+/,
  /(?:[A-Za-z]:[\\/]|\\\\|~?\.{0,2}\/|\b[\w@.-]+[\\/])[\p{L}\p{M}\w./@~:\\+-]*[\p{L}\p{M}\w/~\\+-]/u,
  /\b(?:[\w-]+\.)+[\w-]+(?::\d+(?::\d+)?)?/, /\b\w+\([^()]*\)/,
  /--[\w-]+(?:=\S+)?/, /\b\w*_\w+\b/, /\b\w*[a-z][A-Z]\w*\b/,
  /\b(?:E[A-Z_]{3,}|[A-Z]+\d+|HTTP|HTTPS|API|URL|JSON|HTML|CSS|SQL|CLI|PDF|DSH|UTF-8|JS|TS|UI|CPU|GPU)\b/,
  /\b[A-Za-z0-9_+/=-]{28,}\b/, /\d+(?:[.,:]\d+)*(?:ms|s|MB|GB|KB|MiB|%)?/,
  /[\p{Script=Han}，。？！、；：“”《》【】]+/,
].map(pattern => pattern.source).join('|'), 'gu')

function lineParts(line) {
  const parts = []
  let start = 0
  for (const hit of line.matchAll(protectedSpan)) {
    if (hit.index > start) parts.push(line.slice(start, hit.index))
    parts.push({ raw: hit[0] })
    start = hit.index + hit[0].length
  }
  if (start < line.length) parts.push(line.slice(start))
  return parts
}

function dictionary(line) {
  let end = line.length
  while (end > 0 && '.!…'.includes(line[end - 1])) end--
  const body = line.slice(0, end)
  const punctuation = line.slice(end)
  const suffix = punctuation === '.' ? '。' : punctuation
  const fixed = statuses.get(body.toLowerCase())
  if (fixed) return fixed + suffix
  const retry = /^retrying in (\d+) seconds?$/i.exec(body)
  if (retry) return '将在 ' + retry[1] + ' 秒后重试' + suffix
  const test = /^(?:test failed\. )?expected (\d+) results?, received (\d+)$/i.exec(body)
  if (test) return (/^test/i.test(body) ? '测试失败。' : '') + '预期得到 ' + test[1] + ' 条结果，实际得到 ' + test[2] + ' 条' + suffix
  const action = /^(\w+(?: (?:file|command))?|failed to (?:execute|read))[: ]+\s*(.+)$/i.exec(body)
  if (action) {
    const verb = actions.get(action[1].toLowerCase())
    if (verb && !needsTranslation(lineParts(action[2]))) {
      return verb + ' ' + action[2] + suffix
    }
  }
  return null
}

function needsTranslation(parts) {
  return parts.some(part => typeof part === 'string' && /\p{L}/u.test(part))
}

// Block state also protects incomplete markdown and PEM blocks while streaming.
function* pieces(text) {
  let fence = '', privateKey = false, patch = false, sensitiveNext = false
  for (const [line] of text.matchAll(/[^\r\n\u2028\u2029]+|\r\n|[\r\n\u2028\u2029]/gu)) {
    const body = line.trim()
    if (!body) { yield { raw: line }; continue }
    if (privateKey || /-----BEGIN [\w ]*PRIVATE KEY/.test(body)) {
      privateKey = !/-----END [\w ]*PRIVATE KEY/.test(body)
      yield { raw: line }; continue
    }
    if (fence) {
      if (body.startsWith(fence) && [...body].every(c => c === fence[0])) fence = ''
      yield { raw: line }; continue
    }
    const opening = /^(\x60{3,}|~{3,})/.exec(body)
    if (opening) { fence = opening[1]; yield { raw: line }; continue }
    if (/^(?:diff --git |--- |@@ )/.test(body)) patch = true
    if (patch && !/^(?:diff --git |index |[ +@\\-])/.test(line)) patch = false
    // An exact allowlisted status can be localized without sending any part of
    // the credential-bearing line. Do not interpolate or send its value.
    if (sensitiveNext || credential.test(body)) {
      const fixed = !sensitiveNext && statuses.has(body.toLowerCase().replace(/[.!…]+$/, '')) ? dictionary(body) : null
      sensitiveNext = /[:=：]\s*["'|>\\]?$/.test(body)
      yield { raw: fixed === null ? line : line.replace(body, () => fixed) }; continue
    }
    const quote = /^>\s+(?=(?:I(?:'ll|'m|'ve)?|We|Let|Checking|Waiting|Looking|Reviewing|Testing|Verifying|Now|Next|The)\b)/i.exec(body)
    if (patch || (commandLine.test(body) && !quote && !commandReport.test(body)) || sourceLine.test(body) ||
        /^(?:\{|\[(?:\s*["{[]|\s*$)|"[^"]+"\s*:)/.test(body)) {
      yield { raw: line }; continue
    }
    const localized = dictionary(body)
    if (localized !== null) {
      yield { raw: line.replace(body, () => localized) }; continue
    }
    if (line.length !== line.trimStart().length) yield { raw: line.slice(0, line.length - line.trimStart().length) }
    if (quote) yield {raw:quote[0]}
    yield* lineParts(quote ? body.slice(quote[0].length) : body)
    if (line.length !== line.trimEnd().length) yield { raw: line.slice(line.trimEnd().length) }
  }
}

/** Returns null only when an external translator is needed. */
export function localize(text) {
  let output = ''
  for (const piece of pieces(text)) {
    if (typeof piece === 'string' && /\p{L}/u.test(piece)) return null
    output += typeof piece === 'string' ? piece : piece.raw
  }
  return output
}

// Reuse a translated sentence only for plain prose. Check the entire new row
// first so appending a URL, credential, command or code fence keeps its context.
export function canAppendSentence(text, prefix) {
  if (!prefix || !text.startsWith(prefix) || !/[.!?]$/.test(prefix) ||
      !/^\s/.test(text.slice(prefix.length))) return false
  for (const part of pieces(text)) if (typeof part !== 'string') return false
  return true
}

const markerPattern = /(?:<|＜|&lt;)\s*KMP\s*(\d+)\s*(?:>|＞|&gt;)/gi
function requireChinese(query, response) {
  // Ignore isolated names, acronyms and technical spans. Check the masked
  // response before restoring any Chinese from the original text or code.
  if (/\p{Script=Han}/u.test(response)) return
  const words = query.match(/\b[a-zA-Z]*[a-z]{2,}[a-zA-Z]*\b/g)
  if (words?.length >= 2 || /^\s*(?:checking|reading|writing|fetching|running|failed|done|thinking|error|warning)\b/i.test(query)) {
    throw new Error('翻译服务没有返回中文，请重试')
  }
}

function restore(query, response, slots) {
  if (typeof response !== 'string' || !response.trim()) throw new Error('翻译服务未返回有效文本')
  let index = 0
  const invalid = () => new Error('译文中的技术内容标记不完整，请查看原文')
  const text = response.trim().replace(markerPattern, (_, id) => {
    if (index >= slots.length || id !== String(index)) throw invalid()
    return slots[index++]
  })
  if (index !== slots.length) throw invalid()
  requireChinese(query.replace(markerPattern, ' '), response)
  if (slots.length) {
    const parts = query.split(/<KMP\d+>/)
    const result = response.split(/(?:<|＜|&lt;)\s*KMP\s*\d+\s*(?:>|＞|&gt;)/i)
    for (let i = 0; i < parts.length; i++) {
      if (parts[i].trim() === result[i].trim()) requireChinese(parts[i], result[i])
    }
  }
  return text
}

// Prefer sentence and word boundaries, and never split a surrogate pair.
function cut(text, limit) {
  let end = limit
  if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--
  const candidate = text.slice(0, end)
  const boundary = Math.max(candidate.lastIndexOf('. '), candidate.lastIndexOf('? '), candidate.lastIndexOf('! '))
  if (boundary > 0) return boundary + 1
  const space = candidate.lastIndexOf(' ')
  return space > 0 ? space : end
}

/**
 * send receives masked plain text. Provide a cache scoped to the active
 * workspace, session, translation provider and language if caching across calls.
 */
export async function translateText(text, send, options = {}) {
  const { signal, maxTextChars = 2000, cache = new Map() } = options
  if (!Number.isSafeInteger(maxTextChars) || maxTextChars < 2) throw new RangeError('翻译长度限制无效')
  signal?.throwIfAborted()
  let output = '', pending = '', slots = []
  async function flush() {
    const query = pending.trim()
    if (!query) { output += pending; pending = ''; return }
    signal?.throwIfAborted()
    const hit = cache.has(query)
    const translated = hit ? cache.get(query) : await send(query)
    signal?.throwIfAborted()
    const restored = restore(query, translated, slots)
    if (!hit) cache.set(query, translated)
    output += pending.replace(query, () => restored)
    pending = ''
    slots = []
  }
  // Delay protected pieces until the next word. Leading/trailing material
  // needs no placeholder and never goes to the provider.
  let gap = ''
  for (const piece of pieces(text)) {
    if (typeof piece !== 'string') { gap += piece.raw; continue }
    if (!/\p{L}/u.test(piece)) { gap += piece; continue }
    if (gap) {
      const marker = '<KMP' + slots.length + '>'
      if (pending && pending.length + marker.length + piece.length <= maxTextChars) {
        slots.push(gap)
        pending += marker
      } else {
        if (pending) await flush()
        output += gap
      }
      gap = ''
    }
    let rest = piece
    while (rest.length > maxTextChars) {
      const end = cut(rest, maxTextChars)
      pending = rest.slice(0, end)
      rest = rest.slice(end)
      await flush()
    }
    pending += rest
  }
  if (pending) await flush()
  return output + gap
}
