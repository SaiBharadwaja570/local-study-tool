import { RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { actionIds, defaultShortcuts, editorActions, formatShortcut, modifierLabel, shortcutKey, shortcutProblem, type EditorAction, type Shortcuts } from './shortcuts'
import { Button } from './ui/button'

export function ShortcutSettings({bindings, update}: {bindings: Shortcuts; update: (next: Shortcuts) => void}) {
  const [recording, setRecording] = useState<EditorAction | null>(null)
  const [message, setMessage] = useState('')
  const [problem, setProblem] = useState('')

  function save(id: EditorAction, key: string) {
    const error = shortcutProblem(bindings, id, key)
    setProblem(error)
    setMessage('')
    if (error) return
    update({...bindings, [id]:key})
    setRecording(null)
    setMessage(editorActions[id][0] + ' set to ' + formatShortcut(key) + '.')
  }

  return <section className="shortcut-settings" aria-labelledby="shortcut-heading">
    <div className="dialog-heading">
      <h3 id="shortcut-heading">Editor shortcuts</h3>
      <Button disabled={actionIds.every(id => bindings[id] === defaultShortcuts[id])} onClick={() => {
        update({...defaultShortcuts})
        setRecording(null)
        setProblem('')
        setMessage('Default shortcuts restored.')
      }}><RotateCcw/> Reset all</Button>
    </div>
    <p className="muted">Click a shortcut, then press your new combination using {modifierLabel}. Press Esc to cancel.</p>
    <div className="shortcut-list">
      {actionIds.map(id => {
        const [label, fallback] = editorActions[id]
        return <div key={id} className="shortcut-row">
          <span>{label}</span>
          <Button className="shortcut-record" aria-label={'Change shortcut for ' + label + ', currently ' + formatShortcut(bindings[id])}
            aria-pressed={recording === id}
            onClick={() => {setRecording(recording === id ? null : id); setProblem(''); setMessage('')}}
            onBlur={() => {if (recording === id) setRecording(null)}}
            onKeyDown={event => {
              if (recording !== id || event.key === 'Tab') return
              event.preventDefault()
              event.stopPropagation()
              if (event.key === 'Escape') {setRecording(null); setProblem(''); return}
              if (event.repeat || event.nativeEvent.isComposing || ['Control', 'Alt', 'Meta', 'Shift'].includes(event.key)) return
              save(id, shortcutKey(event.nativeEvent) ?? '')
            }}>{recording === id ? 'Press keys…' : <kbd>{formatShortcut(bindings[id])}</kbd>}</Button>
          <Button size="icon" title={'Reset ' + label} disabled={bindings[id] === fallback} onClick={() => save(id, fallback)}><RotateCcw/></Button>
          {recording === id && problem && <p className="command-error" role="alert">{problem}</p>}
        </div>
      })}
    </div>
    {!recording && problem && <p className="command-error" role="alert">{problem}</p>}
    {message && <p className="muted" role="status">{message}</p>}
  </section>
}



