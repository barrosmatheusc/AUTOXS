# Prepara um PC Windows na nuvem para rodar o AutoXS. Sem acentos de proposito
# (o Windows PowerShell 5.1 le este arquivo como ANSI).
$ErrorActionPreference = 'Stop'
$pasta = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $pasta

function Test-Programa($nome) { [bool](Get-Command $nome -ErrorAction SilentlyContinue) }

$faltando = @()
if (-not (Test-Programa 'node')) { $faltando += 'Node.js LTS  -> https://nodejs.org' }
if (-not (Test-Programa 'git'))  { $faltando += 'Git          -> https://git-scm.com/download/win' }
if (-not ((Test-Programa 'tailscale') -or (Test-Path "$env:ProgramFiles\Tailscale\tailscale.exe"))) {
    $faltando += 'Tailscale    -> https://tailscale.com/download/windows'
}
if ($faltando.Count) {
    Write-Host 'Instale os programas abaixo e abra este instalador novamente:'
    $faltando | ForEach-Object { Write-Host "  $_" }
    exit 1
}

Write-Host 'Instalando os componentes do AutoXS...'
& npm.cmd ci --ignore-scripts
if ($LASTEXITCODE) { throw 'O npm falhou. Veja a mensagem acima.' }
& npx.cmd playwright install chromium
if ($LASTEXITCODE) { throw 'Nao foi possivel baixar o navegador.' }

if (-not (Test-Path '.env')) {
    Copy-Item '.env.example' '.env'
    Write-Host 'Criado o arquivo .env.'
}
$linhas = @(Get-Content '.env' -Encoding UTF8 | Where-Object { $_ -notmatch '^\s*AUTOXS_CELULAR_SO_TAILSCALE\s*=' })
$linhas += 'AUTOXS_CELULAR_SO_TAILSCALE=1'
[IO.File]::WriteAllLines((Join-Path $pasta '.env'), $linhas, (New-Object Text.UTF8Encoding $false))

# Abre o AutoXS sozinho quando o usuario entra no Windows.
$atalho = Join-Path ([Environment]::GetFolderPath('Startup')) 'AutoXS.lnk'
$link = (New-Object -ComObject WScript.Shell).CreateShortcut($atalho)
$link.TargetPath = Join-Path $pasta 'AUTOXS.bat'
$link.WorkingDirectory = $pasta
$link.Save()

# O computador nao pode dormir, senao o celular perde o acesso.
& powercfg.exe /change standby-timeout-ac 0
& powercfg.exe /change hibernate-timeout-ac 0

Write-Host ''
Write-Host 'Pronto. Falta somente:'
Write-Host '  1) preencher TRIBUNA_EMAIL e TRIBUNA_SENHA no arquivo .env (vai abrir agora);'
Write-Host '  2) entrar no Tailscale neste PC e no celular, com a mesma conta;'
Write-Host '  3) abrir o AUTOXS.bat e criar usuario e senha no botao do celular (veja o NUVEM.md).'
Start-Process notepad.exe (Join-Path $pasta '.env')
