import { FileText, Search, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from './api'
import { Button } from './ui/button'

type Match = {id:string; title:string; folder:string | null; path:string; snippet:string}
function highlight(text: string, query: string) {
  if (!query) return text
  const escaped = Array.from(query, char => ['.', '*', '+', '?', '^', '$', '{', '}', '(', ')', '|', '[', ']', '\\'].includes(char) ? '\\' + char : char).join('')
  return text.split(new RegExp('(' + escaped + ')','ig')).map((part,index) => index % 2 ? <mark key={index}>{part}</mark> : part)
}

export function SearchDialog({close, beforeSearch, open}: {close:() => void; beforeSearch:() => Promise<unknown>; open:(id:string, folder:string|null) => void}) {
  const [query,setQuery] = useState('')
  const [rows,setRows] = useState<Match[]>([])
  const [index,setIndex] = useState(0)
  const [error,setError] = useState('')
  const [loading,setLoading] = useState(false)
  const term = query.trim()
  useEffect(() => {
    let current = true
    setRows([])
    setIndex(0)
    setError('')
    setLoading(!!term)
    if (!term) return
    const timeout = setTimeout(async () => {
      try {
        await beforeSearch()
        const result = await api<Match[]>('/search?q=' + encodeURIComponent(term))
        if (current) setRows(result)
      } catch (reason) {
        if (current) setError(String(reason))
      } finally {
        if (current) setLoading(false)
      }
    }, 180)
    return () => {current = false; clearTimeout(timeout)}
  }, [term])
  return <div className="overlay" onMouseDown={event => {if(event.target === event.currentTarget) close()}}>
    <section className="dialog search-dialog" role="dialog" aria-modal="true" aria-label="Search notes" onKeyDown={event => {
      if(event.key === 'Escape') close()
      if(event.key === 'ArrowDown' && rows.length) {event.preventDefault(); setIndex((index+1)%rows.length)}
      if(event.key === 'ArrowUp' && rows.length) {event.preventDefault(); setIndex((index+rows.length-1)%rows.length)}
      if(event.key === 'Enter' && rows[index] && event.target instanceof HTMLInputElement) open(rows[index].id, rows[index].folder)
    }}>
      <div className="search-input"><Search/><input autoFocus placeholder="Search notes…" aria-label="Search notes" maxLength={160} value={query} onChange={event => setQuery(event.target.value)}/><Button size="icon" title="Close search" onClick={close}><X/></Button></div>
      <div className="search-results">
        {error ? <p role="alert">{error}</p> : !rows.length && <p className="muted" role="status">{loading ? 'Searching…' : term ? 'No matching notes.' : 'Search titles, note text, and image captions.'}</p>}
        {rows.map((row,i) => <button className={i === index ? 'selected' : ''} key={row.id} onClick={() => open(row.id,row.folder)} onMouseEnter={() => setIndex(i)}>
          <FileText/><span><strong>{highlight(row.title || 'Untitled',term)}</strong><small>{row.path}</small>{row.snippet && <span className="snippet">{highlight(row.snippet,term)}</span>}</span>
        </button>)}
      </div>
    </section>
  </div>
}

