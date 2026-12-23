const path = require('node:path');
const { extrairTermoBusca } = require('./termo-busca');
const { criarPainelManual } = require('./painel-manual');
const { criarSessaoAtualizacaoDiscreta } = require('./sessao-atualizacao-discreta');
const { criarGrupoJanelas } = require('./janelas-trabalho');
const { confirmarSalvamento, acompanharEnvioManual } = require('./acompanhar-envio');
const { conferirCategoriaEsportes, mostrarConferenciaCategoria, ehCategoriaEsportiva } = require('./conferir-esportes');
const { selecionarPaginaListagem } = require('./pagina-listagem');
const { criarEnvioAoSite } = require('./preencher-materia');
const { criarPreferenciasAutoXS } = require('./preferencias-autoxs');
const { criarPreparadorFotos, criarSeletorFotosCms } = require('./foto-cms-adicao');
const { criarHistoricoProducao } = require('./historico-producao');
const { criarCompartilhamento } = require('./compartilhar-materias');
const { criarBuscadorLinks } = require('./painel-producao');
const { mostrarAjudaFotos } = require('./ajuda-fotos');
const { acompanharFotosAdicao } = require('./fotos-adicao');
const { instalarBotaoLegenda } = require('./botao-legenda');
const { instalarSugestoesChapeuCMS } = require('./sugestoes-chapeu-cms');
const { validarRequisitosDaMateria, instalarProtecaoEnvioCMS } = require('./requisitos-materia');
const { conferirArteDaSputnik } = require('./arte-sputnik');
const { prepararImagensAgenciaBrasil, analisarImagensAgenciaBrasil, extrairHtmlRequisicao } = require('./agencia-brasil-imagens');
const { lerCategoriaAtual, podeGerarImagemRJ, gerarImagemRJ, gerarImagemPorSolicitacao, imagemEmGeracao } = require('./imagem-rj');
const { carregarIntegracaoLocal } = require('./integracao-local');
const { criarControleCelular } = require('./celular');
const { protegerContraQuedas, registrarErro } = require('./registro-erros');
const { esperarListagemEstavel } = require('./espera-listagem');
const integracaoLocal = carregarIntegracaoLocal();
const filaHermes = integracaoLocal?.filaHermes;
const conferirCandidata = integracaoLocal?.conferirCandidata;
// Observação da escolha de foto. Independe de o Hermes estar ligado: o modo
// observador só anota o que o usuário escolheu, sem disparar nenhuma análise.
const memoriaVisual = integracaoLocal?.memoriaVisual || null;

const TITULO_LIMITE = 'Quanto foi o jogo Brasil x Japão hoje? Veja resultado dos gols';
const DATA_LIMITE = '14/10/2025';
const URL_NEWS = 'https://redacao.tribunaweb.com.br/news';
// O CMS pode apresentar data e horário juntos: 24/09/202617:32.
// A coleta e a conferência do lote devem aceitar o mesmo formato.
const PADRAO_DATA = /\b(\d{2})\/(\d{2})\/(\d{4})(?:\s*(\d{2}):(\d{2}))?\b/;
const categoriasCorrigidas = new WeakMap();

// A data confirma a matéria de referência; não filtra as demais matérias.
function converterData(texto) {
  const partes = String(texto).match(PADRAO_DATA);
  if (!partes) return null;
  const [, dia, mes, ano, hora = '0', minuto = '0'] = partes;
  const data = new Date(+ano, +mes - 1, +dia, +hora, +minuto);
  if (data.getFullYear() !== +ano || data.getMonth() !== +mes - 1 ||
      data.getDate() !== +dia || data.getHours() !== +hora || data.getMinutes() !== +minuto) return null;
  return data;
}

function ehMateriaLimite(titulo, dataTexto = '') {
  const simplificar = valor => normalizar(valor).replace(/×/g, 'x')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (!simplificar(titulo).includes(simplificar(TITULO_LIMITE))) return false;
  const data = String(dataTexto).match(PADRAO_DATA)?.[0].slice(0, 10);
  // Se a data não estiver legível, o título confirmado ainda protege o limite.
  return !data || data === DATA_LIMITE;
}

async function coletarMaterias(page, estado = {}) {
  // O lote é somente a página atualmente filtrada. A referência e tudo
  // abaixo dela ficam fora da fila, inclusive quando não têm link de edição.
  estado.limiteEncontrado = false;
  const diagnostico = { linhas:0, visiveis:0, linksUnicos:0, elegiveis:0,
    semLink:0, linksAmbiguos:0, foraDoCMS:0, repetidas:0 };
  estado.diagnostico = diagnostico;
  let linhas;
  for (const seletor of ['tr', '[role="row"]', '.list-group-item', '.card', '.row']) {
    const candidatos = page.locator(seletor);
    if (await candidatos.count() > 0) {
      linhas = candidatos;
      break;
    }
  }
  if (!linhas) return [];
  const materias = [];
  const vistas = new Set();
  const quantidade = await linhas.count();
  diagnostico.linhas = quantidade;
  for (let i = 0; i < quantidade; i++) {
    const linha = linhas.nth(i);
    if (!await linha.isVisible()) continue;
    diagnostico.visiveis++;
    const texto = await linha.innerText();
    const celulas = linha.locator('td');
    const titulo = await celulas.count() > 7
      ? (await celulas.nth(7).innerText()).trim()
      : texto.replace(/\s+/g, ' ').trim();
    const dataTexto = texto.match(PADRAO_DATA)?.[0];
    if (ehMateriaLimite(titulo, dataTexto)) {
      estado.limiteEncontrado = true;
      break;
    }
    // Na tabela do CMS, somente a coluna Ações contém o comando de edição.
    // Outros links da linha podem incluir "edit" e não pertencem à matéria.
    const acoes = await celulas.count() > 1 ? celulas.nth(1) : linha;
    const enderecos = await acoes.locator('a[href]').evaluateAll(elementos => elementos
      .map(a => a.getAttribute('href')).filter(Boolean));
    const urls = [...new Set(enderecos.flatMap(href => {
      try {
        const destino = new URL(href, page.url());
        return /^\/news\/(?:edit\/\d+|\d+\/edit)\/?$/i.test(destino.pathname)
          ? [destino.href] : [];
      }
      catch { return []; }
    }))];
    if (urls.length !== 1) {
      diagnostico[urls.length ? 'linksAmbiguos' : 'semLink']++;
      continue;
    }
    diagnostico.linksUnicos++;
    const url = urls[0];
    const destino = new URL(url);
    if (destino.origin !== new URL(URL_NEWS).origin || !destino.pathname.startsWith('/news/')) {
      diagnostico.foraDoCMS++;
      continue;
    }
    if (vistas.has(url)) { diagnostico.repetidas++; continue; }
    vistas.add(url);
    materias.push({ url, data: dataTexto, titulo });
    diagnostico.elegiveis++;
  }
  return materias;
}

async function abrirPesquisaImagem(aba, titulo = '', opcoes = {}) {
  // Prefere o título atual da edição; o título da listagem é a alternativa.
  const campoTitulo = aba.locator('input[name="title"], #inp_title').filter({ visible: true });
  if (await campoTitulo.count() === 1) titulo = (await campoTitulo.inputValue()).trim() || titulo;
  const campoSubtitulo = aba.locator('input[name="subtitle"], textarea[name="subtitle"], #inp_subtitle');
  const subtitulo = await campoSubtitulo.count() === 1 ? await campoSubtitulo.inputValue() : '';
  const dialogExistente = aba.getByRole('dialog', { name: /Imagem de Destaque/i });
  const jaAberto = await dialogExistente.isVisible();
  if (jaAberto && !opcoes.iniciarPesquisa) {
    await mostrarAjudaFotos(aba, dialogExistente, titulo, { subtitulo, gerarImagem: log => gerarImagemPorSolicitacao(aba, verificarImagemDestaque, log) });
    const pesquisaAtual = dialogExistente.getByRole('searchbox', { name: 'Pesquisar:' });
    return await pesquisaAtual.inputValue();
  }
  const termo = extrairTermoBusca(titulo);
  if (!jaAberto) {
    const mais = aba.getByRole('button', { name: '+', exact: true });
    if (await mais.count() < 2) throw new Error('Não foi possível identificar o botão da imagem destaque.');
    await mais.first().click();
  }
  const dialog = aba.getByRole('dialog', { name: /Imagem de Destaque/i });
  await dialog.waitFor({ state: 'visible', timeout: 10000 });
  // Ajusta somente a quantidade de fotos no modal, preservando a listagem de matérias.
  const exibir = dialog.getByRole('combobox', { name: /exibir/i })
    .or(dialog.locator('select[name$="_length"], .dataTables_length select, .dt-length select'))
    .filter({ visible: true });
  await exibir.waitFor({ state: 'visible', timeout: 10000 });
  await exibir.selectOption({ label: '100' });
  const pesquisar = dialog.getByRole('searchbox', { name: 'Pesquisar:' });
  await pesquisar.waitFor({ state: 'visible', timeout: 10000 });
  if (termo && !(await pesquisar.inputValue()).trim()) {
    await pesquisar.fill(termo);
    await pesquisar.press('Enter');
  }
  await pesquisar.focus();
  await mostrarAjudaFotos(aba, dialog, titulo, { subtitulo, gerarImagem: log => gerarImagemPorSolicitacao(aba, verificarImagemDestaque, log) });
  // Não seleciona fotos nem envia a matéria: o usuário revisa os resultados.
  return termo;
}

// LEITURA DA IMAGEM DE DESTAQUE — estrutural, passiva, sem palpite.
//
// Por que não serve varrer document.images: depois de um envio bem-sucedido o
// CMS navega para /news, a listagem. Ali o formulário não existe mais e a
// página está cheia de arte do tema. Foi assim que a primeira captura real
// gravou /assets/images/products/product-2.jpg.
//
// A âncora correta é a mesma que o resto do AutoXS já usa para legendar a
// foto: o cartão .card do formulário que fica ENTRE os dois botões "+" — o da
// imagem de destaque e o da galeria. Fora desse cartão, nada conta.
//
// A função roda dentro da página, é serializada pelo Playwright e por isso
// precisa ser autocontida. Só lê: não clica, não rola, não altera atributo.
function lerDestaqueNaPagina(opcoes) {
  const estiloOk = elemento => {
    const estilo = getComputedStyle(elemento);
    return estilo.visibility !== 'hidden' && estilo.display !== 'none';
  };
  const visivel = elemento => Boolean(elemento.getClientRects().length) && estiloOk(elemento);
  const recorte = (valor, tamanho) => String(valor ?? '').trim().slice(0, tamanho || 200);

  // Endereços de arte do tema. Segunda linha de defesa: a primeira é estar
  // dentro do cartão certo. Serve para o caso de o tema desenhar um
  // espaço reservado dentro do próprio cartão quando não há foto.
  const INTERFACE = new RegExp(opcoes.interface, 'i');

  const campo = seletores => {
    for (const seletor of seletores) {
      for (const alvo of document.querySelectorAll(seletor)) {
        if (visivel(alvo) && typeof alvo.value === 'string') return alvo.value;
      }
    }
    return '';
  };
  const formulario = document.querySelector('#inp_title, input[name="title"]')?.closest('form');
  const contexto = {
    titulo: campo(['input[name="title"]', '#inp_title']),
    chapeu: campo(['input[name="hat"]', '#inp_hat', '[name*="chapeu" i]',
      '[id*="chapeu" i]', 'input[placeholder*="chap" i]']),
    subtitulo: campo(['input[name="subtitle"]', 'textarea[name="subtitle"]', '#inp_subtitle'])
  };
  const vazio = motivo => ({ estado:motivo, url:'', cmsId:null, origemId:null,
    cartoes:0, candidatas:[], ocultos:[], ...contexto });

  // 1. Sem formulário de matéria não há imagem de destaque para ler. É o caso
  //    da listagem /news, onde a leitura antiga se perdia.
  if (!formulario) return vazio('semFormulario');

  // 2. O rótulo confirma que estamos na seção certa do formulário.
  let temRotulo = false;
  const textos = document.createTreeWalker(formulario, NodeFilter.SHOW_TEXT);
  while (textos.nextNode()) {
    const pai = textos.currentNode.parentElement;
    if (!pai || !visivel(pai) || pai.closest('.modal, [role="dialog"], dialog')) continue;
    if (/^imagem\s+(?:de\s+)?destaque\s*[:*]?$/i.test(textos.currentNode.textContent.trim())) {
      temRotulo = true; break;
    }
  }

  // 3. Os dois botões "+" delimitam a faixa: destaque acima, galeria abaixo.
  const rotuloDe = elemento => ((elemento.textContent || '') + ' ' +
    (elemento.getAttribute('aria-label') || '')).trim();
  const botoes = Array.from(formulario.querySelectorAll('button, [role="button"]'))
    .filter(elemento => visivel(elemento) && rotuloDe(elemento) === '+');
  if (botoes.length < 2) return { ...vazio('semBotoes'), temRotulo };
  const inicio = botoes[0].getBoundingClientRect();
  const fim = botoes[1].getBoundingClientRect();
  if (!(fim.y > inicio.y)) return { ...vazio('faixaInvalida'), temRotulo };

  // 4. O cartão da imagem de destaque — mesmo critério de imagem-rj.js.
  const cartoes = Array.from(formulario.querySelectorAll('.card')).filter(cartao => {
    const caixa = cartao.getBoundingClientRect();
    return visivel(cartao) && !cartao.closest('.modal, [role="dialog"], dialog') &&
      caixa.y > inicio.y && caixa.y < fim.y && caixa.width >= 100 && cartao.querySelector('img');
  });
  if (!cartoes.length) return { ...vazio('semCartao'), temRotulo };
  // Dois cartões na faixa é ambiguidade: não se adivinha qual é o destaque.
  if (cartoes.length > 1) return { ...vazio('cartaoAmbiguo'), temRotulo, cartoes:cartoes.length };
  const cartao = cartoes[0];

  // 5. A fotografia dentro do cartão. Mais de uma carregada também é dúvida.
  const imagens = Array.from(cartao.querySelectorAll('img')).filter(imagem =>
    visivel(imagem) && imagem.complete && imagem.naturalWidth > 0);
  const fontes = [];
  for (const imagem of imagens) {
    const fonte = imagem.currentSrc || imagem.getAttribute('src') || '';
    if (fonte && !fontes.includes(fonte)) fontes.push(fonte);
  }
  if (!fontes.length) return { ...vazio('semImagem'), temRotulo, cartoes:1 };
  if (fontes.length > 1)
    return { ...vazio('imagemAmbigua'), temRotulo, cartoes:1, candidatas:fontes.map(f => recorte(f, 300)) };
  const url = fontes[0];
  if (INTERFACE.test(url))
    return { ...vazio('interface'), temRotulo, cartoes:1, candidatas:[recorte(url, 300)] };

  // 6. Identificadores que o CMS porventura exponha. São COLETADOS aqui e a
  //    escolha de qual usar acontece fora da página, onde dá para validar.
  const ATRIBUTOS = ['data-id', 'data-image-id', 'data-imagem-id', 'data-media-id',
    'data-midia-id', 'data-attachment-id', 'data-foto-id', 'data-file-id', 'data-url', 'data-src'];
  const atributos = [];
  let alvo = cartao.querySelector('img');
  for (let nivel = 0; alvo && alvo !== formulario && nivel < 6; nivel++, alvo = alvo.parentElement) {
    for (const nome of ATRIBUTOS) {
      const valor = alvo.getAttribute && alvo.getAttribute(nome);
      if (valor) atributos.push({ nome, valor:recorte(valor, 300), onde:alvo.tagName.toLowerCase() });
    }
  }
  // Campos ocultos do formulário que possam guardar o id da mídia. Nome e
  // valor apenas; nada de token, cookie ou credencial.
  const SENSIVEL = /token|csrf|senha|password|secret|auth|session|key|hash|nonce/i;
  const RELACIONADO = /image|imagem|foto|photo|media|midia|destaque|thumb|capa|cover/i;
  const ocultos = Array.from(formulario.querySelectorAll('input[type="hidden"], input[type="text"]'))
    .filter(entrada => {
      const nome = `${entrada.name || ''} ${entrada.id || ''}`;
      return RELACIONADO.test(nome) && !SENSIVEL.test(nome);
    })
    .slice(0, 12)
    .map(entrada => ({ nome:recorte(entrada.name || entrada.id, 60), valor:recorte(entrada.value, 200) }));

  return { estado:'ok', url, temRotulo, cartoes:1,
    classeCartao: recorte(cartao.getAttribute('class'), 120),
    atributos, ocultos, candidatas:[], cmsId:null, origemId:null, ...contexto };
}

// Escolhe o identificador mais confiável a partir do que a página ofereceu.
// Nada é inventado: sem evidência numérica inequívoca, devolve null e a
// identidade da foto continua vindo da URL.
function escolherIdDaMidia(lida) {
  const numerico = valor => /^\d{1,15}$/.test(String(valor || '').trim());
  const diretos = (lida.atributos || [])
    .filter(item => /id$/i.test(item.nome) && numerico(item.valor))
    .map(item => ({ valor:String(item.valor).trim(), origem:`atributo:${item.nome}` }));
  const campos = (lida.ocultos || [])
    .filter(item => numerico(item.valor))
    .map(item => ({ valor:String(item.valor).trim(), origem:`campo:${item.nome}` }));
  const todos = [...diretos, ...campos];
  if (!todos.length) return { cmsId:null, origemId:null };
  // Valores divergentes significam que não sabemos qual é o da imagem.
  const unicos = [...new Set(todos.map(item => item.valor))];
  if (unicos.length !== 1) return { cmsId:null, origemId:'ambiguo' };
  return { cmsId:unicos[0], origemId:todos[0].origem };
}

// Arte do tema que nunca é fotografia de matéria. Não é lista de arquivos
// específicos: são marcas de diretório e de papel de interface.
const ARTE_DE_INTERFACE = [
  '/assets/', '/static/', '/theme/', '/template/', '/dist/', '/build/',
  'logo', 'avatar', 'icon', 'icone', 'sprite', 'banner', 'placeholder',
  'no[-_]?image', 'sem[-_]?imagem', 'default[-_]?image', 'product-\\d'
].join('|');

// Leitura final usada pela memória. Devolve sempre um objeto previsível; em
// qualquer dúvida o estado explica o motivo e a URL fica vazia.
async function lerFotoEscolhida(aba) {
  const vazio = { estado:'erro', quantidade:0, url:'', cmsId:null, origemId:null,
    titulo:'', chapeu:'', subtitulo:'' };
  try {
    const lida = await aba.evaluate(lerDestaqueNaPagina, { interface:ARTE_DE_INTERFACE });
    const { cmsId, origemId } = lida.estado === 'ok' ? escolherIdDaMidia(lida) : { cmsId:null, origemId:null };
    return { ...lida, cmsId, origemId,
      quantidade: lida.estado === 'ok' ? 1 : 0,
      url: lida.estado === 'ok' ? lida.url : '',
      titulo: lida.titulo || '', chapeu: lida.chapeu || '', subtitulo: lida.subtitulo || '' };
  } catch { return vazio; }
}

const CHAVE_SENTINELA = 'autoxs:destaque';
// Quanto tempo uma leitura guardada continua valendo. O envio e a
// confirmação acontecem em segundos; mais que isso é resto de outra tentativa.
const VALIDADE_SENTINELA_MS = 120_000;

// SENTINELA — a leitura ao vivo perde a corrida com a navegação.
//
// Quando o formulário é enviado, o navegador começa a trocar de página e o
// contexto onde o evaluate rodaria deixa de existir no meio do caminho. A
// sentinela resolve isso lendo a imagem de destaque DENTRO da página, de forma
// síncrona, no próprio evento de submit — antes de qualquer navegação — e
// deixando o resultado no sessionStorage, que sobrevive à troca de página.
//
// Continua sendo leitura passiva, e continua sendo PROVISÓRIA: só vira
// aprendizado depois que o CMS confirmar o salvamento.
async function instalarSentinelaDestaque(aba) {
  const codigo = `(() => {
    if (window.__autoxsSentinelaDestaque) return;
    window.__autoxsSentinelaDestaque = true;
    const ler = ${lerDestaqueNaPagina.toString()};
    const opcoes = ${JSON.stringify({ interface:ARTE_DE_INTERFACE })};
    const guardar = () => {
      try {
        sessionStorage.setItem(${JSON.stringify(CHAVE_SENTINELA)},
          JSON.stringify({ em:Date.now(), lida:ler(opcoes) }));
      } catch { /* sessionStorage bloqueado: a leitura ao vivo ainda pode valer */ }
    };
    // Fase de captura: roda antes de qualquer handler do próprio CMS.
    document.addEventListener('submit', guardar, true);
    window.addEventListener('beforeunload', guardar);
  })();`;
  // addInitScript cobre a próxima navegação; o evaluate cobre a página atual.
  await aba.addInitScript(codigo).catch(() => {});
  await aba.evaluate(codigo).catch(() => {});
}

// Lê o que a sentinela guardou. Descarta o que estiver velho ou inutilizável.
async function lerDestaqueGuardado(aba) {
  try {
    const bruto = await aba.evaluate(chave => {
      try {
        const valor = sessionStorage.getItem(chave);
        sessionStorage.removeItem(chave);
        return valor;
      } catch { return null; }
    }, CHAVE_SENTINELA);
    if (!bruto) return null;
    const guardado = JSON.parse(bruto);
    if (!guardado?.lida || Date.now() - guardado.em > VALIDADE_SENTINELA_MS) return null;
    const { cmsId, origemId } = guardado.lida.estado === 'ok'
      ? escolherIdDaMidia(guardado.lida) : { cmsId:null, origemId:null };
    return { ...guardado.lida, cmsId, origemId, viaSentinela:true,
      url:guardado.lida.estado === 'ok' ? guardado.lida.url : '' };
  } catch { return null; }
}
// Diagnóstico sanitizado da área de destaque, para investigar sem publicar
// nada. Mostra o que foi encontrado e por que foi (ou não foi) aceito.
async function diagnosticarImagemDestaque(aba) {
  try {
    const lida = await aba.evaluate(lerDestaqueNaPagina, { interface:ARTE_DE_INTERFACE });
    const { cmsId, origemId } = escolherIdDaMidia(lida);
    const limpar = valor => {
      if (!valor) return valor;
      try {
        const url = new URL(valor);
        for (const nome of [...url.searchParams.keys()]) {
          if (/token|sig|signature|auth|key|expires|session/i.test(nome)) url.searchParams.set(nome, '…');
        }
        return url.href;
      } catch { return valor; }
    };
    return { ...lida, cmsId, origemId, url:limpar(lida.url),
      candidatas:(lida.candidatas || []).map(limpar),
      atributos:(lida.atributos || []).map(item => ({ ...item, valor:limpar(item.valor) })),
      // O contexto não interessa ao diagnóstico da imagem e pode ser longo.
      titulo:undefined, chapeu:undefined, subtitulo:undefined };
  } catch (erro) { return { estado:'erroNaLeitura', motivo:erro.message }; }
}

const MOTIVOS_DESTAQUE = {
  semFormulario:'a página não é o formulário da matéria (provavelmente já navegou para a listagem)',
  semBotoes:'os dois botões + da imagem e da galeria não foram encontrados',
  faixaInvalida:'os botões + estão fora da ordem esperada',
  semCartao:'nenhum cartão de imagem entre os botões',
  cartaoAmbiguo:'mais de um cartão na área de destaque',
  semImagem:'o cartão de destaque não tem foto carregada',
  imagemAmbigua:'mais de uma foto carregada no cartão de destaque',
  interface:'a imagem encontrada é arte do tema, não fotografia de matéria',
  erro:'a leitura da página falhou',
  erroNaLeitura:'a leitura da página falhou'
};

// Abas de matéria abertas no próprio AutoXS. O Chrome do AutoXS é controlado
// pelo Playwright por um canal privado (--remote-debugging-pipe), sem porta de
// rede: nenhum processo externo consegue se anexar a ele. Por isso o
// diagnóstico roda DENTRO do AutoXS, reaproveitando as abas que já existem.
// A MESMA regra que o AutoXS usa para decidir que uma aba é o formulário da
// matéria. Uma definição só: o diagnóstico enxerga exatamente as abas que o
// resto do programa trata como matéria.
const ehFormularioMateria = pagina => {
  try {
    const url = new URL(pagina.url());
    return url.origin === new URL(URL_NEWS).origin
      && /^\/news\/(?:add|edit\/[^/]+)\/?$/.test(url.pathname);
  } catch { return false; }
};

function localizarAbasDeMateria(context) {
  const paginas = typeof context?.pages === 'function' ? context.pages() : [];
  return paginas.filter(aba => {
    try {
      if (typeof aba.isClosed === 'function' && aba.isClosed()) return false;
      return ehFormularioMateria(aba);
    } catch { return false; }
  });
}

// Diagnóstico somente leitura de todas as abas de matéria abertas. Não clica,
// não seleciona foto, não salva, não publica, não recarrega e não fecha nada.
async function diagnosticarDestaqueAberto(context) {
  const abas = localizarAbasDeMateria(context);
  if (!abas.length) return { abas:[] };
  const leituras = await Promise.all(abas.map(async aba => {
    const lida = await diagnosticarImagemDestaque(aba);
    const ok = lida.estado === 'ok';
    return {
      materia: aba.url(),
      ...lida,
      motivo: ok ? null : (MOTIVOS_DESTAQUE[lida.estado] || lida.motivo || 'motivo desconhecido'),
      confianca: !ok ? 'indeterminada' : (lida.cmsId ? 'exata (id do CMS)' : 'provável (URL)'),
      chave: !ok ? null : (lida.cmsId ? `cms:${lida.cmsId}` : `url:${lida.url}`)
    };
  }));
  return { abas:leituras };
}

// Registra a escolha humana depois de o CMS confirmar o salvamento e antes de a
// aba fechar. Duas imagens de destaque, nenhuma, ou endereço irreconhecível:
// nada é registrado, porque um palpite errado estraga o aprendizado seguinte.
// Devolve a gravação em separado para quem chama não precisar esperar o disco.
// Consolida a escolha humana. Recebe a leitura FEITA ANTES DO ENVIO: depois
// do envio o CMS navega para a listagem e a página do formulário não existe
// mais. Sem leitura confiável nada é gravado — perder uma amostra é melhor do
// que ensinar uma escolha falsa.
async function registrarEscolhaDeFoto(aba, materia, memoria, registrar = () => {}, lidaAntes = null) {
  if (!memoria) return null;
  // Ordem das fontes: a leitura feita no instante do envio; depois o que a
  // sentinela guardou dentro da página; por último uma leitura agora, que só
  // funciona se o CMS não tiver navegado. Nenhuma delas boa, nada é gravado.
  let lida = lidaAntes?.estado === 'ok' ? lidaAntes : null;
  if (!lida) lida = await lerDestaqueGuardado(aba);
  if (!lida) lida = lidaAntes || await lerFotoEscolhida(aba).catch(() => null);
  if (!lida || lida.estado !== 'ok' || !lida.url) {
    registrar(`  Memória visual: ${MOTIVOS_DESTAQUE[lida.estado] || lida.estado}; escolha não registrada.`);
    return null;
  }
  const entrada = {
    materiaUrl: materia?.url || (typeof aba?.url === 'function' ? aba.url() : ''),
    imagemUrl: lida.url,
    cmsId: lida.cmsId,
    titulo: lida.titulo || materia?.titulo || '',
    chapeu: lida.chapeu,
    subtitulo: lida.subtitulo,
    origem: 'manual'
  };
  return { entrada, gravacao:Promise.resolve(memoria.registrar(entrada)) };
}

// SELEÇÃO DA FOTO — clica na candidata recomendada e confirma pelo próprio CMS.
// Nunca envia, salva, publica nem fecha a matéria: depois da seleção a aba fica
// aberta para conferência humana, igual a qualquer pendência manual.
async function selecionarFotoNoAcervo(aba, candidata = {}, { verificarImagem, localizarModal } = {}) {
  if (!conferirCandidata) return { ok:false, motivo:'integração local indisponível' };
  const dialog = localizarModal
    ? localizarModal(aba)
    : aba.getByRole('dialog', { name: /Imagem de Destaque/i });
  if (!await dialog.isVisible().catch(() => false))
    return { ok:false, motivo:'o acervo não estava aberto' };
  const referencia = candidata.clicavel || candidata.caminho;
  if (!referencia) return { ok:false, motivo:'a candidata não guardou referência no acervo' };
  const conferencia = await dialog.evaluate(conferirCandidata, {
    caminho:candidata.caminho, clicavel:candidata.clicavel, fonte:candidata.fonte }).catch(() => null);
  if (!conferencia) return { ok:false, motivo:'não foi possível reler o acervo' };
  // Correspondência precisa ser inequívoca: nem zero, nem duas.
  if (conferencia.encontrados !== 1)
    return { ok:false, motivo:conferencia.encontrados
      ? `${conferencia.encontrados} fotos com a mesma origem no acervo` : 'a foto recomendada sumiu do acervo' };
  if (!conferencia.confere) return { ok:false, motivo:'o acervo mudou desde a análise' };
  const alvo = dialog.locator(referencia);
  if (await alvo.count() !== 1) return { ok:false, motivo:'referência da foto deixou de ser única' };
  // Uma tentativa só: nada de clique repetido sem controle.
  try { await alvo.click({ timeout:10_000 }); }
  catch (erro) { return { ok:false, motivo:`o clique não foi aceito (${String(erro.message).split('\n')[0]})` }; }
  // Confirmação pelo comportamento real do CMS, não pelo clique ter funcionado.
  const fechou = await dialog.waitFor({ state:'hidden', timeout:5000 }).then(() => true, () => false);
  const imagem = await verificarImagem(aba).catch(() => ({ temImagem:null }));
  if (imagem?.temImagem === true)
    return { ok:true, fechou, confirmacao:fechou
      ? 'acervo fechou e a imagem de destaque apareceu' : 'imagem de destaque apareceu' };
  return { ok:false, naoConfirmada:true, fechou,
    motivo:fechou ? 'o acervo fechou, mas a imagem de destaque não apareceu' : 'o CMS não confirmou a foto' };
}

function localizarCampoChapeu(aba) {
  // O rótulo pode incluir asterisco, dois-pontos ou uma indicação de opcional.
  // Alguns formulários identificam o campo somente pelo nome ou id do input.
  return aba.getByRole('textbox', { name: /chap[eé]u/i })
    .or(aba.locator([
      'input[name="hat"]', 'input[id="inp_hat"]',
      'input[name*="chapeu" i]', 'input[id*="chapeu" i]',
      'textarea[name*="chapeu" i]', 'textarea[id*="chapeu" i]',
      'input[placeholder*="Chapéu" i]', 'input[placeholder*="Chapeu" i]'
    ].join(', ')))
    .filter({ visible: true });
}

async function lerConferenciaCategoria(aba, chapeu) {
  const categoria = await lerCategoriaAtual(aba);
  const campoTitulo = aba.locator('input[name="title"], #inp_title');
  const titulo = await campoTitulo.count() === 1 ? await campoTitulo.inputValue() : '';
  let subtitulo = '';
  let conteudo = '';
  if (ehCategoriaEsportiva(categoria)) {
    const campoSubtitulo = aba.locator('input[name="subtitle"], textarea[name="subtitle"], #inp_subtitle');
    if (await campoSubtitulo.count() === 1) subtitulo = await campoSubtitulo.inputValue();
    const fonte = aba.locator('.rx-source');
    const editor = aba.locator('.rx-editor');
    const campoTexto = aba.locator('#inp_text, textarea[name="text"]');
    if (await fonte.count() === 1 && await fonte.isVisible()) conteudo = await fonte.inputValue();
    else if (await editor.count() === 1) conteudo = await editor.textContent() || '';
    else if (await campoTexto.count() === 1) conteudo = await campoTexto.inputValue();
  }
  const conferenciaCategoria = conferirCategoriaEsportes({ categoria, titulo, chapeu, subtitulo, conteudo });
  return { categoria, conferenciaCategoria };
}

async function corrigirCategoriaGeral(aba) {
  const campo = aba.locator('#inp_category_id, select[name="category_id"]');
  if (await campo.count() !== 1) return { ok:false, motivo:'Controle de categoria ausente ou ambíguo.' };
  const opcao = await campo.evaluate(select => {
    if (select.tagName !== 'SELECT' || select.name !== 'category_id' || !select.closest('form') || select.multiple) return null;
    const geral = [...select.options].filter(item => item.textContent.trim().normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '').toLowerCase() === 'geral' && !item.disabled);
    return geral.length === 1 && geral[0].value ? geral[0].value : null;
  });
  if (!opcao) return { ok:false, motivo:'Opção Geral única e ativa não encontrada no formulário.' };
  await campo.selectOption(opcao);
  const confirmado = await campo.evaluate((select, valor) => {
    const formulario = select.closest('form');
    return select.value === valor && select.selectedOptions.length === 1 &&
      select.selectedOptions[0].textContent.trim().normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '').toLowerCase() === 'geral' &&
      new FormData(formulario).getAll(select.name).length === 1 &&
      new FormData(formulario).get(select.name) === valor;
  }, opcao);
  return confirmado ? { ok:true, valor:opcao } :
    { ok:false, motivo:'O controle mudou visualmente, mas o valor category_id do formulário não confirmou Geral.' };
}

async function lerPendencias(aba) {
  if (imagemEmGeracao(aba)) throw new Error('A geração de imagem ainda está em andamento.');
  const campo = localizarCampoChapeu(aba);
  if (await campo.count() !== 1 || !await campo.isVisible()) {
    throw new Error('Campo Chapéu não identificado.');
  }
  const chapeu = (await campo.inputValue()).trim();
  let { categoria, conferenciaCategoria } = await lerConferenciaCategoria(aba, chapeu);
  if (conferenciaCategoria.categoriaDestino === 'Geral') {
    const assunto = conferenciaCategoria.assunto;
    let corrigida;
    try { corrigida = await corrigirCategoriaGeral(aba); }
    catch (erro) { corrigida = { ok:false, motivo:`Falha ao selecionar Geral: ${erro.message}` }; }
    if (corrigida.ok && (await lerCategoriaAtual(aba)).trim().toLowerCase() === 'geral') {
      categoriasCorrigidas.set(aba, { valor:corrigida.valor, assunto });
      categoria = 'Geral';
      conferenciaCategoria = { revisar:false,
        mensagem:`Categoria corrigida de Esportes para Geral (${assunto}); demais requisitos continuam obrigatórios.` };
      console.log(`[AUTOXS][CATEGORIA] Esportes → Geral (${assunto}); valor category_id confirmado no formulário.`);
    } else {
      conferenciaCategoria = { revisar:true,
        mensagem:`Categoria Esportes indica ${assunto}, mas a mudança para Geral não foi confirmada no formulário: ${corrigida.motivo || 'leitura final da categoria diferente de Geral'}. Revisão manual necessária.` };
    }
  }
  await mostrarConferenciaCategoria(aba, conferenciaCategoria);
  const imagem = await verificarImagemDestaque(aba);
  // A arte padrao da Sputnik passa na conferencia de foto, mas nao e a foto da
  // materia: quando ela esta no destaque, a materia fica para conferencia manual.
  const autor = await aba.locator('#inp_author').inputValue().catch(() => '');
  const conferenciaFoto = imagem.temImagem === true
    ? await conferirArteDaSputnik(aba, { autor, fonte: imagem.fonte }).catch(() => ({ revisar:false }))
    : { revisar:false };
  return { temChapeu: Boolean(chapeu), temImagem: imagem.temImagem, categoria, conferenciaCategoria,
    conferenciaFoto };
}

async function mostrarAvisoMateriaIncompleta(aba) {
  const mensagem = '⚠️ CHAPÉU FALTANDO';
  await aba.bringToFront();
  await aba.evaluate(texto => {
    document.getElementById('autoxs-aviso-materia-incompleta')?.remove();
    const aviso = document.createElement('div');
    aviso.id = 'autoxs-aviso-materia-incompleta';
    aviso.textContent = texto;
    Object.assign(aviso.style, {
      position:'fixed', top:'24px', left:'50%', transform:'translateX(-50%)',
      zIndex:'2147483647', padding:'18px 28px', borderRadius:'10px',
      background:'#b42318', color:'#fff', font:'700 22px/1.2 Arial, sans-serif',
      boxShadow:'0 10px 30px rgba(0,0,0,.45)', textAlign:'center',
      pointerEvents:'none'
    });
    document.body.appendChild(aviso);
    setTimeout(() => aviso.remove(), 1000);
  }, mensagem);
  await aba.waitForTimeout(1050);
}

async function validarChapeuEFotoAntesDoEnvio(aba, mostrarAviso = true) {
  const campo = localizarCampoChapeu(aba);
  if (await campo.count() !== 1 || !(await campo.inputValue()).trim()) {
    if (mostrarAviso) await mostrarAvisoMateriaIncompleta(aba);
    return false;
  }
  const imagem = await verificarImagemDestaque(aba);
  return imagem.temImagem === true;
}

function extrairCategoriaRequisicao(requisicao) {
  const tipo = String(requisicao.headers()['content-type'] || '').toLowerCase();
  const corpo = requisicao.postData();
  if (typeof corpo !== 'string') return null;
  if (tipo.includes('application/x-www-form-urlencoded')) {
    const valores = new URLSearchParams(corpo).getAll('category_id');
    return valores.length === 1 ? valores[0] : null;
  }
  if (tipo.includes('application/json')) {
    try {
      const valor = JSON.parse(corpo).category_id;
      return typeof valor === 'string' || typeof valor === 'number' ? String(valor) : null;
    } catch { return null; }
  }
  if (tipo.includes('multipart/form-data')) {
    const limite = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(requisicao.headers()['content-type'] || '')?.slice(1).find(Boolean);
    if (!limite) return null;
    const valores = [];
    for (const parte of corpo.split(`--${limite}`)) {
      const separador = parte.indexOf('\r\n\r\n');
      if (separador < 0 || !/^content-disposition:[^\r\n]*\bname="category_id"/im.test(parte.slice(0, separador))) continue;
      valores.push(parte.slice(separador + 4).replace(/\r\n$/, ''));
    }
    return valores.length === 1 ? valores[0] : null;
  }
  return null;
}

async function enviarMateria(aba, mostrarAviso = true, informarPendencia = () => {}) {
  // Usa o formulário do chapéu, evitando o Enviar do login ou de um modal.
  const campo = localizarCampoChapeu(aba);
  const formulario = campo.locator('xpath=ancestor::form[1]');
  if (await formulario.count() !== 1) throw new Error('Formulário da matéria não identificado pelo campo Chapéu.');
  // O ícone de avião do CMS faz parte do nome acessível do botão Enviar.
  const enviar = formulario.getByRole('button', { name: /^[^\p{L}\p{N}]*(?:enviar|salvar|atualizar)(?:\s+mat[eé]ria)?[^\p{L}\p{N}]*$/iu }).filter({ visible: true });
  if (await enviar.count() !== 1) throw new Error('Botão Enviar/Salvar/Atualizar ausente ou ambíguo no formulário da matéria.');
  // Última proteção antes do envio real: exige chapéu e foto, sem popup para foto ausente.
  if (!await validarChapeuEFotoAntesDoEnvio(aba, mostrarAviso)) return false;
  if (!await enviar.isEnabled()) return false;
  if (!await formulario.evaluate(form => form.checkValidity())) return false;
  const categoriaAntesEnvio = await lerConferenciaCategoria(aba, (await campo.inputValue()).trim());
  if (categoriaAntesEnvio.conferenciaCategoria.revisar || categoriaAntesEnvio.conferenciaCategoria.categoriaDestino) {
    const motivo = categoriaAntesEnvio.conferenciaCategoria.categoriaDestino
      ? 'Categoria Esportes ainda precisa ser confirmada como Geral antes do envio automático.'
      : categoriaAntesEnvio.conferenciaCategoria.mensagem;
    informarPendencia(motivo);
    console.warn(`[AUTOXS] ${motivo}`);
    return false;
  }
  const categoriaCorrigida = categoriasCorrigidas.get(aba);
  if (categoriaCorrigida) {
    const seletorCategoria = aba.locator('#inp_category_id, select[name="category_id"]');
    const formularioReal = await formulario.elementHandle();
    const confirmada = await seletorCategoria.count() === 1 && await seletorCategoria.evaluate((select, { formulario, valor }) =>
      select.tagName === 'SELECT' && select.name === 'category_id' &&
      select.closest('form') === formulario && select.value === valor &&
      select.selectedOptions.length === 1 &&
      select.selectedOptions[0].textContent.trim().normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '').toLowerCase() === 'geral' &&
      new FormData(formulario).getAll('category_id').length === 1 &&
      new FormData(formulario).get('category_id') === valor,
    { formulario:formularioReal, valor:categoriaCorrigida.valor });
    if (!confirmada) {
      const motivo = 'Categoria Geral deixou de corresponder ao valor category_id do formulário antes do envio; revisão manual necessária.';
      console.warn(`[AUTOXS][CATEGORIA] ${motivo}`);
      informarPendencia(motivo);
      return false;
    }
  }
  // Altera somente imagens de identificação inequívocas no corpo, após a
  // conferência independente de chapéu e imagem destacada.
  let limpeza;
  try {
    limpeza = await prepararImagensAgenciaBrasil(aba);
  } catch (erro) {
    const motivo = `Agência Brasil: não foi possível conferir o corpo; revisão manual necessária. ${erro.message}`;
    console.warn(`[AUTOXS] ${motivo}`);
    informarPendencia(motivo);
    return false;
  }
  if (!limpeza.ok) {
    const motivo = `Agência Brasil: ${limpeza.aviso}`;
    console.warn(`[AUTOXS] ${motivo}`);
    informarPendencia(motivo);
    return false;
  }
  if (limpeza.removidas) console.log(`[AUTOXS] Agência Brasil: ${limpeza.removidas} imagem(ns) de identificação removida(s) do corpo.`);
  const corpoEsperado = limpeza.removidas ? await aba.locator('#inp_text, textarea[name="text"]').inputValue() : null;
  if (limpeza.removidas) {
    const conferenciaCorpo = await aba.evaluate(analisarImagensAgenciaBrasil, corpoEsperado);
    if (conferenciaCorpo.removidas || conferenciaCorpo.ambiguas.length) {
      const motivo = 'Agência Brasil: logotipo voltou ao campo enviado; revisão manual necessária.';
      informarPendencia(motivo);
      console.warn(`[AUTOXS] ${motivo}`);
      return false;
    }
  }
  const urlInicial = aba.url();
  const action = await formulario.evaluate(form => form.action);
  const mensagensAntes = await aba.locator('.alert-success, .toast-success, [role="status"]').allTextContents();
  let motivoRequisicao = '';
  let avisarBloqueio;
  const bloqueio = new Promise(resolve => { avisarBloqueio = resolve; });
  const conferirRequisicao = async rota => {
    const requisicao = rota.request();
    const destino = new URL(requisicao.url());
    if (!['POST', 'PUT', 'PATCH'].includes(requisicao.method()) ||
        destino.origin !== new URL(urlInicial).origin ||
        ![new URL(action).pathname, new URL(urlInicial).pathname].includes(destino.pathname)) {
      await rota.fallback();
      return;
    }
    try {
      const html = extrairHtmlRequisicao(requisicao);
      // O corpo esperado já foi analisado no editor/formulário. Conferir o
      // conteúdo da requisição evita consultar a Page durante a navegação POST.
      // O envio de textarea converte quebras LF para CRLF; o conteúdo deve
      // continuar idêntico em todo o restante, inclusive imagens e links.
      const htmlCorreto = !limpeza.removidas || (html !== null &&
        html.replace(/\r\n?/g, '\n') === corpoEsperado.replace(/\r\n?/g, '\n'));
      const categoriaCorreta = !categoriaCorrigida || extrairCategoriaRequisicao(requisicao) === categoriaCorrigida.valor;
      if (htmlCorreto && categoriaCorreta) {
        if (limpeza.removidas) console.log('[AUTOXS][AGÊNCIA BRASIL] Requisição conferida: HTML do corpo sem o logotipo.');
        if (categoriaCorrigida) console.log('[AUTOXS][CATEGORIA] Requisição conferida: category_id corresponde a Geral.');
        await rota.fallback();
        return;
      }
      motivoRequisicao = !htmlCorreto
        ? 'Agência Brasil: logotipo ou HTML do corpo não verificável na requisição; revisão manual necessária.'
        : 'Categoria Geral não confirmada no campo category_id da requisição; revisão manual necessária.';
    } catch {
      motivoRequisicao = categoriaCorrigida && !limpeza.removidas
        ? 'Categoria Geral: falha ao verificar category_id na requisição; revisão manual necessária.'
        : 'Agência Brasil: falha ao verificar o HTML da requisição; revisão manual necessária.';
    }
    await rota.abort('blockedbyclient');
    avisarBloqueio(null);
  };
  if (limpeza.removidas || categoriaCorrigida) await aba.route('**/*', conferirRequisicao);
  const respostaPendente = aba.waitForResponse(resposta => {
    const requisicao = resposta.request();
    const destino = new URL(resposta.url());
    return ['POST', 'PUT', 'PATCH'].includes(requisicao.method()) &&
      destino.origin === new URL(urlInicial).origin &&
      [new URL(action).pathname, new URL(urlInicial).pathname].includes(destino.pathname);
  }, { timeout: 15000 }).catch(() => null);
  let resposta;
  try {
    await enviar.click();
    resposta = limpeza.removidas || categoriaCorrigida ? await Promise.race([respostaPendente, bloqueio]) : await respostaPendente;
  } finally {
    if (limpeza.removidas || categoriaCorrigida) await aba.unroute('**/*', conferirRequisicao);
  }
  if (motivoRequisicao) {
    console.warn(`[AUTOXS] ${motivoRequisicao}`);
    informarPendencia(motivoRequisicao);
    return false;
  }
  if (!resposta || resposta.status() < 200 || resposta.status() >= 400) {
    if (limpeza.removidas) informarPendencia(!resposta
      ? 'Agência Brasil: não houve resposta confirmada do Admin9 após a limpeza do logotipo; revisão manual necessária.'
      : `Agência Brasil: Admin9 recusou o envio após a limpeza do logotipo (HTTP ${resposta.status()}); revisão manual necessária.`);
    return false;
  }
  // Um clique ou resposta HTTP isolada não confirma que a matéria foi salva.
  const confirmado = await confirmarSalvamento(aba, mensagensAntes);
  if (!confirmado && limpeza.removidas) informarPendencia('Agência Brasil: Admin9 respondeu, mas não confirmou o salvamento após a limpeza do logotipo; revisão manual necessária.');
  return confirmado;
}

async function processarLote(materias, operacoes) {
  const abertas = [];
  const geracoesPendentes = [];
  const resumo = { abertas: 0, enviadas: 0, pendentes: 0, erros: 0 };
  let processadas = 0;
  const tituloCurto = materia => {
    const texto = String(materia.titulo || 'Sem título').replace(/\s+/g, ' ').trim();
    return texto.length > 70 ? `${texto.slice(0, 67)}...` : texto;
  };
  const interrompido = () => {
    if (operacoes.ativo?.() !== false) return false;
    if (!resumo.interrompido) void operacoes.log('\nNavegador fechado. Conferência interrompida.');
    resumo.interrompido = true;
    return true;
  };
  async function acompanharPendente(aba, materia) {
    if (!operacoes.acompanhar || aba.isClosed?.() || interrompido()) return;
    try { await operacoes.acompanhar(aba, materia); }
    catch { await operacoes.log('  Fechamento automático indisponível nesta aba. Você pode enviá-la e fechá-la manualmente.'); }
  }
  async function retomarGeracoesProntas() {
    for (const tarefa of geracoesPendentes) {
      if (!tarefa.concluida || tarefa.retomada) continue;
      if (interrompido()) return;
      tarefa.retomada = true;
      const { materia, aba } = tarefa;
      let etapa = 'concluir a foto e a legenda';
      await operacoes.log(`\nMatéria ${tarefa.indice + 1}/${abertas.length} — retomando ${tituloCurto(materia)}`);
      try {
        if (tarefa.erro) throw tarefa.erro;
        if (tarefa.gerada !== true) {
          await operacoes.log('  Geração não confirmada. Aba mantida para conferência manual.');
          continue;
        }
        // Uma aba fechada ou navegada manualmente não deve levar ao envio de outra matéria.
        if (aba.isClosed?.() || (tarefa.url && aba.url() !== tarefa.url)) {
          throw new Error('A aba da matéria não está mais disponível.');
        }
        if (operacoes.preparar) await operacoes.preparar(aba);
        etapa = 'conferir novamente chapéu e foto';
        const estado = await operacoes.ler(aba);
        if (estado.conferenciaCategoria?.revisar) {
          await operacoes.log('  ' + estado.conferenciaCategoria.mensagem);
          continue;
        }
        if (estado.conferenciaFoto?.revisar) {
          await operacoes.log('  ' + estado.conferenciaFoto.mensagem);
          continue;
        }
        if (estado.temChapeu !== true || estado.temImagem !== true) {
          await operacoes.log(estado.temChapeu !== true ? '  Falta chapéu. Aba mantida para preenchimento manual.' : '  Foto não confirmada. Confira a aba manualmente.');
          continue;
        }
        if (interrompido()) return;
        etapa = 'enviar a matéria após a geração';
        if (!await operacoes.enviar(aba)) {
          await operacoes.log('  ' + (operacoes.motivoPendencia?.(aba) || 'Envio não confirmado. Confira a matéria na aba aberta.'));
          continue;
        }
        resumo.enviadas++;
        resumo.pendentes--;
        // Um erro ao fechar a aba não transforma um envio confirmado em pendência.
        try { await aba.close(); }
        catch {
          resumo.erros++;
          await operacoes.log('  Matéria enviada. Não foi possível fechar a aba.');
          continue;
        }
        await operacoes.log('  Foto e legenda conferidas. Matéria enviada. Aba fechada.');
      } catch {
        if (interrompido()) return;
        resumo.erros++;
        await operacoes.log(`  Não foi possível ${etapa}. Aba mantida para conferência manual.`);
      } finally {
        await acompanharPendente(aba, materia);
      }
    }
  }
  // Duas etapas: todas as abas são abertas antes de qualquer verificação/envio.
  for (const materia of materias) {
    if (interrompido()) break;
    if (ehMateriaLimite(materia.titulo, materia.data)) break;
    try {
      const aba = await operacoes.abrir(materia);
      abertas.push({ materia, aba });
      resumo.abertas++;
    } catch {
      if (interrompido()) break;
      resumo.erros++;
      await operacoes.log(`Não foi possível abrir: ${tituloCurto(materia)}.`);
    }
  }
  await operacoes.log(`🌐 Abas abertas: ${resumo.abertas}/${materias.length}`);
  for (const [indice, { materia, aba }] of abertas.entries()) {
    if (interrompido()) break;
    // Retoma apenas entre matérias, sem disputar o foco com a conferência atual.
    await retomarGeracoesProntas();
    if (interrompido()) break;
    await operacoes.log(`\nMatéria ${indice + 1}/${abertas.length} — ${tituloCurto(materia)}`);
    processadas++;
    let etapa = 'conferir chapéu e foto';
    try {
      if (operacoes.preparar) await operacoes.preparar(aba);
      const estado = await operacoes.ler(aba);
      await operacoes.log(estado.temChapeu ? '  Chapéu conferido.' : '  Falta chapéu. Preencha manualmente.');
      await operacoes.log(estado.temImagem === true ? '  Foto conferida.' : estado.temImagem === false
        ? '  Falta foto.' : '  Não foi possível confirmar a foto.');
      if (estado.conferenciaCategoria?.mensagem) await operacoes.log('  ' + estado.conferenciaCategoria.mensagem);
      if (estado.conferenciaFoto?.revisar) await operacoes.log('  ' + estado.conferenciaFoto.mensagem);
      if (estado.temChapeu === true && estado.temImagem === true
        && !estado.conferenciaCategoria?.revisar && !estado.conferenciaFoto?.revisar) {
        etapa = 'enviar a matéria';
        if (await operacoes.enviar(aba)) {
          resumo.enviadas++;
          etapa = 'fechar a aba';
          await aba.close();
          await operacoes.log('  Matéria enviada. Aba fechada.');
          continue;
        }
        await operacoes.log('  ' + (operacoes.motivoPendencia?.(aba) || 'Envio não confirmado. Confira a matéria na aba aberta.'));
      } else {
        if (estado.temImagem === false) {
          if (podeGerarImagemRJ(estado.categoria, estado.temImagem)) {
            etapa = 'gerar a foto com Nano Banana';
            await operacoes.log('  Categoria: RJ em Foco.');
            const tarefa = { materia, aba, indice, url:aba.url?.(), concluida:false, retomada:false };
            // A promessa só termina depois da imagem e do salvamento da legenda.
            // Captura a rejeição desde o início, mesmo enquanto outras abas são lidas.
            tarefa.promessa = Promise.resolve().then(() => operacoes.gerarImagem(aba,
              mensagem => operacoes.log(`  IA — ${tituloCurto(materia)}: ${String(mensagem).trim()}`)))
              .then(gerada => { tarefa.gerada = gerada; }, erro => { tarefa.erro = erro; })
              .finally(() => { tarefa.concluida = true; });
            geracoesPendentes.push(tarefa);
            resumo.pendentes++;
            await operacoes.log('  Foto e legenda em andamento. Continuando nas próximas matérias…');
            continue;
          } else {
            etapa = 'abrir a pesquisa de foto';
            const termo = await operacoes.pesquisar(aba, materia.titulo);
            await operacoes.log(termo ? `  Pesquisando foto: ${termo}.` : '  Pesquisa de foto aberta. Digite um termo.');
            // Fase 1 só anota: a análise do Hermes roda depois do lote inteiro.
            operacoes.registrarPendenciaFoto?.({ url:materia.url, titulo:materia.titulo, termo, aba, materia });
          }
        }
        await operacoes.log('  Aba aberta para preenchimento manual.');
      }
      resumo.pendentes++;
    } catch {
      if (interrompido()) break;
      resumo.erros++;
      resumo.pendentes++;
      await operacoes.log(`  Não foi possível ${etapa}. Confira a aba manualmente.`);
    } finally {
      // A geração ainda controla esta aba; acompanha o envio manual após retomá-la.
      if (!geracoesPendentes.some(tarefa => tarefa.aba === aba && !tarefa.retomada)) {
        await acompanharPendente(aba, materia);
      }
    }
  }
  // A rodada só termina quando todas as gerações forem retomadas ou houver interrupção.
  // Promise.race permite enviar as que terminarem primeiro, sem esperar a mais lenta.
  while (geracoesPendentes.some(tarefa => !tarefa.retomada) && !interrompido()) {
    await retomarGeracoesProntas();
    const aguardando = geracoesPendentes.filter(tarefa => !tarefa.retomada);
    if (!aguardando.length || interrompido()) break;
    await operacoes.log(`Aguardando foto e legenda de ${aguardando.length} matéria(s)…`);
    await Promise.race(aguardando.map(tarefa => tarefa.promessa));
  }
  await operacoes.log(`✅ Matérias processadas: ${processadas}/${abertas.length}`);
  return resumo;
}
// Dispara a navegação e mantém a listagem em primeiro plano, como Ctrl+clique.
// O carregamento de uma matéria nunca bloqueia a abertura da próxima aba.
async function abrirMateriaEmSegundoPlano(context, listagem, materia, carregamentos, trazerParaFrente = true) {
  const aba = await context.newPage();
  const carregamento = aba.goto(materia.url, { waitUntil: 'domcontentloaded' })
    .then(() => ({ erro: null }), erro => ({ erro }));
  // Captura falhas imediatamente, inclusive enquanto outras abas estão abrindo.
  carregamentos.set(aba, carregamento);
  if (trazerParaFrente) await listagem.bringToFront();
  return aba;
}

async function obterOuAbrirMateria(context, listagem, materia, carregamentos, trazerParaFrente = true) {
  const existente = context.pages().find(aba => aba !== listagem && !aba.isClosed() && aba.url() === materia.url);
  if (existente) {
    if (!carregamentos.has(existente)) carregamentos.set(existente, Promise.resolve({ erro: null }));
    return existente;
  }
  return abrirMateriaEmSegundoPlano(context, listagem, materia, carregamentos, trazerParaFrente);
}
async function prepararAbaMateria(aba, carregamentos, trazerParaFrente = true) {
  if (trazerParaFrente) await aba.bringToFront();
  const carregamento = carregamentos.get(aba);
  if (!carregamento) throw new Error('Carregamento da matéria não identificado.');
  const { erro } = await carregamento;
  if (erro) throw erro;
  if (new URL(aba.url()).pathname.includes('/login')) throw new Error('Sessão expirada.');
  try {
    await localizarCampoChapeu(aba).waitFor({ state: 'visible', timeout: 15000 });
  } catch {
    // Diagnóstico sem valores dos campos, texto da matéria ou credenciais.
    const campos = await aba.locator('input:visible, textarea:visible').evaluateAll(elementos =>
      elementos.map(el => ({ id: el.id, name: el.name, tipo: el.type }))
    ).catch(() => []);
    throw new Error(`Campo Chapéu não identificado em ${aba.url()}. Campos disponíveis: ${JSON.stringify(campos)}`);
  }
}

function acompanharFerramentasEditorais(context) {
  const paginasObservadas = new WeakSet();
  const instalacoes = new WeakMap();
  function instalar(pagina) {
    if (pagina.isClosed() || !ehFormularioMateria(pagina)) return Promise.resolve();
    if (instalacoes.has(pagina)) return instalacoes.get(pagina);
    const tarefa = (async () => {
      await pagina.locator('#inp_title, input[name="title"]').first().waitFor({ state: 'attached', timeout: 10000 });
      if (!ehFormularioMateria(pagina)) return;
      const ferramentas = [
        ['legendas', () => instalarBotaoLegenda(pagina)],
        ['fotos', () => acompanharFotosAdicao(pagina, () => abrirPesquisaImagem(pagina, '', { iniciarPesquisa: true }))],
        ['chapéu', () => instalarSugestoesChapeuCMS(pagina)],
        ['proteção de envio', () => instalarProtecaoEnvioCMS(pagina)]
      ];
      for (const [nome, preparar] of ferramentas) {
        try { await preparar(); }
        catch (erro) { console.warn(`[AUTOXS] Ferramenta ${nome}:`, erro.message); }
      }
    })().catch(erro => {
      if (!pagina.isClosed()) console.warn('[AUTOXS] Ferramentas editoriais:', erro.message);
    }).finally(() => instalacoes.delete(pagina));
    instalacoes.set(pagina, tarefa);
    return tarefa;
  }
  function observar(pagina) {
    if (paginasObservadas.has(pagina)) return;
    paginasObservadas.add(pagina);
    pagina.on('domcontentloaded', () => { void instalar(pagina); });
    pagina.on('framenavigated', frame => { if (frame === pagina.mainFrame()) void instalar(pagina); });
    void instalar(pagina);
  }
  context.on('page', observar);
  context.pages().forEach(observar);
  return instalar;
}

async function executar() {
  // Os caminhos são relativos a este arquivo, mesmo quando iniciado de outra pasta.
  require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });
  const { chromium } = require('playwright');
  const EMAIL = process.env.TRIBUNA_EMAIL;
  const SENHA = process.env.TRIBUNA_SENHA;
  const context = await chromium.launchPersistentContext(path.join(__dirname, 'perfil-playwright'), {
    headless: false, viewport: null
  });
  const instalarFerramentasEditorais = acompanharFerramentasEditorais(context);
  const sessaoDiscreta = criarSessaoAtualizacaoDiscreta(chromium, path.join(__dirname, 'perfil-atualizacao-discreta'));
  const instaladoresDiscretos = new WeakMap();
  // Abas do modo discreto também aparecem na tela do celular.
  const contextosDiscretos = new Set();
  const motivosEnvio = new WeakMap();
  let encerramentoAutoXS = null;
  let encerrarBuscas = async () => {};
  const encerrarAutoXS = () => {
    if (encerramentoAutoXS) return encerramentoAutoXS;
    encerramentoAutoXS = (async () => {
      await encerrarBuscas();
      await sessaoDiscreta.encerrar();
      await context.close().catch(() => {});
    })();
    return encerramentoAutoXS;
  };
  process.once('SIGINT', () => { void encerrarAutoXS(); });
  // Botão "Reiniciar" do painel: fecha o navegador e abre o AUTOXS.bat em uma
  // nova janela; esta janela termina sozinha, sem pausa.
  process.once('autoxs:reiniciar', () => {
    void (async () => {
      console.log('🔄 Reiniciando o AutoXS…');
      await encerrarAutoXS().catch(() => {});
      const iniciador = path.join(__dirname, 'AUTOXS.bat');
      const { spawn } = require('node:child_process');
      spawn('cmd.exe', ['/d', '/s', '/c', `"ping -n 3 127.0.0.1 >nul & start "AutoXS" "${iniciador}""`],
        { cwd:__dirname, detached:true, stdio:'ignore', windowsHide:true, windowsVerbatimArguments:true }).unref();
      process.exit(0);
    })();
  });
  process.once('SIGTERM', () => { void encerrarAutoXS(); });
  context.on('close', () => {
    void encerrarBuscas();
    void sessaoDiscreta.encerrar();
  });
  // Preserva eventuais abas de matérias abertas em uma execução anterior.
  const janelaAtualizacao = criarGrupoJanelas(context);
  const janelaAdicao = criarGrupoJanelas(context);
  let page = null;
  console.log(`FLUXO MANUAL — matérias da página filtrada, antes de: ${TITULO_LIMITE} (${DATA_LIMITE}).`);
  async function garantirLogin(
    pagina
  ) {

    const campoEmail =
      pagina.getByRole(
        'textbox',
        {
          name:
            'Endereço de E-mail'
        }
      );

    const precisaLogin =
      pagina.url().includes('/login') ||
      await campoEmail.count() > 0;

    if (!precisaLogin) {
      return true;
    }

    console.log('');
    console.log(
      '🔐 Login necessário.'
    );

    if (!EMAIL || !SENHA) {

      console.log(
        '❌ E-mail ou senha não encontrados no .env'
      );

      return false;
    }

    await campoEmail.waitFor({
      state: 'visible',
      timeout: 15000
    });

    await campoEmail.fill(
      EMAIL
    );

    const campoSenha =
      pagina.getByRole(
        'textbox',
        {
          name: 'Senha'
        }
      );

    await campoSenha.fill(
      SENHA
    );

    await pagina
      .getByRole(
        'button',
        {
          name: 'Enviar'
        }
      )
      .click();

    try {

      await pagina.waitForURL(
        url =>
          !String(url)
            .includes('/login'),
        {
          timeout: 20000
        }
      );

    } catch {}

    await pagina.waitForTimeout(
      2000
    );

    if (
      pagina.url()
        .includes('/login')
    ) {

      console.log(
        '❌ Login não concluído.'
      );

      return false;
    }

    console.log(
      '✅ Login realizado.'
    );

    return true;
  }
  // O CMS às vezes demora para responder: espera até 60 s e tenta mais uma vez.
  async function abrirComPaciencia(page, url) {
    try {
      await page.goto(url, { waitUntil:'domcontentloaded', timeout:60000 });
    } catch (erro) {
      if (erro?.name !== 'TimeoutError') throw erro;
      console.log('⏳ CMS lento, tentando abrir a listagem de novo…');
      await page.goto(url, { waitUntil:'domcontentloaded', timeout:60000 });
    }
  }

  async function abrirListagem(page) {

    console.log('');
    console.log(
      'Abrindo listagem...'
    );

    await abrirComPaciencia(page, URL_NEWS);

    await page.waitForTimeout(
      1500
    );

    if (
      !(await garantirLogin(page))
    ) {
      return false;
    }

    if (
      !page.url()
        .includes('/news')
    ) {

      await abrirComPaciencia(page, URL_NEWS);

      await page.waitForTimeout(
        1500
      );
    }

    const filtro =
      page.locator(
        '#filterExtra'
      );

    if (
      await filtro.count() === 0
    ) {

      console.log(
        '❌ Filtro não encontrado.'
      );

      return false;
    }

    console.log(
      '✅ Listagem encontrada.'
    );

    return true;
  }
  async function aplicarFiltro(page) {

    const filtro =
      page.locator(
        '#filterExtra'
      );

    if (
      await filtro.count() === 0
    ) {
      return false;
    }

    const opcoes =
      await filtro
        .locator('option')
        .evaluateAll(
          options =>
            options.map(
              option => ({
                texto:
                  (
                    option.textContent ||
                    ''
                  ).trim(),

                valor:
                  option.value
              })
            )
        );

    const opcao =
      opcoes.find(
        item =>
          normalizar(
            item.texto
          ) ===
          'com integracao (sem edicao)'
      );

    if (!opcao) {

      console.log(
        '❌ Opção do filtro não encontrada.'
      );

      return false;
    }

    await filtro.selectOption({
      value:
        opcao.valor
    });

    let botao =
      page.getByRole(
        'button',
        {
          name: /Filtrar/i
        }
      );

    if (
      await botao.count() === 0
    ) {

      botao =
        page.locator(
          'button:has-text("Filtrar"), ' +
          'input[type="submit"][value*="Filtrar"]'
        );
    }

    console.log('');
    console.log(
      '🔄 Aplicando filtro...'
    );

    await botao
      .first()
      .click();

    try {

      await page.waitForLoadState(
        'networkidle',
        {
          timeout: 15000
        }
      );

    } catch {}

    await esperarListagemEstavel(page);

    console.log(
      '✅ Fila atualizada.'
    );

    return true;
  }
  const carregamentos = new WeakMap();
  const enviadas = new Set();
  const acompanhamentos = new WeakMap();
  const materiasPorAba = new WeakMap();
  const historico = criarHistoricoProducao();
  await historico.limparExpirados();
  const limpezaHistorico = setInterval(() => {
    void historico.limparExpirados()
      .catch(erro => console.warn('[AUTOXS] Limpeza do histórico: ' + erro.message));
  }, 60 * 60 * 1000);
  limpezaHistorico.unref?.();
  const compartilhamento = criarCompartilhamento(context, criarGrupoJanelas(context));
  const limiteConfigurado = Number(process.env.AUTOXS_LIMITE_PAGINAS_LINKS);
  const buscadorLinks = criarBuscadorLinks(historico, compartilhamento, {
    limitePaginas:Number.isInteger(limiteConfigurado) && limiteConfigurado > 0 ? limiteConfigurado : 10
  });
  encerrarBuscas = async () => {
    buscadorLinks.cancelarTodas();
    await compartilhamento.fecharConsultas();
  };
  async function registrarAtualizacao(materia, situacao, formaConclusao = null) {
    if (!materia?.url) return;
    try {
      await historico.registrar({ operacao:'atualizar', chave:materia.url, urlCms:materia.url,
        titulo:materia.titulo || '', situacao, formaConclusao });
    } catch (erro) { console.warn('[AUTOXS] Histórico: ' + erro.message); }
  }
  async function registrarAdicao(evento) {
    const situacao = evento.tipo === 'concluido' ? 'concluido' : evento.tipo === 'naoConfirmado' ? 'naoConfirmado' : 'aguardandoRevisao';
    const registro = await historico.registrar({ operacao:'adicionar', chave:evento.id, titulo:evento.campos.titulo,
      chapeu:evento.campos.chapeu, subtitulo:evento.campos.bigode, urlOriginal:evento.urlOriginal || '',
      urlCms:evento.urlCms || '',
      situacao, formaConclusao: situacao === 'concluido' ? 'manual' : null });
    if (situacao === 'concluido') {
      void require('./captura-ponte').marcarCapturaPublicada(context, evento.id);
    }
    if (situacao === 'concluido' && !registro.urlOriginal) {
      void buscadorLinks.agendarAposPublicacao(registro.id)
        .catch(erro => console.warn('[AUTOXS] Busca de link público: ' + erro.message));
    }
    return registro;
  }
  // As abas pendentes continuam editáveis entre cliques no painel.
  // Uma única instância do preenchimento, compartilhada pelo painel e pela
  // ponte do Cayo: não existe segunda automação do formulário.
  const prepararFotosAdicao = criarPreparadorFotos(criarPreferenciasAutoXS(), { permitirMetadados:true });
  const seletorFotosCms = criarSeletorFotosCms({ criarAba:() => janelaAdicao.newPage(), garantirLogin });
  const envioAoSite = criarEnvioAoSite(context, garantirLogin, prepararFotosAdicao,
    () => janelaAdicao.newPage(), registrarAdicao);
  let conferenciaEmAndamento = false;
  const exclusiva = tarefa => async (...args) => {
    if (conferenciaEmAndamento) throw new Error('Uma conferência já está em andamento.');
    conferenciaEmAndamento = true;
    try { return await tarefa(...args); }
    finally { conferenciaEmAndamento = false; }
  };
  const executarAtualizacao = async (progresso, paginaEscolhida, modo = 'visivel') => {
    const semFoto = [];
    if (paginaEscolhida !== 1 && paginaEscolhida !== 2) throw new Error('Escolha Página 1 ou Página 2 antes de atualizar.');
    const discreto = modo === 'discreto';
    const trazerParaFrente = modo === 'visivel';
    let contextoTrabalho = context;
    let paginaTrabalho;
    if (discreto) {
      contextoTrabalho = await sessaoDiscreta.obterContexto();
      contextosDiscretos.add(contextoTrabalho);
      if (!instaladoresDiscretos.has(contextoTrabalho)) {
        instaladoresDiscretos.set(contextoTrabalho, acompanharFerramentasEditorais(contextoTrabalho));
      }
      paginaTrabalho = await sessaoDiscreta.obterListagem();
    } else {
      if (!page || page.isClosed()) page = await janelaAtualizacao.newPage();
      paginaTrabalho = page;
    }
    const grupoTrabalho = trazerParaFrente ? janelaAtualizacao : contextoTrabalho;
    await progresso('Atualizando a fila…');
    // Zera a fila do Hermes e avisa o painel de que a fase 1 começou.
    filaHermes?.iniciarFaseAutoXS();
    if (!await abrirListagem(paginaTrabalho) || !await aplicarFiltro(paginaTrabalho)) {
      throw new Error(discreto
        ? 'Não foi possível acessar a fila no modo discreto. Confira a janela do Chrome pela barra de tarefas, inclusive o login do CMS.'
        : 'Não foi possível preparar a fila.');
    }
    // Antes de ir à página 2, confere se o ponto de parada já está na página 1.
    await selecionarPaginaListagem(paginaTrabalho, 1);
    const estadoPrimeira = {};
    let candidatas = await coletarMaterias(paginaTrabalho, estadoPrimeira);
    let estadoEscolhida = estadoPrimeira;
    let avisoPagina = '';
    if (paginaEscolhida === 2) {
      if (estadoPrimeira.limiteEncontrado) {
        avisoPagina = 'A página 2 não tem matéria para atualizar: o limite (Brasil x Japão) já aparece na página 1' +
          (candidatas.length ? `, onde estão as ${candidatas.length} pendentes. Escolha a página 1.` : '.');
        candidatas = [];
        await progresso(avisoPagina);
      } else {
        await progresso('Selecionando a página 2…');
        await selecionarPaginaListagem(paginaTrabalho, 2);
        estadoEscolhida = {};
        candidatas = await coletarMaterias(paginaTrabalho, estadoEscolhida);
      }
    }
    const diagnostico = estadoEscolhida.diagnostico;
    console.log(`📋 Linhas encontradas: ${diagnostico.linhas}; visíveis: ${diagnostico.visiveis}; ` +
      `links únicos: ${diagnostico.linksUnicos}; elegíveis: ${diagnostico.elegiveis}.`);
    console.log(`⏭️ Ignoradas — sem link: ${diagnostico.semLink}; links ambíguos: ${diagnostico.linksAmbiguos}; ` +
      `fora do CMS: ${diagnostico.foraDoCMS}; repetidas: ${diagnostico.repetidas}; ` +
      `referência encontrada: ${estadoEscolhida.limiteEncontrado ? 'SIM' : 'NÃO'}.`);
    const materias = candidatas.filter(m => !enviadas.has(m.url));
    console.log(`🗂️ Links de edição para abrir: ${materias.length}; já enviadas nesta sessão: ${candidatas.length - materias.length}.`);
    await progresso(`${materias.length} matérias elegíveis na página ${paginaEscolhida}.`);
    const resumo = await processarLote(materias, {
      abrir: async materia => {
        try {
          const aba = await obterOuAbrirMateria(grupoTrabalho, paginaTrabalho, materia, carregamentos, trazerParaFrente);
          materiasPorAba.set(aba, materia);
          await registrarAtualizacao(materia, 'aguardandoRevisao');
          return aba;
        } catch (erro) { await registrarAtualizacao(materia, 'erro'); throw erro; }
      },
      preparar: async aba => {
        try {
          // Ao conferir novamente uma pendência, devolve o controle ao lote.
          acompanhamentos.get(aba)?.();
          acompanhamentos.delete(aba);
          await prepararAbaMateria(aba, carregamentos, trazerParaFrente);
          if (discreto) await instaladoresDiscretos.get(contextoTrabalho)(aba);
          else await instalarFerramentasEditorais(aba);
        } catch (erro) { await registrarAtualizacao(materiasPorAba.get(aba), 'erro'); throw erro; }
      },
      acompanhar: async (aba, materia) => {
        if (acompanhamentos.has(aba) || enviadas.has(materia.url)) return;
        const formulario = localizarCampoChapeu(aba).locator('xpath=ancestor::form[1]');
        // Instalada antes do envio: é ela que garante a leitura da foto final
        // mesmo quando o CMS navega para a listagem ao salvar.
        if (memoriaVisual) await instalarSentinelaDestaque(aba).catch(() => {});
        const parar = await acompanharEnvioManual(aba, formulario, async provisorio => {
          // O provisório foi lido ANTES do envio, com o formulário ainda na
          // tela. Só vira aprendizado aqui, depois de o CMS confirmar. A
          // gravação segue sozinha para o fechamento da aba não esperar o disco.
          const escolha = await registrarEscolhaDeFoto(aba, materia, memoriaVisual,
            mensagem => console.log(mensagem), provisorio).catch(() => null);
          void escolha?.gravacao?.catch(erro =>
            console.warn(`⚠️ Memória visual não gravou a escolha: ${erro.message}`));
          await registrarAtualizacao(materia, 'concluido', 'manual');
          enviadas.add(materia.url);
          acompanhamentos.delete(aba);
        // Lê a imagem de destaque no instante em que o envio parte. Se o envio
        // falhar, esta leitura é descartada e nada é aprendido.
        }, memoriaVisual ? () => lerFotoEscolhida(aba) : null);
        if (parar) acompanhamentos.set(aba, parar);
      },
      ler: async aba => {
        try {
          const estado = await lerPendencias(aba);
          // Foto do Claude nunca sai no lote: quem opera confere e envia.
          if (await controleCelular.fotosClaude.porConferir(aba))
            estado.conferenciaFoto = { revisar:true, mensagem:'Foto escolhida pelo Claude. Confira e envie esta matéria.' };
          return estado;
        }
        catch (erro) { await registrarAtualizacao(materiasPorAba.get(aba), 'erro'); throw erro; }
      },
      enviar: async aba => {
        const url = aba.url();
        let confirmado;
        motivosEnvio.delete(aba);
        try { confirmado = await enviarMateria(aba, trazerParaFrente, motivo => motivosEnvio.set(aba, motivo)); }
        catch (erro) { await registrarAtualizacao(materiasPorAba.get(aba), 'erro'); throw erro; }
        await registrarAtualizacao(materiasPorAba.get(aba), confirmado ? 'concluido' : 'naoConfirmado', confirmado ? 'automatico' : null);
        if (confirmado) enviadas.add(url);
        return confirmado;
      },
      motivoPendencia: aba => motivosEnvio.get(aba),
      pesquisar: abrirPesquisaImagem,
      registrarPendenciaFoto: pendencia => {
        semFoto.push(pendencia.aba);
        filaHermes?.registrarPendencia(pendencia);
      },
      gerarImagem: (aba, log = progresso) => gerarImagemRJ(aba, verificarImagemDestaque, log),
      ativo: () => contextoTrabalho.pages().length > 0,
      log: async mensagem => { console.log(mensagem); await progresso(mensagem); }
    });
    console.log(`\nConferência concluída: ${resumo.enviadas} enviadas; ${resumo.pendentes} para conferir manualmente.`);
    if (avisoPagina) resumo.aviso = avisoPagina;
    // FASE 2 — o lote acabou (inclusive as gerações pendentes). Só agora o
    // Hermes assume, uma matéria por vez, sem disputar o navegador com o lote.
    if (filaHermes) resumo.hermes = await filaHermes.processar({
      abrirMateria: async pendencia => {
        const materia = pendencia.materia || { url:pendencia.url, titulo:pendencia.titulo };
        const aba = await obterOuAbrirMateria(grupoTrabalho, paginaTrabalho, materia, carregamentos, trazerParaFrente);
        await prepararAbaMateria(aba, carregamentos, trazerParaFrente);
        return aba;
      },
      // A palavra-chave continua vindo do filtro atual do AutoXS.
      abrirPesquisa: (aba, titulo) => abrirPesquisaImagem(aba, titulo),
      localizarModal: aba => aba.getByRole('dialog', { name: /Imagem de Destaque/i }),
      // SELEÇÃO — clica na foto recomendada e confirma pelo próprio CMS.
      // Não envia, não salva, não publica e não fecha a matéria: a aba fica
      // aberta exatamente como ficaria numa pendência manual.
      selecionarFoto: (aba, candidata) =>
        selecionarFotoNoAcervo(aba, candidata, { verificarImagem: verificarImagemDestaque }),
      lerContexto: async aba => {
        const campoTitulo = aba.locator('input[name="title"], #inp_title').filter({ visible: true });
        const campoSubtitulo = aba.locator('input[name="subtitle"], textarea[name="subtitle"], #inp_subtitle');
        const campoChapeu = localizarCampoChapeu(aba);
        const ler = async campo => await campo.count() === 1 ? (await campo.inputValue()).trim() : '';
        return { titulo:await ler(campoTitulo), subtitulo:await ler(campoSubtitulo), chapeu:await ler(campoChapeu) };
      }
    }).catch(erro => {
      // A etapa Hermes nunca pode derrubar o resultado do Atualizar Matérias.
      console.log(`⚠️ Etapa Hermes indisponível: ${erro.message}. O AutoXS concluiu normalmente.`);
      return { estado:'erro', motivo:erro.message };
    });
    // Por último, o Claude escolhe as fotos que faltaram, uma matéria por vez,
    // enquanto o painel e o celular já estão livres.
    const paraClaude = await controleCelular.fotosClaude.escolher(semFoto.filter(aba => !aba.isClosed())).catch(() => 0);
    if (paraClaude) await progresso(`O Claude vai escolher a foto de ${paraClaude} matéria(s). Confira em Pendentes, no celular, ou nas abas abertas.`);
    return resumo;
  };
  const atualizarMaterias = exclusiva(async (progresso, ...opcoes) => {
    await controleCelular.fotosClaude.pausar();
    try { return await executarAtualizacao(progresso, ...opcoes); }
    finally { controleCelular.fotosClaude.retomar(); }
  });
  const controleCelular = criarControleCelular({ atualizar:atualizarMaterias, enviar:envioAoSite,
    compartilhamento, reiniciar:() => process.emit('autoxs:reiniciar'),
    abas:() => [context, ...contextosDiscretos].flatMap(contexto => contexto.pages()),
    lerSituacao:lerPendencias,
    enviarPagina:(aba, informar) => enviarMateria(aba, false, informar),
    seletorFotos:criarSeletorFotosCms({ criarAba:() => janelaAdicao.newPage(), garantirLogin }) });
  context.on('close', () => { void controleCelular.encerrar(); });
  await criarPainelManual(context, atualizarMaterias, envioAoSite,
  janelaAdicao, historico, compartilhamento, buscadorLinks, undefined, undefined, integracaoLocal, seletorFotosCms, controleCelular);
  await controleCelular.retomar()
    .then(situacao => { if (situacao.ativo) console.log('📱 Controle pelo celular ligado.'); })
    .catch(erro => console.warn('[AUTOXS] Controle pelo celular: ' + erro.message));
  // Ponte opcional do Cayo: atende pedidos de matéria deixados em arquivo e usa
  // o MESMO preenchimento do painel. Ausente, o AutoXS roda exatamente igual.
  let ponteCayo = null;
  try {
    const { iniciarPonteCayo } = require('./hermes-cayo-ponte');
    const { identificarMateria } = require('./identificar-materia');
    ponteCayo = iniciarPonteCayo({ enviarAoSite:envioAoSite, identificarMateria,
      // A aba do formulário de adição, para a etapa de foto. Localizada pela
      // mesma regra que o resto do AutoXS usa, sem abrir aba nova.
      obterAbaAdicao: async tituloEsperado => {
        const abas = localizarAbasDeMateria(context)
          .filter(aba => { try { return new URL(aba.url()).pathname.startsWith('/news/add'); }
            catch { return false; } });
        if (!tituloEsperado) return abas[0] || null;
        const candidatas = [];
        for (const aba of abas) {
          const titulo = await aba.locator('#inp_title').inputValue().catch(() => null);
          if (String(titulo || '').replace(/\s+/g, ' ').trim() === tituloEsperado)
            candidatas.push(aba);
        }
        return candidatas.length === 1 ? candidatas[0] : null;
      },
      verificarImagemDestaque,
      // A sonda recebe o contexto e o login já existentes: nenhuma sessão nova.
      abrirSonda:(sondar, opcoesSonda) =>
        sondar(context, { garantirLogin, ...opcoesSonda }) });
    if (ponteCayo.ativa) console.log('☤ Cayo: pedidos de matéria por mensagem estão sendo atendidos.');
  } catch (erro) {
    if (erro.code !== 'MODULE_NOT_FOUND')
      console.warn(`⚠️ Ponte do Cayo indisponível: ${erro.message}. O AutoXS continuará normalmente.`);
  }
  context.on('close', () => { void ponteCayo?.encerrar?.(); });
  // Ponte da Skill de LINK COMPARTILHÁVEL: independente do Cayo, só consulta a
  // listagem pública de Últimas reaproveitando o serviço de compartilhamento
  // que já existe aqui. Sem o arquivo local, o AutoXS roda igual.
  let ponteDeLinks = null;
  try {
    const { iniciarPonteDeLinks } = require('./hermes-links-ponte');
    ponteDeLinks = iniciarPonteDeLinks({ compartilhamento });
    if (ponteDeLinks.ativa)
      console.log('🔗 Links: pedidos de link compartilhável estão sendo atendidos.');
  } catch (erro) {
    if (erro.code !== 'MODULE_NOT_FOUND')
      console.warn(`⚠️ Ponte de links indisponível: ${erro.message}. O AutoXS continuará normalmente.`);
  }
  context.on('close', () => { void ponteDeLinks?.encerrar?.(); });

  console.log('Clique em Atualizar no painel para iniciar uma rodada.');
}

if (require.main === module) {
  protegerContraQuedas();
  executar().catch(erro => {
    registrarErro('abertura', erro);
    console.error('Não foi possível continuar. Confira se o navegador está aberto e se o sistema está acessível.');
    console.error('Detalhe: ' + erro.message);
    process.exitCode = 1;
  });
}

module.exports = { lerFotoEscolhida, registrarEscolhaDeFoto, diagnosticarImagemDestaque,
  localizarAbasDeMateria, diagnosticarDestaqueAberto, ehFormularioMateria, URL_NEWS,
  escolherIdDaMidia, lerDestaqueNaPagina, ARTE_DE_INTERFACE, MOTIVOS_DESTAQUE,
  instalarSentinelaDestaque, lerDestaqueGuardado, selecionarFotoNoAcervo, verificarImagemDestaque, obterOuAbrirMateria, localizarCampoChapeu, abrirMateriaEmSegundoPlano, prepararAbaMateria, converterData, coletarMaterias, processarLote, lerPendencias, enviarMateria, abrirPesquisaImagem };
  function normalizar(texto) {

    return String(texto || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(
        /[\u0300-\u036f]/g,
        ''
      )
      .replace(
        /\s+/g,
        ' '
      )
      .trim();
  }
  async function verificarImagemDestaque(
    aba
  ) {

    const botoesMais =
      aba.getByRole(
        'button',
        {
          name: '+',
          exact: true
        }
      );

    const quantidadeBotoes =
      await botoesMais.count();

    if (
      quantidadeBotoes < 2
    ) {

      return {
        temImagem: null,
        quantidade: 0
      };
    }

    const botaoImagem =
      botoesMais.nth(0);

    const botaoGaleria =
      botoesMais.nth(1);

    try {

      await botaoImagem
        .scrollIntoViewIfNeeded();

      await aba.waitForTimeout(
        300
      );

      const boxImagem =
        await botaoImagem
          .boundingBox();

      const boxGaleria =
        await botaoGaleria
          .boundingBox();

      if (
        !boxImagem ||
        !boxGaleria
      ) {

        return {
          temImagem: null,
          quantidade: 0
        };
      }

      if (boxGaleria.y <= boxImagem.y) return { temImagem: null, quantidade: 0 };

      const inicioY =
        boxImagem.y;

      const fimY =
        boxGaleria.y;

      const imagens =
        aba.locator('img');

      const totalImagens =
        await imagens.count();

      let imagensDestaque = 0;
      let fonteDestaque = '';

      for (
        let i = 0;
        i < totalImagens;
        i++
      ) {

        const imagem =
          imagens.nth(i);

        try {

          if (
            !(await imagem.isVisible())
          ) {
            continue;
          }

          const box =
            await imagem
              .boundingBox();

          if (!box) {
            continue;
          }

          const dentroDaArea =
            box.y > inicioY &&
            box.y < fimY;

          const tamanhoReal =
            box.width >= 80 &&
            box.height >= 50;

          if (
            dentroDaArea &&
            tamanhoReal
          ) {

            const carregamento = await imagem.evaluate(img => ({
              completa: img.complete,
              largura: img.naturalWidth,
              src: img.currentSrc || img.src || ''
            }));
            if (!carregamento.completa || carregamento.largura === 0) {
              return { temImagem: null, quantidade: 0 };
            }
            if (/(?:placeholder|no[-_]?image|sem[-_]?imagem|default[-_]?image)/i.test(carregamento.src)) continue;
            imagensDestaque++;
            // O endereco da primeira foto aceita alimenta a conferencia da arte da Sputnik.
            if (!fonteDestaque) fonteDestaque = carregamento.src;
          }

        } catch {}
      }

      return {

        temImagem:
          imagensDestaque > 0,

        quantidade:
          imagensDestaque,

        fonte:
          fonteDestaque
      };

    } catch {

      return {
        temImagem: null,
        quantidade: 0
      };
    }
  }
