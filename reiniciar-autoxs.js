// Reinício completo: fecha os navegadores do AutoXS, mesmo travados, e abre o
// AUTOXS.bat em uma janela nova. A janela preta atual termina sozinha.
const path = require('node:path');
const { spawn } = require('node:child_process');

const LIMITE_FECHAR = 15_000;
const LIMITE_FORCAR = 20_000;

const noLimite = (tarefa, ms) => {
  let relogio;
  return Promise.race([Promise.resolve().then(tarefa).then(() => true, () => false),
    new Promise(pronto => { relogio = setTimeout(pronto, ms, false); })]).finally(() => clearTimeout(relogio));
};

// Só navegadores abertos com os perfis desta instalação; o Chrome pessoal fica.
// Os perfis vão por variável de ambiente, sem montar texto de comando com eles.
const FECHAR_NAVEGADORES = `$perfis = $env:AUTOXS_PERFIS -split '\\|'
Get-CimInstance Win32_Process -Filter "Name='chrome.exe' OR Name='msedge.exe' OR Name='chromium.exe'" | Where-Object {
  $linha = $_.CommandLine
  $linha -and ($perfis | Where-Object { $linha.IndexOf($_, [StringComparison]::OrdinalIgnoreCase) -ge 0 })
} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;

function fecharNavegadores(perfis, iniciar = spawn) {
  return new Promise(pronto => {
    const processo = iniciar('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', FECHAR_NAVEGADORES],
      { stdio:'ignore', windowsHide:true, env:{ ...process.env, AUTOXS_PERFIS:perfis.join('|') } });
    processo.once('error', pronto);
    processo.once('close', pronto);
  });
}

// "cmd /c" faz a janela preta fechar junto com o AutoXS; com o "start" direto
// no .bat ela ficava aberta, e sobrava uma a cada reinício. "/normal" mostra a
// janela nova, já que esta etapa roda escondida.
function abrirDeNovo(pasta, iniciar = spawn) {
  const iniciador = path.join(pasta, 'AUTOXS.bat');
  iniciar('cmd.exe', ['/d', '/s', '/c', `"ping -n 3 127.0.0.1 >nul & start "AutoXS" /normal cmd.exe /d /c ""${iniciador}"""`],
    { cwd:pasta, detached:true, stdio:'ignore', windowsHide:true, windowsVerbatimArguments:true }).unref();
}

async function reiniciarAutoXS({ pasta, encerrar, perfis, sair = () => process.exit(0), iniciar = spawn, limiteFechar = LIMITE_FECHAR, limiteForcar = LIMITE_FORCAR }) {
  console.log('🔄 Reiniciando o AutoXS…');
  // Uma aba travada não pode impedir o AutoXS de voltar.
  if (!await noLimite(encerrar, limiteFechar)) console.warn('[AUTOXS] O navegador demorou a fechar e será encerrado.');
  await noLimite(() => fecharNavegadores(perfis, iniciar), limiteForcar);
  abrirDeNovo(pasta, iniciar);
  sair();
}

module.exports = { reiniciarAutoXS };
