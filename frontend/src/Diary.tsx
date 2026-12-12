import { BookOpen } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from './api'
import { Button } from './ui/button'

const prompts = [
  ['happened', 'What happened', 'What happened, and how did it feel?'],
  ['went_wrong', 'What went wrong', 'What happened, what was my part, and why did I do that?'],
  ['next_time', 'Next time', "When X happens, I'll do Y."],
  ['perspective', 'How I see things', 'I thought ___, but ___.'],
  ['went_right', 'What went right', 'What went well, and what made it work?'],
] as const
const responses = [['yes', 'Yes'], ['no', 'No'], ['not_applicable', 'Didn’t come up']] as const
type Response = typeof responses[number][0]
type Entry = Record<typeof prompts[number][0], string> & {
  day: string; carry_response: Response | null; carry_day: string | null; carry_action: string | null
}

function today() {
  const date = new Date()
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(value => String(value).padStart(2, '0')).join('-')
}

function emptyEntry(day: string): Entry {
  return {day, happened:'', went_wrong:'', next_time:'', perspective:'', went_right:'',
    carry_response:null, carry_day:null, carry_action:null}
}

export function Diary({hidden}: {hidden: boolean}) {
  const [entries, setEntries] = useState<Entry[]>([])
  const [draft, setDraft] = useState(() => emptyEntry(today()))
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const saved = entries.find(entry => entry.day === draft.day)
  const previous = entries.find(entry => entry.day < draft.day && entry.next_time.trim())
  const response = previous && draft.carry_day === previous.day && draft.carry_action === previous.next_time
    ? draft.carry_response : null
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved ?? emptyEntry(draft.day))
  const hasContent = !!response || prompts.some(([key]) => draft[key].trim())
  const describeError = (reason: unknown) => reason instanceof Error ? reason.message : String(reason)

  async function load() {
    setLoading(true)
    setError('')
    try {
      const rows = await api<Entry[]>('/diary')
      setEntries(rows)
      setDraft(current => rows.find(row => row.day === current.day) ?? emptyEntry(current.day))
    } catch (reason) { setError(describeError(reason)) }
    finally { setLoading(false) }
  }

  useEffect(() => { void load() }, [])
  useEffect(() => {
    if (!dirty) return
    const protect = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', protect)
    return () => window.removeEventListener('beforeunload', protect)
  }, [dirty])

  function selectDay(day: string) {
    if (!day || day === draft.day || (dirty && !confirm('Discard unsaved diary changes?'))) return
    setDraft(entries.find(entry => entry.day === day) ?? emptyEntry(day))
    setError('')
    setStatus('')
  }

  async function change(operation: () => Promise<void>) {
    setBusy(true)
    setError('')
    setStatus('')
    try { await operation() }
    catch (reason) { setError(describeError(reason)) }
    finally { setBusy(false) }
  }

  if (hidden) return null

  return <main className="diary-page">
    <div className="diary-inner">
      <header className="commands-heading"><div><h1><BookOpen/> Diary</h1></div></header>
      {error && <p className="command-error" role="alert">{error}</p>}
      {loading ? <p role="status">Loading diary…</p> : !entries.length && error && !dirty
        ? <Button onClick={() => void load()}>Retry</Button>
        : <div className="diary-layout">
          <aside className="diary-days" aria-label="Diary dates">
            <label>Entry date<input type="date" required value={draft.day} disabled={busy} onChange={event => selectDay(event.target.value)}/></label>
            <Button disabled={busy} onClick={() => selectDay(today())}>Today</Button>
            {entries.length > 0 && <nav aria-label="Saved entries">
              {entries.map(entry => <Button key={entry.day} disabled={busy} aria-current={draft.day === entry.day ? 'date' : undefined}
                onClick={() => selectDay(entry.day)}>{entry.day}</Button>)}
            </nav>}
          </aside>
          <form className="diary-form" onSubmit={event => {
            event.preventDefault()
            if (!hasContent || busy) return
            void change(async () => {
              const row = await api<Entry>('/diary/' + draft.day, 'PUT', {...draft, carry_response:response,
                carry_day:response ? previous?.day : null, carry_action:response ? previous?.next_time : null})
              setEntries(current => [row, ...current.filter(entry => entry.day !== row.day)].sort((a,b) => b.day.localeCompare(a.day)))
              setDraft(row)
              setStatus('Entry saved')
            })
          }}>
            <p className="muted">Fill in any prompt to save an entry.</p>
            <fieldset disabled={busy}>
              {prompts.map(([key, label, hint]) => <label key={key}>{label}
                <textarea rows={3} maxLength={20000} placeholder={hint} value={draft[key]} onChange={event => {
                  setStatus('')
                  setDraft({...draft, [key]:event.target.value})
                }}/>
              </label>)}
              {previous && <fieldset className="diary-carry">
                <legend>Carry forward</legend>
                <p className="muted">Next time · {previous.day}</p>
                <blockquote>{previous.next_time}</blockquote>
                <p>Did you do it?</p>
                <div className="diary-responses">
                  {responses.map(([value, label]) => <label key={value}><input type="radio" name="carry-response" checked={response === value}
                    onChange={() => {
                      setStatus('')
                      setDraft({...draft, carry_response:value, carry_day:previous.day, carry_action:previous.next_time})
                    }}/>{label}</label>)}
                  {response && <Button onClick={() => {
                    setStatus('')
                    setDraft({...draft,carry_response:null,carry_day:null,carry_action:null})
                  }}>Clear</Button>}
                </div>
              </fieldset>}
            </fieldset>
            <footer className="diary-actions">
              {saved && <Button disabled={busy} onClick={() => {
                if (!confirm('Delete the diary entry for ' + draft.day + '?')) return
                void change(async () => {
                  await api('/diary/' + draft.day, 'DELETE')
                  setEntries(current => current.filter(entry => entry.day !== draft.day))
                  setDraft(emptyEntry(draft.day))
                  setStatus('Entry deleted')
                })
              }}>Delete entry</Button>}
              <span role="status">{status || (dirty ? 'Unsaved changes' : '')}</span>
              <Button type="submit" variant="primary" disabled={!hasContent || !dirty || busy}>Save entry</Button>
            </footer>
          </form>
        </div>}
    </div>
  </main>
}

