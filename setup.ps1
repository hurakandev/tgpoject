$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $ProjectRoot

Write-Host 'CLUTCH.GG v2.0 - local development setup' -ForegroundColor Cyan

$nodeVersionText = (& node --version).TrimStart('v')
if (-not $nodeVersionText) { throw 'Node.js 22.12+ is required.' }
$nodeVersion = [version]$nodeVersionText
if ($nodeVersion -lt [version]'22.12.0' -or $nodeVersion.Major -ge 23) {
  throw "Detected Node.js $nodeVersionText. Install Node.js 22.12+ from the 22 LTS line."
}

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  throw 'Docker CLI not found. Install Docker Desktop with the Docker Compose plugin, then rerun this script.'
}

if (-not (Test-Path '.env')) {
  Copy-Item '.env.example' '.env'
  Write-Host 'Created .env from .env.example. These are local development credentials only.' -ForegroundColor Yellow
}

Write-Host 'Starting local infrastructure...' -ForegroundColor Cyan
docker compose up -d mysql-app mysql-audit redis minio clamav

Write-Host 'Installing JavaScript dependencies...' -ForegroundColor Cyan
npm install

Write-Host 'Generating Prisma clients...' -ForegroundColor Cyan
npm run prisma:generate

Write-Host ''
Write-Host 'Setup steps completed.' -ForegroundColor Green
Write-Host 'Next: open http://localhost:9001 and create the MinIO bucket named clutch-files.'
Write-Host 'Then apply the initial Prisma migrations after reviewing the schemas.'
Write-Host 'Run API: npm run dev:api'
Write-Host 'Run Web: npm run dev:web'
