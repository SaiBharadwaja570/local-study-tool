import { ChevronDown, ChevronRight, FileText, Folder as FolderIcon, FolderPlus, Layers, Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { Folder, Note } from './api'

type Props = {
  folders: Folder[]; notes: Note[]; folder: string | null; selected: string | null
  selectFolder: (id: string | null) => void; selectNote: (id: string) => void
  createFolder: (parent: string | null) => void; rename: (folder: Folder) => void
  deleteFolder: (folder: Folder) => void; createNote: () => void
  move: (kind: string, id: string, target: string | null) => void
}

export function Library(p: Props) {
  const [expanded, setExpanded] = useState<string[]>(() => JSON.parse(localStorage.getItem('expanded') || '[]'))
  function toggle(id: string) {
    const next = expanded.includes(id) ? expanded.filter(item => item !== id) : [...expanded, id]
    setExpanded(next)
    localStorage.setItem('expanded', JSON.stringify(next))
  }
  function drop(target: string | null) {
    return {
      onDragOver: (event: React.DragEvent) => event.preventDefault(),
      onDrop: (event: React.DragEvent) => {
        event.preventDefault()
        event.stopPropagation()
        const [kind, id] = event.dataTransfer.getData('application/x-study-item').split(':')
        if (id) p.move(kind, id, target)
      },
    }
  }
  function tree(parent: string | null) {
    return p.folders.filter(item => item.parent === parent).map(item => (
      <div key={item.id} className="tree-node">
        <div className={'tree-row ' + (p.folder === item.id ? 'selected' : '')} {...drop(item.id)}
          draggable onDragStart={event => event.dataTransfer.setData('application/x-study-item', 'folder:' + item.id)}>
          <button className="icon small" aria-label="Toggle folder" aria-expanded={expanded.includes(item.id)} onClick={() => toggle(item.id)}>
            {expanded.includes(item.id) ? <ChevronDown/> : <ChevronRight/>}
          </button>
          <button className="tree-name" onClick={() => p.selectFolder(item.id)}><FolderIcon/>{item.name}</button>
          <div className="row-actions">
            <button className="icon small" title="New subfolder" onClick={() => { if (!expanded.includes(item.id)) toggle(item.id); p.createFolder(item.id) }}><Plus/></button>
            <button className="icon small" title="Rename folder" onClick={() => p.rename(item)}><Pencil/></button>
            <button className="icon small" title="Delete folder" onClick={() => p.deleteFolder(item)}><Trash2/></button>
          </div>
        </div>
        {expanded.includes(item.id) && <div className="tree-children">{tree(item.id)}</div>}
      </div>
    ))
  }
  const notes = p.notes.filter(item => p.folder === null || item.folder === p.folder)
  return <aside className="library">
    <div className="section-label">Workspace <button className="icon" title="New root folder" onClick={() => p.createFolder(null)}><FolderPlus/></button></div>
    <button className={'all-notes ' + (p.folder === null ? 'selected' : '')} {...drop(null)} onClick={() => p.selectFolder(null)}><Layers/> All notes <span>{p.notes.length}</span></button>
    <div className="tree">{tree(null)}</div>
    <div className="section-label notes-label">{p.folders.find(item => item.id === p.folder)?.name || 'Notes'} <button className="icon" title="New note" onClick={p.createNote}><Plus/></button></div>
    {!notes.length && <p className="muted sidebar-empty">No notes here yet.</p>}
    <div className="note-list">{notes.map(note => <button key={note.id} draggable
      onDragStart={event => event.dataTransfer.setData('application/x-study-item', 'note:' + note.id)}
      className={p.selected === note.id ? 'selected' : ''} onClick={() => p.selectNote(note.id)}><FileText/>{note.title || 'Untitled'}</button>)}</div>
  </aside>
}

