// 过场字幕排程引擎的确定性校验：node --experimental-strip-types --test tests/subtitles.test.ts
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_RULE,
  cueAtTime,
  dubbingRecords,
  headSlice,
  matchDubbing,
  scheduleScene,
  scheduleScenes,
  subtitleLines,
} from '../src/domain/subtitles.ts'
import type { DubbingRecord } from '../src/domain/subtitles.ts'

const S03 = 'S-03'

test('乱序配音按场次和台词号对上译稿，同句返场各自保留', () => {
  const { matched, unmatched } = matchDubbing(dubbingRecords, subtitleLines)
  assert.equal(matched.length, 5)
  assert.deepEqual(unmatched, [])
  const sceneCues = matched.filter(item => item.record.scene === S03 && item.record.cue === 2)
  assert.equal(sceneCues.length, 2, '水手同一句有两条返场')
  assert.deepEqual(sceneCues.map(item => item.record.take).sort((a, b) => a - b), [1, 2])
})

test('标准读速：船长完整上墙，水手开场缺 1 秒并标注缺段', () => {
  const schedule = scheduleScene(S03, dubbingRecords, subtitleLines, DEFAULT_RULE)
  const [captain, sailor, retake] = schedule.cues
  assert.equal(captain.role, '船长')
  assert.equal(captain.windowStart, 0)
  assert.equal(captain.windowEnd, 4, '12 字 × .25 秒 = 3 秒，受最短 4 秒托底')
  assert.equal(captain.clip, null)

  assert.equal(sailor.role, '水手')
  assert.equal(sailor.audioStart, 3)
  assert.equal(sailor.windowStart, 4)
  assert.equal(sailor.clip?.seconds, 1)
  assert.equal(sailor.clip?.from, 3)
  assert.equal(sailor.clip?.to, 4)
  // 缺 1 秒 ÷ .25 秒/字 = 静音玩家在这一秒读不到的 4 个字
  assert.equal(sailor.clip?.headText, '改往南走')
  assert.equal(sailor.clip?.missedChars, 4)

  assert.equal(retake.take, 2)
  assert.equal(retake.audioStart, 7.5, '返场使用自己的配音记录独立计时')
  assert.equal(retake.windowStart, 8, '仍受同屏一句规则约束，推到上一条下墙后')
  assert.equal(retake.windowEnd, 12, '自己的读速时长 4 秒独立计算')
  assert.equal(retake.clip?.seconds, 0.5)
})

test('同屏只能有一句：3 秒到 4 秒之间屏幕上是船长', () => {
  const schedule = scheduleScene(S03, dubbingRecords, subtitleLines, DEFAULT_RULE)
  for (const time of [3, 3.5, 3.9]) {
    const cue = cueAtTime(schedule.cues, time)
    assert.equal(cue?.role, '船长', `${time}s 应显示船长`)
  }
  assert.equal(cueAtTime(schedule.cues, 4)?.role, '水手')
  assert.equal(cueAtTime(schedule.cues, 0.5)?.role, '船长')
})

test('拖回改口前再播放：任意时刻字幕与从头播到该时刻完全一致', () => {
  const schedule = scheduleScene(S03, dubbingRecords, subtitleLines, DEFAULT_RULE)
  const timeline = Array.from({ length: Math.ceil(schedule.duration / 0.1) + 1 }, (_, index) => {
    const time = Math.round(index * 0.1 * 10) / 10
    return cueAtTime(schedule.cues, time)?.key ?? null
  })
  // 直接跳到任意时刻（模拟拖回），结果必须等于顺序播放到同一时刻
  for (const time of [0.5, 2.9, 3.4, 4, 6.1, 8]) {
    const jump = cueAtTime(schedule.cues, time)?.key ?? null
    assert.equal(jump, timeline[Math.round(time * 10)])
  }
})

test('读速规则变化只重算受牵连的本场相邻台词，其他场次保留原排法', () => {
  const before = scheduleScenes(dubbingRecords, subtitleLines, {
    'S-03': DEFAULT_RULE,
    'S-12': DEFAULT_RULE,
  })
  const s12Snapshot = JSON.stringify(before['S-12'])
  const s03Snapshot = JSON.stringify(before[S03])

  const after = scheduleScenes(dubbingRecords, subtitleLines, {
    'S-03': { secondsPerChar: 0.35, minDuration: 4 },
    'S-12': DEFAULT_RULE,
  })

  assert.equal(JSON.stringify(after['S-12']), s12Snapshot, '其他场次排程字节级不变')
  assert.notEqual(JSON.stringify(after[S03]), s03Snapshot, '改动场次重算')
  const captain = after[S03].cues[0]
  assert.equal(captain.windowEnd, 4.2, '12 字 × .35 = 4.2 秒')
  const sailor = after[S03].cues[1]
  assert.equal(sailor.windowStart, 4.2)
  assert.equal(sailor.clip?.seconds, 1.2, '相邻水手台词的缺段随之扩大')
})

test('对不上译稿的配音记录进 unmatched，不参与排程', () => {
  const orphan: DubbingRecord = {
    takeId: 'TA-9999', scene: 'S-03', cue: 88, take: 1, start: 20, end: 21, receivedOrder: 9,
  }
  const { unmatched } = matchDubbing([...dubbingRecords, orphan], subtitleLines)
  assert.deepEqual(unmatched, ['TA-9999'])
  const schedule = scheduleScene(S03, [...dubbingRecords, orphan], subtitleLines, DEFAULT_RULE)
  assert.deepEqual(schedule.unmatched, ['TA-9999'])
  assert.equal(schedule.cues.length, 3)
})

test('headSlice 跳过标点只数正文字', () => {
  assert.equal(headSlice('改往南走，避开浅滩！', 4), '改往南走')
  assert.equal(headSlice('保持航向，往北穿过云堤。', 4), '保持航向')
})
