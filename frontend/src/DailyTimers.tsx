import { Bell, ChevronLeft, Plus, Settings2, Timer } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from './api'
import { Button } from './ui/button'

const sections = ['DSA', 'Project', 'Study a Concept', 'Interview Prep', 'Extra'] as const
type Section = typeof sections[number]
type Template = {section:Section; name:string; heading:string; extra?:string; target:number}
type Clock = Template & {id:string; elapsed:number; started:number|null; checkpoint:number|null; finished:boolean; alarmed:boolean; gap:number}
type Day = {day:string; timers:Clock[]}
type Sync = {days:Day[]; alarms:string[]; now:number}
type Draft = {value:Template; id?:string; index?:number}

const dateLabel = (date: Date) => [date.getFullYear(), date.getMonth()+1, date.getDate()].map(n => String(n).padStart(2,'0')).join('-')
const stamp = () => Date.now()/1000
function elapsed(timer: Clock, now: number) {
  return timer.elapsed + (timer.started === null ? 0 : Math.max(0, now-timer.started))
}
function duration(seconds: number) {
  const total = Math.floor(Math.max(0, seconds))
  const mm = String(Math.floor(total/60)%60).padStart(2,'0')
  const ss = String(total%60).padStart(2,'0')
  return total >= 3600 ? Math.floor(total/3600) + ':' + mm + ':' + ss : mm + ':' + ss
}
function status(timer: Clock, actual: number, past: boolean) {
  if (actual >= timer.target) return 'Done'
  if (past) return 'Incomplete'
  return actual > 0 || timer.started !== null ? 'In progress' : 'Not started'
}

export function DailyTimers({hidden}: {hidden:boolean}) {
  const [today, setToday] = useState(() => dateLabel(new Date()))
  const [selected, setSelected] = useState(today)
  const [days, setDays] = useState<Record<string,Day>>({})
  const [now, setNow] = useState(stamp)
  const [range, setRange] = useState(7)
  const [defaults, setDefaults] = useState<Template[] | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [alert, setAlert] = useState('')
  const [blocked, setBlocked] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [ready, setReady] = useState(false)
  const [leader, setLeader] = useState(false)
  const audio = useRef<HTMLAudioElement>(null)
  const channel = useRef<BroadcastChannel | null>(null)
  const offset = useRef(0)
  const latestSync = useRef(0)
  const targetAt = useRef(Infinity)

  const runningDeadlines = Object.values(days).flatMap(day => day.timers.filter(timer =>
    timer.started !== null && !timer.alarmed
  ).map(timer => timer.started! + Math.max(0, timer.target - timer.elapsed)))
  targetAt.current = Math.min(Infinity, ...runningDeadlines)

  function merge(rows: Day[]) {
    setDays(current => ({...current, ...Object.fromEntries(rows.map(row => [row.day,row]))}))
  }

  async function playBell() {
    const sound = audio.current
    if (!sound) return
    try {
      sound.currentTime = 0
      await sound.play()
      setBlocked(false)
    } catch {
      setBlocked(true)
    }
  }

  function accept(result: Sync) {
    offset.current = result.now - stamp()
    setNow(stamp() + offset.current)
    if (result.now >= latestSync.current) {
      latestSync.current = result.now
      merge(result.days)
    }
    if (result.alarms.length) {
      setAlert(result.alarms.join(', ') + ' reached the target.')
      void playBell()
    }
  }

  useEffect(() => {
    if (!('BroadcastChannel' in window)) return
    const updates = new BroadcastChannel('margin-daily-timers')
    channel.current = updates
    updates.onmessage = event => merge(event.data as Day[])
    return () => { updates.close(); channel.current = null }
  }, [])

  useEffect(() => {
    let mounted = true
    let release: (() => void) | undefined
    let syncing = false
    let lastWall = Date.now()
    let lastMono = performance.now()
    let wasHidden = document.hidden
    let nextSync = 0
    let recoveryNeeded = false
    let retryAfter = 0
    const controller = new AbortController()

    async function sync(recover: boolean) {
      recoveryNeeded ||= recover
      if (syncing || !mounted) return
      syncing = true
      const requestedRecovery = recoveryNeeded
      recoveryNeeded = false
      try {
        const result = await api<Sync>('/daily-timers/sync?recover=' + requestedRecovery, 'POST')
        if (!mounted) return
        accept(result)
        channel.current?.postMessage(result.days)
        retryAfter = 0
        setReady(true)
        nextSync = Date.now() + 15_000
      } catch (reason) {
        recoveryNeeded ||= requestedRecovery
        if (mounted) { setError(String(reason)); retryAfter = Date.now() + 15_000 }
      } finally { syncing = false }
    }

    let ownsClock = false
    function sample() {
      const wall = Date.now()
      const mono = performance.now()
      const hidden = document.hidden
      const interval = wall - lastWall
      // A long callback delay by itself is normal in a hidden tab.
      const slept = interval > 120_000 && (interval - (mono - lastMono) > 120_000 || (!hidden && !wasHidden))
      lastWall = wall
      lastMono = mono
      wasHidden = hidden
      setNow(wall/1000 + offset.current)
      setToday(dateLabel(new Date(wall)))
      recoveryNeeded ||= slept
      if (ownsClock && wall >= retryAfter &&
          (recoveryNeeded || wall >= nextSync || wall/1000 + offset.current >= targetAt.current)) {
        void sync(recoveryNeeded)
      }
    }

    async function holdClock() {
      if (!mounted) return
      ownsClock = true
      setLeader(true)
      await sync(true)
      if (mounted) await new Promise<void>(resolve => { release = resolve })
    }

    if (navigator.locks) {
      void navigator.locks.request('margin-daily-timers-clock', {signal:controller.signal}, holdClock)
        .catch(reason => { if (mounted) setError(String(reason)) })
    } else {
      void holdClock()
    }
    const interval = window.setInterval(sample, 250)
    function visibility() { sample() }
    document.addEventListener('visibilitychange', visibility)
    return () => {
      mounted = false
      controller.abort()
      release?.()
      clearInterval(interval)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [])

  useEffect(() => {
    let active = true
    Promise.all([api<Day[]>('/daily-timers/history/' + today), api<Day>('/daily-timers/days/' + today, 'POST')])
      .then(([history, current]) => { if (active) setDays(existing => ({...Object.fromEntries([...history,current].map(row => [row.day,row])), ...existing})) })
      .catch(reason => { if (active) setError(String(reason)) })
    return () => {active = false}
  }, [today])

  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try { await action() }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
    finally { setBusy(false) }
  }

  function action(day: string, timer: Clock, command: string) {
    if (command === 'reset' && !confirm('Reset this timer and clear its recorded time?')) return
    if (command === 'delete' && elapsed(timer, now) > 0 && !confirm('Delete this timer and its recorded time?')) return
    if (command === 'start' && audio.current) {
      const sound = audio.current
      sound.muted = true
      void sound.play().then(() => {
        sound.pause()
        sound.currentTime = 0
        sound.muted = false
        setBlocked(false)
      }).catch(() => { sound.muted = false; setBlocked(true) })
    }
    void run(async () => accept(await api<Sync>('/daily-timers/event','POST',{day,timer:timer.id,action:command})))
  }

  const rows = days[selected]?.timers ?? []
  const pending = Object.values(days).flatMap(day => day.timers.filter(timer => timer.gap > 0).map(timer => ({day:day.day,timer})))
  const dates = Array.from({length:range}, (_,i) => {
    const date = new Date(today + 'T12:00:00')
    date.setDate(date.getDate() - range + 1 + i)
    const day = dateLabel(date)
    const values = sections.map(section => (days[day]?.timers ?? []).filter(timer => timer.section === section)
      .reduce((sum,timer) => sum + elapsed(timer, now),0))
    return {day, values, total:values.reduce((sum,value) => sum+value,0)}
  })
  const maximum = Math.max(60,...dates.map(item => item.total))
  const disabled = busy || !leader || !ready

  function saveDraft(value: Template) {
    if (!draft) return
    if (!value.name.trim()) { setError('Enter a timer name.'); return }
    void run(async () => {
      if (defaults) {
        const updated = [...defaults]
        if (draft.index === undefined) updated.push(value)
        else updated[draft.index] = value
        setDefaults((await api<{templates:Template[]}>('/daily-timers/defaults','PUT',{templates:updated})).templates)
      } else {
        const path = '/daily-timers/days/' + selected + '/timers'
        merge([await api<Day>(path + (draft.id ? '/' + draft.id : ''), draft.id ? 'PUT' : 'POST', value)])
      }
      setDraft(null)
    })
  }

  return <>
    <audio ref={audio} src="/daily-timer-bell.wav" preload="auto"/>
    {hidden && (alert || blocked) && <div className="item-card daily-global-alert">
      {alert && <div className="alarm" role="status"><Bell/>{alert}<Button onClick={() => setAlert('')}>Dismiss</Button></div>}
      {blocked && <div className="alarm" role="alert">Timer sound is blocked.<Button onClick={() => void playBell()}>Enable sound</Button></div>}
    </div>}
    {!hidden && <main className="diary-page">
    <div className="diary-inner daily-page">
      <header className="commands-heading"><h1><Timer/> {defaults ? 'Daily timer defaults' : 'Daily Timers'}</h1>
        {defaults ? <Button onClick={() => {setDefaults(null);setDraft(null)}}><ChevronLeft/> Daily Timers</Button> :
          <Button disabled={busy || !leader || !ready} onClick={() => void run(async () => {
            setDefaults((await api<{templates:Template[]}>('/daily-timers/defaults')).templates)
            setDraft(null)
          })}><Settings2/> Defaults</Button>}
      </header>
      {error && <p className="command-error" role="alert">{error}</p>}
      {alert && <div className="alarm" role="status"><Bell/>{alert}<Button onClick={() => setAlert('')}>Dismiss</Button></div>}
      {blocked && <div className="alarm" role="alert">Timer sound is blocked.<Button onClick={() => void playBell()}>Enable sound</Button></div>}
      {!leader && <p className="muted">Daily Timer controls are available in the tab managing the timers.</p>}
      {pending.map(({day,timer}) => <div className="item-card daily-recovery" key={timer.id}>
        <p><strong>{timer.heading || timer.name}</strong> ({day}) paused at {duration(timer.elapsed)}. Add the {duration(timer.gap)} since its last checkpoint?</p>
        <Button disabled={disabled} onClick={() => action(day,timer,'discard_gap')}>Discard gap</Button>
        <Button variant="primary" disabled={disabled} onClick={() => action(day,timer,'add_gap')}>Add gap</Button>
      </div>)}
      {defaults ? <p className="muted">Changes apply to future days when their timers are first created.</p> :
        <section className="item-card daily-chart" aria-label="Daily minutes by section">
          <div className="commands-heading"><h2>Daily minutes</h2><div>{[7,30].map(value =>
            <Button key={value} aria-pressed={range === value} onClick={() => setRange(value)}>{value} days</Button>)}</div></div>
          <div className="daily-bars" style={{gridTemplateColumns:'repeat('+range+', minmax(0,1fr))'}}>
            {dates.map(({day,values,total}) => <button key={day} type="button" aria-pressed={selected === day}
              aria-label={day + ', ' + (total/60).toFixed(1) + ' minutes'} title={day + ' · ' + (total/60).toFixed(1) + ' min'}
              onClick={() => {setSelected(day);setDraft(null)}}>
              <span className="daily-stack">{values.map((value,i) => <span key={i} data-section={i} style={{height:(100*value/maximum)+'%'}}/>)}</span>
              {(range === 7 || day === dates[0].day || day === today) && <small>{day.slice(8)}</small>}
            </button>)}
          </div>
          <div className="daily-legend">{sections.map((section,i) => <span key={section}><i data-section={i}/>{section}</span>)}</div>
        </section>}
      {!defaults && <div className="commands-heading"><h2>{selected}</h2><Button onClick={() => {setSelected(today);setDraft(null)}}>Today</Button></div>}
      {sections.map(section => <section className="daily-section" key={section}>
        <div className="commands-heading"><h2>{section}</h2>
          {(defaults || selected === today || days[selected]) && <Button disabled={disabled} onClick={() => setDraft({value:{section,name:'',heading:'',target:2700}})}><Plus/> Add timer</Button>}
        </div>
        {defaults ? defaults.map((item,index) => item.section === section && <article className="item-card daily-row" key={index}>
          <div><strong>{item.name}</strong>{item.heading && <p>{item.heading}</p>}{item.extra && <p className="whitespace-pre-wrap">Extra: {item.extra}</p>}<small>{duration(item.target)} target</small></div>
          <div><Button disabled={disabled} onClick={() => setDraft({value:item,index})}>Edit</Button><Button disabled={disabled} onClick={() => void run(async () => {
            setDefaults((await api<{templates:Template[]}>('/daily-timers/defaults','PUT',{templates:defaults.filter((_,i) => i !== index)})).templates)
          })}>Remove</Button></div>
        </article>) : rows.filter(timer => timer.section === section).map(timer => {
          const actual = elapsed(timer,now)
          const running = timer.started !== null
          return <article key={timer.id} className="item-card daily-row" data-running={running}>
            <div><strong>{timer.heading || timer.name}</strong>{timer.heading && <p>{timer.name}</p>}{timer.extra && <p className="whitespace-pre-wrap">Extra: {timer.extra}</p>}
              <small>{status(timer, actual, selected < today)}{timer.finished && actual < timer.target ? ' · Finished early' : ''} · {duration(timer.target)} target</small></div>
            <div className="daily-time"><b>{duration(actual)}</b>{actual > timer.target && <small>+{duration(actual-timer.target)} overtime</small>}</div>
            <div className="daily-controls">
              {!timer.finished && <Button variant="primary" disabled={disabled || !!timer.gap || (!running && selected !== today && !actual)} onClick={() => action(selected,timer,running ? 'pause' : 'start')}>{running ? 'Pause' : actual ? 'Resume' : 'Start'}</Button>}
              {!timer.finished && (running || actual > 0) && <Button disabled={disabled || !!timer.gap} onClick={() => action(selected,timer,'finish')}>Finish</Button>}
              <Button disabled={disabled} onClick={() => setDraft({value:timer,id:timer.id})}>Edit</Button>
              <Button disabled={disabled} onClick={() => action(selected,timer,'reset')}>Reset</Button>
              <Button disabled={disabled} onClick={() => action(selected,timer,'delete')}>Delete</Button>
            </div>
          </article>
        })}
      </section>)}
      {draft && <div className="overlay"><form className="dialog diary-form" role="dialog" aria-label="Edit daily timer" onKeyDown={event => {if (event.key === 'Escape') setDraft(null)}} onSubmit={event => {
        event.preventDefault()
        const fields = new FormData(event.currentTarget)
        const target = Number(fields.get('minutes'))*60 + Number(fields.get('seconds'))
        if (target < 1 || target > 86400) {setError('Enter a duration between one second and 24 hours.'); return}
        saveDraft({section:draft.value.section,name:String(fields.get('name')).trim(),heading:String(fields.get('heading')).trim(),extra:draft.value.extra,target})
      }}>
        <h2>{draft.id || draft.index !== undefined ? 'Edit timer' : 'Add timer'}</h2>
        {error && <p className="command-error" role="alert">{error}</p>}
        <fieldset disabled={disabled}>
          <label>Name<input name="name" autoFocus required maxLength={120} defaultValue={draft.value.name}/></label>
          <label>Heading (optional)<input name="heading" maxLength={160} defaultValue={draft.value.heading}/></label>
          <div className="task-duration"><label>Minutes<input name="minutes" type="number" min="0" max="1440" required defaultValue={Math.floor(draft.value.target/60)}/></label>
            <label>Seconds<input name="seconds" type="number" min="0" max="59" required defaultValue={draft.value.target%60}/></label></div>
        </fieldset>
        <div className="dialog-actions"><Button onClick={() => setDraft(null)}>Cancel</Button><Button type="submit" variant="primary" disabled={disabled}>Save</Button></div>
      </form></div>}
    </div>
    </main>}
  </>
}

