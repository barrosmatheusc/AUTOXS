const PAGINACAO = '.pagination, .dataTables_paginate, .dt-paging, nav[aria-label*="pagina" i], nav[aria-label*="página" i]';
const ESPERA_PAGINA = 45000;
// Depois do Filtrar o CMS pode levar bem mais que isso para trazer as matérias.
const ESPERA_FILA = 120000;

// Esta leitura também é usada durante a espera pela troca da listagem.
// A página atual é lida mesmo quando os números estão escondidos: em janela
// estreita o CMS troca "1 2 3" por "Anterior / Próxima" e esconde os números.
function estadoListagem(entrada) {
  const seletor = typeof entrada === 'string' ? entrada : entrada.seletor;
  const visivel = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const navegacoes = [...document.querySelectorAll(seletor)];
  const atuais = navegacoes.flatMap(el => [...el.querySelectorAll('[aria-current="page"], .active, .current')])
    .map(el => (el.textContent || el.getAttribute('aria-label') || '').trim())
    .map(texto => texto.match(/^(?:p[aá]gina\s*)?(\d+)(?:\s*\(.*\))?$/i)?.[1]).filter(Boolean).map(Number);
  // O CMS também escreve "Carregando..." dentro da paginação ou da tabela enquanto busca a fila.
  // innerText só traz o texto que aparece na tela: um aviso escondido não conta.
  const avisoCarregando = el => /carregando/i.test(el.innerText || '');
  const carregando = [...document.querySelectorAll('.dataTables_processing, .dt-processing, table[aria-busy="true"]')].some(visivel) ||
    navegacoes.filter(visivel).some(avisoCarregando) ||
    [...document.querySelectorAll('tbody tr')].filter(visivel).some(linha => avisoCarregando(linha) && !linha.querySelector('a[href*="/news/edit"]'));
  const links = [...document.querySelectorAll('a[href]')].filter(visivel)
    .map(el => el.getAttribute('href')).filter(href => /\/news\/edit(?:\/|\?)/.test(href));
  const estado = { pagina: atuais.length && atuais.every(n => n === atuais[0]) ? atuais[0] : null,
    paginacao: navegacoes.length > 0, carregando, assinatura: [...new Set(links)].sort().join('|') };
  if (typeof entrada === 'string') return estado;
  // Listagem pronta: terminou de carregar e já mostra matérias ou a paginação.
  if (entrada.pronta) return !estado.carregando && (estado.paginacao || estado.assinatura !== '');
  return estado.pagina === entrada.numero && !estado.carregando &&
    (entrada.mesmaPagina || estado.assinatura !== entrada.anterior);
}

// Endereço do link da página pedida, mesmo escondido, e um resumo da paginação para o log.
function linkDaPagina({ seletor, numero }) {
  const nome = new RegExp('^(?:p[aá]gina\\s*|go to page\\s*|page\\s*)?' + numero + '$', 'i');
  const navegacoes = [...document.querySelectorAll(seletor)];
  const link = navegacoes.flatMap(el => [...el.querySelectorAll('a[href]')])
    .find(a => nome.test((a.textContent || '').trim()) || nome.test((a.getAttribute('aria-label') || '').trim()));
  const href = link && !/^(#|javascript:)/i.test(link.getAttribute('href')) ? link.href : null;
  const visivel = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const resumo = navegacoes.map(el => (visivel(el) ? '' : '(escondida) ') +
    (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim()).join(' | ').slice(0, 200);
  return { href, resumo, endereco: location.href };
}

// Se não conseguir escolher a página, guarda uma cópia da listagem e uma imagem
// em work/falhas-listagem/ (pasta ignorada pelo git) para mostrar exatamente o que o CMS exibia. Não muda o erro original.
async function selecionarPaginaListagem(aba, numero) {
  try {
    await selecionarPagina(aba, numero);
  } catch (erro) {
    await guardarRetratoDaFalha(aba).catch(() => {});
    throw erro;
  }
}

async function guardarRetratoDaFalha(aba) {
  if (process.env.AUTOXS_SEM_RETRATO_FALHA === '1') return;
  const fs = require('fs');
  const path = require('path');
  const pasta = path.join(__dirname, 'work', 'falhas-listagem');
  fs.mkdirSync(pasta, { recursive: true });
  const base = path.join(pasta, 'falha-pagina-' + new Date().toISOString().replace(/[:.]/g, '-'));
  fs.writeFileSync(base + '.html', await aba.content());
  await aba.screenshot({ path: base + '.png', fullPage: true, timeout: 15000 });
  console.log('📸 Retrato da falha guardado em ' + base + '.html/.png');
}

async function selecionarPagina(aba, numero) {
  if (numero !== 1 && numero !== 2) throw new Error('Escolha Página 1 ou Página 2 antes de atualizar.');
  // Depois do filtro o CMS lento ainda pode estar montando a fila: espera ela ficar pronta.
  try {
    await aba.waitForFunction(estadoListagem, {seletor:PAGINACAO, pronta:true}, {timeout:ESPERA_FILA});
  } catch { /* segue com o estado atual */ }
  const antes = await aba.evaluate(estadoListagem, PAGINACAO);
  if (!antes.carregando && antes.pagina === numero) return;
  // Sem controles de paginação, a listagem oferece somente a primeira página.
  if (!antes.paginacao && numero === 1 && !antes.carregando) return;
  const navegacao = aba.locator(PAGINACAO).filter({visible:true});
  const nome = new RegExp('^(?:p[aá]gina\\s*)?' + numero + '$', 'i');
  const controles = navegacao.locator('a, button, [role="button"]').filter({hasText:nome})
    .or(navegacao.getByRole('link', {name:nome}))
    .or(navegacao.getByRole('button', {name:nome})).filter({visible:true});
  if (!await controles.count()) {
    await abrirPorLink(aba, numero, antes);
    return;
  }
  const controle = controles.first();
  if (await controle.evaluate(el => el.matches(':disabled') || Boolean(el.closest('.disabled, [aria-disabled="true"]')))) {
    throw new Error('Página ' + numero + ' não está disponível para seleção. Nenhuma matéria foi aberta.');
  }
  await controle.click();
  // Confere o indicador da página e a renovação das matérias, inclusive em paginação AJAX.
  // O CMS às vezes demora: espera mais e, se ainda não carregou, clica de novo uma vez.
  const alvo = {seletor:PAGINACAO, numero, anterior:antes.assinatura, mesmaPagina:antes.pagina === numero};
  try {
    await aba.waitForFunction(estadoListagem, alvo, {timeout:ESPERA_PAGINA});
    return;
  } catch { /* segue para a segunda tentativa */ }
  console.log('⏳ CMS lento, tentando abrir a página ' + numero + ' de novo…');
  try {
    const novo = controles.first();
    if (await novo.count()) await novo.click({timeout:ESPERA_PAGINA});
    await aba.waitForFunction(estadoListagem, alvo, {timeout:ESPERA_PAGINA});
  } catch {
    throw new Error('Não foi possível confirmar o carregamento da página ' + numero + '. Nenhuma matéria foi aberta.');
  }
}

// Quando o número da página está escondido (janela estreita), segue o link dele.
async function abrirPorLink(aba, numero, antes) {
  const { href, resumo, endereco } = await aba.evaluate(linkDaPagina, {seletor:PAGINACAO, numero});
  if (!href) {
    // Logo depois do filtro a fila está na primeira página, a não ser que o endereço diga outra.
    const pedida = new URL(endereco).searchParams.get('page');
    if (numero === 1 && !antes.carregando && antes.assinatura && (!pedida || pedida === '1')) return;
    throw new Error('Página ' + numero + ' não está disponível na fila filtrada. Nenhuma matéria foi aberta. ' +
      '[paginação: ' + (resumo || 'nenhuma') + ']');
  }
  await aba.goto(href, { waitUntil:'domcontentloaded', timeout:60000 });
  try {
    await aba.waitForFunction(estadoListagem, {seletor:PAGINACAO, numero, mesmaPagina:true}, {timeout:ESPERA_PAGINA});
  } catch {
    throw new Error('Não foi possível confirmar o carregamento da página ' + numero + '. Nenhuma matéria foi aberta.');
  }
}
module.exports = { selecionarPaginaListagem };
