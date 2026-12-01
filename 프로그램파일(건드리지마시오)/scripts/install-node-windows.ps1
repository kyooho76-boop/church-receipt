# Downloads the latest Node.js LTS installer (.msi) from nodejs.org, verifies its checksum and installs it.
# Used by windows-install.cmd when winget is not available.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$arch = switch ($env:PROCESSOR_ARCHITECTURE) { 'ARM64' { 'arm64' } 'x86' { 'x86' } default { 'x64' } }
$releases = Invoke-RestMethod -Uri 'https://nodejs.org/dist/index.json' -UseBasicParsing
$lts = $releases | Where-Object { $_.lts } | Select-Object -First 1
if (-not $lts) { throw 'Could not find a Node.js LTS release.' }

$version = $lts.version
$baseUrl = "https://nodejs.org/dist/$version"
$sums = (Invoke-WebRequest -Uri "$baseUrl/SHASUMS256.txt" -UseBasicParsing).Content -split "`n"

# Fall back to the x64 installer when there is no native one for this PC.
$fileName = "node-$version-$arch.msi"
if (-not ($sums | Where-Object { $_ -match "\s$([regex]::Escape($fileName))$" })) { $fileName = "node-$version-x64.msi" }
$msiPath = Join-Path $env:TEMP $fileName

Write-Host "Downloading $fileName..."
Invoke-WebRequest -Uri "$baseUrl/$fileName" -OutFile $msiPath -UseBasicParsing

$expected = ($sums | Where-Object { $_ -match "\s$([regex]::Escape($fileName))$" } | Select-Object -First 1) -replace '\s.*$', ''
$actual = (Get-FileHash -Path $msiPath -Algorithm SHA256).Hash.ToLower()
if (-not $expected -or $expected.Trim().ToLower() -ne $actual) { throw 'Downloaded Node.js installer failed the checksum check.' }

Write-Host 'Installing Node.js. If Windows asks for permission, click "Yes".'
$process = Start-Process -FilePath 'msiexec.exe' -ArgumentList '/i', "`"$msiPath`"", '/passive', '/norestart' -Verb RunAs -Wait -PassThru
Remove-Item -Path $msiPath -ErrorAction SilentlyContinue
if ($process.ExitCode -ne 0 -and $process.ExitCode -ne 3010) { throw "Node.js installer exited with code $($process.ExitCode)." }

Write-Host 'Node.js installed.'
