import { ArrowDown, ArrowUp, Bell, Check, Circle, Clock3, Pause, Pencil, Play, Plus, RotateCcw, Timer as TimerIcon, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from './api'
import { Button } from './ui/button'

type Clock = {id:string; label:string; elapsed:number; started:number | null; ended:number | null}
type Checkpoint = {seconds:number; at:number}
type Todo = Clock & {done:boolean; order:number; target_seconds?:number | null; checkpoints?:Checkpoint[]}
type TaskDraft = {id:string; label:string; hours:number; minutes:number}
type Timer = Clock & {mode:'stopwatch' | 'countdown'; duration:number}
type TimerForm = {label:string; mode:'stopwatch' | 'countdown'; minutes:number}
const format = (seconds: number) => {
  const whole = Math.max(0, Math.floor(seconds))
  const two = (value: number) => String(value).padStart(2,'0')
  return Math.floor(whole / 3600) ? two(Math.floor(whole / 3600)) + ':' + two(Math.floor(whole / 60) % 60) + ':' + two(whole % 60) : two(Math.floor(whole / 60)) + ':' + two(whole % 60)
}
const elapsed = (item: Clock, now: number) => item.elapsed + (item.started === null ? 0 : Math.max(0, now - item.started))

function deadline(item: Clock, duration: number | null) {
  return item.ended ?? (duration === null || item.started === null
    ? null : item.started + Math.max(0, duration - item.elapsed))
}

export function Tools({hidden, report}: {hidden:boolean; report:(error:unknown) => void}) {
  const [todos, setTodos] = useState<Todo[]>([])
  const [timers, setTimers] = useState<Timer[]>([])
  const [now, setNow] = useState(Date.now() / 1000)
  const [study, setStudy] = useState(0)
  const [label, setLabel] = useState('')
  const [edit, setEdit] = useState<TaskDraft | null>(null)
  const [form, setForm] = useState<TimerForm | null>(null)
  const [tab, setTab] = useState<'tasks' | 'timers'>('tasks')
  const [alarm, setAlarm] = useState('')
  const [soundStatus, setSoundStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const audio = useRef<AudioContext | null>(null)
  const inFlight = useRef(false)
  const taskRevision = useRef(0)
  const [taskError, setTaskError] = useState('')
  const notified = useRef(new Set<string>())
  const finishing = useRef(new Set<string>())
  const reportRef = useRef(report)
  reportRef.current = report

  async function refreshStudy() {
    const start = new Date()
    start.setHours(0,0,0,0)
    const end = new Date(start)
    end.setDate(end.getDate() + 1)
    const result = await api<{seconds:number}>('/study?start=' + start.getTime()/1000 + '&end=' + end.getTime()/1000)
    setStudy(result.seconds)
  }

  useEffect(() => {
    let active = true
    Promise.all([api<Todo[]>('/todos'), api<Timer[]>('/timers')]).then(([tasks, clocks]) => {
      if (active) {setTodos(tasks); setTimers(clocks)}
    }).catch(reportRef.current)
    void refreshStudy().catch(reportRef.current)
    const tick = window.setInterval(() => setNow(Date.now() / 1000), 250)
    const summary = window.setInterval(() => {
      void refreshStudy().catch(reportRef.current)
      if (inFlight.current) return
      const revision = taskRevision.current
      void api<Todo[]>('/todos').then(tasks => {
        if (active && revision === taskRevision.current) setTodos(tasks)
      }).catch(reportRef.current)
    }, 10000)
    return () => {active = false; clearInterval(tick); clearInterval(summary)}
  }, [])

  function sound(context: AudioContext) {
    for (const strike of [0, 0.55, 1.1]) {
      const start = context.currentTime + strike
      for (const [frequency, volume, decay] of [[880, 0.22, 0.9], [2217, 0.075, 0.55], [3520, 0.035, 0.35]]) {
        const oscillator = context.createOscillator()
        const gain = context.createGain()
        oscillator.frequency.value = frequency
        gain.gain.setValueAtTime(0.0001, start)
        gain.gain.exponentialRampToValueAtTime(volume, start + 0.015)
        gain.gain.exponentialRampToValueAtTime(0.0001, start + decay)
        oscillator.connect(gain).connect(context.destination)
        oscillator.start(start)
        oscillator.stop(start + decay)
      }
    }
  }

  async function enableSound() {
    if (!('AudioContext' in window)) return null
    try {
      audio.current ??= new AudioContext()
      await audio.current.resume()
      return audio.current
    } catch {
      return null
    }
  }

  useEffect(() => {
    function unlock() {
      if (audio.current?.state !== 'running') void enableSound()
    }
    window.addEventListener('pointerdown', unlock)
    window.addEventListener('keydown', unlock)
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
      void audio.current?.close().catch(() => {})
    }
  }, [])

  const clocks = [
    ...timers.map(item => ({item, route:'timers', duration:item.mode === 'countdown' ? item.duration : null} as const)),
    ...todos.map(item => ({item, route:'todos', duration:item.target_seconds ?? null} as const)),
  ]
  const running = clocks.filter(({item, duration}) => item.started !== null &&
    (duration === null || elapsed(item, now) < duration))
  const featured = running.reduce<(typeof running)[number] | undefined>((first, candidate) => {
    if (!first) return candidate
    const end = deadline(candidate.item, candidate.duration) ?? Infinity
    const firstEnd = deadline(first.item, first.duration) ?? Infinity
    return end < firstEnd ? candidate : first
  }, undefined)
  const featuredTime = featured ? format(featured.duration === null ? elapsed(featured.item, now)
    : Math.ceil(featured.duration - elapsed(featured.item, now))) : ''
  const tabTitle = featured ? featuredTime + ' · ' + featured.item.label +
    (running.length > 1 ? ' (+' + (running.length - 1) + ')' : '') + ' | Margin'
    : alarm ? alarm + ' | Margin' : 'Margin · Study workspace'

  useEffect(() => {
    document.title = tabTitle
    return () => { document.title = 'Margin · Study workspace' }
  }, [tabTitle])

  useEffect(() => {
    for (const {item, route, duration} of clocks) {
      const end = deadline(item, duration)
      if (end === null || now < end) continue
      const key = item.id + ':' + end.toFixed(3)
      if (!notified.current.has(key) && !localStorage.getItem('timer-end-' + key)) {
        notified.current.add(key)
        localStorage.setItem('timer-end-' + key, '1')
        setAlarm(previous => previous ? previous + ' · ' + item.label + ' finished' : item.label + ' finished')
        if (audio.current?.state === 'running') sound(audio.current)
        if ('Notification' in window && Notification.permission === 'granted') {
          try { new Notification('Timer finished', {body:item.label}) } catch { /* The in-app alert is still shown. */ }
        }
      }
      if (item.started === null || finishing.current.has(item.id)) continue
      finishing.current.add(item.id)
      api<Timer | Todo>('/' + route + '/' + item.id + '/clock', 'POST', {action:'finish'}).then(next => {
        if (route === 'timers') {
          setTimers(rows => rows.map(row => row.id === next.id && row.started === item.started ? next as Timer : row))
        } else {
          setTodos(rows => rows.map(row => row.id === next.id && row.started === item.started ? next as Todo : row))
        }
        return refreshStudy()
      }).catch(reportRef.current).finally(() => finishing.current.delete(item.id))
    }
  }, [now, timers, todos])

  function run(operation: () => Promise<void>) {
    if (inFlight.current) return
    inFlight.current = true
    taskRevision.current++
    setBusy(true)
    void operation().then(refreshStudy).catch(report).finally(() => {inFlight.current = false; setBusy(false)})
  }

  function updateTodo(item: Todo, changes: Partial<Todo>) {
    run(async () => {
      const {label, done, order, target_seconds} = {...item, ...changes}
      const next = await api<Todo>('/todos/' + item.id, 'PUT', {label, done, order, target_seconds})
      setTodos(rows => rows.map(row => row.id === next.id ? next : row))
      setEdit(null)
    })
  }

  function reorder(item: Todo, index: number, nextIndex: number) {
    if (nextIndex < 0 || nextIndex >= todos.length) return
    const keys = todos.map(row => row.id)
    keys.splice(index, 1)
    keys.splice(nextIndex, 0, item.id)
    run(async () => setTodos(await api<Todo[]>('/todos/reorder', 'POST', keys)))
  }

  function addTimer(values: TimerForm) {
    run(async () => {
      const item = await api<Timer>('/timers', 'POST', {...values, duration:Math.round(values.minutes * 60)})
      setTimers(rows => [...rows, item])
      setForm(null)
    })
  }

  return <aside className="study-panel" hidden={hidden}>
    <div className="section-label panel-label">Study tools</div>
    <div className="study-total"><div className="total-icon"><Clock3/></div><div><span>Studied today</span><strong>{format(study)}</strong></div></div>
    {alarm && <div className="alarm timer-alarm" role="status"><Bell/><span>{alarm}</span><Button onClick={() => setAlarm('')}>Dismiss</Button></div>}
    {featured && <button className="active-clock" onClick={() => setTab(featured.route === 'todos' ? 'tasks' : 'timers')}>
      <TimerIcon/><span><strong>{featured.item.label}</strong><small>{running.length > 1 ? running.length + ' timers running' : 'Running'}</small></span><b>{featuredTime}</b>
    </button>}
    <div className="tabs" aria-label="Study tools">
      <button aria-pressed={tab === 'tasks'} onClick={() => setTab('tasks')}><Check/> Tasks</button>
      <button aria-pressed={tab === 'timers'} onClick={() => setTab('timers')}><TimerIcon/> Timers</button>
    </div>
    {tab === 'tasks' ? <section className="tool-content">
      <form className="add-row" onSubmit={event => {
        event.preventDefault()
        if (!label.trim()) return
        run(async () => {
          const item = await api<Todo>('/todos', 'POST', {label:label.trim()})
          setTodos(rows => [...rows,item])
          setLabel('')
        })
      }}><input aria-label="New task" placeholder="Add a task…" maxLength={240} value={label} onChange={event => setLabel(event.target.value)}/><Button size="icon" title="Add task" type="submit" disabled={busy}><Plus/></Button></form>
      {!todos.length && <p className="muted">Your tasks will appear here.</p>}
      {todos.map((item,index) => {
        const target = item.target_seconds ?? null
        const spent = elapsed(item, now)
        const reached = target !== null && spent >= target
        const resumed = item.elapsed > 0
        const checkpoints = item.checkpoints ?? []
        const clockTitle = item.started !== null ? 'Pause task timer' : resumed ? 'Resume task timer' : 'Start task timer'
        return <div className="item-card" key={item.id}>
          {edit?.id === item.id ? <form className="task-edit" onKeyDown={event => {if (event.key === 'Escape') setEdit(null)}} onSubmit={event => {
            event.preventDefault()
            const minutes = edit.hours * 60 + edit.minutes
            if (minutes > 1440) {setTaskError('Choose a duration of up to 24 hours.'); return}
            if (edit.label.trim()) updateTodo(item, {label:edit.label.trim(), target_seconds:minutes ? minutes * 60 : null})
          }}>
            <label>Task name<input autoFocus required maxLength={240} value={edit.label} onChange={event => setEdit({...edit,label:event.target.value})}/></label>
            <fieldset className="task-duration">
              <legend>Timer duration</legend>
              <label>Hours<input type="number" min="0" max="24" step="1" placeholder="0" value={edit.hours || ''} onChange={event => {setTaskError(''); setEdit({...edit,hours:Number(event.target.value)})}}/></label>
              <label>Minutes<input type="number" min="0" max="59" step="1" placeholder="0" value={edit.minutes || ''} onChange={event => {setTaskError(''); setEdit({...edit,minutes:Number(event.target.value)})}}/></label>
              <p className="muted">Leave both blank for a stopwatch.</p>
            </fieldset>
            {taskError && <p className="command-error" role="alert">{taskError}</p>}
            <div className="task-edit-actions"><Button onClick={() => setEdit(null)}>Cancel</Button><Button variant="primary" type="submit" disabled={busy}>Save task</Button></div>
          </form> : <>
            <div className="item-title"><Button size="icon" title={item.done ? 'Reopen task' : 'Complete task'} disabled={busy} onClick={() => updateTodo(item,{done:!item.done})}>{item.done ? <Check/> : <Circle/>}</Button>
            <span className={item.done ? 'done' : ''}>{item.label}</span>
            <Button size="icon" title="Edit task" onClick={() => {
              setTaskError('')
              setEdit({id:item.id, label:item.label, hours:Math.floor((target ?? 0)/3600), minutes:Math.floor((target ?? 0)/60)%60})
            }}><Pencil/></Button></div>
            <div className="item-controls">
              <span className="clock-value">{format(item.started !== null && target !== null ? Math.min(spent, Math.max(item.elapsed, target)) : spent)}</span>
              {!item.done && !reached && <Button size="icon" title={clockTitle} disabled={busy} onClick={() => run(async () => {
                const next = await api<Todo>('/todos/' + item.id + '/clock', 'POST', {action:item.started === null ? 'start' : 'pause'})
                setTodos(rows => rows.map(row => row.id === next.id ? next : row))
              })}>{item.started === null ? <Play/> : <Pause/>}</Button>}
              <div className="spacer"/>
              <Button size="icon" title="Move task up" disabled={busy || !index} onClick={() => reorder(item,index,index-1)}><ArrowUp/></Button>
              <Button size="icon" title="Move task down" disabled={busy || index === todos.length-1} onClick={() => reorder(item,index,index+1)}><ArrowDown/></Button>
              <Button size="icon" title="Delete task" disabled={busy} onClick={() => run(async () => {
                await api('/todos/' + item.id,'DELETE'); setTodos(rows => rows.filter(row => row.id !== item.id))
              })}><Trash2/></Button>
            </div>
            {target !== null && <div className="task-progress">
              <progress max={target} value={Math.min(spent,target)} aria-label={'Study progress for ' + item.label}/>
              <span>{reached ? 'Time goal reached' : format(Math.ceil(target-spent)) + ' remaining'} · {format(target)} goal</span>
            </div>}
            {!!checkpoints.length && <details className="task-checkpoints">
              <summary>Checkpoints ({checkpoints.length})</summary>
              <ol>{checkpoints.slice().reverse().map(point => <li key={point.seconds}><span>{format(point.seconds)}</span><time dateTime={new Date(point.at * 1000).toISOString()}>{new Date(point.at * 1000).toLocaleString()}</time></li>)}</ol>
            </details>}
          </>}
        </div>
      })}
    </section> : <section className="tool-content">
      <div className="timer-actions">
        <Button onClick={() => setForm({label:'',mode:'countdown',minutes:25})}><Plus/> New timer</Button>
        {'Notification' in window && <Button size="icon" title="Enable browser notifications" onClick={() => {
          void Notification.requestPermission().then(result => setSoundStatus(result === 'granted' ? 'Browser notifications enabled' : 'Browser notifications unavailable')).catch(report)
        }}><Bell/></Button>}
      </div>
      <div className="timer-sound"><Button onClick={async () => {
        const context = await enableSound()
        if (context?.state === 'running') {sound(context); setSoundStatus('Bell played')}
        else setSoundStatus('Bell sound is unavailable')
      }}><Bell/> Test bell</Button>{soundStatus && <small role="status">{soundStatus}</small>}</div>
      <div className="presets"><span>Pomodoro</span><Button disabled={busy} onClick={() => addTimer({label:'Pomodoro focus',mode:'countdown',minutes:25})}>25 min</Button><Button disabled={busy} onClick={() => addTimer({label:'Pomodoro break',mode:'countdown',minutes:5})}>5 min</Button></div>
      {form && <form className="timer-form" onSubmit={event => {event.preventDefault(); if (form.label.trim()) addTimer({...form,label:form.label.trim()})}}>
        <input autoFocus aria-label="Timer label" placeholder="Timer label" maxLength={240} value={form.label} onChange={event => setForm({...form,label:event.target.value})}/>
        <select aria-label="Timer mode" value={form.mode} onChange={event => setForm({...form,mode:event.target.value as TimerForm['mode']})}><option value="stopwatch">Stopwatch</option><option value="countdown">Countdown</option></select>
        {form.mode === 'countdown' && <label>Minutes <input type="number" min="0.02" max="1440" step="any" required value={form.minutes || ''} onChange={event => setForm({...form,minutes:Number(event.target.value)})}/></label>}
        <div className="dialog-actions"><Button onClick={() => setForm(null)}>Cancel</Button><Button variant="primary" type="submit" disabled={busy}>Create</Button></div>
      </form>}
      {!timers.length && <p className="muted">Create a timer to start a study session.</p>}
      {timers.map(item => {
        const remaining = item.mode === 'countdown' ? Math.ceil(item.duration - elapsed(item,now)) : elapsed(item,now)
        const clock = (action: string) => {
          if (action === 'start') void enableSound()
          run(async () => {
            const next = await api<Timer>('/timers/' + item.id + '/clock','POST',{action})
            setTimers(rows => rows.map(row => row.id === next.id ? next : row))
          })
        }
        const active = item.started !== null && (item.mode === 'stopwatch' || remaining > 0)
        const finished = item.mode === 'countdown' && remaining <= 0
        const actionLabel = active ? 'Pause' : finished ? 'Restart' : item.elapsed > 0 ? 'Resume' : 'Start'
        return <div className="item-card timer-card" data-active={active} key={item.id}>
          <div className="timer-label">{item.label}<span>{item.mode === 'countdown' ? 'Countdown' : 'Stopwatch'} · {active ? 'Running' : finished ? 'Finished' : item.elapsed > 0 ? 'Paused' : 'Ready'}</span></div>
          <strong className="clock-value">{format(remaining)}</strong>
          {item.mode === 'countdown' && <progress className="timer-progress" max={item.duration} value={Math.min(item.duration, elapsed(item, now))} aria-label={'Countdown progress for ' + item.label}/>}
          <div className="item-controls">
            <Button variant="primary" disabled={busy || (finished && item.started !== null)} onClick={() => clock(active ? 'pause' : 'start')}>{active ? <Pause/> : <Play/>}{actionLabel}</Button>
            <Button size="icon" title="Reset timer" disabled={busy} onClick={() => clock('reset')}><RotateCcw/></Button>
            <div className="spacer"/>
            <Button size="icon" title="Delete timer" disabled={busy} onClick={() => run(async () => {
              await api('/timers/' + item.id,'DELETE'); setTimers(rows => rows.filter(row => row.id !== item.id))
            })}><Trash2/></Button>
          </div>
        </div>
      })}
    </section>}
  </aside>
}

