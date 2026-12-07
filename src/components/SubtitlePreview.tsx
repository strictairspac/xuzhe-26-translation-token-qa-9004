import { useEffect, useMemo, useRef, useState } from 'react'
import {
  DEFAULT_RULE,
  cueAtTime,
  dubbingRecords,
  formatSecond,
  scheduleScenes,
  subtitleLines,
  type ReadSpeedRule,
  type ScheduledCue,
} from '../domain/subtitles'
import { Button } from '../library'

const SPEED_OPTIONS = [
  { label: '0.20 秒/字（快）', value: 0.2 },
  { label: '0.25 秒/字（标准）', value: 0.25 },
  { label: '0.35 秒/字（慢）', value: 0.35 },
]
const MIN_OPTIONS = [
  { label: '最短 3 秒', value: 3 },
  { label: '最短 4 秒', value: 4 },
  { label: '最短 5 秒', value: 5 },
]

export default function SubtitlePreview() {
  const sceneKeys = useMemo(() => [...new Set(subtitleLines.map(line => line.scene))], [])
  const [scene, setScene] = useState(sceneKeys[0])
  const [rules, setRules] = useState<Record<string, ReadSpeedRule>>(() =>
    Object.fromEntries(sceneKeys.map(key => [key, { ...DEFAULT_RULE }])))
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const timer = useRef<number | null>(null)

  // 各场次独立重算：只更新当前场次规则，其他场次的排程保持原排法
  const schedules = useMemo(() => scheduleScenes(dubbingRecords, subtitleLines, rules), [rules])
  const current = schedules[scene]
  const active = cueAtTime(current.cues, time)

  useEffect(() => {
    if (!playing) return
    timer.current = window.setInterval(() => {
      setTime(value => {
        const next = Math.round((value + 0.1) * 10) / 10
        if (next >= current.duration) {
          setPlaying(false)
          return current.duration
        }
        return next
      })
    }, 100)
    return () => { if (timer.current !== null) window.clearInterval(timer.current) }
  }, [playing, current.duration])

  function chooseScene(key: string) {
    setScene(key)
    setPlaying(false)
    setTime(0)
  }
  function updateRule(patch: Partial<ReadSpeedRule>) {
    setRules(previous => ({ ...previous, [scene]: { ...previous[scene], ...patch } }))
  }
  function restart() {
    setTime(0)
    setPlaying(true)
  }

  const conflict = current.cues.find(cue => cue.clip)

  return <section className="panel subtitle-desk" data-testid="subtitle-preview">
    <h2>过场字幕试播</h2>
    <p>乱序配音按场次与台词号对上译稿，同句返场独立计时；同屏只放一句，先开口的一条保完整阅读窗口。</p>

    <div className="sub-tabs" role="tablist">
      {Object.values(schedules).map(schedule =>
        <button key={schedule.scene} role="tab" aria-selected={schedule.scene === scene}
          className="sub-tab" onClick={() => chooseScene(schedule.scene)}>
          {schedule.scene} · {schedule.sceneName}
        </button>)}
    </div>

    <div className="sub-controls">
      <label className="field">
        <span>读速规则</span>
        <select value={rules[scene].secondsPerChar}
          onChange={event => updateRule({ secondsPerChar: Number(event.target.value) })}>
          {SPEED_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </label>
      <label className="field">
        <span>最短停留</span>
        <select value={rules[scene].minDuration}
          onChange={event => updateRule({ minDuration: Number(event.target.value) })}>
          {MIN_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </label>
      <div className="sub-transport">
        <Button primary onClick={() => setPlaying(value => !value)}>{playing ? '暂停' : '播放'}</Button>
        <Button onClick={restart}>从头播放</Button>
      </div>
    </div>

    <div className="sub-screen" role="status" aria-live="polite">
      <div className="sub-timecode">{formatSecond(time)} <span>/ {formatSecond(current.duration)}</span></div>
      {active
        ? <div className="sub-active-cue">
            <span className="sub-speaker">{active.role} · {current.scene}-{active.cue}{active.take > 1 ? `（返场${active.take}）` : ''}</span>
            <strong>{active.text}</strong>
            {active.clip && <em className="sub-clip-note">
              开口后前 {active.clip.seconds} 秒字幕未上墙，按当前读速相当于 {active.clip.missedChars} 个字的阅读量，开头缺段「{active.clip.headText}」
            </em>}
          </div>
        : <div className="sub-active-cue muted"><strong>（当前时间没有字幕）</strong></div>}
    </div>

    <input className="sub-scrubber" type="range" min={0} max={current.duration} step={0.1} value={time}
      aria-label="试播时间轴" onChange={event => { setPlaying(false); setTime(Number(event.target.value)) }} />

    {conflict && <ConflictVerdict cues={current.cues} />}
    {current.unmatched.length > 0 && <p className="feedback">对不上译稿的配音记录：{current.unmatched.join('、')}</p>}

    <Timeline cues={current.cues} duration={current.duration} activeKey={active?.key} />
    <CueTable cues={current.cues} activeKey={active?.key} />
  </section>
}

function ConflictVerdict({ cues }: { cues: ScheduledCue[] }) {
  const clipped = cues.find(cue => cue.clip)!
  const blocker = cues.find(cue =>
    cue.windowStart <= clipped.clip!.from && cue.windowEnd >= clipped.clip!.to && cue.key !== clipped.key)
  return <div className="sub-verdict">
    <h3>冲突裁决（{formatSecond(clipped.clip!.from)} – {formatSecond(clipped.clip!.to)}）</h3>
    <p>
      这一秒显示 <strong>{blocker?.role ?? '先开口者'}</strong> 的「{blocker?.text}」——先开口的一条保完整阅读窗口，静音玩家能读完整句。
      后开口的 <strong>{clipped.role}</strong> 的「{clipped.text}」开头缺了
      <strong> {clipped.clip!.seconds} 秒</strong>（按读速约合 {clipped.clip!.missedChars} 个字的阅读量），对应缺段「<strong>{clipped.clip!.headText}</strong>」，
      字幕在 {formatSecond(clipped.windowStart)} 才上墙。
    </p>
  </div>
}

function Timeline({ cues, duration, activeKey }: { cues: ScheduledCue[]; duration: number; activeKey?: string }) {
  return <div className="sub-timeline">
    {cues.map(cue => {
      const clipWidth = cue.clip ? (cue.clip.seconds / duration) * 100 : 0
      return <div key={cue.key} className={'sub-row' + (activeKey === cue.key ? ' active' : '')}>
        <span className="sub-row-label">{cue.role}{cue.take > 1 ? `·返场${cue.take}` : ''}</span>
        <div className="sub-track" style={{ position: 'relative' }}>
          <span className="sub-audio" style={{
            left: `${(cue.audioStart / duration) * 100}%`,
            width: `${((cue.audioEnd - cue.audioStart) / duration) * 100}%`,
          }} />
          <span className={'sub-window' + (cue.clip ? ' clipped' : '')} style={{
            left: `${(cue.windowStart / duration) * 100}%`,
            width: `${((cue.windowEnd - cue.windowStart) / duration) * 100}%`,
          }} />
          {cue.clip && <span className="sub-miss" style={{
            left: `${(cue.clip.from / duration) * 100}%`,
            width: `${clipWidth}%`,
          }} />}
        </div>
        <span className="sub-row-time">{formatSecond(cue.windowStart)}–{formatSecond(cue.windowEnd)}</span>
      </div>
    })}
    <div className="sub-legend">
      <span><i className="dot audio" />配音</span>
      <span><i className="dot window" />字幕窗口</span>
      <span><i className="dot miss" />缺段</span>
    </div>
  </div>
}

function CueTable({ cues, activeKey }: { cues: ScheduledCue[]; activeKey?: string }) {
  return <div className="table-scroll">
    <table>
      <thead><tr>
        <th>台词</th><th>配音（秒）</th><th>字幕窗口（秒）</th><th>阅读时长</th><th>缺段标注</th>
      </tr></thead>
      <tbody>
        {cues.map(cue => <tr key={cue.key} className={activeKey === cue.key ? 'sub-current-row' : ''}>
          <td>{cue.role} · {cue.scene}-{cue.cue}{cue.take > 1 ? `（返场${cue.take}）` : ''}<br /><small>{cue.text}</small></td>
          <td>{cue.audioStart.toFixed(1)}–{cue.audioEnd.toFixed(1)}</td>
          <td>{cue.windowStart.toFixed(1)}–{cue.windowEnd.toFixed(1)}</td>
          <td>{cue.readDuration.toFixed(1)} 秒</td>
          <td>{cue.clip
            ? <span className="sub-warn">开头缺 {cue.clip.seconds} 秒，约合 {cue.clip.missedChars} 字阅读量：「{cue.clip.headText}」未上墙</span>
            : <span className="sub-ok">无缺段</span>}</td>
        </tr>)}
      </tbody>
    </table>
  </div>
}
