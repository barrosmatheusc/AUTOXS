@echo off
setlocal EnableExtensions DisableDelayedExpansion
title AutoXS - Instalar Download e Transcricao
set "AUTOXS_ENTROU=0"
pushd "%~dp0"
if errorlevel 1 goto erroPasta
set "AUTOXS_ENTROU=1"

echo ========================================
echo   DOWNLOAD E TRANSCRICAO - INSTALACAO
echo ========================================
echo.
echo Este instalador prepara somente o Download e Transcricao.
echo Ele nao altera o codigo do AutoXS e nao mexe no Git.
echo.

echo [1/5] Verificando a pasta da instalacao...
if not exist "gerador-videos\requirements.txt" goto erroPastaErrada
if not exist "gerador-videos-processamento.js" goto erroPastaErrada
echo [OK] Arquivos do modulo encontrados.
echo.

echo [2/5] Procurando o Python...
set "AUTOXS_PY="
py -3 --version >nul 2>&1
if not errorlevel 1 set "AUTOXS_PY=py -3"
if not defined AUTOXS_PY (
  python --version >nul 2>&1
  if not errorlevel 1 set "AUTOXS_PY=python"
)
if not defined AUTOXS_PY goto erroPython
for /f "delims=" %%V in ('%AUTOXS_PY% --version') do echo [OK] %%V encontrado.
echo.

echo [3/5] Preparando o ambiente isolado...
set "AUTOXS_VENV_PY=gerador-videos\.venv\Scripts\python.exe"
if exist "%AUTOXS_VENV_PY%" goto ambienteExistente
%AUTOXS_PY% -m venv "gerador-videos\.venv"
if errorlevel 1 goto erroAmbiente
if not exist "%AUTOXS_VENV_PY%" goto erroAmbiente
echo [OK] Ambiente criado em gerador-videos\.venv.
goto instalarComponentes

:ambienteExistente
echo [OK] O ambiente ja existe. Os componentes serao conferidos.

:instalarComponentes
echo.
echo [4/5] Instalando os componentes. Isto pode levar alguns minutos...
"%AUTOXS_VENV_PY%" -m pip install --upgrade pip
"%AUTOXS_VENV_PY%" -m pip install -r "gerador-videos\requirements.txt"
if errorlevel 1 goto erroComponentes
echo [OK] Componentes instalados.
echo.

echo [5/5] Conferindo o que foi instalado...
"%AUTOXS_VENV_PY%" -m yt_dlp --version
if errorlevel 1 goto erroConferencia
"%AUTOXS_VENV_PY%" -c "import faster_whisper"
if errorlevel 1 goto erroConferencia
"%AUTOXS_VENV_PY%" -c "import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())"
if errorlevel 1 goto erroConferencia
echo [OK] yt-dlp, Faster-Whisper e FFmpeg respondem.
echo.
echo ========================================
echo  Download e Transcricao pronto para uso
echo ========================================
echo.
echo Abra o AutoXS.bat e use o botao Download e Transcricao.
echo Na primeira transcricao, o modelo de voz e baixado uma unica vez.
goto fimSucesso

:erroPasta
echo [ERRO] Instalacao cancelada.
echo Motivo: nao foi possivel abrir a pasta deste BAT.
goto fimErro
:erroPastaErrada
echo [ERRO] Instalacao cancelada.
echo Motivo: este BAT deve ficar na mesma pasta do AUTOXS.bat.
echo A pasta gerador-videos nao foi encontrada aqui.
goto fimErro
:erroPython
echo [ERRO] Instalacao cancelada.
echo Motivo: o Python nao foi encontrado neste computador.
echo Instale o Python de python.org marcando "Add Python to PATH"
echo e abra este arquivo novamente.
goto fimErro
:erroAmbiente
echo [ERRO] Instalacao cancelada.
echo Motivo: nao foi possivel criar o ambiente em gerador-videos\.venv.
echo Veja a mensagem do Python acima.
goto fimErro
:erroComponentes
echo [ERRO] Instalacao incompleta.
echo Motivo: a instalacao dos componentes falhou. Veja o erro do pip acima.
echo Verifique a conexao com a internet e tente novamente.
goto fimErro
:erroConferencia
echo [ERRO] Instalacao incompleta.
echo Motivo: os componentes foram instalados, mas um deles nao respondeu.
echo Veja a mensagem acima antes de usar o Download e Transcricao.
goto fimErro

:fimSucesso
echo.
echo Pressione qualquer tecla para fechar.
pause >nul
if "%AUTOXS_ENTROU%"=="1" popd
exit /b 0
:fimErro
echo.
echo Pressione qualquer tecla para fechar.
pause >nul
if "%AUTOXS_ENTROU%"=="1" popd
exit /b 1
