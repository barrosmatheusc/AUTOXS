@echo off
setlocal EnableExtensions DisableDelayedExpansion
title AutoXS - Ligar Claude nas fotos
cd /d "%~dp0"
set "ANTHROPIC_API_KEY="
set "ANTHROPIC_AUTH_TOKEN="

echo ========================================
echo   CLAUDE ESCOLHENDO AS FOTOS
echo ========================================
echo.
echo Usa a sua assinatura do Claude. Nao usa API paga por credito.
echo.

echo [1/3] Procurando o Claude Code...
call :procurar
if defined CLAUDE_EXE goto login
echo Instalando pelo site oficial. Pode levar alguns minutos...
powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://claude.ai/install.ps1 | iex"
call :procurar
if not defined CLAUDE_EXE goto erroInstalar

:login
echo [OK] Claude Code encontrado.
echo.
echo [2/3] Conferindo o login...
"%CLAUDE_EXE%" auth status >nul 2>&1
if not errorlevel 1 goto testar
echo O navegador vai abrir. Entre com a conta da sua assinatura.
"%CLAUDE_EXE%" auth login --claudeai
if errorlevel 1 goto erroLogin

:testar
echo [OK] Login encontrado.
echo.
echo [3/3] Fazendo uma pergunta de teste...
set "AUTOXS_CLAUDE_BIN=%CLAUDE_EXE%"
node escolha-claude.js
if errorlevel 1 goto erroTeste
echo.
echo PRONTO. Feche e abra o AutoXS.
pause
exit /b 0

:procurar
set "CLAUDE_EXE="
if exist "%USERPROFILE%\.local\bin\claude.exe" set "CLAUDE_EXE=%USERPROFILE%\.local\bin\claude.exe"
if defined CLAUDE_EXE exit /b 0
for /f "delims=" %%C in ('where claude.exe 2^>nul') do if not defined CLAUDE_EXE set "CLAUDE_EXE=%%C"
exit /b 0

:erroInstalar
echo [ERRO] Nao foi possivel instalar o Claude Code. Confira a internet e tente de novo.
pause
exit /b 1

:erroLogin
echo [ERRO] O login nao foi concluido. Abra este arquivo de novo.
pause
exit /b 1

:erroTeste
echo O Claude nao ficou pronto. Leia a mensagem acima e abra este arquivo de novo.
pause
exit /b 1
