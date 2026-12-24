// Abre a página inicial do painel interno do site, já com o login feito,
// para o que não é matéria: menu, cadastros e outras telas do CMS.
const URL_PAINEL = 'https://redacao.tribunaweb.com.br/';

// Sem um ouvinte, o Playwright responde "cancelar" sozinho às perguntas do
// site ("Deseja excluir?"). Com ele, a pergunta fica na tela para a pessoa.
function deixarPerguntas(pagina) {
  pagina.on('dialog', () => {});
  pagina.on('popup', deixarPerguntas);
}

function criarPainelSite({ criarAba, garantirLogin, url = URL_PAINEL, espera = 1500 }) {
  let aba = null;
  let abrindo = null;

  async function abrirNova() {
    const nova = await criarAba();
    deixarPerguntas(nova);
    aba = nova;
    await nova.bringToFront();
    const ir = () => nova.goto(url, { waitUntil:'domcontentloaded', timeout:60000 });
    try { await ir(); }
    catch (erro) {
      if (nova.isClosed()) throw new Error('A aba do site foi fechada antes de abrir.');
      await nova.close().catch(() => {});
      throw new Error(erro.name === 'TimeoutError' ? 'O site demorou para responder. Tente de novo.'
        : 'Não foi possível abrir o site. Confira a internet e tente de novo.');
    }
    await nova.waitForTimeout(espera);
    const antes = nova.url();
    // A aba continua aberta no login para a pessoa entrar à mão.
    if (!await garantirLogin(nova).catch(() => false)) throw new Error('O site abriu, mas o login não foi concluído. Entre na aba que ficou aberta.');
    if (nova.url() !== antes) await ir();
  }

  // Aba já aberta só vem para a frente: recarregar perderia o que está sendo editado.
  return async function abrir() {
    if (abrindo) return abrindo;
    if (aba && !aba.isClosed()) return aba.bringToFront();
    abrindo = abrirNova().finally(() => { abrindo = null; });
    return abrindo;
  };
}

module.exports = { criarPainelSite, URL_PAINEL };
