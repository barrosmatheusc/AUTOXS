// Janelas do Windows para escolher pasta ou arquivo.
// O PowerShell não pode ser iniciado com windowsHide: o Windows repassa esse
// "oculto" para a primeira janela do programa, que é justamente a de escolha.
// A janela dona fica sempre por cima, senão a escolha abre atrás do navegador.
const { spawn } = require('node:child_process');

const PREPARO = "$ErrorActionPreference='Stop'; try{[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false)}catch{}; " +
  'Add-Type -AssemblyName System.Windows.Forms; Add-Type -AssemblyName System.Drawing; ' +
  "$dona=New-Object System.Windows.Forms.Form; $dona.Text='AutoXS'; $dona.TopMost=$true; $dona.ShowInTaskbar=$false; " +
  "$dona.FormBorderStyle='None'; $dona.StartPosition='CenterScreen'; $dona.Opacity=0; " +
  '$dona.Size=New-Object System.Drawing.Size(1,1); $dona.Show(); $dona.Activate(); ';
const PASTA = '$d=New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description=$env:AUTOXS_JANELA; $d.ShowNewFolderButton=$true; ' +
  '$r=$d.ShowDialog($dona); $dona.Close(); if($r -eq [System.Windows.Forms.DialogResult]::OK){[Console]::Out.Write($d.SelectedPath)}';
const SALVAR = "$d=New-Object System.Windows.Forms.SaveFileDialog; $d.Filter='Arquivo JSON (*.json)|*.json'; " +
  '$d.FileName=$env:AUTOXS_JANELA; $d.OverwritePrompt=$true; ' +
  '$r=$d.ShowDialog($dona); $dona.Close(); if($r -eq [System.Windows.Forms.DialogResult]::OK){[Console]::Out.Write($d.FileName)}';

function abrirJanela(comando, texto, { iniciar = spawn, plataforma = process.platform } = {}) {
  if (plataforma !== 'win32') return Promise.reject(new Error('Esta escolha está disponível somente no Windows.'));
  return new Promise((resolve, reject) => {
    const processo = iniciar('powershell.exe', ['-NoProfile', '-Sta', '-Command', PREPARO + comando],
      { windowsHide:false, stdio:['ignore', 'pipe', 'pipe'], env:{ ...process.env, AUTOXS_JANELA:texto } });
    let stdout = '', stderr = '';
    processo.stdout.setEncoding('utf8'); processo.stderr.setEncoding('utf8');
    processo.stdout.on('data', parte => { stdout += parte; });
    processo.stderr.on('data', parte => { stderr += parte; });
    processo.once('error', erro => reject(new Error(`Não foi possível abrir a janela do Windows: ${erro.message}`)));
    processo.once('close', codigo => codigo === 0 ? resolve(stdout.trim() || null)
      : reject(new Error(stderr.trim().split(/\r?\n/)[0] || 'Não foi possível abrir a janela do Windows.')));
  });
}

const escolherPastaWindows = opcoes => abrirJanela(PASTA, 'Escolha a pasta para o AutoXS', opcoes);
const escolherDestinoWindows = (nome, opcoes) => abrirJanela(SALVAR, nome, opcoes);

module.exports = { escolherPastaWindows, escolherDestinoWindows };
