# Margin

Margin is a personal study workspace for notes, tasks, and timers. Both servers bind to loopback. Fonts, icons, editor code, and math rendering are installed locally. Internet access is needed for the first dependency install.

## Setup

Install Python 3.11 or newer, uv, and Node.js 22.12 or newer. Run these commands from the checkout root.

```sh
uv sync --project backend --locked
npm --prefix frontend ci
node dev.mjs
```

Open http://127.0.0.1:5173. Press Ctrl+C to stop both servers. The API listens on http://127.0.0.1:8000. Run `npm --prefix frontend run build` to type-check and build the frontend.

## Workspace

- Click **New note** to start writing. Use the toolbar or type `/` in a paragraph to insert a block. Use `$` around inline math and `$$` around block math.
- The editor toolbar stays visible when you scroll. Change or reset its shortcuts under **Settings → Editor shortcuts**. Changes apply immediately and are saved in this browser. The table below lists the defaults. With the cursor in the editor, use Ctrl on Windows or Command on macOS with these shortcuts:

  | Keys after Ctrl or Command | Action |
  | --- | --- |
  | Alt+/ | Open the insert block menu |
  | B / I | Bold / italic |
  | Shift+8 / Shift+7 / Shift+9 | Bullet list / numbered list / checklist |
  | Shift+B | Blockquote |
  | Alt+C / Alt+T / Alt+I | Code block / table / upload image |

- Paste screenshots, drop image files into the editor, or insert an image via the block menu. Click an image to edit its description or drag a corner to resize it. Use **Copy note** in the note header and choose Obsidian (Markdown), Google Docs, or Microsoft Word (formatted clipboard text). Obsidian copy and Markdown export reference images as `images/<filename>`. Keep a copy of the images folder next to the exported Markdown.
- Drag a folder or note onto a folder to move it. Drop it on **All notes** to move it to the root. Deleting a folder promotes its child folders and notes to its parent.
- Use Ctrl/⌘+K to search, Ctrl/⌘+Alt+N to create a note, and Ctrl/⌘+Shift+F for focus mode.
- **Settings** exports and restores a ZIP with the database and images. Import replaces the current workspace after confirmation. **Clean unused images** permanently removes uploaded image files that no saved note references. Theme and expanded folders are browser preferences.

Open **Commands** in the top bar to save a named shell command or a multiline snippet. Every entry displays its command and has **Copy**, **Edit**, and **Delete** actions. Commands are stored as text and included in ZIP backups.

Open **Diary** in the top bar to write or edit one entry per date. Fill in any prompt and choose **Save entry**. **Carry forward** shows the latest earlier entry with a **Next time** action. Diary entries are included in ZIP backups.

### Daily Timers

Open **Daily Timers** in the top bar. Each day gets its own timer list. **Defaults** changes the template for future days. The history chart shows the last 7 or 30 local dates. Select a bar for that day's timers.

Daily Timers save a checkpoint every 15 seconds while a page is managing them. After a gap over two minutes on reopening, choose whether to add the gap. An open background tab keeps its clock even when its callbacks are throttled. Enable sound if the browser blocks the completion bell. Daily Timer records and defaults are included in ZIP backups.

On first startup, Margin imports an existing `data/db.json` into `data/db.sqlite3` and keeps the original JSON file. ZIP backups use the same portable JSON format as before.

## Architecture

```text
backend/
  main.py          FastAPI app and loopback request policy
  models.py        Pydantic request models
  storage.py       SQLite storage adapter for TinyDB
  library.py       Folder and note CRUD
  media.py         Image upload, serving, and cleanup
  clocks.py        Tasks, timers, and study history
  search.py        Ranked note search
  commands.py      Saved command CRUD
  backup.py        ZIP export and validation before restore
  pyproject.toml   Backend dependencies
  uv.lock          Python lockfile
frontend/
  index.html       App document
  vite.config.ts   Frontend build and local API proxy
  tsconfig.json    TypeScript options
  package.json     Frontend dependencies
  package-lock.json
  src/
    main.tsx       App shell, shortcuts, and autosave
    api.ts         Local API client and Markdown downloads
    Library.tsx    Folder tree and note list
    Commands.tsx   Saved command library
    NoteBody.tsx   TipTap editor and image insertion
    Tools.tsx      Tasks, timers, and daily total
    SearchDialog.tsx
    Preferences.tsx
    ui/button.tsx  Local button primitive
    style.css      Tailwind and workspace styles
data/              Created on launch
  db.sqlite3       Local SQLite database
  images/
dev.mjs            Both-server launcher
```

| Route | Purpose |
| --- | --- |
| GET /health | Check API readiness |
| GET, POST /folders and PUT, DELETE /folders/{id} | List, create, rename, move, and delete folders |
| GET, POST /notes and GET, PUT, DELETE /notes/{id} | List, create, read, autosave, move, and delete notes |
| POST /images and GET /images/{filename} | Upload and serve local images |
| POST /images/cleanup | Remove orphaned images |
| GET /search?q=… | Title-first ranked search and snippets |
| GET, POST /todos and PUT, DELETE /todos/{id} | Manage tasks |
| POST /todos/reorder | Store task order |
| POST /todos/{id}/clock | Start and pause task timing |
| GET, POST /timers and DELETE /timers/{id} | Manage independent clocks |
| POST /timers/{id}/clock | Start, pause, reset, and settle expired countdowns |
| GET /study?start=…&end=… | Sum study intervals in a local day |
| GET, POST /commands and PUT, DELETE /commands/{id} | Manage saved commands |
| GET, POST /backup | Export or restore a ZIP |

## Direct dependencies

| Dependency | Reason |
| --- | --- |
| FastAPI | Typed local HTTP routes and Pydantic request validation |
| uvicorn | Run the ASGI server |
| TinyDB | Document API backed by SQLite |
| python-multipart | Parse image and ZIP uploads |
| Pillow | Validate the actual encoding of uploaded images |
| React | Manage workspace state and components |
| React DOM | Render React in the browser |
| Vite | Serve and build the frontend and proxy the local API |
| TypeScript | Type-check frontend code |
| @types/react | Type definitions for React |
| @types/react-dom | Type definitions for the DOM renderer |
| @types/node | Type definitions for Vite configuration |
| Tailwind CSS | Workspace utilities and CSS layers |
| @tailwindcss/vite | Integrate Tailwind compilation into Vite |
| class-variance-authority | Define variants for the local shadcn-style button |
| lucide-react | Workspace icons |
| @fontsource/inter | Bundle Inter for offline use |
| @tiptap/react | Integrate TipTap and its editor state with React |
| @tiptap/starter-kit | Basic rich-text blocks, marks, and editing shortcuts |
| @tiptap/extension-table | Table editing and resizing |
| @tiptap/extension-task-list | Checklist containers |
| @tiptap/extension-task-item | Editable checklist items |
| @tiptap/extension-code-block-lowlight | Highlighted, language-aware code blocks |
| lowlight | Local syntax grammars and tokenization |
| @tiptap/extension-mathematics | Inline and display math nodes |
| KaTeX | Typeset math locally |
| @tiptap/extension-image | Local image nodes and resize handles |
| @tiptap/markdown | Serialize rich notes to Markdown |


