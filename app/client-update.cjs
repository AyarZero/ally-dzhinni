const { spawn, execFile } = require('node:child_process')
const { createHash } = require('node:crypto')
const { createWriteStream, closeSync, openSync, mkdirSync } = require('node:fs')
const { access, mkdtemp, readFile, rm, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { Transform } = require('node:stream')
const { pipeline } = require('node:stream/promises')
const { promisify } = require('node:util')

const repository = new URL('https://github.com/AyarZero/ally-dzhinni').pathname.slice(1)
const releases = `https://api.github.com/repos/${repository}/releases/latest`
const versionPattern = /^(?:0|[1-9]\d{0,7})\.(?:0|[1-9]\d{0,7})\.(?:0|[1-9]\d{0,7})$/
const maximumSize = 512 * 1024 * 1024
const powershell = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const execute = promisify(execFile)
const psQuote = value => "'" + String(value).replaceAll("'", "''") + "'"
const psArgs = source => ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(source, 'utf16le').toString('base64')]

function releasePackage(current, release) {
  const version = String(release?.tag_name || '').replace(/^v/, '')
  if (!versionPattern.test(current) || !versionPattern.test(version) || release.draft !== false || release.prerelease !== false) {
    throw Error('GitHub не вернул подходящий стабильный выпуск AllY.')
  }
  const installed = current.split('.').map(Number)
  const difference = version.split('.').map((part, index) => Number(part) - installed[index]).find(Boolean)
  if (!(difference > 0)) return null
  const name = `AllY-${version}.zip`
  const url = `https://github.com/${repository}/releases/download/${release.tag_name}/${name}`
  const asset = release.assets?.find(item => item.name === name)
  if (!asset || asset.state !== 'uploaded' || asset.browser_download_url !== url || !/^sha256:[0-9a-f]{64}$/i.test(asset.digest || '') ||
      !Number.isSafeInteger(asset.size) || asset.size < 1 || asset.size > maximumSize) {
    throw Error(`Для версии ${version} ещё нет проверяемого установочного пакета Windows.`)
  }
  return { version, name, url, size: asset.size, sha256: asset.digest.slice(7).toLowerCase() }
}

// Тихая проверка без загрузки: значок в углу окна появляется только тогда,
// когда на GitHub есть новый стабильный выпуск с проверяемым пакетом.
async function checkUpdate(current, { request = fetch } = {}) {
  try {
    const response = await request(releases, { redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { accept: 'application/vnd.github+json' } })
    if (!response.ok) return null
    return releasePackage(current, await response.json())
  } catch { return null }
}

async function downloadPackage(asset, destination, request = fetch) {
  let url = new URL(asset.url)
  const signal = AbortSignal.timeout(300000)
  for (let redirects = 0; redirects < 5; redirects++) {
    if (url.protocol !== 'https:' || url.port || url.username || url.password ||
        !['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(url.hostname)) {
      throw Error('GitHub перенаправил загрузку на неподдерживаемый адрес.')
    }
    const response = await request(url, { redirect: 'manual', signal })
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const target = response.headers.get('location')
      await response.body?.cancel()
      if (!target) throw Error('GitHub не указал адрес загрузки.')
      url = new URL(target, url)
      continue
    }
    if (!response.ok || !response.body) throw Error('Не удалось скачать пакет обновления с GitHub.')
    const hash = createHash('sha256')
    let received = 0
    const checksum = new Transform({ transform(chunk, _encoding, done) {
      received += chunk.length
      if (received > asset.size) return done(Error('Размер загруженного пакета не совпадает с данными GitHub.'))
      hash.update(chunk)
      done(null, chunk)
    } })
    await pipeline(response.body, checksum, createWriteStream(destination, { flags: 'wx' }), { signal })
    if (received !== asset.size || hash.digest('hex') !== asset.sha256) throw Error('Проверка целостности обновления не прошла.')
    return
  }
  throw Error('GitHub вернул слишком много перенаправлений.')
}

async function unpackUpdate(archive, folder) {
  const script = `$ErrorActionPreference='Stop';
    Add-Type -AssemblyName System.IO.Compression.FileSystem;
    $prefix = [IO.Path]::GetFullPath(${psQuote(folder)}).TrimEnd('\') + '\';
    $zip = [IO.Compression.ZipFile]::OpenRead(${psQuote(archive)});
    try {
      $size = 0L;
      foreach ($entry in $zip.Entries) {
        $size += $entry.Length;
        $destination = [IO.Path]::GetFullPath([IO.Path]::Combine($prefix, $entry.FullName));
        if (!$destination.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) -or
            $entry.FullName -match '[:*?"<>|]' -or ($entry.ExternalAttributes -band 0xF0000000) -eq 0xA0000000 -or
            $size -gt 2GB -or $zip.Entries.Count -gt 120000) { throw 'Unsafe update archive entry' }
      }
    } finally { $zip.Dispose() };
    Expand-Archive -LiteralPath ${psQuote(archive)} -DestinationPath ${psQuote(folder)}`
  await execute(powershell, psArgs(script), { windowsHide: true, timeout: 90000 })
}

function launcherScript({ folder, root, stage, pid }) {
  const target = ['--target', `"${root}"`, '--auto', '--no-shortcut'].map(psQuote).join(',')
  return `$ErrorActionPreference='Stop';
    if (Get-Process -Id ${Number(pid)} -ErrorAction SilentlyContinue) { Wait-Process -Id ${Number(pid)} -Timeout 35 };
    $root = ${psQuote(root)};
    $backup = Join-Path $root ('.ally-update-backup-' + [Guid]::NewGuid().ToString('N'));
    $null = New-Item -Path $backup -ItemType Directory;
    $moved = @(); $copied = @(); $started = $false; $installed = $false;
    try {
      foreach ($name in @('app', 'most', 'core', 'programma')) {
        $live = Join-Path $root $name;
        if (!(Test-Path -LiteralPath $live)) { continue };
        $item = Get-Item -LiteralPath $live -Force;
        if (!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Invalid AllY installation folder' }
        Move-Item -LiteralPath $live -Destination (Join-Path $backup $name);
        $moved += $name;
      }
      foreach ($name in @('.ally-client.json', 'AllY.exe', 'ustanovka.ps1', 'electron-download-progress.cjs')) {
        $live = Join-Path $root $name;
        if (Test-Path -LiteralPath $live) { Copy-Item -LiteralPath $live -Destination (Join-Path $backup $name); $copied += $name }
      }
      $installer = Start-Process -FilePath ${psQuote(join(folder, 'AllY.exe'))} -WorkingDirectory ${psQuote(folder)} -ArgumentList @(${target}) -PassThru;
      $started = $true;
      if (!$installer.WaitForExit(900000)) { Stop-Process -Id $installer.Id -Force -ErrorAction SilentlyContinue; throw 'AllY installer did not finish in 15 minutes' }
      $installed = $installer.ExitCode -eq 0;
    } finally {
      if (!$installed) {
        foreach ($name in $moved) {
          $live = Join-Path $root $name;
          if (Test-Path -LiteralPath $live) { Move-Item -LiteralPath $live -Destination (Join-Path $backup ('failed-' + $name)) }
          Move-Item -LiteralPath (Join-Path $backup $name) -Destination $live;
        }
        if ($started) {
          foreach ($name in $copied) { Copy-Item -LiteralPath (Join-Path $backup $name) -Destination (Join-Path $root $name) -Force }
        }
        Start-Process -FilePath (Join-Path $root 'programma\\Dzhinni.exe') -WorkingDirectory $root;
      }
      Remove-Item -LiteralPath $backup -Recurse -Force;
      Remove-Item -LiteralPath ${psQuote(stage)} -Recurse -Force;
    }`
}

async function startLauncher(options) {
  const { root } = options
  const script = launcherScript(options)
  mkdirSync(join(root, '.ally-data'), { recursive: true })
  const log = openSync(join(root, '.ally-data', 'update.log'), 'a')
  try {
    const child = spawn(powershell, psArgs(script), { cwd: root, windowsHide: true, stdio: ['ignore', log, log] })
    await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject) })
    child.unref()
  } finally { closeSync(log) }
}

function createClientUpdater({ root, port, current, app, getWindow, request = fetch, unpack = unpackUpdate, launch = startLauncher }) {
  let running = false
  const drain = async cancel => {
    const response = await request(`http://127.0.0.1:${port}/engine/drain`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-dzhinni': '1' },
      body: JSON.stringify({ cancel, ttlMs: 30000 }), signal: AbortSignal.timeout(5000), redirect: 'error',
    })
    if (!response.ok) throw Error('Не удалось подготовить AllY к перезапуску.')
    return response.json()
  }
  return async event => {
    const contents = getWindow()?.webContents
    if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame ||
        new URL(event.senderFrame.url).origin !== `http://127.0.0.1:${port}` || new URL(event.senderFrame.url).pathname !== '/') {
      throw Error('Установка обновления доступна только из основного окна AllY.')
    }
    if (running) return { message: 'Обновление уже проверяется.' }
    running = true
    const status = message => { if (!contents.isDestroyed()) contents.send('ally-update:status', message) }
    let stage, drained = false
    try {
      status('Проверяю выпуск на GitHub…')
      const response = await request(releases, { redirect: 'error', signal: AbortSignal.timeout(15000), headers: { 'accept': 'application/vnd.github+json' } })
      if (!response.ok) throw Error('Не удалось проверить выпуски GitHub. Повтори попытку позже.')
      const asset = releasePackage(current, await response.json())
      if (!asset) return { message: 'У тебя последняя версия AllY.' }
      stage = await mkdtemp(join(tmpdir(), 'ally-update-'))
      const archive = join(stage, asset.name)
      const extracted = join(stage, 'package')
      status(`Скачиваю AllY ${asset.version}…`)
      await downloadPackage(asset, archive, request)
      status('Проверяю и готовлю установку…')
      await unpack(archive, extracted)
      const folder = await access(join(extracted, 'AllY', '.ally-client.json')).then(() => join(extracted, 'AllY'), () => extracted)
      const manifest = join(folder, '.ally-client.json')
      const config = JSON.parse(await readFile(manifest, 'utf8'))
      if (config.version !== asset.version || config.schema !== 1 || config.approved !== true) throw Error('Версия внутри пакета не совпадает с выпуском GitHub.')
      await access(join(folder, 'AllY.exe'))
      await access(join(folder, 'ustanovka.ps1'))
      config.port = port
      await writeFile(manifest, JSON.stringify(config), 'utf8')
      status('Жду завершения текущего ответа…')
      drained = true
      for (;;) {
        if (contents.isDestroyed()) throw Error('Окно AllY закрыто до начала установки.')
        const result = await drain(false)
        if (result.ok && result.draining && result.safeToRestart) break
        if (!result.ok || !result.draining) throw Error('Не удалось остановить очередь перед обновлением.')
        await new Promise(resolve => setTimeout(resolve, 1200))
      }
      await launch({ folder, root, stage, pid: process.pid })
      stage = null
      drained = false
      app.quit()
      return { message: 'Устанавливаю обновление…' }
    } catch (error) {
      return { message: error.message || 'Не удалось обновить AllY. Повтори попытку.', error: true }
    } finally {
      if (drained) await drain(true).catch(() => {})
      if (stage) await rm(stage, { recursive: true, force: true }).catch(() => {})
      running = false
    }
  }
}

module.exports = { createClientUpdater, checkUpdate, releasePackage, downloadPackage, unpackUpdate, startLauncher, launcherScript }
