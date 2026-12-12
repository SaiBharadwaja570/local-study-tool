import { DailyTimers } from './DailyTimers'
import { copyFormats, copyNote, type NoteCopyContent } from './noteClipboard'
import { loadShortcuts, shortcutStorageKey, type Shortcuts } from './shortcuts'
import { BookOpen, CalendarDays, Timer, Check, Copy, Download, Focus, Moon, PanelLeft, Plus, Search, Settings, SquareTerminal, Sun, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { api, download, type Folder, type Note } from './api'
import { Diary } from './Diary'
import { Commands } from './Commands'
import { Library } from './Library'
import { NoteBody } from './NoteBody'
import { SearchDialog } from './SearchDialog'
import { Preferences } from './Preferences'
import { Button } from './ui/button'
import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/latin-500.css'
import '@fontsource/inter/latin-600.css'
import '@fontsource/inter/latin-700.css'
import './style.css'

function App() {
  const [folders, setFolders] = useState<Folder[]>([])
  const [notes, setNotes] = useState<Note[]>([])
  const [folder, setFolder] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [bindings, setBindings] = useState(loadShortcuts)
  const [theme, setTheme] = useState(localStorage.getItem('theme') || 'light')
  const [section, setSection] = useState<'notes' | 'commands' | 'diary' | 'daily-timers'>('notes')
  const [focus, setFocus] = useState(false)
  const [left, setLeft] = useState(() => innerWidth > 760)
  const [dialog, setDialog] = useState<'search' | 'settings' | null>(null)
  const [status, setStatus] = useState('Saved')
  const [error, setError] = useState('')
  const [diaryOpened, setDiaryOpened] = useState(false)
  const [generation, setGeneration] = useState(0)
  const [folderForm, setFolderForm] = useState<{ item?: Folder; parent: string | null; name: string } | null>(null)
  const drafts = useRef(new Map<string, Note>())
  const saving = useRef<Promise<unknown>>(Promise.resolve())
  const debounce = useRef<number>(0)
  const noteCopy = useRef<(() => NoteCopyContent) | null>(null)
  const copyTrigger = useRef<HTMLButtonElement>(null)
  const [copyMenu, setCopyMenu] = useState<{noteId: string; pinned: boolean} | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const copyFeedback = useRef<number>(0)
  useEffect(() => () => clearTimeout(copyFeedback.current), [])
  const note = notes.find(item => item.id === selected)
  const report = (reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason))

  async function load() {
    const [nextFolders, nextNotes] = await Promise.all([api<Folder[]>('/folders'), api<Note[]>('/notes')])
    setFolders(nextFolders)
    setNotes(nextNotes)
    setSelected(nextNotes[0]?.id ?? null)
    setFolder(null)
  }

  useEffect(() => { void load().catch(report) }, [])
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('theme', theme)
  }, [theme])

  function updateBindings(next: Shortcuts) {
    localStorage.setItem(shortcutStorageKey, JSON.stringify(next))
    setBindings(next)
  }

  function flush() {
    clearTimeout(debounce.current)
    saving.current = saving.current.catch(() => {}).then(async () => {
      try {
        for (const [id, draft] of drafts.current) {
          await api('/notes/' + id, 'PUT', draft)
          if (drafts.current.get(id) === draft) drafts.current.delete(id)
        }
        setStatus(drafts.current.size ? 'Saving…' : 'Saved')
      } catch (reason) {
        setStatus('Save failed')
        throw reason
      }
    })
    return saving.current
  }

  useEffect(() => {
    const protectDraft = (event: BeforeUnloadEvent) => {
      if (drafts.current.size) event.preventDefault()
    }
    window.addEventListener('beforeunload', protectDraft)
    return () => window.removeEventListener('beforeunload', protectDraft)
  }, [])

  function changeNote(id: string, changes: Partial<Note>) {
    const current = drafts.current.get(id) ?? notes.find(item => item.id === id)
    if (!current) return
    const next = {...current, ...changes}
    drafts.current.set(id, next)
    setNotes(items => items.map(item => item.id === id ? next : item))
    setStatus('Saving…')
    clearTimeout(debounce.current)
    debounce.current = window.setTimeout(() => void flush().catch(report), 450)
  }

  function act(operation: () => Promise<unknown>) {
    void operation().catch(report)
  }

  function createNote() {
    act(async () => {
      const item = await api<Note>('/notes', 'POST', {folder})
      setNotes(items => [...items, item])
      setSelected(item.id)
      setSection('notes')
    })
  }

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.repeat) return
      const key = event.key.toLowerCase()
      if (!event.altKey && !event.shiftKey && key === 'k') { event.preventDefault(); setDialog('search') }
      if (event.altKey && !event.shiftKey && key === 'n') { event.preventDefault(); createNote() }
      if (event.shiftKey && !event.altKey && key === 'f') { event.preventDefault(); setFocus(value => !value) }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [folder])

  function move(kind: string, id: string, target: string | null) {
    act(async () => {
      if (kind === 'note') {
        if (notes.some(item => item.id === id)) { changeNote(id, {folder: target}); await flush() }
      } else {
        const item = folders.find(candidate => candidate.id === id)
        if (!item || item.parent === target) return
        const result = await api<Folder>('/folders/' + id, 'PUT', {...item, parent: target})
        setFolders(items => items.map(candidate => candidate.id === id ? result : candidate))
      }
    })
  }

  return <div className="app">
    <header className="top">
      <div className="brand"><div className="brand-icon"><BookOpen/></div><strong>Margin</strong></div>
      <button className="search-trigger" onClick={() => setDialog('search')}><Search/> <span>Search notes</span><kbd>{/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl'} K</kbd></button>
      <div className="top-actions">
        <Button className="commands-nav" size="icon" title="Notes" aria-pressed={section === 'notes'} onClick={() => setSection('notes')}><BookOpen/></Button>
        <Button className="commands-nav" title="Commands" aria-label="Commands" aria-pressed={section === 'commands'} onClick={() => setSection('commands')}><SquareTerminal/><span>Commands</span></Button>
        <Button className="commands-nav" title="Diary" aria-label="Diary" aria-pressed={section === 'diary'} onClick={() => {
          setDiaryOpened(true)
          setSection('diary')
        }}><CalendarDays/><span>Diary</span></Button>
        <Button className="commands-nav" title="Daily Timers" aria-label="Daily Timers" aria-pressed={section === 'daily-timers'} onClick={() => setSection('daily-timers')}><Timer/><span>Daily Timers</span></Button>
        {section === 'notes' && <>
        <Button size="icon" title="Toggle sidebar" onClick={() => setLeft(!left)}><PanelLeft/></Button>
        <Button size="icon" title="Focus mode · Ctrl/⌘ Shift F" aria-pressed={focus} onClick={() => setFocus(!focus)}><Focus/></Button>
        </>}
        <Button size="icon" title="Toggle theme" onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}>{theme === 'light' ? <Moon/> : <Sun/>}</Button>
        <Button size="icon" title="Settings" onClick={() => setDialog('settings')}><Settings/></Button>
      </div>
    </header>
    {error && <div className="error-bar" role="alert">{error}<button onClick={() => setError('')}>Dismiss</button></div>}
    {section === 'commands' && <Commands key={'commands-' + generation}/>}
    <DailyTimers key={'daily-timers-' + generation} hidden={section !== 'daily-timers'}/>
    {diaryOpened && <Diary key={'diary-' + generation} hidden={section !== 'diary'}/>}
    <div hidden={section !== 'notes'} style={section !== 'notes' ? {display:'none'} : undefined} className={'workspace' + (!focus && left ? ' show-left' : '')}>
      {!focus && left && <Library {...{folders, notes, folder, selected, createNote, move}} selectFolder={setFolder} selectNote={setSelected}
        createFolder={parent => setFolderForm({parent, name:''})} rename={item => setFolderForm({item, parent:item.parent, name:item.name})}
        deleteFolder={item => { if (confirm('Delete this folder? Its contents will move to the parent folder.')) act(async () => {
          await flush()
          await api('/folders/' + item.id, 'DELETE')
          setFolders(await api<Folder[]>('/folders'))
          setNotes(await api<Note[]>('/notes'))
          if (folder === item.id) setFolder(item.parent)
        }) }}/>}
      <main className="middle">
        {note ? <>
          <div className="note-top"><span>{folders.find(item => item.id === note.folder)?.name || 'All notes'}</span>
            <div className="note-actions">
              <span className="save-status">{status === 'Saved' && <Check/>}{status}</span>
              {status === 'Save failed' && <Button onClick={() => act(flush)}>Retry</Button>}
              <span className="copy-status" role="status">{copied === note.id ? 'Copied entire note' : ''}</span>
              <div className="note-copy" onPointerEnter={event => {
                if (event.pointerType === 'mouse') setCopyMenu(current => current?.noteId === note.id ? current : {noteId:note.id, pinned:false})
              }} onPointerLeave={event => {
                if (event.pointerType === 'mouse' && !event.currentTarget.contains(document.activeElement)) {
                  setCopyMenu(current => current?.noteId === note.id && !current.pinned ? null : current)
                }
              }} onBlur={event => {
                if (!event.currentTarget.contains(event.relatedTarget)) setCopyMenu(null)
              }} onKeyDown={event => {
                if (event.key === 'Escape' && copyMenu?.noteId === note.id) {
                  event.stopPropagation()
                  setCopyMenu(null)
                  copyTrigger.current?.focus()
                }
              }}>
                <Button ref={copyTrigger} size="icon" title="Copy note" aria-expanded={copyMenu?.noteId === note.id} onClick={() => {
                  clearTimeout(copyFeedback.current)
                  setCopied(null)
                  setCopyMenu(current => current?.noteId === note.id && current.pinned ? null : {noteId:note.id, pinned:true})
                }}>{copied === note.id ? <Check/> : <Copy/>}</Button>
                {copyMenu?.noteId === note.id && <div className="copy-formats" role="group" aria-label="Copy note format">
                  {copyFormats.map(format => <Button key={format.id} onClick={() => {
                    setCopyMenu(null)
                    copyTrigger.current?.focus()
                    act(async () => {
                      if (!noteCopy.current) return
                      await copyNote(noteCopy.current(), format.id)
                      clearTimeout(copyFeedback.current)
                      setCopied(note.id)
                      copyFeedback.current = window.setTimeout(() => setCopied(null), 2000)
                    })
                  }}><span>{format.label}</span><small>{format.detail}</small></Button>)}
                </div>}
              </div>
              <Button size="icon" title="Export Markdown" onClick={() => {
                if (!noteCopy.current) return
                const filename = note.title.trim().replace(/[<>:"/\\|?*]/g, '_') || 'Untitled'
                download(filename + '.md', noteCopy.current().markdown)
              }}><Download/></Button>
              <Button size="icon" title="Delete note" onClick={() => { if (confirm('Delete this note?')) act(async () => {
                await flush()
                await api('/notes/' + note.id, 'DELETE')
                setNotes(items => items.filter(item => item.id !== note.id))
                setSelected(null)
              }) }}><Trash2/></Button>
            </div>
          </div>
          <article className="note">
            <input aria-label="Note title" className="note-title" maxLength={240} placeholder="Untitled" value={note.title} onChange={event => changeNote(note.id, {title:event.target.value})}/>
            <NoteBody bindings={bindings} key={generation + note.id} note={note} change={content => changeNote(note.id, {content})} noteCopy={noteCopy} report={report}/>
          </article>
        </> : <div className="empty"><div className="empty-icon"><BookOpen/></div><h1>A little room to think.</h1><p>Start a note or open one from your workspace.</p><Button variant="primary" onClick={createNote}><Plus/> New note</Button></div>}
      </main>
    </div>
    {folderForm && <div className="overlay" onMouseDown={event => { if (event.target === event.currentTarget) setFolderForm(null) }}>
      <form className="dialog" role="dialog" aria-modal="true" aria-label={folderForm.item ? 'Rename folder' : 'New folder'} onSubmit={event => {
        event.preventDefault()
        if (!folderForm.name.trim()) return
        act(async () => {
          const item = await api<Folder>('/folders' + (folderForm.item ? '/' + folderForm.item.id : ''), folderForm.item ? 'PUT' : 'POST', {name:folderForm.name.trim(), parent:folderForm.parent})
          setFolders(items => folderForm.item ? items.map(candidate => candidate.id === item.id ? item : candidate) : [...items, item])
          setFolderForm(null)
          setFolder(item.id)
        })
      }}><h2>{folderForm.item ? 'Rename folder' : 'New folder'}</h2>
        <input autoFocus aria-label="Folder name" placeholder="Folder name" maxLength={160} value={folderForm.name} onKeyDown={event => { if(event.key === 'Escape') setFolderForm(null) }} onChange={event => setFolderForm({...folderForm, name:event.target.value})}/>
        <div className="dialog-actions"><Button type="button" onClick={() => setFolderForm(null)}>Cancel</Button><Button variant="primary" type="submit">Save folder</Button></div>
      </form></div>}
    {dialog === 'search' && <SearchDialog close={() => setDialog(null)} beforeSearch={flush} open={(id, path) => {setSelected(id); setFolder(path); setSection('notes'); setDialog(null)}}/>}
    {dialog === 'settings' && <Preferences bindings={bindings} updateBindings={updateBindings} close={() => setDialog(null)} beforeChange={flush} restored={async () => { await load(); setGeneration(value => value + 1) }}/>}
  </div>
}

createRoot(document.getElementById('root')!).render(<App/>)



