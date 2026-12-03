import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const MINUTES = 60 * 1000
const envNumber = (name, fallback) => process.env[name] !== undefined ? Number(process.env[name]) : fallback
const positiveInt = value => {
  const num = Number(value)
  return Number.isSafeInteger(num) && num > 0 ? num : null
}

// Read active worktree helper PIDs tracked in storage metadata.
export function readActiveWorktreePids(storage) {
  if (!storage) return []
  try {
    const raw = JSON.parse(readFileSync(join(storage, 'worktree-runs.json'), 'utf8'))
    const pids = new Set()
    for (const run of Array.isArray(raw?.runs) ? raw.runs : []) {
      const pid = positiveInt(run?.helperPid)
      if (run?.status === 'active' && pid) pids.add(pid)
    }
    return [...pids]
  } catch {
    return []
  }
}

function buildProbeCommand(rootId, wtPids) {
  const roots = [rootId, ...wtPids].filter(Boolean).join(',')
  const wt = wtPids.join(',')
  const wtInit = wt ? `@(${wt})` : '@()'
  return [
    "$ErrorActionPreference='SilentlyContinue'",
    `$rootId=${rootId || 0}`,
    `$seeds=@(${roots})`,
    `$wt=${wtInit}`,
    '$all=Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,KernelModeTime,UserModeTime,ReadTransferCount,WriteTransferCount,OtherTransferCount',
    'if(-not $all){@{available=$false}|ConvertTo-Json -Compress;exit 0}',
    '$byId=@{};$children=@{}',
    'foreach($p in $all){$id=[int]$p.ProcessId;if($id -le 4){continue};$byId[$id]=$p;$pp=[int]$p.ParentProcessId;if(-not $children.ContainsKey($pp)){$children[$pp]=New-Object System.Collections.Generic.List[int]};[void]$children[$pp].Add($id)}',
    '$rootAlive=($rootId -gt 0) -and $byId.ContainsKey($rootId)',
    '$seen=New-Object System.Collections.Generic.HashSet[int]',
    '$queue=New-Object System.Collections.Generic.Queue[int]',
    'foreach($s in $seeds){if($byId.ContainsKey($s) -and $seen.Add($s)){$queue.Enqueue($s)}}',
    'while($queue.Count -gt 0){$cur=$queue.Dequeue();if($children.ContainsKey($cur)){foreach($ch in $children[$cur]){if($seen.Add($ch)){$queue.Enqueue($ch)}}}}',
    '$cpu=0.0;$io=0.0;$names=New-Object System.Collections.Generic.HashSet[string];$pids=New-Object System.Collections.Generic.List[int]',
    'foreach($id in $seen){$pids.Add($id);$p=$byId[$id];$cpu+=[double]$p.KernelModeTime+[double]$p.UserModeTime;$io+=[double]$p.ReadTransferCount+[double]$p.WriteTransferCount+[double]$p.OtherTransferCount;if($id -ne $rootId -and $p.Name){[void]$names.Add(([string]$p.Name).ToLowerInvariant())}}',
    '$activeWt=0;foreach($w in $wt){if($byId.ContainsKey($w)){$activeWt++}}',
    '$tcp=0;if($seen.Count -gt 0){$conns=Get-NetTCPConnection -State Established -ErrorAction SilentlyContinue;foreach($c in $conns){if($seen.Contains([int]$c.OwningProcess)){$tcp++}}}',
    '$descCount=[Math]::Max(0,$seen.Count-($(if($rootAlive){1}else{0})))',
    '$nameList=@($names|Sort-Object|Select-Object -First 4)',
    '@{available=$true;rootAlive=$rootAlive;pids=@($pids);descendantCount=$descCount;descendantNames=$nameList;activeWorktrees=$activeWt;cpuTicks=$cpu;ioBytes=$io;establishedTcp=$tcp}|ConvertTo-Json -Compress',
  ].join(';')
}

// Inspect process tree CPU, I/O, descendants, worktree helpers and established TCP sockets.
export async function probeProcessTree({ rootPid = null, storage = null, execFileFn = execFileAsync, platform = process.platform } = {}) {
  const rootId = positiveInt(rootPid)
  const wtPids = readActiveWorktreePids(storage)
  if ((!rootId && !wtPids.length) || platform !== 'win32') return { available: false }
  try {
    const { stdout } = await execFileFn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', buildProbeCommand(rootId, wtPids)],
      { windowsHide: true, timeout: 5000, maxBuffer: 512 * 1024 })
    const parsed = JSON.parse(String(stdout || '').trim() || '{}')
    if (!parsed || parsed.available !== true) return { available: false }
    return {
      available: true,
      rootAlive: Boolean(parsed.rootAlive),
      pids: Array.isArray(parsed.pids) ? parsed.pids.map(Number).filter(Number.isFinite) : [],
      descendantCount: Math.max(0, Number(parsed.descendantCount) || 0),
      descendantNames: Array.isArray(parsed.descendantNames) ? parsed.descendantNames.map(String).slice(0, 4) : [],
      activeWorktrees: Math.max(0, Number(parsed.activeWorktrees) || 0),
      cpuTicks: Math.max(0, Number(parsed.cpuTicks) || 0),
      ioBytes: Math.max(0, Number(parsed.ioBytes) || 0),
      establishedTcp: Math.max(0, Number(parsed.establishedTcp) || 0),
    }
  } catch {
    return { available: false }
  }
}

export function createStallMonitor(options = {}) {
  const fallbackWarnMs = options.fallbackWarnMs ?? envNumber('DZHINNI_STALL_WARN_MS', 5 * MINUTES)
  const fallbackKillMs = options.fallbackKillMs ?? envNumber('DZHINNI_STALL_KILL_MS', 15 * MINUTES)
  const probeStartMs = options.probeStartMs ?? envNumber('DZHINNI_STALL_PROBE_START_MS', Math.min(60000, Math.floor((fallbackWarnMs || 300000) / 2)))
  const flatWarnMs = options.flatWarnMs ?? envNumber('DZHINNI_STALL_WARN_MS', 3 * MINUTES)
  const flatKillMs = options.flatKillMs ?? envNumber('DZHINNI_STALL_KILL_MS', 10 * MINUTES)
  const networkWarnMs = options.networkWarnMs ?? envNumber('DZHINNI_STALL_NET_WARN_MS', 8 * MINUTES)
  const networkKillMs = options.networkKillMs ?? envNumber('DZHINNI_STALL_NET_KILL_MS', 20 * MINUTES)
  const quotaWarnMs = options.quotaWarnMs ?? envNumber('DZHINNI_QUOTA_STALL_WARN_MS', 90 * 1000)
  const quotaKillMs = options.quotaKillMs ?? envNumber('DZHINNI_QUOTA_STALL_KILL_MS', 3 * MINUTES)
  const minCpuDeltaTicks = options.minCpuDeltaTicks ?? 500000
  const minIoDeltaBytes = options.minIoDeltaBytes ?? 1024
  const probeFn = options.probeFn || probeProcessTree

  let lastEventAt = options.startedAt ?? Date.now()
  let prevSnapshot = null
  let flatSince = null
  let flatProbes = 0
  let netFlatSince = null
  let warned = false
  let quotaExhaustedSince = null, quotaExhaustedProbes = 0, quotaWarned = false

  const minsOf = ms => Math.max(1, Math.round(ms / MINUTES))
  const resetQuota = () => { quotaExhaustedSince = null; quotaExhaustedProbes = 0; quotaWarned = false }
  const resetSamples = () => { prevSnapshot = null; flatSince = null; flatProbes = 0; netFlatSince = null; warned = false; resetQuota() }

  function touch(now = Date.now()) {
    lastEventAt = now
    resetSamples()
  }

  function timerFallback(now, stepText) {
    const silentMs = Math.max(0, now - lastEventAt)
    if (fallbackKillMs > 0 && silentMs >= fallbackKillMs) {
      return { state: 'kill', reason: 'no_events', seconds: Math.round(silentMs / 1000),
        summary: `Исполнитель завис: нет новых событий ${minsOf(silentMs)} мин (${stepText}); процесс остановлен, исход требует сверки` }
    }
    if (fallbackWarnMs > 0 && !warned && silentMs >= fallbackWarnMs) {
      warned = true
      return { state: 'warn', reason: 'no_events', since: lastEventAt, seconds: Math.round(silentMs / 1000),
        summary: `Нет новых событий уже ${minsOf(silentMs)} мин (${stepText})` }
    }
    return { state: 'ok' }
  }

  async function evaluate({ now = Date.now(), rootPid = null, storage = null, stepText = 'выполнение шага', quotaExhausted = false, quotaResetAt = null } = {}) {
    let probe
    if (!quotaExhausted) resetQuota()
    else {
      const effectiveProbeStartMs = quotaWarnMs > 0 ? Math.min(probeStartMs, Math.floor(quotaWarnMs / 2)) : probeStartMs
      if (now - lastEventAt < effectiveProbeStartMs) return { state: 'ok' }
      if (positiveInt(rootPid)) probe = await probeFn({ rootPid, storage })
      if (probe?.available === true && !probe.rootAlive) {
        return { state: 'kill', reason: 'process_missing', seconds: Math.max(1, Math.round((now - lastEventAt) / 1000)),
          summary: `Исполнитель завис: процесс завершился или исчез без ответа (${stepText}); исход требует сверки` }
      }
      if (probe?.available === true && (probe.activeWorktrees || 0) > 0) {
        resetQuota()
        // A helper owns real work even if the executor's counters are flat.
        prevSnapshot = { pidsSig: (probe.pids || []).slice().sort((a, b) => a - b).join(','), cpuTicks: probe.cpuTicks || 0, ioBytes: probe.ioBytes || 0, at: now }
        return { state: 'background', activity: { kind: 'background', descendants: probe.descendantCount || 0,
          names: (probe.descendantNames || []).slice(0, 4), activeWorktrees: probe.activeWorktrees, at: now } }
      }
      if (probe?.available === true) prevSnapshot = { pidsSig: (probe.pids || []).slice().sort((a, b) => a - b).join(','), cpuTicks: probe.cpuTicks || 0, ioBytes: probe.ioBytes || 0, at: now }
      if (quotaExhaustedSince === null) quotaExhaustedSince = now
      quotaExhaustedProbes++
      const quotaMs = Math.max(0, now - quotaExhaustedSince)
      const detail = { reason: 'quota_exhausted', since: quotaExhaustedSince, seconds: Math.round(quotaMs / 1000),
        resetAt: Number.isFinite(quotaResetAt) ? quotaResetAt : null }
      if (quotaKillMs > 0 && quotaExhaustedProbes >= 2 && quotaMs >= quotaKillMs) {
        return { state: 'kill', ...detail,
          summary: `Лимит исполнителя исчерпан во время хода: нет новых событий ${minsOf(quotaMs)} мин (${stepText}); зависший процесс остановлен, сессия сохранена` }
      }
      if (quotaWarnMs > 0 && quotaExhaustedProbes >= 2 && !quotaWarned && quotaMs >= quotaWarnMs) {
        quotaWarned = true
        return { state: 'warn', ...detail,
          summary: `Лимит исполнителя исчерпан во время хода (${stepText}): если ответ не пойдёт, ход остановится автоматически` }
      }
      // Keep the warning banner until an actual CLI event or recovery.
      return { state: 'ok' }
    }
    if (!positiveInt(rootPid)) return timerFallback(now, stepText)
    if (now - lastEventAt < probeStartMs) return { state: 'ok' }

    probe = await probeFn({ rootPid, storage })
    if (!probe || probe.available !== true) return timerFallback(now, stepText)
    if (!probe.rootAlive) {
      return { state: 'kill', reason: 'process_missing', seconds: Math.max(1, Math.round((now - lastEventAt) / 1000)),
        summary: `Исполнитель завис: процесс завершился или исчез без ответа (${stepText}); исход требует сверки` }
    }

    const pidsSig = (probe.pids || []).slice().sort((a, b) => a - b).join(',')
    const bgActivity = {
      kind: 'background',
      descendants: probe.descendantCount || 0,
      names: (probe.descendantNames || []).slice(0, 4),
      activeWorktrees: probe.activeWorktrees || 0,
      at: now,
    }
    const netActivity = { kind: 'network', connections: probe.establishedTcp || 0, at: now }

    if (!prevSnapshot) {
      prevSnapshot = { pidsSig, cpuTicks: probe.cpuTicks || 0, ioBytes: probe.ioBytes || 0, at: now }
      if (bgActivity.descendants > 0 || bgActivity.activeWorktrees > 0) return { state: 'background', activity: bgActivity }
      if (netActivity.connections > 0) { netFlatSince = now; return { state: 'network', activity: netActivity } }
      flatSince = now
      flatProbes = 1
      return { state: 'ok' }
    }

    const deltaCpu = Math.max(0, (probe.cpuTicks || 0) - prevSnapshot.cpuTicks)
    const deltaIo = Math.max(0, (probe.ioBytes || 0) - prevSnapshot.ioBytes)
    const treeChanged = pidsSig !== prevSnapshot.pidsSig
    prevSnapshot = { pidsSig, cpuTicks: probe.cpuTicks || 0, ioBytes: probe.ioBytes || 0, at: now }

    if (deltaCpu >= minCpuDeltaTicks || deltaIo >= minIoDeltaBytes || treeChanged) {
      flatSince = null; flatProbes = 0; netFlatSince = null; warned = false
      return { state: 'background', activity: bgActivity }
    }

    if (netActivity.connections > 0) {
      flatSince = null; flatProbes = 0
      if (!netFlatSince) netFlatSince = now
      const netMs = Math.max(0, now - netFlatSince)
      if (networkKillMs > 0 && netMs >= networkKillMs) {
        return { state: 'kill', reason: 'network_timeout', seconds: Math.round(netMs / 1000),
          summary: `Исполнитель завис: нет новых событий ${minsOf(netMs)} мин и нет ответа по сети (${stepText}); процесс остановлен, исход требует сверки` }
      }
      if (networkWarnMs > 0 && !warned && netMs >= networkWarnMs) {
        warned = true
        return { state: 'warn', reason: 'network_timeout', since: netFlatSince, seconds: Math.round(netMs / 1000),
          summary: `Нет новых событий ${minsOf(netMs)} мин и нет ответа по сети — возможно, оборвалось соединение` }
      }
      return { state: 'network', activity: netActivity }
    }

    netFlatSince = null
    if (!flatSince) flatSince = now
    flatProbes++
    const flatMs = Math.max(0, now - flatSince)
    if (flatProbes >= 2 && flatKillMs > 0 && flatMs >= flatKillMs) {
      return { state: 'kill', reason: 'frozen_no_io', seconds: Math.round(flatMs / 1000),
        summary: `Исполнитель завис: нет новых событий ${minsOf(flatMs)} мин, процесс не использует CPU, диск и сеть (${stepText}); остановлен, исход требует сверки` }
    }
    if (flatProbes >= 2 && flatWarnMs > 0 && !warned && flatMs >= flatWarnMs) {
      warned = true
      return { state: 'warn', reason: 'frozen_no_io', since: flatSince, seconds: Math.round(flatMs / 1000),
        summary: `Нет новых событий ${minsOf(flatMs)} мин: процесс не использует CPU, диск и сеть — возможно, ждёт ввода или завис` }
    }
    return { state: 'ok' }
  }

  return { touch, evaluate }
}
