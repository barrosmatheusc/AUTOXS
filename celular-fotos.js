// Banco de imagens no celular: miniaturas e um toque para escolher. A legenda
// passa a ser o título da matéria, só nesta matéria; o padrão da foto no banco
// e o crédito existente não mudam.
const { listarFotosAcervo, enviarESelecionar, selecionarPorId, abrirAcervo, editarMetadadosLocais } = require('./foto-cms-adicao');
const { extrairTermoBusca } = require('./termo-busca');
const { criarMiniaturas } = require('./celular-imagem');

const POR_PAGINA = 30;
// Três por linha numa tela de celular de alta definição.
const LARGURA_MINIATURA = 400;
const CAMPO_TITULO = '#inp_title, input[name="title"]';

async function lerTitulo(aba) {
  const campo = aba.locator(CAMPO_TITULO).filter({ visible:true });
  return await campo.count() === 1 ? (await campo.inputValue()).trim() : '';
}

// Lê a legenda e o crédito na janela "Atualizar Dados da Imagem" e fecha sem
// salvar. Devolve null quando não dá para ler; nada é alterado no site.
async function lerDadosFoto(aba) {
  const modal = aba.locator('#inpModalImagemBox');
  const lapis = aba.locator('form .card button[data-type="image"]');
  // Janela já aberta: alguém está mexendo nela no computador.
  if (await lapis.count() !== 1 || await modal.isVisible()) return null;
  const abriu = await lapis.click({ timeout:5000 }).then(() => modal.waitFor({ state:'visible', timeout:10000 })).then(() => true, () => false);
  if (!abriu) return null;
  try {
    const ler = async () => ({ legenda:(await modal.locator('#inpModalImagemBoxLegenda').inputValue({ timeout:2000 })).trim(),
      credito:(await modal.locator('#inpModalImagemBoxCreditos').inputValue({ timeout:2000 })).trim() });
    let lido = await ler();
    // O site pode preencher os campos um instante depois de abrir a janela.
    for (let i = 0; i < 4 && !(lido.legenda && lido.credito); i++) { await aba.waitForTimeout(250); lido = await ler(); }
    return lido;
  } catch { return null; }
  finally { await fecharSemSalvar(modal); }
}

async function fecharSemSalvar(modal) {
  const fechar = modal.locator('button.btn-close, [data-bs-dismiss="modal"], [data-dismiss="modal"], button')
    .filter({ hasNotText:/salvar/i }).and(modal.locator('.btn-close, [data-bs-dismiss="modal"], [data-dismiss="modal"], :text-matches("^\\s*(cancelar|fechar|close)\\s*$", "i")'));
  // Durante a animação de abertura o site ignora o clique; por isso repete.
  for (let i = 0; i < 5; i++) {
    await fechar.first().click({ timeout:1500 }).catch(() => {});
    if (await modal.waitFor({ state:'hidden', timeout:1000 }).then(() => true, () => false)) return;
  }
  throw new Error('A janela de legenda da foto ficou aberta no computador. Feche-a sem salvar e tente de novo.');
}

async function buscarFotos(aba, { termo, inicio = 0 } = {}) {
  const titulo = await lerTitulo(aba);
  if (!titulo) throw new Error('Essa aba não tem uma matéria com título.');
  const acervo = await abrirAcervo(aba);
  if (!acervo.ok) throw new Error(acervo.mensagem);
  // 100 por página, como na busca do computador.
  const exibir = acervo.dialog.locator('select[name$="_length"], .dataTables_length select, .dt-length select').filter({ visible:true });
  // Repetir a opção já marcada faria o site buscar tudo outra vez.
  if (await exibir.count() === 1 && await exibir.inputValue() !== '100') await exibir.selectOption({ label:'100' }).catch(() => {});
  const usado = typeof termo === 'string' ? termo : extrairTermoBusca(titulo);
  const lista = await listarFotosAcervo(aba, usado);
  if (!lista.ok) throw new Error(lista.mensagem);
  const primeiro = Math.max(0, Number(inicio) || 0);
  const itens = lista.itens.slice(primeiro, primeiro + POR_PAGINA);
  const imagens = await criarMiniaturas(aba, itens.map(item => item.url), LARGURA_MINIATURA);
  const fotos = itens.map((item, i) => ({ id:item.id, nome:item.nome, imagem:imagens[i] }));
  return { titulo, termo:usado, fotos, total:lista.itens.length };
}

async function escolherFoto(aba, { fotoId, nome, credito } = {}) {
  const titulo = await lerTitulo(aba);
  if (!titulo) throw new Error('Essa aba não tem uma matéria com título.');
  const acervo = await abrirAcervo(aba);
  if (!acervo.ok) throw new Error(acervo.mensagem);
  const selecao = await selecionarPorId(aba, acervo.dialog, fotoId, { nome });
  if (!selecao.ok) throw new Error(selecao.mensagem);
  return porLegenda(aba, titulo, credito);
}

// Envia ao banco de imagens uma foto do celular e já a usa nesta matéria.
async function enviarFoto(aba, { caminho, credito } = {}) {
  const titulo = await lerTitulo(aba);
  if (!titulo) throw new Error('Essa aba não tem uma matéria com título.');
  const envio = await enviarESelecionar(aba, caminho);
  if (!envio.ok) throw new Error(envio.mensagem);
  return porLegenda(aba, titulo, credito);
}

async function porLegenda(aba, titulo, credito) {
  const edicao = await editarMetadadosLocais(aba, { legenda:titulo, credito:credito || null, atualizarGlobal:false });
  return { legenda:edicao.ok ? titulo : '', aviso:edicao.ok ? '' : 'Foto escolhida, mas confira a legenda: ' + edicao.mensagem };
}

module.exports = { buscarFotos, escolherFoto, enviarFoto, lerTitulo, lerDadosFoto };
