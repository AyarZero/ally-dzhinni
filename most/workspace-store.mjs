// Persists the active project workspace separately from AllY's home repository.
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, realpath, rename, stat, writeFile } from 'node:fs/promises'
import { basename, isAbsolute, join, resolve } from 'node:path'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const bad = (message, status = 400) => Object.assign(new Error(message), { status })

export function normalizeWorkspaceKey(path) {
  const resolved = resolve(String(path || ''))
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export async function validateWorkspacePath(input) {
  let path = String(input || '').trim().replace(/^"(.*)"$/s, '$1')
  if (/^file:/i.test(path)) {
    try { path = fileURLToPath(path) } catch { throw bad('Некорректная ссылка на папку') }
  }
  if (!path || !isAbsolute(path) || /[\r\n\x00]/.test(path) || /^[/\\]{2}[?.]/.test(path)) {
    throw bad('Укажи полный путь к папке на этом компьютере, например D:\\Projects\\my-app')
  }
  let real, info
  try {
    real = await realpath(path)
    info = await stat(real)
  } catch {
    throw bad('Папка не найдена или недоступна на компьютере')
  }
  if (!info.isDirectory()) throw bad('Выбери папку, а не файл')
  return { path: real, name: basename(real) || real, hasGit: existsSync(join(real, '.git')) }
}

let choosing = false
export async function pickLocalFolder({ initialDir = '', signal } = {}) {
  if (process.platform !== 'win32') throw bad('Вставь полный путь к папке: системный выбор доступен в Windows')
  if (choosing) throw bad('Окно выбора папки уже открыто')
  choosing = true
  const script = `[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false)
$initial = $env:ALLY_PICK_DIR
$chosen = ''
try {
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
namespace AllyPick {
  [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")]
  class FileOpenDialogRCW {}
  [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileOpenDialog {
    [PreserveSig] int Show(IntPtr hwndOwner);
    void SetFileTypes(uint cFileTypes, IntPtr rgFilterSpec);
    void SetFileTypeIndex(uint iFileType);
    void GetFileTypeIndex(out uint piFileType);
    void Advise(IntPtr pfde, out uint pdwCookie);
    void Unadvise(uint dwCookie);
    void SetOptions(uint fos);
    void GetOptions(out uint pfos);
    void SetDefaultFolder(IShellItem psi);
    void SetFolder(IShellItem psi);
    void GetFolder(out IShellItem ppsi);
    void GetCurrentSelection(out IShellItem ppsi);
    void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
    void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
    void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
    void GetResult(out IShellItem ppsi);
    void AddPlace(IShellItem psi, int fdap);
    void SetDefaultExtension([MarshalAs(UnmanagedType.LPWStr)] string pszDefaultExtension);
    void Close(int hr);
    void SetClientGuid(ref Guid guid);
    void ClearClientData();
    void SetFilter(IntPtr pFilter);
    void GetResults(out IntPtr ppenum);
    void GetSelectedItems(out IntPtr ppsai);
  }
  [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItem {
    void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
    void GetParent(out IShellItem ppsi);
    void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
    void GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
    void Compare(IShellItem psi, uint hint, out int piOrder);
  }
  public static class FolderPicker {
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = true)]
    static extern int SHCreateItemFromParsingName(string pszPath, IntPtr pbc, ref Guid riid, out IShellItem ppv);
    public static string Pick(string title, string initialDir) {
      var dlg = (IFileOpenDialog)new FileOpenDialogRCW();
      uint opts;
      dlg.GetOptions(out opts);
      dlg.SetOptions(opts | 0x20u | 0x40u | 0x800u);
      dlg.SetTitle(title);
      if (!string.IsNullOrEmpty(initialDir) && System.IO.Directory.Exists(initialDir)) {
        Guid iid = new Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE");
        IShellItem folder;
        if (SHCreateItemFromParsingName(initialDir, IntPtr.Zero, ref iid, out folder) == 0 && folder != null) {
          dlg.SetFolder(folder);
        }
      }
      if (dlg.Show(IntPtr.Zero) == 0) {
        IShellItem item;
        dlg.GetResult(out item);
        if (item != null) {
          string path;
          item.GetDisplayName(0x80058000u, out path);
          return path ?? "";
        }
      }
      return "";
    }
  }
}
"@ -Language CSharp
  $chosen = [AllyPick.FolderPicker]::Pick('AllY — выбери рабочую папку проекта', $initial)
} catch {
  Add-Type -AssemblyName System.Windows.Forms
  $picker = New-Object System.Windows.Forms.FolderBrowserDialog
  $picker.Description = 'AllY — выбери рабочую папку проекта'
  if ($initial -and (Test-Path -LiteralPath $initial -PathType Container)) { $picker.SelectedPath = $initial }
  $owner = New-Object System.Windows.Forms.Form
  $owner.TopMost = $true
  try {
    if ($picker.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { $chosen = $picker.SelectedPath }
  } finally {
    $picker.Dispose(); $owner.Dispose()
  }
}
if ($chosen) { [Console]::Write($chosen) }`
  try {
    return await new Promise((res, rej) => execFile(
      'powershell.exe',
      ['-NoProfile', '-STA', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { windowsHide: true, encoding: 'utf8', timeout: 300000, maxBuffer: 32768, signal, env: { ...process.env, ALLY_PICK_DIR: String(initialDir || '') } },
      (error, stdout) => error ? rej(bad('Не удалось открыть выбор папки. Вставь полный путь вручную')) : res(stdout.trim())
    ))
  } finally { choosing = false }
}

function dedupeRecent(home, list, maxRecent) {
  const homeKey = normalizeWorkspaceKey(home)
  const seen = new Set()
  const out = []
  for (const raw of list) {
    if (typeof raw !== 'string' || !raw.trim()) continue
    const abs = resolve(raw)
    const key = normalizeWorkspaceKey(abs)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(abs)
  }
  if (!seen.has(homeKey)) out.push(home)
  if (out.length <= maxRecent) return out
  const trimmed = out.slice(0, maxRecent)
  if (!trimmed.some(p => normalizeWorkspaceKey(p) === homeKey)) {
    trimmed[trimmed.length - 1] = home
  }
  return trimmed
}

function dirExists(path) {
  try { return existsSync(path) } catch { return false }
}

export function createWorkspaceStore({ home, storage, pick = pickLocalFolder, maxRecent = 8 }) {
  const resolvedHome = resolve(home)
  const homeKey = normalizeWorkspaceKey(resolvedHome)
  const file = join(storage, 'workspace.json')

  let currentPath = resolvedHome
  let recentPaths = [resolvedHome]
  let fallbackFrom = null
  let writes = Promise.resolve()

  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'))
    const savedRecent = Array.isArray(raw?.recent) ? raw.recent : []
    recentPaths = dedupeRecent(resolvedHome, savedRecent, maxRecent)
    if (typeof raw?.current === 'string' && raw.current.trim()) {
      const candidate = resolve(raw.current)
      if (dirExists(candidate)) {
        currentPath = candidate
        recentPaths = dedupeRecent(resolvedHome, [candidate, ...recentPaths], maxRecent)
      } else {
        currentPath = resolvedHome
        fallbackFrom = raw.current
      }
    }
  } catch {}

  const persist = () => {
    const payload = JSON.stringify({ current: currentPath, recent: recentPaths }, null, 2)
    writes = writes.catch(() => {}).then(async () => {
      await mkdir(storage, { recursive: true })
      const tmp = file + '.tmp'
      await writeFile(tmp, payload, 'utf8')
      await rename(tmp, file)
    })
    return writes
  }

  const current = () => {
    if (normalizeWorkspaceKey(currentPath) !== homeKey && !dirExists(currentPath)) {
      fallbackFrom = currentPath
      currentPath = resolvedHome
      void persist().catch(() => {})
    }
    return currentPath
  }

  const isHome = () => normalizeWorkspaceKey(current()) === homeKey

  const snapshot = () => {
    const active = current()
    const activeKey = normalizeWorkspaceKey(active)
    return {
      home: resolvedHome,
      homeName: basename(resolvedHome) || resolvedHome,
      current: active,
      name: basename(active) || active,
      isHome: activeKey === homeKey,
      hasGit: existsSync(join(active, '.git')),
      fallbackFrom: fallbackFrom || null,
      recent: recentPaths.map(p => {
        const key = normalizeWorkspaceKey(p)
        return {
          path: p,
          name: basename(p) || p,
          isHome: key === homeKey,
          active: key === activeKey,
          exists: dirExists(p),
        }
      }),
    }
  }

  async function set(inputPath) {
    const previous = current()
    const valid = await validateWorkspacePath(inputPath)
    const changed = normalizeWorkspaceKey(previous) !== normalizeWorkspaceKey(valid.path)
    currentPath = valid.path
    fallbackFrom = null
    recentPaths = dedupeRecent(resolvedHome, [valid.path, ...recentPaths], maxRecent)
    await persist()
    return { changed, previous, workspace: snapshot() }
  }

  async function resetHome() {
    return set(resolvedHome)
  }

  async function pickFolder({ signal } = {}) {
    const chosen = await pick({ initialDir: current(), signal })
    if (!chosen) return { cancelled: true, changed: false, workspace: snapshot() }
    return { cancelled: false, ...(await set(chosen)) }
  }

  async function removeRecent(targetPath) {
    const key = normalizeWorkspaceKey(targetPath)
    if (!targetPath || !key) throw bad('Укажи путь к папке')
    if (key === homeKey) throw bad('Нельзя удалить дом AllY из списка')
    if (key === normalizeWorkspaceKey(current())) throw bad('Нельзя удалить активную рабочую папку')
    recentPaths = dedupeRecent(resolvedHome, recentPaths.filter(p => normalizeWorkspaceKey(p) !== key), maxRecent)
    await persist()
    return { workspace: snapshot() }
  }

  return {
    home: () => resolvedHome,
    current,
    isHome,
    snapshot,
    set,
    resetHome,
    pick: pickFolder,
    removeRecent,
    flush: () => writes,
  }
}

// Keep separate session caches per workspace while preserving Jinny's own conversation journal.
export function switchWorkspaceSessions(saved, prevPath, nextPath) {
  if (!saved || typeof saved !== 'object') return
  const prevKey = normalizeWorkspaceKey(prevPath)
  const nextKey = normalizeWorkspaceKey(nextPath)
  if (prevKey === nextKey) return
  saved.workspaceSessions ||= {}
  saved.workspaceSessions[prevKey] = {
    sessions: saved.conversation?.sessions ? { ...saved.conversation.sessions } : {},
    lastExecutor: saved.conversation?.lastExecutor ?? null,
    lastAt: saved.conversation?.lastAt ?? null,
    antigravityContext: saved.antigravityContext ?? null,
    claudeContext: saved.claudeContext ?? null,
    deepseekUsage: saved.deepseekUsage ?? null,
  }
  const restored = saved.workspaceSessions[nextKey]
  saved.conversation ||= { sessions: {} }
  if (restored) {
    saved.conversation.sessions = restored.sessions ? { ...restored.sessions } : {}
    saved.conversation.lastExecutor = restored.lastExecutor ?? null
    saved.conversation.lastAt = restored.lastAt ?? saved.conversation.lastAt ?? Date.now()
    delete saved.conversation.workspaceSwitchedFrom
    saved.antigravityContext = restored.antigravityContext ?? null
    saved.claudeContext = restored.claudeContext ?? null
    saved.deepseekUsage = restored.deepseekUsage ?? null
  } else {
    saved.conversation.sessions = {}
    saved.conversation.lastExecutor = null
    saved.conversation.lastAt = Date.now()
    saved.conversation.workspaceSwitchedFrom = prevPath
    saved.antigravityContext = null
    saved.claudeContext = null
    saved.deepseekUsage = null
  }
  saved.localSessions = {}
}
