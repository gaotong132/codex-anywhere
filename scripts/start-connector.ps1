[CmdletBinding()]
param(
    [string] $ProjectRoot,
    [string] $ConfigPath
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
[void][Reflection.Assembly]::LoadWithPartialName('System.Security')

$projectRoot = if ($ProjectRoot) { [IO.Path]::GetFullPath($ProjectRoot) } else { Split-Path -Parent $PSScriptRoot }
$primaryStateDirectory = Join-Path ([Environment]::GetFolderPath('UserProfile')) '.codex-anywhere'
$legacyStateDirectory = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'PersonalCodexBridge'
$stateDirectory = if (
    [IO.File]::Exists((Join-Path $primaryStateDirectory 'connector-token.dpapi')) -or
    -not [IO.File]::Exists((Join-Path $legacyStateDirectory 'connector-token.dpapi'))
) {
    $primaryStateDirectory
}
else {
    $legacyStateDirectory
}
$secretPath = Join-Path $stateDirectory 'connector-token.dpapi'
$deviceSecretPath = Join-Path $stateDirectory 'connector-device-key.dpapi'
$configPath = if ($ConfigPath) { [IO.Path]::GetFullPath($ConfigPath) } else { Join-Path $stateDirectory 'connector.json' }
$failurePath = Join-Path $stateDirectory 'last-start-error.log'
$compiledConnectorPath = Join-Path $projectRoot 'build\connector\index.js'

New-Item -ItemType Directory -Path $stateDirectory -Force | Out-Null

# The login watchdog and a manual launch can race. Avoid decrypting credentials,
# rebuilding, or spawning a duplicate when the connector is healthy.
try {
    $runningConnector = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
        Where-Object {
            $_.CommandLine -and
            $_.CommandLine.IndexOf($compiledConnectorPath, [StringComparison]::OrdinalIgnoreCase) -ge 0
        } |
        Select-Object -First 1
    if ($runningConnector) {
        # A terminated process can remain visible briefly. Confirm the same PID
        # after a short interval before treating it as the healthy instance.
        Start-Sleep -Milliseconds 500
        $confirmedConnector = Get-CimInstance Win32_Process -Filter "ProcessId = $($runningConnector.ProcessId)" |
            Where-Object {
                $_.CommandLine -and
                $_.CommandLine.IndexOf($compiledConnectorPath, [StringComparison]::OrdinalIgnoreCase) -ge 0
            } |
            Select-Object -First 1
        if ($confirmedConnector) { exit 0 }
    }
}
catch {
    # The connector's named-pipe instance lock remains the race-safe fallback.
}

trap {
    $failureText = "$(Get-Date -Format o)`r`n$($_ | Out-String)"
    [IO.File]::WriteAllText($failurePath, $failureText, [Text.UTF8Encoding]::new($false))
    exit 1
}

if (-not [IO.File]::Exists($secretPath)) {
    throw "Bridge credential is missing: $secretPath"
}

$config = [PSCustomObject]@{}
if (Test-Path -LiteralPath $configPath -PathType Leaf) {
    $config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
}

function Get-ConfigValue {
    param([string] $Name)
    $property = $config.PSObject.Properties[$Name]
    if ($property) { return $property.Value }
    return $null
}

function Resolve-TextSetting {
    param(
        [string] $EnvironmentName,
        [string] $ConfigName,
        [string] $DefaultValue
    )
    $environmentValue = [Environment]::GetEnvironmentVariable($EnvironmentName, 'Process')
    if (-not [string]::IsNullOrWhiteSpace($environmentValue)) { return $environmentValue.Trim() }
    $configValue = Get-ConfigValue $ConfigName
    if (-not [string]::IsNullOrWhiteSpace([string] $configValue)) { return ([string] $configValue).Trim() }
    return $DefaultValue
}

$bridgeUrl = Resolve-TextSetting 'BRIDGE_URL' 'bridgeUrl' 'ws://127.0.0.1:3300/ws'
$deviceId = Resolve-TextSetting 'BRIDGE_DEVICE_ID' 'deviceId' 'personal-pc'
$deviceLabel = Resolve-TextSetting 'BRIDGE_DEVICE_LABEL' 'deviceLabel' $deviceId
$browserEndpointFile = Resolve-TextSetting 'BRIDGE_BROWSER_ENDPOINT_FILE' 'browserEndpointFile' ''
if ($browserEndpointFile -and -not [IO.Path]::IsPathRooted($browserEndpointFile)) {
    throw 'Browser endpoint state file must use an absolute private path.'
}
$allowedRootsFromEnvironment = [Environment]::GetEnvironmentVariable('CODEX_ALLOWED_ROOTS', 'Process')
if (-not [string]::IsNullOrWhiteSpace($allowedRootsFromEnvironment)) {
    $allowedRoots = $allowedRootsFromEnvironment.Trim()
}
else {
    $configuredRoots = Get-ConfigValue 'allowedRoots'
    if ($configuredRoots -is [string]) {
        $allowedRoots = $configuredRoots.Trim()
    }
    elseif ($configuredRoots) {
        $allowedRoots = [string]::Join([IO.Path]::PathSeparator, @($configuredRoots | ForEach-Object { [IO.Path]::GetFullPath([string] $_) }))
    }
    else {
        $allowedRoots = $projectRoot
    }
}
$networkAccessFromEnvironment = [Environment]::GetEnvironmentVariable('CODEX_NETWORK_ACCESS', 'Process')
if (-not [string]::IsNullOrWhiteSpace($networkAccessFromEnvironment)) {
    $networkAccess = if ($networkAccessFromEnvironment -eq '1') { '1' } else { '0' }
}
else {
    $networkAccess = if ((Get-ConfigValue 'networkAccess') -eq $true) { '1' } else { '0' }
}
$allowFullAccessFromEnvironment = [Environment]::GetEnvironmentVariable('CODEX_ALLOW_FULL_ACCESS', 'Process')
if (-not [string]::IsNullOrWhiteSpace($allowFullAccessFromEnvironment)) {
    $allowFullAccess = if ($allowFullAccessFromEnvironment -eq '1') { '1' } else { '0' }
}
else {
    $allowFullAccess = if ((Get-ConfigValue 'allowFullAccess') -eq $true) { '1' } else { '0' }
}
$allowAnyFileDownloadFromEnvironment = [Environment]::GetEnvironmentVariable('CODEX_ALLOW_ANY_FILE_DOWNLOAD', 'Process')
if (-not [string]::IsNullOrWhiteSpace($allowAnyFileDownloadFromEnvironment)) {
    $allowAnyFileDownload = if ($allowAnyFileDownloadFromEnvironment -eq '1') { '1' } else { '0' }
}
else {
    $allowAnyFileDownload = if ((Get-ConfigValue 'allowAnyFileDownload') -eq $true) { '1' } else { '0' }
}

$bridgeUri = $null
$protectedToken = $null
$plainBytes = $null
$plainToken = $null
$protectedDeviceKey = $null
$plainDeviceKey = $null
$devicePrivateKey = $null
if (-not [Uri]::TryCreate($bridgeUrl, [UriKind]::Absolute, [ref] $bridgeUri) -or $bridgeUri.Scheme -notin @('ws', 'wss')) {
    throw "Bridge URL must use ws:// or wss://: $bridgeUrl"
}

if (-not (Test-Path -LiteralPath $deviceSecretPath -PathType Leaf)) {
    $newDeviceKey = [byte[]]::new(32)
    $randomNumberGenerator = [Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $randomNumberGenerator.GetBytes($newDeviceKey)
        $protectedDeviceKey = [Security.Cryptography.ProtectedData]::Protect(
            $newDeviceKey,
            $null,
            [Security.Cryptography.DataProtectionScope]::CurrentUser
        )
        [IO.File]::WriteAllText(
            $deviceSecretPath,
            [Convert]::ToBase64String($protectedDeviceKey),
            [Text.UTF8Encoding]::new($false)
        )
    }
    finally {
        $randomNumberGenerator.Dispose()
        [Array]::Clear($newDeviceKey, 0, $newDeviceKey.Length)
        if ($protectedDeviceKey) { [Array]::Clear($protectedDeviceKey, 0, $protectedDeviceKey.Length) }
    }
}
if (-not [string]::IsNullOrEmpty($bridgeUri.UserInfo) -or -not [string]::IsNullOrEmpty($bridgeUri.Query) -or -not [string]::IsNullOrEmpty($bridgeUri.Fragment)) {
    throw 'Bridge URL must not contain credentials, query parameters, or a fragment.'
}
$bridgeUrl = $bridgeUri.AbsoluteUri

try {
$protectedToken = [Convert]::FromBase64String((Get-Content -LiteralPath $secretPath -Raw).Trim())
$plainBytes = [Security.Cryptography.ProtectedData]::Unprotect(
    $protectedToken,
    $null,
    [Security.Cryptography.DataProtectionScope]::CurrentUser
)
$plainToken = [Text.Encoding]::UTF8.GetString($plainBytes)
[Array]::Clear($plainBytes, 0, $plainBytes.Length)
$protectedDeviceKey = [Convert]::FromBase64String((Get-Content -LiteralPath $deviceSecretPath -Raw).Trim())
$plainDeviceKey = [Security.Cryptography.ProtectedData]::Unprotect(
    $protectedDeviceKey,
    $null,
    [Security.Cryptography.DataProtectionScope]::CurrentUser
)
$devicePrivateKey = ([BitConverter]::ToString($plainDeviceKey) -replace '-', '').ToLowerInvariant()
[Array]::Clear($plainDeviceKey, 0, $plainDeviceKey.Length)

$nodePath = (Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if (-not $nodePath) {
    $nodePath = Join-Path $env:ProgramFiles 'nodejs\node.exe'
}
if (-not (Test-Path -LiteralPath $nodePath -PathType Leaf)) {
    throw 'Node.js executable was not found.'
}
$compiledConnector = Get-Item -LiteralPath $compiledConnectorPath -ErrorAction SilentlyContinue
$buildInputs = @(
    Get-ChildItem -LiteralPath (Join-Path $projectRoot 'src') -Filter '*.ts' -Recurse -File
    Get-Item -LiteralPath (Join-Path $projectRoot 'package.json')
    Get-Item -LiteralPath (Join-Path $projectRoot 'tsconfig.json')
    Get-Item -LiteralPath (Join-Path $projectRoot 'tsconfig.node.json')
)
$newestBuildInput = $buildInputs |
    Sort-Object LastWriteTimeUtc -Descending |
    Select-Object -First 1
$needsBuild = -not $compiledConnector -or $newestBuildInput.LastWriteTimeUtc -gt $compiledConnector.LastWriteTimeUtc
if ($needsBuild) {
    $npmPath = (Get-Command npm.cmd -ErrorAction SilentlyContinue | Select-Object -First 1).Source
    if (-not $npmPath) { throw 'npm was not found. Install dependencies and run npm run build:node.' }
    $buildProcess = Start-Process -FilePath $npmPath `
        -ArgumentList @('run', 'build:node', '--silent') `
        -WorkingDirectory $projectRoot `
        -WindowStyle Hidden `
        -Wait `
        -PassThru
    try {
        if ($buildProcess.ExitCode -ne 0) { throw "Connector build failed with code $($buildProcess.ExitCode)." }
    }
    finally {
        $buildProcess.Dispose()
    }
    $compiledConnector = Get-Item -LiteralPath $compiledConnectorPath -ErrorAction SilentlyContinue
}
if (-not $compiledConnector) {
    throw 'Compiled connector is missing. Run npm run build:node.'
}

$resolveCli = @'
import { pathToFileURL } from 'node:url';
const { resolveCodexExecutable } = await import(pathToFileURL(process.argv[1]).href);
console.log(await resolveCodexExecutable(process.env.CODEX_BIN, {
  preferDesktopPackage: process.env.CODEX_CONNECTOR_MODE?.trim().toLowerCase() !== 'headless',
}));
'@
$cliPath = & $nodePath --input-type=module -e $resolveCli (Join-Path $projectRoot 'build\connector\codex-executable.js')
if ($LASTEXITCODE -ne 0 -or -not $cliPath -or -not (Get-Command -Name $cliPath -CommandType Application -ErrorAction SilentlyContinue)) {
    throw 'Codex CLI executable was not found.'
}

    if (Test-Path -LiteralPath $failurePath -PathType Leaf) {
        Remove-Item -LiteralPath $failurePath -Force
    }

    $env:BRIDGE_CONNECTOR_TOKEN = $plainToken
    $env:BRIDGE_URL = $bridgeUrl
    $env:BRIDGE_DEVICE_ID = $deviceId
    $env:BRIDGE_DEVICE_LABEL = $deviceLabel
    $env:BRIDGE_DEVICE_PRIVATE_KEY = $devicePrivateKey
    if ($browserEndpointFile) { $env:BRIDGE_BROWSER_ENDPOINT_FILE = [IO.Path]::GetFullPath($browserEndpointFile) }
    else { Remove-Item Env:BRIDGE_BROWSER_ENDPOINT_FILE -ErrorAction SilentlyContinue }
    $env:CODEX_ALLOWED_ROOTS = $allowedRoots
    $env:CODEX_ALLOW_ANY_FILE_DOWNLOAD = $allowAnyFileDownload
    $env:CODEX_NETWORK_ACCESS = $networkAccess
    $env:CODEX_ALLOW_FULL_ACCESS = $allowFullAccess
    $startInfo = [Diagnostics.ProcessStartInfo]::new()
    $startInfo.FileName = $nodePath
    $startInfo.Arguments = "`"$compiledConnectorPath`""
    $startInfo.WorkingDirectory = $projectRoot
    $startInfo.UseShellExecute = $false
    $startInfo.CreateNoWindow = $true
    $connectorProcess = [Diagnostics.Process]::Start($startInfo)
    if (-not $connectorProcess) {
        throw 'Connector process could not be started.'
    }
    try {
        Start-Sleep -Milliseconds 800
        $connectorProcess.Refresh()
        if ($connectorProcess.HasExited -and $connectorProcess.ExitCode -ne 0) {
            throw "Connector exited during startup with code $($connectorProcess.ExitCode)."
        }
    }
    finally {
        $connectorProcess.Dispose()
    }
}
finally {
    $plainToken = $null
    $devicePrivateKey = $null
    if ($plainBytes) { [Array]::Clear($plainBytes, 0, $plainBytes.Length) }
    if ($plainDeviceKey) { [Array]::Clear($plainDeviceKey, 0, $plainDeviceKey.Length) }
    if ($protectedToken) { [Array]::Clear($protectedToken, 0, $protectedToken.Length) }
    if ($protectedDeviceKey) { [Array]::Clear($protectedDeviceKey, 0, $protectedDeviceKey.Length) }
    Remove-Item Env:BRIDGE_CONNECTOR_TOKEN -ErrorAction SilentlyContinue
    Remove-Item Env:BRIDGE_URL -ErrorAction SilentlyContinue
    Remove-Item Env:BRIDGE_DEVICE_ID -ErrorAction SilentlyContinue
    Remove-Item Env:BRIDGE_DEVICE_LABEL -ErrorAction SilentlyContinue
    Remove-Item Env:BRIDGE_DEVICE_PRIVATE_KEY -ErrorAction SilentlyContinue
    Remove-Item Env:BRIDGE_BROWSER_ENDPOINT_FILE -ErrorAction SilentlyContinue
    Remove-Item Env:CODEX_ALLOWED_ROOTS -ErrorAction SilentlyContinue
    Remove-Item Env:CODEX_ALLOW_ANY_FILE_DOWNLOAD -ErrorAction SilentlyContinue
    Remove-Item Env:CODEX_NETWORK_ACCESS -ErrorAction SilentlyContinue
    Remove-Item Env:CODEX_ALLOW_FULL_ACCESS -ErrorAction SilentlyContinue
    Remove-Item Env:CODEX_BIN -ErrorAction SilentlyContinue
}
