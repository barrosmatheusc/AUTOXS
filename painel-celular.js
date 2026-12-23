// Janela "Celular" do painel inicial: liga o controle e mostra endereço e PIN.
(() => {
  const janela = document.querySelector('#celular');
  const botao = document.querySelector('#abrir-celular');
  if (!janela || !botao) return;
  const estado = janela.querySelector('#celular-estado');
  const chave = janela.querySelector('#celular-chave');
  let ativo = false;

  async function pedir(acao, entrada) {
    chave.disabled = true;
    try {
      if (typeof window.celularAutoXS !== 'function') throw new Error('Reinicie o AutoXS para usar o controle pelo celular.');
      const resposta = await window.celularAutoXS(acao, entrada);
      if (!resposta.ok) throw new Error(resposta.mensagem);
      mostrar(resposta);
      return true;
    } catch (erro) { estado.textContent = erro.message; return false; }
    finally { chave.disabled = false; }
  }

  function mostrar({ ativo:ligado, usuario, enderecos }) {
    ativo = ligado;
    chave.textContent = ativo ? 'Desligar' : 'Ligar';
    janela.querySelector('#celular-dados').hidden = !ativo;
    if (usuario) janela.querySelector('#celular-usuario').value = usuario;
    janela.querySelector('#celular-enderecos').replaceChildren(...enderecos.map(({ url, tailscale }) => {
      const linha = document.createElement('li');
      linha.textContent = url + (tailscale ? ' (fora de casa, pelo Tailscale)' : '');
      return linha;
    }));
    estado.textContent = ativo ? 'Ligado. No celular, abra um destes endereços:'
      : usuario ? 'Desligado.' : 'Crie um usuário e uma senha para o celular.';
  }

  janela.querySelector('#celular-acesso').addEventListener('submit', async evento => {
    evento.preventDefault();
    const senha = janela.querySelector('#celular-senha');
    const salvo = await pedir('definirAcesso',
      { usuario:janela.querySelector('#celular-usuario').value, senha:senha.value });
    if (salvo) { senha.value = ''; estado.textContent += ' Usuário e senha salvos.'; }
  });

  botao.addEventListener('click', () => { janela.showModal(); void pedir('estado'); });
  chave.addEventListener('click', () => void pedir(ativo ? 'desligar' : 'ligar'));
  janela.querySelector('#celular-fechar').addEventListener('click', () => janela.close());
})();
