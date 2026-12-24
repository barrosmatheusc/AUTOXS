const fs = require('node:fs/promises');
const { escolherDestinoWindows } = require('./janela-windows');

async function salvarExportacao(documento, escolher = nome => escolherDestinoWindows(nome)) {
  const nome = `AUTOXS_DADOS_${documento.dia}.json`;
  const destino = await escolher(nome);
  if (!destino) return { cancelado:true };
  if (!/\.json$/i.test(destino)) throw new Error('Escolha um arquivo com extensão .json.');
  try { await fs.writeFile(destino, JSON.stringify(documento, null, 2) + '\n', { encoding:'utf8', flag:'wx' }); }
  catch (erro) {
    if (erro.code === 'EEXIST') throw new Error('Esse arquivo já existe. Escolha outro nome para não sobrescrever uma exportação anterior.');
    throw erro;
  }
  return { cancelado:false, destino, registros:documento.registros?.length || 0,
    estatisticas:documento.estatisticas?.length || 0, links:documento.links?.length || 0 };
}
module.exports = { salvarExportacao };
