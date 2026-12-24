// Pasta dos vídeos escolhida pelo celular. A janela de pastas do Windows só
// aparece no computador, então aqui as pastas são listadas para a tela do celular.
// A escolha fica nas mesmas preferências usadas pelo computador.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { criarPreferenciasAutoXS } = require('./preferencias-autoxs');
const { pastaDownloadsWindows } = require('./gerador-videos-processamento');

const ehPasta = async caminho => Boolean((await fs.stat(caminho).catch(() => null))?.isDirectory());
// Unidade de rede desligada pode demorar a responder.
const semDemora = (promessa, limite = 1500) => {
  let espera;
  return Promise.race([promessa, new Promise(r => { espera = setTimeout(r, limite, false); })]).finally(() => clearTimeout(espera));
};

function criarPastasVideos({ preferencias = criarPreferenciasAutoXS(), downloads = pastaDownloadsWindows,
  casa = os.homedir(), windows = process.platform === 'win32' } = {}) {
  // Só unidades deste computador, nunca um endereço de rede digitado à mão.
  function validar(caminho) {
    const texto = String(caminho || '');
    if (texto.includes('\0') || !path.isAbsolute(texto) || (windows && !/^[a-z]:[\\/]/i.test(texto)))
      throw new Error('Escolha uma pasta da lista.');
    return path.resolve(texto);
  }

  async function inicio() {
    const comuns = [['Downloads', await downloads().catch(() => path.join(casa, 'Downloads'))],
      ['Vídeos', path.join(casa, 'Videos')], ['Área de Trabalho', path.join(casa, 'Desktop')],
      ['Área de Trabalho (OneDrive)', path.join(casa, 'OneDrive', 'Desktop')], ['Documentos', path.join(casa, 'Documents')]];
    const unidades = windows ? [...'CDEFGHIJKLMNOPQRSTUVWXYZ'].map(letra => [`Disco ${letra}:`, `${letra}:\\`]) : [['Disco', '/']];
    const todas = await Promise.all([...comuns, ...unidades].map(async ([nome, caminho]) =>
      await semDemora(ehPasta(caminho)) ? { nome, caminho } : null));
    return { caminho:'', acima:null, pastas:todas.filter(Boolean) };
  }

  async function listar(caminho) {
    if (!caminho) return inicio();
    const atual = validar(caminho);
    let itens;
    try { itens = await fs.readdir(atual, { withFileTypes:true }); }
    catch { throw new Error('Não foi possível abrir essa pasta no computador.'); }
    const acima = path.dirname(atual);
    return { caminho:atual, acima:acima === atual ? '' : acima,
      pastas:itens.filter(item => item.isDirectory() && !/^[.$]/.test(item.name))
        .map(item => ({ nome:item.name, caminho:path.join(atual, item.name) }))
        .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR', { numeric:true })) };
  }

  async function salvar(caminho) {
    const pasta = validar(caminho);
    if (!await ehPasta(pasta)) throw new Error('Essa pasta não existe mais no computador.');
    // Descobre agora, e não no fim do download, se o Windows deixa gravar nela.
    try { await fs.rmdir(await fs.mkdtemp(path.join(pasta, 'autoxs-'))); }
    catch { throw new Error('O Windows não deixa gravar nessa pasta. Escolha outra.'); }
    await preferencias.salvar({ ...await preferencias.ler(), pastaVideos:pasta });
    return { pasta };
  }

  async function criar(dentro, nome) {
    const limpo = String(nome || '').trim();
    if (!limpo || limpo.length > 80 || /[<>:"/\\|?*\u0000-\u001f]/.test(limpo) || /^\.|\.$/.test(limpo))
      throw new Error('Use um nome de pasta simples, sem / \\ : * ? " < > |.');
    const pasta = path.join(validar(dentro), limpo);
    try { await fs.mkdir(pasta); }
    catch (erro) { throw new Error(erro.code === 'EEXIST' ? 'Já existe uma pasta com esse nome.' : 'O Windows não deixou criar a pasta aqui.'); }
    return listar(pasta);
  }

  return { listar, salvar, criar, atual:async () => ({ pasta:(await preferencias.ler()).pastaVideos || await downloads() }) };
}

module.exports = { criarPastasVideos };
