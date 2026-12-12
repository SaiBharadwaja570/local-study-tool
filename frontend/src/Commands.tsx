import { Clipboard, Plus, Search, SquareTerminal } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from './api'
import { Button } from './ui/button'

type CommandFields = {name: string; description: string; command: string}
type Command = CommandFields & {id: string}
const blank: CommandFields = {name: '', description: '', command: ''}

export function Commands() {
  const [items, setItems] = useState<Command[]>([])
  const [query, setQuery] = useState('')
  const [draft, setDraft] = useState<(CommandFields & {id?: string}) | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')

  async function load() {
    setLoading(true)
    setError('')
    try { setItems(await api<Command[]>('/commands')) }
    catch (reason) { setError(String(reason)) }
    finally { setLoading(false) }
  }
  useEffect(() => { void load() }, [])

  async function change(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    setStatus('')
    try { await action() }
    catch (reason) { setError(String(reason)) }
    finally { setBusy(false) }
  }

  async function copy(item: Command) {
    setError('')
    setStatus('')
    try {
      await navigator.clipboard.writeText(item.command)
      setStatus('Copied ' + item.name)
    } catch {
      setError('Clipboard access is unavailable. Select the command text to copy it.')
    }
  }

  const term = query.trim().toLowerCase()
  const visible = items.filter(item => [item.name, item.description, item.command].some(field => field.toLowerCase().includes(term)))
  return <main className="commands-page">
    <div className="commands-inner">
      <header className="commands-heading">
        <div><h1><SquareTerminal/> Commands</h1><p>Keep the commands you use often in one place.</p></div>
        <Button variant="primary" disabled={busy || loading} onClick={() => {setDraft({...blank}); setError(''); setStatus('')}}><Plus/> New command</Button>
      </header>
      <label className="commands-filter"><Search/><input aria-label="Filter commands" placeholder="Filter commands…" value={query} onChange={event => setQuery(event.target.value)}/></label>
      {error && !draft && <p className="command-error" role="alert">{error}</p>}
      {status && <p className="muted" role="status">{status}</p>}
      {loading ? <p className="muted">Loading commands…</p> : error && !items.length && !draft ? <Button onClick={() => void load()}>Reload commands</Button> : !visible.length &&
        <p className="muted">{term ? 'No matching commands.' : 'No saved commands yet.'}</p>}
      <div className="command-list">
        {visible.map(item => <article key={item.id} className="command-card">
          <div className="command-card-heading">
            <div><h2>{item.name}</h2>{item.description && <p>{item.description}</p>}</div>
            <div className="command-actions">
              <Button onClick={() => void copy(item)}><Clipboard/> Copy</Button>
              <Button disabled={busy} onClick={() => {setDraft({...item}); setError(''); setStatus('')}}>Edit</Button>
              <Button disabled={busy} onClick={() => {
                if (confirm('Delete “' + item.name + '”?')) void change(async () => {
                  await api('/commands/' + item.id, 'DELETE')
                  setItems(rows => rows.filter(row => row.id !== item.id))
                  setStatus('Command deleted.')
                })
              }}>Delete</Button>
            </div>
          </div>
          <pre tabIndex={0} aria-label={item.name + ' command'}><code>{item.command}</code></pre>
        </article>)}
      </div>
    </div>
    {draft && <div className="overlay" onMouseDown={event => {if (!busy && event.currentTarget === event.target) setDraft(null)}}>
      <form className="dialog command-form" role="dialog" aria-modal="true" aria-labelledby="command-form-title" onKeyDown={event => {
        if (event.key === 'Escape' && !busy) setDraft(null)
      }} onSubmit={event => {
        event.preventDefault()
        if (!draft.name.trim() || !draft.command.trim()) {setError('Enter a name and a command.'); return}
        void change(async () => {
          const {id, name, description, command} = draft
          const item = await api<Command>(id ? '/commands/' + id : '/commands', id ? 'PUT' : 'POST', {name:name.trim(), description:description.trim(), command})
          setItems(rows => [...rows.filter(row => row.id !== item.id), item].sort((a,b) => a.name.localeCompare(b.name)))
          setQuery('')
          setDraft(null)
          setStatus('Command saved.')
        })
      }}>
        <h2 id="command-form-title">{draft.id ? 'Edit command' : 'New command'}</h2>
        {error && <p className="command-error" role="alert">{error}</p>}
        <label>Name<input autoFocus required maxLength={160} value={draft.name} onChange={event => setDraft({...draft,name:event.target.value})}/></label>
        <label>Description <span className="muted">(optional)</span><input maxLength={1000} value={draft.description} onChange={event => setDraft({...draft,description:event.target.value})}/></label>
        <label>Command<textarea required rows={7} spellCheck={false} maxLength={50000} value={draft.command} onChange={event => setDraft({...draft,command:event.target.value})}/></label>
        <div className="dialog-actions"><Button onClick={() => setDraft(null)} disabled={busy}>Cancel</Button><Button type="submit" variant="primary" disabled={busy}>Save command</Button></div>
      </form>
    </div>}
  </main>
}



