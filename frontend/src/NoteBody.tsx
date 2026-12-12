import type { NoteCopyContent } from './noteClipboard'
import { defaultShortcuts, editorActions, formatShortcut, shortcutKey, type Shortcuts } from './shortcuts'
import { InputRule, EditorContent, useEditor, type Editor, type JSONContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { TableKit } from '@tiptap/extension-table'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight'
import { InlineMath, BlockMath } from '@tiptap/extension-mathematics'
import Image from '@tiptap/extension-image'
import { Markdown } from '@tiptap/markdown'
import { common, createLowlight } from 'lowlight'
import { Bold, CodeXml, ImagePlus, Italic, List, ListChecks, ListOrdered, Plus, Quote, Table2 } from 'lucide-react'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { api, type Note } from './api'
import { Button } from './ui/button'
import 'katex/dist/katex.min.css'

const lowlight = createLowlight(common)
const LocalImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      caption: { default: null, parseHTML: element => element.getAttribute('data-caption'), renderHTML: attrs => attrs.caption ? {'data-caption':attrs.caption} : {} },
    }
  },
  parseHTML() {
    return [{
      tag:'img[src]',
      getAttrs: element => /^\/images\/[a-f0-9]{32}\.(png|jpg|webp|gif)$/.test(element.getAttribute('src') ?? '') ? null : false,
    }]
  },
  addInputRules() { return [] },

  renderMarkdown(node) {
    const attrs = node.attrs ?? {}
    const alt = String(attrs.alt ?? '').replace(/[\[\]]/g, '\\$&')
    const caption = attrs.caption ? ' "' + String(attrs.caption).replace(/"/g, '\\"') + '"' : ''
    return '![' + alt + '](' + String(attrs.src ?? '').replace(/^\//, '') + caption + ')'
  },
  addNodeView() {
    const parent = this.parent?.()
    if (!parent) return null
    return props => {
      const view = parent(props)
      const caption = document.createElement('div')
      caption.className = 'image-caption'
      const updateCaption = (node: typeof props.node) => {
        caption.textContent = node.attrs.caption ?? ''
        const img = view.dom.querySelector('img')
        if (img) img.alt = node.attrs.alt ?? ''
      }
      view.dom.append(caption)
      updateCaption(props.node)
      const update = view.update?.bind(view)
      if (update) view.update = (node, decorations, inner) => {
        if (!update(node, decorations, inner)) return false
        updateCaption(node)
        return true
      }
      return view
    }
  },
})

const katexOptions = {throwOnError:false, trust:false}
const InlineFormula = InlineMath.extend({
  addInputRules() {
    return [new InputRule({
      find: /(?<![\\$])\$([^$\n]+)\$$/,
      handler: ({state, range, match}) => {
        state.tr.replaceWith(range.from, range.to, this.type.create({latex:match[1]}))
      },
    })]
  },
})
const DisplayFormula = BlockMath.extend({
  addInputRules() {
    return [new InputRule({
      find: /^\$\$([^$\n]+)\$\$$/,
      handler: ({state, range, match}) => {
        const start = state.doc.resolve(range.from)
        const wholeBlock = start.depth > 0 && range.from === start.start() && range.to === start.end()
        if (!wholeBlock || !start.node(-1).canReplaceWith(start.index(-1), start.indexAfter(-1), this.type)) return null
        state.tr.replaceWith(start.before(), start.after(), this.type.create({latex:match[1]}))
      },
    })]
  },
})
const ChecklistItem = TaskItem.extend({
  addInputRules() {
    return [new InputRule({
      find: /^(?:- )?\[([ xX])\] $/,
      handler: ({chain, range, match}) => {
        chain().deleteRange(range).toggleTaskList().updateAttributes(this.name, {checked:match[1] !== ' '}).run()
      },
    })]
  },
})

const extensions = [
  StarterKit.configure({heading:{levels:[1,2,3,4]}, codeBlock:false, link:false}),
  TaskList, ChecklistItem.configure({nested:true}),
  TableKit.configure({table:{resizable:true}}),
  CodeBlockLowlight.configure({lowlight, defaultLanguage:'plaintext'}),
  DisplayFormula.configure({katexOptions}), InlineFormula.configure({katexOptions}),
  LocalImage.configure({allowBase64:false, resize:{enabled:true, alwaysPreserveAspectRatio:true}}),
  Markdown,
]

type Props = {bindings:Shortcuts; note:Note; change:(content:JSONContent) => void; noteCopy:RefObject<(() => NoteCopyContent) | null>; report:(error:unknown) => void}

export function NoteBody({bindings, note, change, noteCopy, report}: Props) {
  const file = useRef<HTMLInputElement>(null)
  const callbacks = useRef({change, report})
  callbacks.current = {change, report}
  const uploadQueue = useRef<Promise<void>>(Promise.resolve())
  const [menu, setMenu] = useState(false)
  const [active, setActive] = useState(0)
  const [slash, setSlash] = useState<{from:number; query:string} | null>(null)
  const [context, setContext] = useState({code:false, table:false, image:false, language:'plaintext'})
  const keyHandler = useRef<(event: KeyboardEvent) => boolean>(() => false)
  const instance = useRef<Editor | null>(null)

  function upload(files: File[], position?: number) {
    const target = instance.current
    if (!target) return
    if (position !== undefined) target.commands.setTextSelection(position)
    uploadQueue.current = uploadQueue.current.then(async () => {
      for (const image of files) {
        const form = new FormData()
        form.append('file', image)
        const {url} = await api<{url:string}>('/images', 'POST', form)
        if (!target.isDestroyed) target.chain().focus().setImage({src:url, alt:''}).run()
      }
    }).catch(reason => callbacks.current.report(reason))
  }

  function sync(editor: Editor) {
    setContext({
      code: editor.isActive('codeBlock'),
      table:editor.isActive('table'),
      image:editor.isActive('image'),
      language:editor.getAttributes('codeBlock').language || 'plaintext',
    })
    const { $from, empty } = editor.state.selection
    const match = empty && $from.parent.isTextblock && !editor.isActive('codeBlock')
      ? /(?:^|\s)\/(\w*)$/.exec($from.parent.textBetween(0, $from.parentOffset)) : null
    const next = match ? {from:$from.pos - match[1].length - 1, query:match[1]} : null
    setSlash(previous => previous?.from === next?.from && previous?.query === next?.query ? previous : next)
  }

  const editor = useEditor({
    extensions, content:note.content,
    editorProps: {
      attributes:{class:'prose', 'aria-label':'Note content'},
      handleKeyDown: (_view, event) => keyHandler.current(event),
      handlePaste: (_view, event) => {
        const files = Array.from(event.clipboardData?.files ?? []).filter(item => item.type.startsWith('image/'))
        if (!files.length) return false
        upload(files)
        return true
      },
      handleDrop: (view, event, _slice, moved) => {
        const files = Array.from(event.dataTransfer?.files ?? [])
        if (moved || !files.length) return false
        upload(files, view.posAtCoords({left:event.clientX, top:event.clientY})?.pos)
        return true
      },
    },
    onUpdate: ({editor}) => { callbacks.current.change(editor.getJSON()); sync(editor) },
    onSelectionUpdate: ({editor}) => sync(editor),
  })
  instance.current = editor

  useEffect(() => {
    noteCopy.current = editor ? () => {
      const title = note.title.trim() || 'Untitled'
      return {title, markdown:'# ' + title + '\n\n' + editor.getMarkdown(), html:editor.getHTML()}
    } : null
    return () => { noteCopy.current = null }
  }, [editor, noteCopy, note.title])

  useEffect(() => { setActive(0) }, [slash?.from, slash?.query, menu])

  if (!editor) return null
  const commands: {label:string; run:() => unknown}[] = [
    {label:'Text',run:() => editor.chain().focus().setParagraph().run()},
    ...([1,2,3,4] as const).map(level => ({label:'Heading ' + level, run:() => editor.chain().focus().toggleHeading({level}).run()})),
    {label:'Bullet list',run:() => editor.chain().focus().toggleBulletList().run()},
    {label:'Numbered list',run:() => editor.chain().focus().toggleOrderedList().run()},
    {label:'Checklist',run:() => editor.chain().focus().toggleTaskList().run()},
    {label:'Quote',run:() => editor.chain().focus().toggleBlockquote().run()},
    {label:'Code block',run:() => editor.chain().focus().toggleCodeBlock().run()},
    {label:'Table',run:() => editor.chain().focus().insertTable({rows:3,cols:3,withHeaderRow:true}).run()},
    {label:'Divider',run:() => editor.chain().focus().setHorizontalRule().run()},
    {label:'Inline math',run:() => { const latex = prompt('Enter a KaTeX expression'); if (latex) editor.chain().focus().insertInlineMath({latex}).run() }},
    {label:'Math block',run:() => { const latex = prompt('Enter a KaTeX expression'); if (latex) editor.chain().focus().insertBlockMath({latex}).run() }},
    {label:'Image',run:() => file.current?.click()},
  ]
  const results = commands.filter(item => item.label.toLowerCase().includes(slash?.query.toLowerCase() ?? ''))
  function choose(index: number) {
    const item = results[index]
    if (!item || !editor) return
    if (slash) editor.chain().focus().deleteRange({from:slash.from, to:editor.state.selection.from}).run()
    setSlash(null)
    setMenu(false)
    item.run()
  }
  function editImage() {
    if (!editor) return
    const attrs = editor.getAttributes('image')
    const alt = prompt('Image alt text', attrs.alt ?? '')
    if (alt === null) return
    const caption = prompt('Image caption', attrs.caption ?? '')
    if (caption === null) return
    editor.chain().focus().updateAttributes('image', {alt, caption}).run()
  }
  const tools = [
    ['bold', Bold, () => editor.chain().focus().toggleBold().run()],
    ['italic', Italic, () => editor.chain().focus().toggleItalic().run()],
    ['bullet', List, () => editor.chain().focus().toggleBulletList().run()],
    ['numbered', ListOrdered, () => editor.chain().focus().toggleOrderedList().run()],
    ['checklist', ListChecks, () => editor.chain().focus().toggleTaskList().run()],
    ['quote', Quote, () => editor.chain().focus().toggleBlockquote().run()],
    ['code', CodeXml, () => editor.chain().focus().toggleCodeBlock().run()],
    ['table', Table2, () => editor.chain().focus().insertTable({rows:3,cols:3,withHeaderRow:true}).run()],
    ['image', ImagePlus, () => file.current?.click()],
  ] as const
  function toggleMenu() {
    setMenu(!(menu || slash))
    setSlash(null)
    editor?.commands.focus()
  }

  keyHandler.current = event => {
    if (event.isComposing) return false
    const key = shortcutKey(event)
    if (key) {
      const tool = tools.find(([id]) => bindings[id] === key)
      if (key === bindings.insert || tool) {
        if (!event.repeat) {
          if (tool) {
            setMenu(false)
            setSlash(null)
            tool[2]()
          } else toggleMenu()
        }
        return true
      }
      // TipTap also registers these keys. Suppress the old bindings after a remap.
      const nativeActions = ['bold', 'italic', 'bullet', 'numbered', 'checklist', 'quote', 'code'] as const
      if (nativeActions.some(id => defaultShortcuts[id] === key) || key === 'Shift+KeyB' || key === 'Shift+KeyI') return true
    }
    if (!slash && !menu) return false
    if (event.key === 'Escape') { setMenu(false); setSlash(null); return true }
    if (event.key === 'ArrowDown' && results.length) { setActive((active + 1) % results.length); return true }
    if (event.key === 'ArrowUp' && results.length) { setActive((active + results.length - 1) % results.length); return true }
    if (event.key === 'Enter' && results.length) { choose(active); return true }
    return false
  }
  return <div className="editor-wrap">
    <div className="editor-controls">
      <div className="toolbar" role="group" aria-label="Note formatting">
        <Button size="icon" title={'Insert block (' + formatShortcut(bindings.insert) + ' or type /)'} aria-label="Insert block" aria-keyshortcuts={formatShortcut(bindings.insert, true)} aria-expanded={menu || !!slash} onMouseDown={event => event.preventDefault()} onClick={toggleMenu}><Plus/></Button>
        <div className="toolbar-rule"/>
        {tools.map(([id, Icon, run]) => {
          const [title] = editorActions[id]
          return <Button key={id} size="icon" title={title + ' (' + formatShortcut(bindings[id]) + ')'}
            aria-label={title} aria-keyshortcuts={formatShortcut(bindings[id], true)} onMouseDown={event => event.preventDefault()} onClick={run}><Icon/></Button>
        })}
        <input ref={file} hidden type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif" onChange={event => {
          upload(Array.from(event.target.files ?? []))
          event.target.value = ''
        }}/>
      </div>
      {context.code && <label className="editor-context">Language <select value={context.language} onChange={event => editor.chain().focus().updateAttributes('codeBlock', {language:event.target.value}).run()}>
        <option value="plaintext">Plain text</option>{lowlight.listLanguages().sort().map(language => <option key={language}>{language}</option>)}
      </select></label>}
      {context.image && <div className="editor-context"><Button onClick={editImage}>Edit alt text and caption</Button></div>}
      {context.table && <div className="editor-context">
        <Button onClick={() => editor.chain().focus().addRowAfter().run()}>Add row</Button>
        <Button onClick={() => editor.chain().focus().deleteRow().run()}>Remove row</Button>
        <Button onClick={() => editor.chain().focus().addColumnAfter().run()}>Add column</Button>
        <Button onClick={() => editor.chain().focus().deleteColumn().run()}>Remove column</Button>
        <Button onClick={() => editor.chain().focus().deleteTable().run()}>Remove table</Button>
      </div>}
      {(menu || slash) && <div className="slash-menu" aria-label="Insert block">
        {results.map((item,index) => <button key={item.label} className={index === active ? 'selected' : ''} onMouseDown={event => event.preventDefault()} onClick={() => choose(index)}>{item.label}</button>)}
        {!results.length && <span>No matching blocks</span>}
      </div>}
    </div>
    {!note.content.content?.some(node => node.type !== 'paragraph' || node.content?.length) && <span className="editor-hint">Start writing or type / to insert a block…</span>}
    <EditorContent editor={editor}/>
  </div>
}




