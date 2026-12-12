import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const root = fileURLToPath(new URL('.', import.meta.url))
const children = []
let stopping = false

function shutdown(code = 0) {
  if (stopping) return
  stopping = true
  process.exitCode = code
  for (const child of children) {
    if (child.exitCode === null) child.kill()
  }
}

function launch(command, args, cwd) {
  const child = spawn(command, args, { cwd, stdio: 'inherit', windowsHide: true })
  children.push(child)
  child.on('error', error => {
    console.error(error.message)
    shutdown(1)
  })
  child.on('exit', code => shutdown(code ?? 1))
}

process.on('SIGINT', () => shutdown())
process.on('SIGTERM', () => shutdown())
launch('uv', ['run', '--no-sync', 'python', '-m', 'uvicorn', 'main:app', '--host', '127.0.0.1', '--port', '8000'], join(root, 'backend'))
launch(process.execPath, [join(root, 'frontend', 'node_modules', 'vite', 'bin', 'vite.js'), '--host', '127.0.0.1', '--port', '5173', '--strictPort'], join(root, 'frontend'))

