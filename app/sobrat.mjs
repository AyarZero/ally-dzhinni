// Собирает программу «AllY» (Джинни — помощница внутри; имя exe и папки прежние): Electron из node_modules → %LOCALAPPDATA%\Dzhinni\programma,
// electron.exe → Dzhinni.exe со своим значком и именем (его видят Касперский и диспетчер задач),
// наш код — в resources\app. Запуск: node sobrat.mjs (после npm install).
import { cp, mkdir, rename, rm, copyFile, access, readFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import rceditMod from 'rcedit'

const rcedit = rceditMod.rcedit || rceditMod

const HERE = dirname(fileURLToPath(import.meta.url))
// Recent Electron packages fetch the binary when the package entry point is used.
const DIST = dirname((await import('electron')).default)
const VYHOD = process.env.DZHINNI_PROGRAMMA || join(process.env.LOCALAPPDATA, 'Dzhinni', 'programma')
const EXE = join(VYHOD, 'Dzhinni.exe')
const KOD = ['client-runtime.cjs', 'main.js', 'startup.js', 'startup.html', 'startup-still.webp', 'ally-intro-flow-enhanced-full.webm', 'package.json', 'dzhinni.ico', 'client-update.cjs', 'update-preload.cjs']

await access(join(DIST, 'electron.exe'))
await rm(VYHOD, { recursive: true, force: true })
await mkdir(dirname(VYHOD), { recursive: true })
await cp(DIST, VYHOD, { recursive: true })
await rm(join(VYHOD, 'resources', 'default_app.asar'), { force: true })
await rename(join(VYHOD, 'electron.exe'), EXE)
const APP = join(VYHOD, 'resources', 'app')
await mkdir(APP, { recursive: true })
for (const f of KOD) await copyFile(join(HERE, f), join(APP, f))
const pkg = JSON.parse(await readFile(join(HERE, 'package.json'), 'utf8'))
const appVersion = String(pkg.version || '0.1.0').trim()
await rcedit(EXE, {
  icon: join(HERE, 'dzhinni.ico'),
  'version-string': {
    FileDescription: 'AllY',
    ProductName: 'AllY',
    InternalName: 'Dzhinni',
    OriginalFilename: 'Dzhinni.exe',
    CompanyName: 'AllY',
  },
  'file-version': appVersion,
  'product-version': appVersion,
})
console.log('собрано:', EXE)
