import type { JSONContent } from '@tiptap/react'

export type Folder = {id: string; name: string; parent: string | null}
export type Note = {id: string; title: string; folder: string | null; content: JSONContent}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch('/api' + path, {
    method,
    headers: body && !(body instanceof FormData) ? {'Content-Type':'application/json'} : undefined,
    body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new Error(typeof error.detail === 'string' ? error.detail : response.statusText)
  }
  return response.json()
}

export function download(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], {type:'text/markdown'}))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

