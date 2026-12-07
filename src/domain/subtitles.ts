// 过场字幕试播：把乱序到达的配音记录按「场次 + 台词号」对上译稿，
// 依据读速规则排出每条字幕的显示窗口，并以纯函数方式解决同屏只能放一句的冲突。

export type ReadSpeedRule = {
  /** 每个字需要的阅读秒数 */
  secondsPerChar: number
  /** 字幕最短停留秒数 */
  minDuration: number
}

export type SubtitleLine = {
  scene: string
  sceneName: string
  /** 台词号 */
  cue: number
  role: string
  text: string
  /** 正文字数（不含标点），与读速规则相乘 */
  chars: number
}

export type DubbingRecord = {
  takeId: string
  scene: string
  /** 台词号，与译稿对齐用 */
  cue: number
  /** 同句返场序号：同一句的每条返场独立计时 */
  take: number
  /** 音频起点（秒，场次内时间轴） */
  start: number
  /** 音频终点（秒） */
  end: number
  /** 到达先后，仅用于演示配音记录是乱序送达的 */
  receivedOrder: number
}

export type ClipInfo = {
  /** 被相邻字幕占走的缺段类型：head = 开口了但字幕还没上墙 */
  kind: 'head'
  from: number
  to: number
  seconds: number
  /** 缺段折算成的正文字数 */
  missedChars: number
  /** 缺段对应的开头文字 */
  headText: string
}

export type ScheduledCue = {
  key: string
  scene: string
  cue: number
  take: number
  role: string
  text: string
  chars: number
  audioStart: number
  audioEnd: number
  /** 读速规则算出的完整阅读时长 */
  readDuration: number
  /** 字幕实际上墙/下墙时间（冲突后） */
  windowStart: number
  windowEnd: number
  clip: ClipInfo | null
}

export type SceneSchedule = {
  scene: string
  sceneName: string
  rule: ReadSpeedRule
  cues: ScheduledCue[]
  /** 对不上任何译稿台词的配音记录 */
  unmatched: string[]
  /** 时间轴总长（秒） */
  duration: number
}

export const DEFAULT_RULE: ReadSpeedRule = { secondsPerChar: 0.25, minDuration: 4 }

// 译稿：按场次与台词号组织
export const subtitleLines: SubtitleLine[] = [
  { scene: 'S-03', sceneName: '过场·云堤改航', cue: 1, role: '船长', text: '保持航向，往北穿过云堤。', chars: 12 },
  { scene: 'S-03', sceneName: '过场·云堤改航', cue: 2, role: '水手', text: '改往南走，避开浅滩！', chars: 8 },
  { scene: 'S-12', sceneName: '码头·瞭望交接', cue: 1, role: '瞭望员', text: '右舷看见灯塔，风向转东。', chars: 12 },
  { scene: 'S-12', sceneName: '码头·瞭望交接', cue: 2, role: '领航员', text: '收到，挂灯进港。', chars: 7 },
]

// 配音记录：故意按乱序送达，引擎必须自己按场次和台词号归位
export const dubbingRecords: DubbingRecord[] = [
  { takeId: 'TA-2051', scene: 'S-03', cue: 2, take: 2, start: 7.5, end: 9.5, receivedOrder: 1 },
  { takeId: 'TA-2052', scene: 'S-12', cue: 1, take: 1, start: 1, end: 3.5, receivedOrder: 2 },
  { takeId: 'TA-2053', scene: 'S-03', cue: 1, take: 1, start: 0, end: 3, receivedOrder: 3 },
  { takeId: 'TA-2054', scene: 'S-12', cue: 2, take: 1, start: 5.5, end: 7.5, receivedOrder: 4 },
  { takeId: 'TA-2055', scene: 'S-03', cue: 2, take: 1, start: 3, end: 5, receivedOrder: 5 },
]

const PUNCTUATION = new Set(['，', '。', '！', '？', '、', '；', '：', '「', '」', '『', '』', '…', '—', '“', '”', ',', '.', '!', '?'])

/** 取译文开头 n 个正文字（跳过标点），用于标出缺段对应的文字。 */
export function headSlice(text: string, count: number): string {
  let picked = 0
  let out = ''
  for (const ch of text) {
    if (picked >= count) break
    out += ch
    if (!PUNCTUATION.has(ch)) picked += 1
  }
  return out
}

export function lineKey(scene: string, cue: number): string {
  return `${scene}#${cue}`
}

export function cueKey(record: Pick<DubbingRecord, 'scene' | 'cue' | 'take'>): string {
  return `${record.scene}#${record.cue}.t${record.take}`
}

/** 按场次 + 台词号把配音记录对上译稿；返场（take 不同）各自保留、分别计时。 */
export function matchDubbing(records: DubbingRecord[], lines: SubtitleLine[]) {
  const lineMap = new Map<string, SubtitleLine>()
  for (const line of lines) lineMap.set(lineKey(line.scene, line.cue), line)
  const matched: Array<{ record: DubbingRecord; line: SubtitleLine }> = []
  const unmatched: string[] = []
  for (const record of records) {
    const line = lineMap.get(lineKey(record.scene, record.cue))
    if (line) matched.push({ record, line })
    else unmatched.push(record.takeId)
  }
  return { matched, unmatched }
}

/**
 * 排出单场字幕。同屏只允许一句字幕：先开口的一条保完整阅读窗口，
 * 后开口的一条推迟到前一条下墙，推迟的秒数记为开头缺段（head clip）。
 * 纯函数：同输入永远同输出，拖回重放与从头播到该时刻一致。
 */
export function scheduleScene(
  scene: string,
  records: DubbingRecord[],
  lines: SubtitleLine[],
  rule: ReadSpeedRule,
): SceneSchedule {
  const sceneRecords = records.filter(record => record.scene === scene)
  const { matched, unmatched } = matchDubbing(sceneRecords, lines)
  const sceneName = lines.find(line => line.scene === scene)?.sceneName ?? scene

  // 乱序归位：按音频起点排，同起点按台词号、返场号排，保证结果确定
  const ordered = [...matched].sort((a, b) =>
    a.record.start - b.record.start ||
    a.record.cue - b.record.cue ||
    a.record.take - b.record.take)

  const cues: ScheduledCue[] = []
  let blockUntil = -Infinity
  for (const { record, line } of ordered) {
    const readDuration = Math.max(rule.minDuration, line.chars * rule.secondsPerChar)
    // 每条返场独立计时：窗口只由自己的音频起点和读速决定，再处理冲突
    const windowStart = Math.max(record.start, blockUntil)
    const windowEnd = windowStart + readDuration
    const missing = windowStart - record.start
    const clip: ClipInfo | null = missing > 1e-9
      ? {
          kind: 'head',
          from: record.start,
          to: windowStart,
          seconds: round1(missing),
          missedChars: Math.min(line.chars, Math.round(missing / rule.secondsPerChar)),
          headText: headSlice(line.text, Math.round(missing / rule.secondsPerChar)),
        }
      : null
    cues.push({
      key: cueKey(record),
      scene,
      cue: record.cue,
      take: record.take,
      role: line.role,
      text: line.text,
      chars: line.chars,
      audioStart: record.start,
      audioEnd: record.end,
      readDuration: round2(readDuration),
      windowStart: round2(windowStart),
      windowEnd: round2(windowEnd),
      clip,
    })
    blockUntil = Math.max(blockUntil, windowEnd)
  }

  const duration = Math.ceil(Math.max(0, ...cues.map(cue => Math.max(cue.audioEnd, cue.windowEnd))))
  return { scene, sceneName, rule: { ...rule }, cues, unmatched, duration }
}

/** 各场次独立排程：读速规则变化只重算传入的场次，其他场次保留原排法。 */
export function scheduleScenes(
  records: DubbingRecord[],
  lines: SubtitleLine[],
  rules: Record<string, ReadSpeedRule>,
): Record<string, SceneSchedule> {
  const scenes = [...new Set(lines.map(line => line.scene))]
  const result: Record<string, SceneSchedule> = {}
  for (const scene of scenes) {
    result[scene] = scheduleScene(scene, records, lines, rules[scene] ?? DEFAULT_RULE)
  }
  return result
}

/** 某一时刻屏幕上唯一允许出现的字幕；无窗口命中返回 null。纯查询，拖放与播放结果一致。 */
export function cueAtTime(cues: ScheduledCue[], time: number): ScheduledCue | null {
  return cues.find(cue => time >= cue.windowStart && time < cue.windowEnd) ?? null
}

export function formatSecond(value: number): string {
  return `${round2(value).toFixed(1)}s`
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}
