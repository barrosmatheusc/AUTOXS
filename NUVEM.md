# AutoXS em um PC na nuvem

## Qual PC contratar

Windows 10/11 ou Windows Server 2022 ou mais novo, com área de trabalho. 8 GB de memória é o confortável; o módulo Download e Transcrição pede mais. Linux não serve: os iniciadores e a escolha de pastas são do Windows.

## Instalar

1. Entre no PC pela Área de Trabalho Remota (RDP).
2. Instale Git, Node.js LTS e Tailscale.
3. Baixe o projeto com o Git (o repositório é privado; ele pede o login do GitHub):
   `git clone <endereço do repositório> C:\AutoXS`
4. Dê dois cliques em `C:\AutoXS\INSTALAR NA NUVEM.bat` e siga o que aparecer.

Para levar seus dados do computador atual, copie pela área de trabalho remota: `.env`, `preferencias-autoxs.json` e `historico-autoxs.json`. Ajuste depois a pasta de fotografias nas Configurações.

## Usar pelo celular

1. No PC, abra o AutoXS e clique no botão 📱.
2. Crie o usuário e a senha (mínimo de 10 caracteres; use uma senha só para isto) e clique em **Ligar**. Se o Firewall do Windows perguntar sobre o Node.js, permita.
3. Para abrir o endereço `https` em qualquer celular, sem instalar nada nele, rode uma vez no PowerShell do PC:

```powershell
tailscale funnel --bg 8765
```

O comando mostra o endereço, terminado em `.ts.net`. Na primeira vez ele pede para liberar o Funnel na sua conta do Tailscale.

4. No celular, abra esse endereço e entre com o usuário e a senha.

Na aba **Pendentes** aparecem as matérias abertas no PC que ainda não foram enviadas. Ao tocar em uma, o celular pede a foto, depois o chapéu, mostra o resumo e envia.

Sem o Funnel, o endereço `http://100.x.x.x:8765` funciona só em aparelhos com o Tailscale ligado.

## Cuidados

- Com o Funnel, qualquer pessoa na internet chega à tela de entrada. A proteção é a sua senha; cinco erros seguidos bloqueiam por 15 minutos.
- Para tirar da internet: `tailscale funnel reset`. Para desconectar os celulares: **Desligar** no painel.
- Não digite usuário e senha em endereço `http://` de uma rede que não é sua.
- **Não abra a porta 8765 no painel do provedor.**
- Restrinja a Área de Trabalho Remota ao Tailscale, se o provedor permitir.
- Ao sair da Área de Trabalho Remota, **feche a janela** (desconectar). Não use "Sair" do Windows, que encerra o AutoXS.
- Depois de o PC reiniciar, o AutoXS só abre quando alguém entrar no Windows. Para entrar sozinho existe o Autologon, da Microsoft; ele guarda a senha no computador, avalie antes.
- Use o AutoXS em um computador de cada vez, para o histórico não se dividir.

## Atualizar

Feche o AutoXS e use o `ATUALIZAR AUTOXS.bat`, como nos outros computadores.
