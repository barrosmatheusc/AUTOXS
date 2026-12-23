// Guarda os erros inesperados em um arquivo para descobrir por que travou.
const fs = require('node:fs');
const path = require('node:path');

const ARQUIVO = path.join(__dirname, 'autoxs-erros.log');
const LIMITE = 500 * 1024;

function registrarErro(origem, erro, arquivo = ARQUIVO) {
  try {
    if (fs.existsSync(arquivo) && fs.statSync(arquivo).size > LIMITE) fs.renameSync(arquivo, arquivo + '.anterior.log');
    fs.appendFileSync(arquivo, `${new Date().toISOString()} [${origem}] ${erro?.stack || erro}\n`);
  } catch { /* Registrar nunca pode causar outra falha. */ }
}

// Sem isto, uma promessa esquecida (aba fechada no meio de uma ação) encerra o Node.
function protegerContraQuedas() {
  process.on('unhandledRejection', erro => {
    registrarErro('promessa', erro);
    console.warn('[AUTOXS] Erro ignorado para continuar aberto: ' + (erro?.message || erro));
  });
  process.on('uncaughtExceptionMonitor', erro => registrarErro('fatal', erro));
}

module.exports = { registrarErro, protegerContraQuedas };
