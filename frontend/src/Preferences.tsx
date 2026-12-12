import { ShortcutSettings } from './ShortcutSettings'
import type { Shortcuts } from './shortcuts'
import { Download, ImageOff, Upload, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { api } from './api'
import { Button } from './ui/button'

export function Preferences({close, beforeChange, restored, bindings, updateBindings}: {bindings:Shortcuts; updateBindings:(next:Shortcuts) => void; close:() => void; beforeChange:() => Promise<unknown>; restored:() => Promise<void>}) {
  const input = useRef<HTMLInputElement>(null)
  const [status,setStatus] = useState('')
  const [busy,setBusy] = useState(false)
  const [failed,setFailed] = useState(false)
  async function run(action: () => Promise<string>) {
    setBusy(true)
    setFailed(false)
    setStatus('')
    try {await beforeChange(); setStatus(await action())}
    catch (error) {setFailed(true); setStatus(error instanceof Error ? error.message : String(error))}
    finally {setBusy(false)}
  }
  return <div className="overlay" onMouseDown={event => {if (!busy && event.currentTarget === event.target) close()}}>
    <section role="dialog" aria-modal="true" aria-label="Settings" className="dialog settings-dialog" onKeyDown={event => {if(event.key === 'Escape' && !busy) close()}}>
      <div className="dialog-heading"><h2>Settings</h2><Button size="icon" title="Close settings" onClick={close} disabled={busy}><X/></Button></div>
      <ShortcutSettings bindings={bindings} update={updateBindings}/>
      <h3>Local data</h3>
      <p className="muted">Back up your notes, tasks, timers, commands, diary entries, and images in one ZIP file.</p>
      <div className="settings-options">
        <Button disabled={busy} onClick={() => void run(async () => {
          const link = document.createElement('a')
          link.href = '/api/backup'
          link.download = 'margin-backup.zip'
          link.click()
          return 'Backup download started.'
        })}><Download/> Export backup</Button>
        <Button disabled={busy} onClick={() => input.current?.click()}><Upload/> Import backup</Button>
        <Button disabled={busy} onClick={() => void run(async () => {
          const result = await api<{removed:number}>('/images/cleanup','POST')
          return 'Removed ' + result.removed + ' unused image' + (result.removed === 1 ? '.' : 's.')
        })}><ImageOff/> Clean unused images</Button>
      </div>
      <input ref={input} hidden type="file" accept=".zip,application/zip" onChange={event => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (!file || !confirm('Replace all workspace data and images with this backup?')) return
        void run(async () => {
          const form = new FormData()
          form.append('file',file)
          const result = await api<{images:number;notes:number}>('/backup','POST',form)
          await restored()
          return 'Restored ' + result.notes + ' notes and ' + result.images + ' images.'
        })
      }}/>
      {(busy || status) && <p role={failed ? 'alert' : 'status'}>{busy ? 'Working…' : status}</p>}
    </section>
  </div>
}

