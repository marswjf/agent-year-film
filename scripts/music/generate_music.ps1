#Requires -Version 7.0
<#
.SYNOPSIS
生成多首候选配乐，逐首保存并输出文件路径。
.EXAMPLE
pwsh -File <技能目录>/scripts/music/generate_music.ps1 -Prompt '约两分钟的电影配乐，毛毡钢琴与大提琴，纯器乐，无人声。' -Count 4
.EXAMPLE
pwsh -File <技能目录>/scripts/music/generate_music.ps1 -PromptFile '我的配乐提示词.txt' -Model lyria-3-clip-preview -Count 2 -DryRun
.NOTES
需要 Google 官方 gemini-api CLI 和已启用计费的 Gemini API 密钥。可运行 gemini-api auth login 保存密钥。
候选曲默认保存在 assets/audio/candidates 下的独立批次目录。每首曲子各发一次生成请求。
官方发布地址 https://github.com/google-gemini/gemini-api-cli/releases/tag/v0.7.0
#>
[CmdletBinding(DefaultParameterSetName = 'Text')]
param(
    [Parameter(Mandatory, ParameterSetName = 'Text')]
    [ValidateNotNullOrWhiteSpace()]
    [string]$Prompt,

    [Parameter(Mandatory, ParameterSetName = 'File')]
    [ValidateNotNullOrWhiteSpace()]
    [string]$PromptFile,

    [ValidateRange(1, [int]::MaxValue)]
    [int]$Count = 4,

    [ValidateSet('lyria-3.5', 'lyria-3-clip-preview')]
    [string]$Model = 'lyria-3.5',

    [string]$OutputDirectory = (Join-Path (Get-Location).Path 'assets/audio/candidates'),
    [string]$CliPath,
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$OutputEncoding = [Console]::OutputEncoding = [Text.Encoding]::UTF8
$PSNativeCommandUseErrorActionPreference = $false

if ($PSCmdlet.ParameterSetName -eq 'File') {
    $Prompt = Get-Content -LiteralPath $PromptFile -Raw -Encoding utf8
    if ([string]::IsNullOrWhiteSpace($Prompt)) {
        throw '配乐提示词文件为空。'
    }
}

if (-not $CliPath) {
    # 依次找：环境变量 YEAR_FILM_GEMINI_CLI 指定的程序、PATH 上的 gemini-api
    $CliPath = if ($env:YEAR_FILM_GEMINI_CLI -and (Test-Path -LiteralPath $env:YEAR_FILM_GEMINI_CLI -PathType Leaf)) {
        $env:YEAR_FILM_GEMINI_CLI
    } else {
        (Get-Command gemini-api -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
    }
    if (-not $CliPath) {
        throw '未找到 gemini-api。请安装 Google 官方发行版，或用 -CliPath 指定可执行文件。'
    }
}

$outputRoot = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory)
$batchName = '{0}-{1}' -f (Get-Date -Format 'yyyyMMdd-HHmmss'), [Guid]::NewGuid().ToString('N').Substring(0, 8)
$batchPath = Join-Path $outputRoot $batchName
$options = @('music', '--stdin', '-m', $Model, '--api-revision', '2026-05-20',
    '--no-interactive', '--auto-continue=false', '--timeout', '10m', '-o', 'json')

if ($DryRun) {
    Write-Information "计划生成 $Count 首候选曲，目录为 $batchPath" -InformationAction Continue
    $Prompt | & $CliPath @options --out (Join-Path $batchPath '01.mp3') --dry-run
    exit $LASTEXITCODE
}

New-Item -ItemType Directory -Path $outputRoot -Force | Out-Null
New-Item -ItemType Directory -Path $batchPath | Out-Null
for ($index = 1; $index -le $Count; $index++) {
    $target = Join-Path $batchPath ('{0:D2}.mp3' -f $index)
    $null = $Prompt | & $CliPath @options --out $target
    $exitCode = $LASTEXITCODE
    if ($exitCode -ne 0) {
        Write-Error "第 $index 首生成失败，CLI 退出码为 $exitCode。已保存 $($index - 1) 首，目录为 $batchPath。" -ErrorAction Continue
        exit $exitCode
    }
    $track = Get-Item -LiteralPath $target -ErrorAction SilentlyContinue
    if (-not $track -or $track.PSIsContainer -or $track.Length -eq 0) {
        throw "第 $index 首没有写出有效的 MP3。已保存 $($index - 1) 首，目录为 $batchPath。"
    }
    $track.FullName
}
