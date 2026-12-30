param([Parameter(Mandatory)][string]$Executable)

$ErrorActionPreference = 'Stop'
if ($env:PROCESSOR_ARCHITECTURE -ne 'AMD64') { throw 'Expected a native x64 runner.' }
$process = Start-Process -FilePath (Resolve-Path $Executable) -PassThru
try {
    for ($index = 0; $index -lt 45; $index++) {
        $process.Refresh()
        if ($process.HasExited) { throw "Packtisch exited with code $($process.ExitCode)." }
        if ($process.MainWindowHandle -ne 0 -and $process.MainWindowTitle -like '*Packtisch*') {
            Write-Output 'Found the Packtisch production application window.'
            exit 0
        }
        Start-Sleep -Seconds 1
    }
    throw 'The packaged Packtisch binary did not present a window.'
} finally {
    if (!$process.HasExited) { Stop-Process -Id $process.Id }
}
