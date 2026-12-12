export const editorActions = {
  insert: ['Insert block', 'Alt+Slash'],
  bold: ['Bold', 'KeyB'],
  italic: ['Italic', 'KeyI'],
  bullet: ['Bullet list', 'Shift+Digit8'],
  numbered: ['Numbered list', 'Shift+Digit7'],
  checklist: ['Checklist', 'Shift+Digit9'],
  quote: ['Blockquote', 'Shift+KeyB'],
  code: ['Code block', 'Alt+KeyC'],
  table: ['Insert table', 'Alt+KeyT'],
  image: ['Upload image', 'Alt+KeyI'],
} as const

export type EditorAction = keyof typeof editorActions
export type Shortcuts = Record<EditorAction, string>
export const actionIds = Object.keys(editorActions) as EditorAction[]
export const defaultShortcuts = Object.fromEntries(actionIds.map(id => [id, editorActions[id][1]])) as Shortcuts
export const shortcutStorageKey = 'margin-editor-shortcuts'
export const modifier = /Mac|iPhone|iPad/.test(navigator.platform) ? 'Meta' : 'Control'
export const modifierLabel = modifier === 'Meta' ? '⌘' : 'Ctrl'
const punctuation: Record<string, string> = {Slash:'/', Backquote:'`', Minus:'-', Equal:'=', BracketLeft:'[', BracketRight:']', Backslash:'\\', Semicolon:';', Quote:"'", Comma:',', Period:'.'}

export function shortcutKey(event: KeyboardEvent) {
  if (!(modifier === 'Meta' ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) return null
  return (event.altKey ? 'Alt+' : '') + (event.shiftKey ? 'Shift+' : '') + event.code
}

export function formatShortcut(binding: string, accessible = false) {
  const parts = binding.split('+')
  const code = parts.pop()!
  const key = punctuation[code] ?? code.replace(/^(Key|Digit)/, '')
  return [accessible ? modifier : modifierLabel, ...parts, key].join('+')
}

function reserved(binding: string) {
  return /^(?:Key[ACFKLNRSTVWXYZ]|Digit[0-9]|Shift\+Key[FNSTZ]|Alt\+KeyN|Alt\+Digit[1-4]|KeyE)$/.test(binding)
}

export function shortcutProblem(bindings: Shortcuts, action: EditorAction, binding: string) {
  if (!/^(?:Alt\+)?(?:Shift\+)?(?:Key[A-Z]|Digit[0-9]|Slash|Backquote|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Comma|Period)$/.test(binding)) {
    return 'Use ' + modifierLabel + ' with a letter, number, or punctuation key.'
  }
  if (reserved(binding)) return 'That shortcut is reserved for an app, browser, or editing action.'
  const conflicting = actionIds.find(id => id !== action && bindings[id] === binding)
  return conflicting ? 'Already assigned to ' + editorActions[conflicting][0] + '.' : ''
}

export function loadShortcuts(): Shortcuts {
  try {
    const stored = JSON.parse(localStorage.getItem(shortcutStorageKey) ?? 'null')
    const bindings = {...defaultShortcuts}
    for (const id of actionIds) {
      if (typeof stored?.[id] === 'string') bindings[id] = stored[id]
    }
    return actionIds.some(id => shortcutProblem(bindings, id, bindings[id])) ? {...defaultShortcuts} : bindings
  } catch {
    return {...defaultShortcuts}
  }
}

