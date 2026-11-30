# Установка AllY · Джинни на Windows.
param(
    [switch]$Proverka,
    [string]$TargetDir = '',
    [switch]$NoShortcut
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
$clientRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$architecture = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString().ToLowerInvariant()
$directPackages = @{
    Git = @{
        Folder = 'git-2.56.1'
        Rootless = $true
        Base = 'https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.1'
        x64 = @('MinGit-2.56.1-64-bit.zip', '4a92850b6e917da4fd010669b614b55dccf5b0ec333a534cc4be4700dfefdafd')
        arm64 = @('MinGit-2.56.1-arm64.zip', '96571e442e90523a90e5fd8661b4c4e43bc192910f3c6db938816e6955b4cc8c')
    }
    Python = @{
        Base = 'https://www.python.org/ftp/python/3.13.16'
        x64 = @('python-3.13.16-amd64.exe', 'fb4f9f5d438b2396da0086dc70b935c530cb578e37adc6d354f7ad2037fee83b')
        arm64 = @('python-3.13.16-arm64.exe', '696e2226062c6ec3622c13f143d28336a856968518e49cb4f4c62513215a4f5d')
    }
    Node = @{
        Folder = "node-v24.22.3-win-$architecture"
        Base = 'https://nodejs.org/dist/v24.22.3'
        x64 = @('node-v24.22.3-win-x64.zip', 'e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f')
        arm64 = @('node-v24.22.3-win-arm64.zip', 'b3cc74a295b39d4f273271e96f58c06dd2b35757ca12abec64c7d0598b434f14')
    }
}

function Write-Step($num, $total, $title, $detail, $pct) {
    Write-Output ("@@STEP {0}/{1}|{2}|{3}|{4}" -f $num, $total, $title, $detail, $pct)
    Write-Output ("[{0}/{1}] {2} — {3}" -f $num, $total, $title, $detail)
}

function Refresh-EnvPath([string]$root) {
    $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $user = [Environment]::GetEnvironmentVariable('Path', 'User')
    $extra = @(
        (Join-Path $env:ProgramFiles 'Git\cmd'),
        (Join-Path $env:ProgramFiles 'nodejs'),
        (Join-Path $env:LocalAppData 'Programs\Python\Python313'),
        (Join-Path $env:LocalAppData 'Programs\Python\Python312'),
        (Join-Path $env:LocalAppData 'Programs\Python\Python311')
    ) | Where-Object { $_ -and (Test-Path $_) }
    $tools = Join-Path $root '.ally-data\tools'
    $gitFolder = Join-Path $tools $directPackages.Git.Folder
    $nodeFolder = Join-Path $tools $directPackages.Node.Folder
    $bundled = @(
        if (Test-Path -LiteralPath (Join-Path $gitFolder '.ally-ready')) { Join-Path $gitFolder 'cmd' }
        if (Test-Path -LiteralPath (Join-Path $nodeFolder '.ally-ready')) { $nodeFolder }
    )
    $parts = @($bundled) + @($machine, $user) + $extra + @($env:Path)
    $env:Path = ($parts | Where-Object { $_ }) -join ';'
}

function Test-WriteAccess($dirPath) {
    $probe = Join-Path $dirPath ('.ally-write-probe-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
    try {
        [System.IO.File]::WriteAllText($probe, 'ok', [System.Text.Encoding]::UTF8)
        Remove-Item $probe -Force -ErrorAction SilentlyContinue
    } catch {
        throw "Нет прав на запись в папку установки: $dirPath. Выбери другую папку или запусти от имени с правами записи."
    }
}

function Test-Node24 {
    if (-not (Get-Command 'node' -ErrorAction SilentlyContinue)) { return $false }
    try {
        $verRaw = (& node -p "process.versions.node" 2>$null)
        if ($LASTEXITCODE -ne 0 -or -not $verRaw) { return $false }
        $major = [int](($verRaw.Trim() -split '\.')[0])
        if ($major -lt 24) { return $false }
        & node -e "require('node:sqlite')" 2>$null
        return ($LASTEXITCODE -eq 0)
    } catch {
        return $false
    }
}

function Test-Python {
    $command = Get-Command 'python.exe' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $command -or $command.Source -like "$env:LocalAppData\Microsoft\WindowsApps\python.exe") { return $false }
    & $command.Source -c 'import sys; sys.exit(sys.version_info.major != 3)' 2>$null
    return ($LASTEXITCODE -eq 0)
}

function Copy-InstallFiles($source, $destination, [string[]]$skip, [bool]$keepExisting = $false) {
    if (-not (Test-Path -LiteralPath $destination)) { New-Item -ItemType Directory -Path $destination -Force | Out-Null }
    foreach ($item in Get-ChildItem -LiteralPath $source -Force) {
        if ($skip -contains $item.Name -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { continue }
        $next = Join-Path $destination $item.Name
        $existing = Get-Item -LiteralPath $next -Force -ErrorAction SilentlyContinue
        if ($existing -and ($existing.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "Папка установки содержит перенаправление: $next. Выбери другую папку." }
        $preserve = $keepExisting -or $item.Name -in @('pamyat', '.claude', 'CLAUDE.md', 'AGENTS.md')
        if ($item.PSIsContainer) { Copy-InstallFiles $item.FullName $next $skip $preserve }
        elseif (-not ($preserve -and (Test-Path -LiteralPath $next))) { Copy-Item -LiteralPath $item.FullName -Destination $next -Force }
    }
}

function Install-DirectTool([string]$label, [hashtable]$package, [string]$root) {
    $ProgressPreference = 'SilentlyContinue'
    $asset = $package[$architecture]
    if (-not $asset) { throw "Для этой архитектуры установи $label вручную с сайта разработчика." }
    $storage = Join-Path $root '.ally-data'
    $tools = Join-Path $storage 'tools'
    foreach ($folder in @($storage, $tools)) {
        $item = Get-Item -LiteralPath $folder -Force -ErrorAction SilentlyContinue
        if ($item -and (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint))) {
            throw 'Папка инструментов AllY недоступна. Выбери другую папку установки.'
        }
        if (-not $item) { $null = New-Item -ItemType Directory -Path $folder }
    }
    $tools = (Resolve-Path -LiteralPath $tools).ProviderPath
    $lock = $null
    $stage = Join-Path $tools ('.download-' + [Guid]::NewGuid().ToString('N'))
    try {
        try {
            $lock = [IO.File]::Open((Join-Path $tools 'install.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
        } catch {
            throw 'Папка компонентов занята. Закрой другой установщик AllY и нажми «Повторить».'
        }
        $null = New-Item -ItemType Directory -Path $stage
        $file = Join-Path $stage $asset[0]
        try {
            [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
            Invoke-WebRequest -UseBasicParsing -Uri ($package.Base + '/' + $asset[0]) -OutFile $file -TimeoutSec 180
        } catch {
            throw "Не удалось скачать $label. Проверь интернет и нажми «Повторить»."
        }
        if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ine $asset[1]) {
            throw "Скачанный файл $label не прошёл проверку целостности. Нажми «Повторить»."
        }
        if ($package.Folder) {
            Add-Type -AssemblyName System.IO.Compression.FileSystem
            $destination = Join-Path $tools $package.Folder
            $previous = Get-Item -LiteralPath $destination -Force -ErrorAction SilentlyContinue
            if ($previous) {
                if (-not $previous.PSIsContainer -or $previous.Parent.FullName -ne $tools -or
                    ($previous.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
                    throw "Папка компонента $label повреждена. Выбери другую папку установки."
                }
                Remove-Item -LiteralPath $previous.FullName -Recurse -Force
            }
            $extractTo = if ($package.Rootless) { $destination } else { $tools }
            [IO.Compression.ZipFile]::ExtractToDirectory($file, $extractTo)
            [IO.File]::WriteAllText((Join-Path $destination '.ally-ready'), '')
        } else {
            $flags = '/quiet InstallAllUsers=0 PrependPath=1 Include_launcher=0 Include_test=0'
            $process = Start-Process -FilePath $file -ArgumentList $flags -WindowStyle Hidden -PassThru -Wait
            if ($process.ExitCode -notin @(0, 3010)) { throw "Установщик $label завершился с кодом $($process.ExitCode)." }
        }
    } finally {
        $item = Get-Item -LiteralPath $stage -Force -ErrorAction SilentlyContinue
        if ($item -and $item.Parent.FullName -eq $tools -and -not ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            Remove-Item -LiteralPath $item.FullName -Recurse -Force -ErrorAction SilentlyContinue
        }
        if ($lock) { $lock.Dispose() }
    }
}

function Ensure-Tool($label, $wingetId, $site, [hashtable]$package, [scriptblock]$validator) {
    if (& $validator) { return }
    if (Get-Command 'winget' -ErrorAction SilentlyContinue) {
        Write-Output ("  Устанавливаю недостающий компонент: {0}…" -f $label)
        & winget install --id $wingetId --source winget -e --accept-source-agreements --accept-package-agreements --silent
        Refresh-EnvPath $installDir
        if (& $validator) { return }
    }
    Write-Step 2 6 "Подготавливаю $label" 'Скачиваю и проверяю файл с официального источника' 20
    Install-DirectTool $label $package $installDir
    Refresh-EnvPath $installDir
    if (-not (& $validator)) {
        throw "После установки $label не запускается. Установи его с $site и нажми «Повторить»."
    }
}

if ($Proverka) {
    $checkRoot = if ($TargetDir -and $TargetDir.Trim()) { [System.IO.Path]::GetFullPath($TargetDir.Trim()) } else { $clientRoot }
    Refresh-EnvPath $checkRoot
    if (-not (Test-Python) -or -not (Get-Command 'git.exe' -ErrorAction SilentlyContinue)) { throw 'Не найден рабочий Python 3 или Git. Запусти установку AllY.' }
    if (-not (Test-Node24)) { throw 'Требуется Node.js 24+ с поддержкой node:sqlite.' }
    if (-not (Test-Path (Join-Path $checkRoot 'programma\Dzhinni.exe'))) {
        throw 'Программа ещё не собрана. Запусти установку без -Proverka.'
    }
    Test-WriteAccess $checkRoot
    Write-Host 'Программа AllY на месте. Вход в выбранную нейросеть проверяется в приложении.'
    exit 0
}

Write-Step 1 6 'Подготовка папки установки' 'Проверяю путь и права на запись' 6
$installDir = $clientRoot
if ($TargetDir -and $TargetDir.Trim()) {
    $installDir = [System.IO.Path]::GetFullPath($TargetDir.Trim())
    if (-not (Test-Path $installDir)) {
        New-Item -ItemType Directory -Path $installDir -Force | Out-Null
    }
}
Test-WriteAccess $installDir

$srcNorm = ([System.IO.Path]::GetFullPath($clientRoot)).TrimEnd('\', '/')
$dstNorm = $installDir.TrimEnd('\', '/')
$oldWindow = Join-Path $installDir 'programma\Dzhinni.exe'
if (Test-Path -LiteralPath $oldWindow) {
    $running = Get-Process -Name Dzhinni -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $oldWindow }
    if ($running) { throw 'Закрой старое окно AllY, затем нажми «Повторить». Переписка и память в папке сохранятся.' }
}
if (-not $srcNorm.Equals($dstNorm, [System.StringComparison]::OrdinalIgnoreCase)) {
    if ($dstNorm.StartsWith($srcNorm + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Выбери папку установки рядом с распакованным архивом или в другом месте, вне папки архива.' }
    if (-not (Test-Path -LiteralPath (Join-Path $installDir '.ally-client.json')) -and (Get-ChildItem -LiteralPath $installDir -Force | Select-Object -First 1)) {
        throw 'Выбранная папка уже содержит файлы. Укажи пустую папку или папку установленной AllY.'
    }
    Write-Output ("  Копирую файлы AllY в: {0}" -f $installDir)
    Copy-InstallFiles $clientRoot $installDir @('.git', 'node_modules', 'programma', '.ally-data', '.core-data', '.preview-source.json', '.ally-preview.json')
}

Write-Step 2 6 'Проверка окружения' 'Проверяю и ставлю при нехватке Git, Python 3 и Node.js 24+' 18
Refresh-EnvPath $installDir
Ensure-Tool 'Git' 'Git.Git' 'git-scm.com' $directPackages.Git { [bool](Get-Command 'git.exe' -CommandType Application -ErrorAction SilentlyContinue) }
Ensure-Tool 'Python 3' 'Python.Python.3.12' 'python.org/downloads' $directPackages.Python { Test-Python }
Ensure-Tool 'Node.js 24+' 'OpenJS.NodeJS.LTS' 'nodejs.org' $directPackages.Node { Test-Node24 }
$nodeExe = (Get-Command 'node.exe' -CommandType Application | Select-Object -First 1).Source
$npm = Join-Path (Split-Path -Parent $nodeExe) 'npm.cmd'
if (-not (Test-Path -LiteralPath $npm)) { throw 'В установке Node.js не найден npm. Переустанови Node.js с nodejs.org вместе с npm и нажми «Повторить».' }
& $npm --version
if ($LASTEXITCODE -ne 0) { throw 'npm не запускается. Переустанови Node.js вместе с npm и нажми «Повторить».' }
$storage = Join-Path $installDir '.ally-data'
New-Item -ItemType Directory -Path $storage -Force | Out-Null
$pythonExe = (Get-Command 'python.exe' -CommandType Application | Select-Object -First 1).Source
$gitExe = (Get-Command 'git.exe' -CommandType Application | Select-Object -First 1).Source
$toolPaths = @($nodeExe, $pythonExe, $gitExe)
ConvertTo-Json -InputObject $toolPaths -Compress | Set-Content -LiteralPath (Join-Path $storage 'install-tools.json') -Encoding UTF8

Write-Step 3 6 'Установка модулей моста' 'Загружаю пакеты локального сервера' 34
& $npm ci --prefix (Join-Path $installDir 'most') --no-audit --no-fund --ignore-scripts --loglevel=error
if ($LASTEXITCODE -ne 0) { throw 'Не установились зависимости most. Проверь доступ в интернет и повтори.' }

Write-Step 4 6 'Установка модулей окна' 'Подготавливаю оболочку Electron' 50
& $npm ci --prefix (Join-Path $installDir 'app') --no-audit --no-fund --ignore-scripts --loglevel=error
if ($LASTEXITCODE -ne 0) { throw 'Не установились зависимости app. Проверь доступ в интернет и повтори.' }

Write-Step 5 6 'Загрузка движка окна' 'Скачиваю и проверяю Electron для Windows' 64
$electronInstaller = Join-Path $installDir 'app\node_modules\electron\install.js'
if (-not $env:electron_config_cache) { $env:electron_config_cache = Join-Path $installDir '.ally-data\cache\electron' }
& $nodeExe --require (Join-Path $installDir 'electron-download-progress.cjs') $electronInstaller
if ($LASTEXITCODE -ne 0) { throw 'Не загрузился движок Electron для окна AllY.' }
$electronExe = Join-Path $installDir 'app\node_modules\electron\dist\electron.exe'
if (-not (Test-Path $electronExe)) {
    $resolvedElectron = (& $nodeExe -e "try{console.log(require(process.argv[1]))}catch{}" (Join-Path $installDir 'app\node_modules\electron') 2>$null)
    if (-not $resolvedElectron -or -not (Test-Path $resolvedElectron.Trim())) {
        throw 'Electron не установлен: отсутствует исполняемый файл.'
    }
}

Write-Step 6 6 'Сборка программы AllY' 'Формирую Dzhinni.exe и ярлык запуска' 88
$program = Join-Path $installDir 'programma'
$resolvedInstall = (Resolve-Path -LiteralPath $installDir).ProviderPath.TrimEnd('\', '/')
$programItem = Get-Item -LiteralPath $program -Force -ErrorAction SilentlyContinue
if ($programItem -and (-not $programItem.PSIsContainer -or $programItem.Parent.FullName -ne $resolvedInstall -or ($programItem.Attributes -band [IO.FileAttributes]::ReparsePoint))) {
    throw 'Папка программы перенаправлена или повреждена. Выбери другую папку установки.'
}
$suffix = [Guid]::NewGuid().ToString('N')
$staged = Join-Path $installDir ('.programma-install-' + $suffix)
$backup = Join-Path $installDir ('.programma-backup-' + $suffix)
$env:DZHINNI_PROGRAMMA = $staged
& $nodeExe (Join-Path $installDir 'app\sobrat.mjs')
if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath (Join-Path $staged 'Dzhinni.exe'))) {
    throw 'Не собралась программа AllY. Проверь свободное место и нажми «Повторить».'
}
if (Test-Path -LiteralPath $program) { Move-Item -LiteralPath $program -Destination $backup }
try { Move-Item -LiteralPath $staged -Destination $program }
catch {
    if (Test-Path -LiteralPath $backup) { Move-Item -LiteralPath $backup -Destination $program }
    throw
}
if (Test-Path -LiteralPath $backup) {
    $backupItem = Get-Item -LiteralPath $backup -Force
    if ($backupItem.Parent.FullName -eq $resolvedInstall -and -not ($backupItem.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        Remove-Item -LiteralPath $backupItem.FullName -Recurse -Force -ErrorAction SilentlyContinue
    }
}

if (-not $NoShortcut) {
    try {
        $desktop = [Environment]::GetFolderPath('Desktop')
        if ($desktop -and (Test-Path $desktop)) {
            $ws = New-Object -ComObject WScript.Shell
            $lnk = $ws.CreateShortcut((Join-Path $desktop 'AllY.lnk'))
            $allyLauncher = Join-Path $installDir 'AllY.exe'
            $lnk.TargetPath = if (Test-Path $allyLauncher) { $allyLauncher } else { Join-Path $installDir 'programma\Dzhinni.exe' }
            $lnk.WorkingDirectory = $installDir
            $ico = Join-Path $installDir 'app\dzhinni.ico'
            if (Test-Path $ico) { $lnk.IconLocation = $ico }
            $lnk.Save()
        }
    } catch { }
}

Write-Output '@@STEP 6/6|Файлы готовы|Открываю окно и проверяю запуск локального моста|95'
Write-Host 'Файлы AllY установлены. Открой программу через AllY.exe или ярлык AllY на рабочем столе.'
