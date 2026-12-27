const { textoParaHtml } = require('./texto-para-html');
const { removerMarcadoresEditoriais } = require('./identificar-materia');
const ORIGEM = 'https://redacao.tribunaweb.com.br';
const { acompanharPublicacaoAdicao } = require('./acompanhar-publicacao-adicao');
const URL_ADICIONAR = ORIGEM + '/news/add';
const normalizar = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
// Inputs do CMS têm uma linha; a revisão permite colar texto com quebras.
// Preserva letras, acentos e caixa, normalizando apenas espaços e Unicode.
const linhaUnica = s => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim();
function removerPrefixoAtualizacao(titulo) {
  return String(titulo || '').replace(/^\s*atualiza[çc][ãa]o\s*[—–:|-]+\s*/iu, '').trim();
}
function validarCampos(entrada) {
  const nomes = ['categoria','data','titulo','chapeu','bigode','redacao','autor','imagem','imagemNome','legendaImagem','creditoImagem','portais','tags','tipoRadar','cidade'];
  const obrigatorios = ['categoria','data','titulo','chapeu','bigode','redacao','autor','imagem'];
  if (!entrada || obrigatorios.some(k => typeof entrada[k] !== 'string') || nomes.some(k => entrada[k] !== undefined && typeof entrada[k] !== 'string'))
    throw new Error('Confira os campos da matéria antes de enviar ao formulário.');
  const campos = Object.fromEntries(nomes.map(k => [k, String(entrada[k] || '').trim() ? String(entrada[k]) : '']));
  // Proteção final para rascunhos criados antes da correção do identificador.
  campos.redacao = removerMarcadoresEditoriais(campos.redacao).trim();
  for (const chave of ['categoria', 'titulo', 'chapeu', 'bigode', 'autor', 'imagemNome', 'legendaImagem', 'creditoImagem', 'portais', 'tags', 'tipoRadar', 'cidade']) campos[chave] = linhaUnica(campos[chave]);
  // Garante a caixa alta no formulário mesmo após uma edição manual na revisão.
  campos.chapeu = campos.chapeu.trim().toLocaleUpperCase('pt-BR');
  // O aviso de atualização vem do e-mail da redação e não vai para o título publicado.
  campos.titulo = removerPrefixoAtualizacao(campos.titulo);
  if (nomes.some(k => campos[k].length > 120000)) throw new Error('A matéria ultrapassou o tamanho permitido.');
  formatarData(campos.data);
  return campos;
}
function formatarData(valor) {
  if (!String(valor).trim()) return '';
  const p = String(valor).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!p) throw new Error('Confira a data de publicação.');
  const [,a,m,d,h,min,seg='0'] = p;
  const data = new Date(Date.UTC(+a,+m-1,+d,+h,+min,+seg));
  if (data.getUTCFullYear()!==+a || data.getUTCMonth()!==+m-1 || data.getUTCDate()!==+d || +h>23 || +min>59 || +seg>59) throw new Error('Confira a data de publicação.');
  return d + '/' + m + '/' + a + ' ' + h + ':' + min + ':' + seg.padStart(2,'0');
}
async function selecionarPortais(aba, indicados = '') {
  const portais = [
    { nome: 'Tribuna do Agreste', rotulo: /\bTribuna\s+do\s+Agreste\b/i },
    { nome: 'Tribuna do Sertão', rotulo: /\bTribuna\s+do\s+Sert[aã]o\b/i }
  ];
  const caixas = [];
  for (const portal of portais) {
    // Localiza pelo nome do portal, sem depender da ordem ou de códigos numéricos.
    const caixa = aba.getByLabel(portal.rotulo).and(aba.locator('input[type="checkbox"]'));
    if (await caixa.count() !== 1) throw new Error('Não foi possível identificar a caixa do portal ' + portal.nome + '. Confira os portais no formulário.');
    caixas.push({ caixa, nome: portal.nome });
  }
  const texto = normalizar(indicados);
  const definidos = texto ? new Set(portais.filter(portal => portal.rotulo.test(indicados)).map(portal => portal.nome)) : null;
  if (texto && !definidos.size) throw new Error('Os portais informados não correspondem a Tribuna do Sertão ou Tribuna do Agreste. Confira na revisão.');
  for (const { caixa, nome } of caixas) {
    try {
      const marcar = !definidos || definidos.has(nome);
      if (marcar) await caixa.check(); else await caixa.uncheck();
      if (await caixa.isChecked() !== marcar) throw new Error('Portal não selecionado.');
    } catch {
      throw new Error('Não foi possível marcar o portal ' + nome + '. Confira a caixa no formulário.');
    }
  }
}
async function preencherCampos(aba, entrada) {
  const campos = validarCampos(entrada);
  const avisos = [];
  const categoria = aba.locator('#inp_category_id');
  await categoria.waitFor({state:'attached'});
  const opcoes = await categoria.locator('option').evaluateAll(os => os.map(o => ({valor:o.value, texto:o.textContent.trim()})));
  let categoriaSelecionada = '';
  if (campos.categoria) {
    const candidatas = opcoes.filter(o => o.valor && normalizar(o.texto) === normalizar(campos.categoria));
    if (candidatas.length !== 1) throw new Error('A categoria “' + campos.categoria + '” não existe ou está ambígua no site. Use Alterar na revisão. Categorias disponíveis: ' + opcoes.filter(o=>o.valor).map(o=>o.texto).join(', ') + '.');
    await categoria.selectOption({value:candidatas[0].valor});
    categoriaSelecionada = candidatas[0].texto;
  } else {
    // Não escolhe uma categoria por conta própria quando a revisão estiver em branco.
    await categoria.selectOption(opcoes.some(o => o.valor === '') ? {value:''} : []);
  }
  for (const [id,chave] of [['#inp_title','titulo'],['#inp_hat','chapeu'],['#inp_subtitle','bigode'],['#inp_author','autor']]) {
    const campo = aba.locator(id); await campo.fill(campos[chave]);
    await campo.blur();
    const recebido = await campo.evaluate(e => ({ valor: e.value, limite: e.maxLength }));
    if (linhaUnica(recebido.valor) !== campos[chave]) {
      const detalhe = 'Na revisão: ' + JSON.stringify(campos[chave]) + '. No site: ' + JSON.stringify(recebido.valor) + '.';
      const limite = recebido.limite >= 0 ? ' O campo informa um limite de ' + recebido.limite + ' caracteres.' : '';
      // A publicação continua manual. Uma divergência de autor ou bigode não impede
      // preencher o corpo, a data e os portais, mas precisa ficar visível.
      if (chave === 'autor' || chave === 'bigode') avisos.push('Confira o ' + chave + ' antes de publicar. ' + detalhe + limite);
      else throw new Error('O site não aceitou o conteúdo completo de ' + chave + '. ' + detalhe + limite);
    }
  }
  const fonte = aba.locator('.rx-source');
  const alternar = aba.locator('a[data-command="source.toggle"]');
  if (!await fonte.isVisible()) await alternar.click();
  await fonte.waitFor({state:'visible'});
  const html = textoParaHtml(campos.redacao);
  await fonte.fill(html);
  if (await fonte.evaluate(e=>e.value) !== html) throw new Error('A redação não foi preenchida por completo.');
  await alternar.click();
  await aba.locator('.rx-editor[contenteditable="true"]').waitFor({state:'visible'});
  // O editor sincroniza o conteúdo no textarea usado pelo formulário quando sai do modo HTML.
  const textoEditor = await aba.locator('.rx-editor').innerText();
  if (campos.redacao && !textoEditor.trim()) throw new Error('O editor do site ficou vazio. Confira a redação.');
  const data = aba.locator('#inp_publish_date');
  // O calendário do site retira o foco do input ao clicar; preenche sem abri-lo.
  await data.evaluate((e,valor) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
    setter.call(e,valor);
    e.dispatchEvent(new Event('input',{bubbles:true}));
    e.dispatchEvent(new Event('change',{bubbles:true}));
  }, formatarData(campos.data));
  if (await data.evaluate(e=>e.value) !== formatarData(campos.data)) throw new Error('Confira a data no formulário do site.');
  await selecionarPortais(aba, campos.portais);
  if (campos.imagem.trim()) avisos.push('Imagem indicada na revisão: selecione o arquivo correspondente na Imagem de Destaque.');
  return { envioManual:true, categoria:categoriaSelecionada, avisos };
}
function criarEnvioIndividual(context, garantirLogin, prepararFotos, criarAba, aoEvento) {
  let abaAdicionar = null;
  let ultimoEnvio = null;
  // Abas com matéria preenchida cuja postagem ainda não foi confirmada: ficam
  // abertas e acompanhadas até o operador publicar. Reaproveitar uma delas
  // apagaria o formulário e deixaria a matéria fora da Seleção de Links.
  const aguardandoPostagem = new Map();
  const MAXIMO_AGUARDANDO = 3;
  const abertas = new Set();
  async function novaAba() {
    const aba = await criarAba();
    abertas.add(aba);
    aba.once('close', () => abertas.delete(aba));
    return aba;
  }
  async function obterAba() {
    if (!abaAdicionar || abaAdicionar.isClosed()) {
      abaAdicionar = await novaAba();
      ultimoEnvio = null;
    }
    return abaAdicionar;
  }
  // O acompanhamento de cada aba sai da espera quando a postagem é confirmada.
  async function acompanharPostagem(aba, dados) {
    const parar = await acompanharPublicacaoAdicao(aba, dados, async evento => {
      if (evento.tipo === 'concluido') aguardandoPostagem.delete(aba);
      return aoEvento(evento);
    });
    aguardandoPostagem.set(aba, { parar, titulo:dados.campos.titulo || 'sem título' });
    aba.once('close', () => aguardandoPostagem.delete(aba));
  }
  async function abrirFormulario(aba) {
    await aba.goto(ORIGEM, {waitUntil:'domcontentloaded'});
    if (!await garantirLogin(aba)) throw new Error('Não foi possível entrar no site. Confira o acesso configurado.');
    await aba.goto(URL_ADICIONAR, {waitUntil:'domcontentloaded'});
    await aba.locator('#inp_title').waitFor({state:'visible'});
  }
  const enviar = async (entrada, log = async()=>{}) => {
    const campos = validarCampos(entrada.campos);
    const id = entrada.id;
    if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{1,100}$/.test(id)) throw new Error('Identifique a matéria novamente para preencher o site.');
    const conteudo = JSON.stringify(campos);
    let reutilizada = abaAdicionar !== null && !abaAdicionar.isClosed();
    let aba = await obterAba();
    if (ultimoEnvio && ultimoEnvio.id === id && ultimoEnvio.concluido && ultimoEnvio.conteudo === conteudo && aba.url() === URL_ADICIONAR) {
      const titulo = aba.locator('#inp_title');
      if (await titulo.count() === 1 && await titulo.evaluate(e => e.value) === campos.titulo) {
        entrada.aoAbrir?.(aba);
        await selecionarPortais(aba, campos.portais);
        await aba.bringToFront();
        return { ...ultimoEnvio.resultado, reutilizada:true };
      }
    }
    // A aba só é reaproveitada quando a matéria anterior já foi postada. Se ela
    // ainda espera a postagem, continua aberta e acompanhada, e esta matéria vai
    // para outra aba; passando do limite de abas à espera, a atual cede o lugar.
    const esperando = aguardandoPostagem.get(aba);
    if (entrada.podeUsar) {
      // Fila do celular: nunca toma o lugar de uma matéria ainda não enviada.
      // Aproveita uma aba já livre ou abre outra.
      const serve = p => !p.isClosed() && !aguardandoPostagem.has(p) && entrada.podeUsar(p);
      if (!serve(aba)) {
        const vaga = [...abertas].find(serve);
        reutilizada = Boolean(vaga);
        aba = abaAdicionar = vaga || await novaAba();
      }
    } else if (esperando) {
      if (aguardandoPostagem.size < MAXIMO_AGUARDANDO) {
        abaAdicionar = await novaAba();
        aba = abaAdicionar;
        reutilizada = false;
      } else {
        await log(`A matéria “${esperando.titulo}”, ainda não postada, será substituída nesta aba.`);
        esperando.parar();
        aguardandoPostagem.delete(aba);
      }
    }
    const registro = {id,concluido:false,conteudo};
    ultimoEnvio = registro;
    // Quem pediu fica sabendo em qual aba a matéria está sendo preenchida.
    entrada.aoAbrir?.(aba);
    await log(reutilizada ? 'Abrindo um novo formulário na mesma aba…' : 'Abrindo Adicionar no site…');
    // Reabre Adicionar para limpar também foto, categoria e demais dados da matéria anterior.
    await abrirFormulario(aba);
    if (await aba.locator('#inp_title').evaluate(e=>e.value)) throw new Error('O formulário não está vazio. Confira a aba aberta.');
    await log('Preenchendo os campos da matéria…');
    registro.resultado = await preencherCampos(aba,campos);
    // Começa a vigiar o botão de postar logo após preencher os campos: a
    // escolha manual da foto pode demorar, e o operador pode postar antes de
    // o AutoXS perceber a foto escolhida. A vigia entra antes do registro no
    // histórico porque gravar leva alguns milissegundos, e uma postagem que
    // acontece fora do acompanhamento nunca chega à Seleção de Links.
    if (aoEvento) {
      try {
        await acompanharPostagem(aba, { id, campos });
        await aoEvento({ tipo:'preparado', id, campos });
      } catch (erro) {
        registro.resultado.avisos.push('O histórico não pôde acompanhar esta publicação: ' + erro.message);
      }
    }
    try {
      const foto = await prepararFotos(aba, { ...entrada, campos }, log);
      if (foto?.avisos?.length) registro.resultado.avisos.push(...foto.avisos);
      if (foto?.estado) registro.resultado.foto = foto;
    } catch (erro) {
      registro.resultado.avisos.push('FOTO PENDENTE — ' + (erro.message || 'não foi possível preparar a imagem de destaque.'));
    }
    registro.concluido = true;
    await aba.evaluate(avisos => {
      const aviso=document.createElement('div'); aviso.id='autoxs-aviso-envio'; aviso.setAttribute('role','status');
      aviso.textContent='AUTOXS — Confira os campos e clique no botão de enviar do site quando quiser publicar a matéria.' + (avisos.length ? ' ' + avisos.join(' ') : '');
      aviso.style.cssText='position:fixed;bottom:18px;left:18px;right:18px;z-index:2147483647;padding:16px;background:#193c2a;color:#fff;border:1px solid #a2edc5;border-radius:12px;font:14px Segoe UI;pointer-events:none';
      document.body.appendChild(aviso);
    }, registro.resultado.avisos).catch(() => {});
    // O formulario ja esta preenchido: estes ultimos passos sao so de conforto.
    // Se a materia ja foi postada (a pagina mudou) ou a aba ficou em segundo
    // plano, nao podem virar erro nem devolver a materia ao painel.
    await aba.bringToFront().catch(() => {});
    await aba.evaluate(() => document.querySelector('#inp_title')?.scrollIntoView({block:'center'})).catch(() => {});
    return registro.resultado;
  };
  enviar.listarCategorias = async () => {
    const aba = await obterAba();
    // Lê o formulário já aberto sem apagar uma matéria que esteja sendo editada.
    if (new URL(aba.url()).origin !== ORIGEM || await aba.locator('#inp_category_id').count() !== 1) {
      await abrirFormulario(aba);
    }
    const categoria = aba.locator('#inp_category_id');
    await categoria.waitFor({state:'attached'});
    const nomes = await categoria.locator('option').evaluateAll(os => os
      .filter(o => o.value && !o.disabled && !o.closest('optgroup')?.disabled)
      .map(o => o.textContent.trim()).filter(Boolean));
    if (!nomes.length) throw new Error('Não foi possível carregar as categorias do site. Tente novamente.');
    return [...new Set(nomes)];
  };
  return enviar;
}

function criarEnvioAoSite(context, garantirLogin, prepararFotos = async () => {}, criarAba = () => context.newPage(), aoEvento = null, opcoes = {}) {
  if (typeof context?.exposeBinding === 'function') {
    require('./captura-ponte').instalarCaptura(context, opcoes.pastaCaptura)
      .catch(erro => console.warn('[CAPTURA] Não foi possível instalar a caixa de entrada:', erro.message));
  }
  // Os paineis preenchem em paralelo; so o login e feito um de cada vez.
  let filaLogin = Promise.resolve();
  const loginSerializado = aba => {
    const resultado = filaLogin.then(() => garantirLogin(aba));
    filaLogin = resultado.catch(() => {});
    return resultado;
  };
  const espacos = new Map();
  function obterEspaco(numero) {
    // 'celular' é o espaço próprio do controle remoto, com aba separada.
    if (numero !== 'celular' && (!Number.isInteger(numero) || numero < 1 || numero > 4)) throw new Error('Escolha um dos quatro espaços de adição.');
    if (!espacos.has(numero)) {
      espacos.set(numero, criarEnvioIndividual(context, loginSerializado, prepararFotos, criarAba, aoEvento));
    }
    return espacos.get(numero);
  }
  const enviar = (entrada, log) => obterEspaco(entrada.espaco ?? 1)(entrada, log);
  enviar.listarCategorias = (numero = 1) => obterEspaco(numero).listarCategorias();
  return enviar;
}
module.exports = { preencherCampos, criarEnvioAoSite, formatarData, validarCampos, removerPrefixoAtualizacao };
