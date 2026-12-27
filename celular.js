// Controle do AutoXS pelo celular: uma página local, protegida por usuário e senha.
// O servidor só existe depois que o operador liga o controle no painel.
const http = require('node:http');
const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID, randomBytes } = require('node:crypto');
const { criarAcesso, criarCredencial } = require('./celular-acesso');
const { legendaDoTitulo } = require('./legenda-ilustrativa');
const { criarPendentes, mensagemSimples } = require('./celular-pendentes');
const { buscarFotos } = require('./celular-fotos');
const { criarCanal, notificar, montarAviso } = require('./aviso-celular');
const { identificarMateria } = require('./identificar-materia');
const { assinaturaValida } = require('./foto-local');
const { localizarClaude, escolherComClaude } = require('./escolha-claude');
const { buscarInformacoesNaListagem } = require('./links-manuais');
const { montarTextoCompartilhamento } = require('./compartilhar-materias');
const { validarUrlInstagram } = require('./gerador-videos-processamento');
const { criarPastasVideos } = require('./pastas-videos');

const PORTA = 8765;
const LIMITE_CORPO = 16 * 1024 * 1024;
const VALIDADE_VIDEO = 10 * 60 * 1000;

// Wi-Fi e cabo primeiro; adaptadores virtuais não alcançam o celular.
function enderecosDaRede(interfaces = os.networkInterfaces()) {
  const lista = [];
  for (const [nome, itens] of Object.entries(interfaces)) {
    if (/vethernet|virtualbox|vmware|wsl|loopback/i.test(nome)) continue;
    for (const item of itens || []) {
      if (item.family !== 'IPv4' || item.internal || item.address.startsWith('169.254.')) continue;
      const [a, b] = item.address.split('.').map(Number);
      lista.push({ ip:item.address, tailscale:a === 100 && b >= 64 && b < 128 });
    }
  }
  return lista.sort((x, y) => Number(x.tailscale) - Number(y.tailscale));
}

// Aceita só endereço numérico ou localhost: um site qualquer que aponte o
// próprio domínio para este computador não passa (DNS rebinding).
function hostPermitido(host, dominio = process.env.AUTOXS_CELULAR_DOMINIO) {
  const nome = String(host || '').replace(/:\d+$/, '').toLowerCase();
  // .ts.net é o endereço https que o Tailscale Funnel entrega.
  return nome === 'localhost' || nome.endsWith('.ts.net') || Boolean(dominio && nome === dominio.toLowerCase()) || /^\d{1,3}(\.\d{1,3}){3}$/.test(nome);
}

async function guardarFoto(foto, pasta) {
  if (!foto) return null;
  const bytes = Buffer.from(String(foto.base64 || ''), 'base64');
  const extensao = path.extname(String(foto.nome || '')).toLowerCase();
  if (!['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(extensao) || !assinaturaValida(bytes, extensao))
    throw new Error('A foto precisa ser um arquivo JPG, PNG, WEBP ou GIF válido.');
  await fs.mkdir(pasta, { recursive:true });
  const base = path.basename(String(foto.nome), path.extname(String(foto.nome)))
    .replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 80) || 'foto';
  const caminho = path.join(pasta, `${base}-${Date.now()}${extensao}`);
  await fs.writeFile(caminho, bytes);
  return caminho;
}

// Enviadas que continuam à vista em Nova matéria.
const TERMINADAS_A_VISTA = 5;

function criarControleCelular({ atualizar, enviar, compartilhamento, reiniciar,
  arquivo = path.join(__dirname, 'celular.json'), porta = PORTA, endereco = '0.0.0.0',
  pastaFotos = path.join(os.tmpdir(), 'autoxs-celular'),
  // No PC na nuvem a porta não pode ficar aberta para a internet.
  soTailscale = process.env.AUTOXS_CELULAR_SO_TAILSCALE === '1', redes = enderecosDaRede,
  esperaRede = 10000, abas = () => [], lerSituacao, enviarPagina, origens, seletorFotos = null,
  escolher = escolherComClaude, claudeInstalado = () => Boolean(localizarClaude()), registrarClaude,
  // Devolve um processador de vídeos novo, que avisa o andamento pela função recebida.
  criarVideos = null, pastasVideos = criarPastasVideos(), enviarAviso = notificar }) {
  let repeticao = null;
  let servidores = [];
  let portaAtiva = porta;
  let dados = null;
  const acesso = criarAcesso();
  // Muda a cada abertura do AutoXS: é como o celular sabe que ele voltou.
  const execucao = randomUUID();
  let andamentoClaude = null, aoMudarClaude = null;
  let rodadaAviso = 0;
  const pendentes = criarPendentes({ abas, lerSituacao, enviarPagina, origens, escolher, registrarClaude,
    envioSozinho:() => dados?.envioSozinho === true, claudeEnvia:() => dados?.claudeEnvia === true,
    aoMudarClaude:info => { andamentoClaude = info; aoMudarClaude?.(info); } });
  // Enquanto o lote roda, as abas são dele.
  const livre = () => { if (tarefas.atualizar?.ocupada) throw new Error('Aguarde o Atualizar terminar.'); };
  // Atualizar e vídeo têm cada um a sua trilha; as matérias novas têm fila própria.
  const tarefas = { atualizar:null, video:null };
  // Matérias mandadas por Nova matéria, na ordem em que chegaram.
  const novas = [];
  // As novas usam a mesma aba da consulta de categorias: um trabalho por vez nela.
  let vez = Promise.resolve();
  let categorias = null;
  const naVez = trabalho => { const feito = vez.then(trabalho); vez = feito.catch(() => {}); return feito; };
  // Último vídeo pedido pelo celular. O caminho nunca sai do computador.
  let video = null;
  let processadorVideo = null;
  // O navegador baixa por um endereço comum, sem o cabeçalho da sessão: cada
  // endereço é sorteado, vale 10 minutos e só entrega aquele vídeo.
  const passesVideo = new Map();

  async function carregar() {
    if (dados) return dados;
    try { dados = JSON.parse(await fs.readFile(arquivo, 'utf8')); } catch { dados = {}; }
    // Arquivos antigos (com PIN) são descartados.
    // A escolha de fotos vale mesmo em computador que nunca ligou o celular.
    if (!dados.credencial?.hash) dados = { ativo:false, ...(dados.claudeFotos === false ? { claudeFotos:false } : {}), ...(dados.claudeEnvia === true ? { claudeEnvia:true } : {}) };
    return dados;
  }
  const salvar = () => fs.writeFile(arquivo, JSON.stringify(dados, null, 2));
  const situacaoClaude = () => ({ ligado:dados.claudeFotos !== false, instalado:claudeInstalado(), envia:dados.claudeEnvia === true });

  function iniciarTarefa(trilha, rotulo, executar) {
    if (tarefas[trilha]?.ocupada) throw new Error('Já existe uma operação dessas em andamento. Aguarde terminar.');
    const tarefa = tarefas[trilha] = { rotulo, ocupada:true, mensagens:[], ok:null, resultado:'' };
    const progresso = async mensagem => {
      tarefa.mensagens.push(String(mensagem).trim());
      if (tarefa.mensagens.length > 30) tarefa.mensagens.shift();
    };
    void Promise.resolve().then(() => executar(progresso)).then(
      texto => Object.assign(tarefa, { ocupada:false, ok:true, resultado:texto }),
      erro => Object.assign(tarefa, { ocupada:false, ok:false, resultado:erro.message || 'Não foi possível concluir.' }));
  }

  function preencherNaVez(nova) {
    Object.assign(nova, { estado:'fila', mensagem:'', materiaId:null });
    void naVez(async () => {
      if (!novas.includes(nova)) return; // retirada da fila pelo celular
      nova.estado = 'preenchendo'; nova.mensagem = 'Começando…';
      const { campos, fotoCaminho, fotoBanco } = nova.dados;
      let aba = null, completo = false;
      try {
        pendentes.lembrarCredito(campos?.titulo, campos?.creditoImagem);
        // Sem foto anexada, não fica esperando a escolha no computador: ela é
        // feita na tela Pendentes do celular.
        const resultado = await enviar({ espaco:'celular', id:nova.pedido, campos, semEsperaDeFoto:true, podeUsar:pendentes.podeReusar,
          aoAbrir:aberta => { situacaoDasNovas(); aba = aberta; nova.materiaId = pendentes.comecarPreenchimento(aba, nova.titulo); },
          ...(fotoCaminho ? { fotoCaminho, fotoEscolhida:true, fotoNome:path.basename(fotoCaminho) } : {}),
          ...(!fotoCaminho && fotoBanco ? { fotoEscolhida:true, fotoBanco:{ id:String(fotoBanco.id), nome:String(fotoBanco.nome || '') } } : {}) },
        async texto => { nova.mensagem = String(texto).trim(); });
        const semFoto = (fotoCaminho || fotoBanco) && resultado.foto?.estado !== 'foto-e-metadados-confirmados' &&
          resultado.foto?.estado !== 'foto-confirmada-metadados-pendentes';
        completo = true;
        Object.assign(nova, { estado:'pronta', dados:null, mensagem:[semFoto ? 'A foto não entrou: toque na matéria para escolher outra vez.' : '',
          ...(resultado.avisos || [])].filter(Boolean).join(' ') });
      } catch (erro) { Object.assign(nova, { estado:'erro', mensagem:mensagemSimples(erro) }); }
      finally { if (aba) pendentes.terminarPreenchimento(aba, completo); }
    });
  }
  // O que o celular mostra da fila. Das terminadas, ficam só as últimas.
  function situacaoDasNovas() {
    for (const nova of novas) {
      if (nova.estado !== 'pronta') continue;
      if (pendentes.foiEnviada(nova.materiaId)) Object.assign(nova, { estado:'enviada', mensagem:'' });
      else if (nova.sumiu && !pendentes.aberta(nova.materiaId)) Object.assign(nova, { estado:'fechada', mensagem:'' });
      else nova.sumiu = !pendentes.aberta(nova.materiaId);
    }
    const terminadas = novas.filter(n => n.estado === 'enviada' || n.estado === 'fechada');
    for (const antiga of terminadas.slice(0, -TERMINADAS_A_VISTA)) novas.splice(novas.indexOf(antiga), 1);
    return novas.map(({ pedido, titulo, estado, mensagem, materiaId }) => ({ pedido, titulo, estado, mensagem, materiaId }));
  }

  // Download e transcrição usam programas instalados à parte no computador.
  const erroDeVideo = mensagem => /No module named|Não foi possível iniciar/i.test(mensagem)
    ? 'Falta instalar: no computador, abra "INSTALAR DOWNLOAD E TRANSCRICAO".' : mensagem;

  function iniciarVideo(link, rotulo, trabalhar) {
    if (!criarVideos) throw new Error('Reinicie o AutoXS para baixar vídeos por aqui.');
    iniciarTarefa('video', rotulo, async progresso => {
      const tarefa = tarefas.video;
      try {
        processadorVideo = await criarVideos(texto => { void progresso(texto); });
        const novo = await trabalhar(processadorVideo);
        const erro = novo.erroTranscricao ? erroDeVideo(novo.erroTranscricao) : '';
        video = { ...novo, link, erro };
        tarefa.videoId = randomUUID();
        return erro ? 'Vídeo baixado, mas a transcrição falhou.'
          : novo.transcricao ? 'Vídeo e transcrição prontos.' : 'Vídeo baixado. Não há fala para transcrever.';
      } catch (erro) { throw new Error(erroDeVideo(erro.message)); }
      finally { processadorVideo = null; }
    });
  }

  const acoes = {
    async estado() {
      return { execucao, computador:os.hostname(), tarefas, novas:situacaoDasNovas(), fila:pendentes.fila(), claude:situacaoClaude(), envioSozinho:dados.envioSozinho === true,
        avisos:{ ligado:dados.avisos?.ligado === true, canal:dados.avisos?.canal || '' } };
    },
    async atualizar({ pagina }) {
      if (pagina !== 1 && pagina !== 2) throw new Error('Escolha Página 1 ou Página 2.');
      if (pendentes.ocupada()) throw new Error('O computador ainda está terminando as matérias da fila. Aguarde e tente de novo.');
      iniciarTarefa('atualizar', `Atualizar página ${pagina}`, async progresso => {
        const resumo = await atualizar(progresso, pagina, 'discreto');
        if (resumo.aviso) return resumo.aviso;
        return `${resumo.enviadas} enviadas; ${resumo.pendentes} para conferir no computador.`;
      });
      return {};
    },
    async identificar({ texto }) { return identificarMateria(texto); },
    // Guardadas depois da primeira vez, para não esperar a fila a cada matéria.
    async categorias() {
      return { categorias:categorias || await naVez(async () => (categorias ||= await enviar.listarCategorias('celular'))) };
    },
    // Banco de imagens antes de preencher, numa aba só para a consulta.
    async fotosNovas({ titulo, termo, inicio }) {
      if (!seletorFotos) throw new Error('Reinicie o AutoXS para pesquisar fotos por aqui.');
      if (!String(titulo || '').trim()) throw new Error('Preencha o título antes de pesquisar a foto.');
      return seletorFotos.usar(aba => buscarFotos(aba, { titulo, termo, inicio }));
    },
    // Entra na fila e responde na hora; o computador preenche uma por vez.
    async preencher({ id, campos, foto, fotoBanco, ilustrativa }) {
      const pedido = id || randomUUID();
      // O mesmo pedido repetido (toque duplo, rede ruim) não vira duas matérias.
      if (novas.some(n => n.pedido === pedido)) return {};
      if (fotoBanco && !/^\d+$/.test(String(fotoBanco.id))) throw new Error('Escolha a foto do banco outra vez.');
      const nova = { pedido, titulo:String(campos?.titulo || 'Matéria sem título').slice(0, 200), estado:'fila', mensagem:'' };
      novas.push(nova);
      try {
        const fotoCaminho = await guardarFoto(foto, pastaFotos);
        if (ilustrativa === true && (fotoCaminho || fotoBanco))
          campos = { ...campos, legendaImagem:legendaDoTitulo(String(campos?.titulo || '').trim() || campos?.legendaImagem || '', true) };
        nova.dados = { campos, fotoCaminho, fotoBanco };
      } catch (erro) { novas.splice(novas.indexOf(nova), 1); throw erro; }
      preencherNaVez(nova);
      return {};
    },
    async repetirNova({ pedido }) {
      const nova = novas.find(n => n.pedido === pedido);
      if (nova?.estado !== 'erro') return {};
      preencherNaVez(nova);
      return {};
    },
    async tirarNova({ pedido }) {
      const nova = novas.find(n => n.pedido === pedido);
      if (!nova) return {};
      if (nova.estado !== 'fila' && nova.estado !== 'erro') throw new Error('O computador já começou esta matéria.');
      novas.splice(novas.indexOf(nova), 1);
      return {};
    },
    async pendentes() { livre(); return { materias:await pendentes.pendentes(), avisoClaude:pendentes.avisoClaude() }; },
    async envioSozinho({ ligado }) { dados.envioSozinho = ligado === true; await salvar(); return {}; },
    // O endereço é o da página aberta agora: tocar na notificação volta para ela.
    async avisos({ ligado, endereco }) {
      let link = '';
      try { const url = new URL(endereco); if (/^https?:$/.test(url.protocol) && hostPermitido(url.host)) link = url.origin + '/#pendentes'; } catch { /* sem link */ }
      dados.avisos = { canal:dados.avisos?.canal || criarCanal(), link:link || dados.avisos?.link || '', ligado:ligado === true };
      await salvar();
      return { canal:dados.avisos.canal };
    },
    async testarAviso() {
      if (!dados.avisos?.ligado) throw new Error('Ligue o aviso primeiro.');
      await enviarAviso({ ...dados.avisos, titulo:'AutoXS', texto:'Funcionou! É assim que vou avisar quando for sua hora de revisar.' }, { tentativas:1 });
      return {};
    },
    async claudeFotos({ ligado }) { dados.claudeFotos = ligado === true; await salvar(); return {}; },
    async claudeEnvia({ ligado }) { dados.claudeEnvia = ligado === true; await salvar(); return {}; },
    async pedirClaude(pedido) { livre(); return pendentes.pedirClaude(pedido); },
    async fotoVista(pedido) { livre(); return pendentes.fotoVista(pedido); },
    async materia(pedido) { livre(); return pendentes.materia(pedido); },
    async fotos(pedido) { livre(); return pendentes.fotos(pedido); },
    async escolherFoto(pedido) { livre(); return pendentes.enfileirar('escolherFoto', pedido); },
    async enviarFoto({ id, foto, ilustrativa }) {
      livre();
      if (!foto) throw new Error('Escolha uma foto do celular.');
      return pendentes.enfileirar('enviarFoto', { id, ilustrativa, caminho:await guardarFoto(foto, pastaFotos) });
    },
    async salvar(pedido) { livre(); return pendentes.salvar(pedido); },
    // O chapéu entra na fila atrás da foto; a revisão continua na hora.
    async chapeu({ id, chapeu }) { livre(); return pendentes.enfileirar('salvar', { id, campos:{ chapeu } }); },
    async enviar(pedido) { livre(); return pendentes.enfileirar('enviar', pedido); },
    async links() {
      const candidatos = await compartilhamento.consultarCandidatos();
      return { materias:candidatos.slice(0, 30).map(({ url, titulo, chapeu }) => ({ url, titulo, chapeu })) };
    },
    async texto({ url, titulo, chapeu }) {
      // O chapéu só aparece na lista do site, não na página da matéria.
      const materia = await compartilhamento.consultarMateria({ url, titulo, chapeu });
      if (!materia.ok) throw new Error(materia.mensagem);
      return { texto:materia.texto };
    },
    async textoDoLink({ link }) {
      // Aceita também o link no meio de uma mensagem colada.
      const colado = String(link || '').trim();
      const materia = await buscarInformacoesNaListagem(colado.match(/https?:\/\/\S+/i)?.[0] || 'https://' + colado, compartilhamento);
      if (!materia.titulo) throw new Error(materia.aviso);
      return { texto:montarTextoCompartilhamento(materia),
        aviso:materia.chapeu ? '' : 'Não achei o chapéu desta matéria nas últimas páginas do site; o texto vai sem ele.' };
    },
    async baixarVideo({ link }) {
      const { url } = validarUrlInstagram(String(link || '').match(/https?:\/\/\S+/i)?.[0] || 'https://' + String(link || '').trim());
      iniciarVideo(url, 'Baixar e transcrever vídeo', async processador => {
        const { caminho, arquivo:nome, transcricao, erroTranscricao } = await processador.iniciar(url);
        return { caminho, nome, transcricao, erroTranscricao };
      });
      return {};
    },
    async repetirTranscricao() {
      if (!video) throw new Error('Baixe o vídeo outra vez.');
      const { link, caminho, nome } = video;
      iniciarVideo(link, 'Transcrever de novo', async processador => {
        try { return { caminho, nome, transcricao:(await processador.tentarTranscricao(link)).transcricao }; }
        // Falhou ou foi cancelada: o vídeo continua disponível para o celular.
        catch (erro) { return { caminho, nome, transcricao:'', erroTranscricao:erro.message }; }
      });
      return {};
    },
    async pastaVideos() { return pastasVideos.atual(); },
    async abrirPastas({ caminho }) { return pastasVideos.listar(caminho); },
    async salvarPastaVideos({ caminho }) { return pastasVideos.salvar(caminho); },
    async criarPastaVideos({ dentro, nome }) { return pastasVideos.criar(dentro, nome); },
    async cancelarVideo() {
      if (!processadorVideo?.cancelar()) throw new Error('Nenhum vídeo em andamento.');
      return {};
    },
    async video() {
      if (!video) throw new Error('Baixe o vídeo outra vez.');
      return { nome:video.nome, transcricao:video.transcricao || '', erro:video.erro };
    },
    async enderecoVideo() {
      const tamanho = video && (await fs.stat(video.caminho).catch(() => null))?.size;
      if (!tamanho) throw new Error('O vídeo não está mais na pasta do computador. Baixe outra vez.');
      for (const [passe, { ate }] of passesVideo) if (ate < Date.now()) passesVideo.delete(passe);
      const passe = randomBytes(32).toString('hex');
      passesVideo.set(passe, { caminho:video.caminho, nome:video.nome, tamanho, ate:Date.now() + VALIDADE_VIDEO });
      return { endereco:'/video/' + passe };
    },
    async reiniciar() {
      // Responde antes de fechar tudo.
      setTimeout(reiniciar, 500);
      return {};
    }
  };

  function responder(res, status, corpo) {
    res.writeHead(status, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store' });
    res.end(JSON.stringify(corpo));
  }

  async function lerCorpo(req) {
    const partes = [];
    let tamanho = 0;
    for await (const parte of req) {
      tamanho += parte.length;
      if (tamanho > LIMITE_CORPO) throw new Error('O envio ultrapassou 16 MB. Use uma foto menor.');
      partes.push(parte);
    }
    return JSON.parse(Buffer.concat(partes).toString('utf8') || '{}');
  }

  async function atender(req, res) {
    if (!hostPermitido(req.headers.host)) return responder(res, 403, { ok:false, mensagem:'Acesso recusado.' });
    if (req.method === 'GET' && req.url === '/') {
      const html = await fs.readFile(path.join(__dirname, 'celular.html'));
      res.writeHead(200, { 'Content-Type':'text/html; charset=utf-8', 'Cache-Control':'no-store',
        'X-Content-Type-Options':'nosniff', 'X-Frame-Options':'DENY' });
      return res.end(html);
    }
    if (req.method === 'GET' && req.url.startsWith('/video/')) {
      const passe = passesVideo.get(req.url.slice(7));
      if (!passe || passe.ate < Date.now())
        return responder(res, 404, { ok:false, mensagem:'Este endereço venceu. Volte ao AutoXS e toque em Salvar vídeo.' });
      const arquivo = createReadStream(passe.caminho);
      arquivo.once('error', () => { if (res.headersSent) res.destroy(); else responder(res, 404, { ok:false, mensagem:'O vídeo não está mais no computador.' }); });
      arquivo.once('open', () => {
        res.writeHead(200, { 'Content-Type':'video/mp4', 'Content-Length':passe.tamanho, 'Cache-Control':'no-store',
          'X-Content-Type-Options':'nosniff', 'Content-Disposition':`attachment; filename="${passe.nome}"` });
        arquivo.pipe(res);
      });
      // Download interrompido no celular não deixa o arquivo aberto.
      res.once('close', () => arquivo.destroy());
      return;
    }
    const nome = req.url.startsWith('/api/') ? req.url.slice(5) : '';
    if (req.method !== 'POST' || !(nome === 'entrar' || Object.hasOwn(acoes, nome)) ||
        !String(req.headers['content-type']).startsWith('application/json'))
      return responder(res, 404, { ok:false, mensagem:'Endereço inexistente.' });
    if (nome !== 'entrar' && !acesso.valida(dados, req.headers['x-autoxs']))
      return responder(res, 401, { ok:false, mensagem:'Entre com usuário e senha.' });
    try {
      const pedido = await lerCorpo(req);
      if (nome === 'entrar') {
        // Atrás do túnel https todos chegam de 127.0.0.1; o endereço real vem no cabeçalho.
        const origem = req.socket.remoteAddress === '127.0.0.1'
          ? String(req.headers['x-forwarded-for'] || 'local').split(',').pop().trim() : req.socket.remoteAddress;
        const { status, token, mensagem } = await acesso.entrar(dados, pedido, origem);
        if (status !== 200) return responder(res, status, { ok:false, mensagem });
        await salvar();
        return responder(res, 200, { ok:true, token });
      }
      responder(res, 200, { ok:true, ...await acoes[nome](pedido) });
    } catch (erro) {
      responder(res, 400, { ok:false, mensagem:mensagemSimples(erro) });
    }
  }

  function abrirServidor(host, porta_) {
    const novo = http.createServer((req, res) => {
      atender(req, res).catch(() => { if (!res.headersSent) responder(res, 500, { ok:false, mensagem:'Erro interno.' }); });
    });
    return new Promise((resolver, rejeitar) => {
      novo.once('error', erro => rejeitar(erro.code === 'EADDRINUSE'
        ? new Error(`A porta ${porta_} já está em uso. Feche o outro AutoXS.`) : erro));
      novo.listen(porta_, host, () => resolver(novo));
    });
  }

  async function escutar() {
    if (servidores.length) return;
    if (!dados.credencial) throw new Error('Crie primeiro o usuário e a senha.');
    const privado = soTailscale ? redes().find(rede => rede.tailscale)?.ip : null;
    if (soTailscale && !privado)
      throw new Error('Abra o Tailscale neste computador e entre na sua conta; o controle só usa essa rede privada.');
    const principal = await abrirServidor(privado || endereco, porta);
    portaAtiva = principal.address().port;
    servidores = [principal];
    // O túnel https (Tailscale Funnel) entrega os pedidos em 127.0.0.1.
    if (privado && privado !== '127.0.0.1')
      servidores.push(await abrirServidor('127.0.0.1', portaAtiva));
  }

  function situacao() {
    return { ativo:servidores.length > 0, usuario:dados.credencial?.usuario || '',
      enderecos:redes().filter(rede => !soTailscale || rede.tailscale).map(({ ip, tailscale }) => ({ url:`http://${ip}:${portaAtiva}`, tailscale })) };
  }

  // Logo após ligar o computador o Tailscale pode ainda não estar pronto.
  async function retomar(tentativas = 30) {
    await carregar();
    if (!dados.ativo) return situacao();
    try { await escutar(); }
    catch (erro) {
      if (tentativas > 1) {
        repeticao = setTimeout(() => { void retomar(tentativas - 1).catch(() => {}); }, esperaRede);
        repeticao.unref?.();
      }
      throw erro;
    }
    return situacao();
  }

  async function encerrar() {
    clearTimeout(repeticao);
    passesVideo.clear();
    processadorVideo?.cancelar();
    const atuais = servidores;
    servidores = [];
    await Promise.all(atuais.map(item => {
      item.closeAllConnections();
      return new Promise(resolver => item.close(resolver));
    }));
  }

  return {
    async estado() { await carregar(); return situacao(); },
    async ligar() { await carregar(); await escutar(); dados.ativo = true; await salvar(); return situacao(); },
    // Desligar encerra todas as sessões abertas nos celulares.
    async desligar() {
      await carregar();
      await encerrar();
      Object.assign(dados, { ativo:false, sessoes:[] });
      await salvar();
      return situacao();
    },
    // Só o painel do computador define a senha; trocar derruba as sessões.
    async definirAcesso({ usuario, senha } = {}) {
      await carregar();
      dados.credencial = await criarCredencial(usuario, senha);
      dados.sessoes = [];
      passesVideo.clear();
      await salvar();
      return situacao();
    },
    // Caixa do painel do computador; é a mesma opção que aparece no celular.
    async claudeFotos({ ligado, envia } = {}) {
      await carregar();
      if (typeof envia === 'boolean') { dados.claudeEnvia = envia; await salvar(); }
      if (typeof ligado === 'boolean') { dados.claudeFotos = ligado; await salvar(); }
      return situacaoClaude();
    },
    // Usado pelo Atualizar, com ou sem o controle pelo celular ligado.
    fotosClaude:{
      // O painel do computador mostra o andamento.
      acompanhar(aviso) { aoMudarClaude = aviso; if (andamentoClaude) aviso(andamentoClaude); },
      pausar:() => pendentes.pausarClaude(),
      retomar:() => pendentes.retomarClaude(),
      enviaSozinho:() => dados?.claudeEnvia === true,
      porConferir:aba => pendentes.fotoDoClaude(aba),
      async escolhidaNoComputador(aba, foto) {
        await carregar();
        await pendentes.fotoNoComputador(aba, foto, { procurar:dados.claudeFotos !== false && claudeInstalado() });
      },
      async escolher(lista) {
        await carregar();
        if (!lista.length || dados.claudeFotos === false) return 0;
        if (!claudeInstalado()) {
          pendentes.avisarClaude('O Claude ainda não está ligado neste computador. Abra "LIGAR CLAUDE NAS FOTOS.bat", espere o "PRONTO" e reinicie o AutoXS.');
          return 0;
        }
        pendentes.escolherComClaude(lista);
        return lista.length;
      }
    },
    // Chamado no fim de cada Atualizar, do computador ou do celular: espera o
    // Claude terminar as fotos e só então avisa. Um novo Atualizar cancela o anterior.
    comecouAtualizar() { rodadaAviso++; pendentes.zerarEnviadasClaude(); },
    async avisarFimDoAtualizar(resumo) {
      await carregar();
      const minha = rodadaAviso;
      if (!dados.avisos?.ligado || resumo?.interrompido) return;
      await pendentes.esperarClaude();
      const conta = await pendentes.contarParaRevisar();
      if (minha !== rodadaAviso || !dados.avisos?.ligado) return;
      await enviarAviso({ canal:dados.avisos.canal, link:dados.avisos.link, ...montarAviso(resumo && { ...resumo, enviadas:(resumo.enviadas || 0) + pendentes.enviadasClaude() }, conta, Boolean(pendentes.avisoClaude())) });
    },
    retomar:() => retomar(),
    encerrar
  };
}

module.exports = { criarControleCelular, enderecosDaRede, hostPermitido, guardarFoto };
