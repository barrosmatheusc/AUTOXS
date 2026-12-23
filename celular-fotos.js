// Banco de imagens no celular: miniaturas e um toque para escolher. A legenda
// passa a ser o título da matéria, só nesta matéria; o padrão da foto no banco
// e o crédito existente não mudam.
const { listarFotosAcervo, enviarESelecionar, selecionarPorId, abrirAcervo, editarMetadadosLocais, lerDadosFoto } = require('./foto-cms-adicao');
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

async function buscarFotos(aba, { termo, inicio = 0, titulo:informado, quantos = POR_PAGINA } = {}) {
  // Antes de preencher, o título ainda só existe no celular.
  const titulo = String(informado || '').trim() || await lerTitulo(aba);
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
  const itens = lista.itens.slice(primeiro, primeiro + quantos);
  const imagens = await criarMiniaturas(aba, itens.map(item => item.url), LARGURA_MINIATURA);
  const fotos = itens.map((item, i) => ({ id:item.id, nome:item.nome, imagem:imagens[i] }));
  return { titulo, termo:usado, fotos, total:lista.itens.length };
}

async function escolherFoto(aba, { fotoId, nome, credito, ilustrativa = false } = {}) {
  const titulo = await lerTitulo(aba);
  if (!titulo) throw new Error('Essa aba não tem uma matéria com título.');
  const acervo = await abrirAcervo(aba);
  if (!acervo.ok) throw new Error(acervo.mensagem);
  const selecao = await selecionarPorId(aba, acervo.dialog, fotoId, { nome });
  if (!selecao.ok) throw new Error(selecao.mensagem);
  return porLegenda(aba, legendaDoTitulo(titulo, ilustrativa), credito);
}

// Envia ao banco de imagens uma foto do celular e já a usa nesta matéria.
async function enviarFoto(aba, { caminho, credito } = {}) {
  const titulo = await lerTitulo(aba);
  if (!titulo) throw new Error('Essa aba não tem uma matéria com título.');
  const envio = await enviarESelecionar(aba, caminho);
  if (!envio.ok) throw new Error(envio.mensagem);
  return porLegenda(aba, titulo, credito);
}

// O leitor precisa saber quando a foto não é do fato noticiado.
const legendaDoTitulo = (titulo, ilustrativa) => ilustrativa ? `${titulo} (imagem ilustrativa)` : titulo;

async function porLegenda(aba, legenda, credito) {
  const edicao = await editarMetadadosLocais(aba, { legenda, credito:credito || null, atualizarGlobal:false });
  return { legenda:edicao.ok ? legenda : '', aviso:edicao.ok ? '' : 'Foto escolhida, mas confira a legenda: ' + edicao.mensagem };
}

module.exports = { buscarFotos, escolherFoto, enviarFoto, lerTitulo, lerDadosFoto, legendaDoTitulo };
