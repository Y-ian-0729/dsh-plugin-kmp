#requires -Version 5.1
<#
.SYNOPSIS
按本机 DSH 的完整版本号校验并安装「哪里不会点哪里」。
.DESCRIPTION
桌面版请先启动一次，再从托盘完全退出。默认使用桌面版自带的 dsh.cmd。
Web 版可指定 -Profile web 和 -DshPath。-DryRun 只查询版本和校验文件。
.EXAMPLE
.\install.ps1 -DryRun
.EXAMPLE
.\install.ps1 -Profile web -DshPath 'D:\tools\dsh.cmd'
#>
[CmdletBinding()]
param(
    [Alias('Profile')]
    [ValidatePattern('^[A-Za-z0-9_][A-Za-z0-9_.-]*$')]
    [string]$ProfileName = 'desktop',
    [string]$DshPath,
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'

function Find-KmpDshCommand {
    if ($DshPath) {
        if (-not (Test-Path -LiteralPath $DshPath -PathType Leaf)) {
            throw "找不到指定的 DSH 命令 $DshPath，请指定 dsh.cmd 或 dsh.exe 的完整路径。"
        }
        return (Get-Item -LiteralPath $DshPath).FullName
    }

    # The npm CLI cannot manage Desktop's reserved profile.
    $onPath = Get-Command -Name dsh -CommandType Application -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if ($ProfileName -ne 'desktop' -and $onPath) { return $onPath.Source }
    foreach ($root in @("$env:LOCALAPPDATA\Programs", $env:ProgramFiles)) {
        if (-not $root) { continue }
        $bundled = Join-Path $root 'DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd'
        if (Test-Path -LiteralPath $bundled -PathType Leaf) { return $bundled }
    }
    if ($onPath) { return $onPath.Source }
    throw '找不到 dsh。请通过桌面版的“管理 dsh 命令”安装命令并重开终端，或用 -DshPath 指定 dsh.cmd。'
}

$command = Find-KmpDshCommand
$version = (& $command --version | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or $version -cnotmatch '^v?([0-9]+\.[0-9]+\.[0-9]+(?:-(?:alpha|beta|rc)\.[0-9]+)?)$') {
    throw "无法识别 DSH 版本，请检查 $command --version 的输出。"
}
$version = $Matches[1]
$file = "kmp-dsh-$version.tgz"
$directory = $PSScriptRoot
# Also support running the source script after a local release build.
if ((Split-Path $directory -Leaf) -eq 'scripts' -and
    -not (Test-Path -LiteralPath (Join-Path $directory 'SHA256SUMS'))) {
    $directory = Join-Path (Split-Path $directory -Parent) 'dist'
}
$manifest = Join-Path $directory 'SHA256SUMS'
$archive = Join-Path $directory $file
if (-not (Test-Path -LiteralPath $manifest -PathType Leaf)) {
    throw "缺少校验清单 $manifest，请完整解压发布包。"
}
if (-not (Test-Path -LiteralPath $archive -PathType Leaf)) {
    throw "找不到与 DSH $version 完全匹配的 $file。请获取对应版本的插件包。"
}
$pattern = '^([a-fA-F0-9]{64})[ \t]+\*?' + [regex]::Escape($file) + '$'
$hashes = @(foreach ($line in Get-Content -LiteralPath $manifest -Encoding UTF8) {
    if ($line -cmatch $pattern) { $Matches[1] }
})
if ($hashes.Count -ne 1 -or (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $hashes[0]) {
    throw "$file 的 SHA256 校验失败，或清单中的记录缺失、重复。请重新获取完整发布包。"
}

Write-Host "DSH $version  |  $command"
Write-Host "SHA256 校验通过  |  $archive"
if ($ProfileName -eq 'desktop' -and $version -match '^0\.(?:[01]\.|2\.0-rc\.1$)') {
    throw '此版本没有可管理桌面配置的 DSH 命令。Web 版请指定 -Profile web，桌面版请使用支持此命令的 0.2.0-rc.2 或更新版本。'
}
Write-Host "dsh plugin --profile $ProfileName add ./$file"
if ($DryRun) {
    Write-Host '预览结束，未执行安装。'
    return
}

# DSH resolves ./ relative to the caller. Keep the arguments passed through
# dsh.cmd independent of any spaces or shell metacharacters in the directory.
Push-Location -LiteralPath $directory
try {
    & $command plugin --profile $ProfileName add "./$file"
    if ($LASTEXITCODE -ne 0) {
        if ($ProfileName -eq 'desktop') {
            throw "安装失败（退出码 $LASTEXITCODE）。请确认已启动过桌面版并从托盘完全退出，且使用桌面版自带的 dsh.cmd。"
        }
        throw "安装失败（退出码 $LASTEXITCODE）。请检查上方 DSH 输出。"
    }
} finally {
    Pop-Location
}
Write-Host "已安装到 $ProfileName。请保留安装包并重启 DSH，若插件已停用，请在插件管理器中启用。"
