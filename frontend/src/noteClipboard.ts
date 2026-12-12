export type NoteCopyContent = {markdown: string; title: string; html: string}

export const copyFormats = [
  {id:'obsidian', label:'Obsidian', detail:'Markdown'},
  {id:'docs', label:'Google Docs', detail:'Formatted text'},
  {id:'word', label:'Microsoft Word', detail:'Formatted text'},
] as const

export type CopyFormat = (typeof copyFormats)[number]['id']

async function embedImage(image: HTMLImageElement) {
  const source = image.getAttribute('src') ?? ''
  try {
    if (!/^\/images\/[a-f0-9]{32}\.(png|jpg|webp|gif)$/.test(source)) throw new Error('Image unavailable')
    const response = await fetch(source)
    if (!response.ok) throw new Error('Image unavailable')
    const blob = await response.blob()
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(blob)
    })
    image.src = data
  } catch {
    image.replaceWith(image.ownerDocument.createTextNode(image.alt || '[Image unavailable]'))
  }
}

async function richHtml(note: NoteCopyContent, format: 'docs' | 'word') {
  // A template keeps the source HTML inert while local attachments are prepared.
  const template = document.createElement('template')
  template.innerHTML = note.html
  const content = template.content
  const wrapper = document.createElement('div')
  wrapper.style.fontFamily = format === 'word' ? 'Calibri, Arial, sans-serif' : 'Arial, sans-serif'
  const title = document.createElement('h1')
  title.textContent = note.title
  wrapper.append(title, content)

  for (const math of wrapper.querySelectorAll<HTMLElement>('[data-latex]')) {
    const block = math.dataset.type === 'block-math'
    const replacement = document.createElement(block ? 'p' : 'span')
    const delimiter = block ? '$$' : '$'
    replacement.textContent = delimiter + math.dataset.latex + delimiter
    math.replaceWith(replacement)
  }
  for (const label of wrapper.querySelectorAll('li[data-checked] > label')) {
    const checked = label.parentElement?.getAttribute('data-checked') === 'true'
    label.replaceWith(document.createTextNode(checked ? '☑ ' : '☐ '))
  }
  for (const cell of wrapper.querySelectorAll<HTMLElement>('td, th')) {
    cell.style.border = '1px solid #b8b8b8'
    cell.style.padding = '5px 8px'
  }
  for (const table of wrapper.querySelectorAll('table')) table.style.borderCollapse = 'collapse'
  for (const code of wrapper.querySelectorAll<HTMLElement>('pre, code')) code.style.fontFamily = 'Consolas, monospace'
  for (const code of wrapper.querySelectorAll('pre')) code.style.whiteSpace = 'pre-wrap'
  for (const quote of wrapper.querySelectorAll<HTMLElement>('blockquote')) {
    quote.style.borderLeft = '3px solid #b8b8b8'
    quote.style.paddingLeft = '12px'
  }
  await Promise.all(Array.from(wrapper.querySelectorAll('img'), async image => {
    const caption = image.dataset.caption
    if (caption) {
      const paragraph = document.createElement('p')
      paragraph.style.fontStyle = 'italic'
      paragraph.textContent = caption
      image.after(paragraph)
    }
    await embedImage(image)
  }))
  return wrapper.outerHTML
}

export async function copyNote(note: NoteCopyContent, format: CopyFormat) {
  if (format === 'obsidian') {
    await navigator.clipboard.writeText(note.markdown)
    return
  }
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
    throw new Error('Formatted clipboard is unavailable in this browser. Choose Obsidian to copy Markdown.')
  }

  const html = richHtml(note, format).then(value => new Blob([value], {type:'text/html'}))
  // Start the clipboard write during the click, even when local images need to load.
  await navigator.clipboard.write([new ClipboardItem({
    'text/html': html,
    'text/plain': new Blob([note.markdown], {type:'text/plain'}),
  })])
}
