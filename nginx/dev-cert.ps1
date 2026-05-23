# Windows / PowerShell version of dev-cert.sh.
# Generates a self-signed cert into nginx/certs/{fullchain.pem,privkey.pem}
# using the OpenSSL bundled with Git for Windows.
#
#   PS> .\nginx\dev-cert.ps1            # default hostname "localhost"
#   PS> .\nginx\dev-cert.ps1 myhost     # custom hostname
#
# If `openssl` is not on your PATH, install Git for Windows or the standalone
# Win64 OpenSSL build, then re-run.

param([string]$Hostname = "localhost")

$ErrorActionPreference = "Stop"

$dir = Join-Path $PSScriptRoot "certs"
New-Item -ItemType Directory -Force -Path $dir | Out-Null

$fullchain = Join-Path $dir "fullchain.pem"
$privkey   = Join-Path $dir "privkey.pem"

if ((Test-Path $fullchain) -and (Test-Path $privkey)) {
    Write-Host "Certs already exist in $dir. Delete them to regenerate."
    exit 0
}

if (-not (Get-Command openssl -ErrorAction SilentlyContinue)) {
    Write-Error "openssl is not on PATH. Install Git for Windows or 'winget install ShiningLight.OpenSSL.Light'"
    exit 1
}

& openssl req -x509 -nodes -newkey rsa:2048 -days 365 `
    -keyout $privkey -out $fullchain `
    -subj "/CN=$Hostname" `
    -addext "subjectAltName=DNS:$Hostname,DNS:localhost,IP:127.0.0.1"

Write-Host "Wrote self-signed cert for $Hostname to $dir"
Write-Host "Now run:"
Write-Host "  docker compose -f docker-compose.yml -f docker-compose.prod.yml up --build"
Write-Host "Then open https://localhost/ and accept the browser warning."
