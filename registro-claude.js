// Anota em claude-fotos.log o que o Claude escolheu e por quê, só neste computador.
const fs = require('node:fs');
const path = require('node:path');

const LIMITE = 300 * 1024;

function criarRegistroClaude(arquivo = path.join(__dirname, 'claude-fotos.log')) {
  try { if (fs.statSync(arquivo).size > LIMITE) fs.unlinkSync(arquivo); } catch { /* ainda não existe */ }
  return mensagem => {
    try { fs.appendFileSync(arquivo, `${new Date().toISOString()} ${String(mensagem).replace(/\s+/g, ' ').slice(0, 500)}\n`); }
    catch { /* o registro nunca atrapalha a escolha */ }
  };
}

module.exports = { criarRegistroClaude };
