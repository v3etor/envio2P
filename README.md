<p align="center">
  <img src="./docs/banner.png" alt="Envio2p" width="100%" />
</p>

<p align="center">
  <img alt="status" src="https://img.shields.io/badge/status-ativo-brightgreen" />
  <img alt="license" src="https://img.shields.io/badge/license-MIT-blue" />
  <img alt="astro" src="https://img.shields.io/badge/Astro-BC52EE?logo=astro&logoColor=white" />
  <img alt="react" src="https://img.shields.io/badge/React-20232A?logo=react&logoColor=61DAFB" />
</p>

<h1 align="center">📮 Envio2p</h1>
<p align="center"><em>Arraste o arquivo. E ele já foi.</em></p>
<p align="center"><em>⚡ Experimente a transferência P2P em tempo real</em></p>

<p align="center">
  <a href="https://2p-send.vercel.app/" target="_blank">
    <img src="https://img.shields.io/badge/🔗_Acessar_Envio2P_Online-2563eb?style=for-the-badge&logo=minutemail&logoColor=white" alt="Acesse Envio2P" />
  </a>
</p>

---

Envie arquivos direto do seu navegador para o de outra pessoa — sem passar por nenhuma nuvem guardando os seus dados no meio do caminho, sem cadastro, sem limite artificial de armazenamento. É como entregar um pendrive na mão de alguém, só que a "mão" é a internet.

> Este repositório é a parte **visual/front-end** (o site em si). A parte que ajuda os dois lados a se encontrarem — o servidor de sinalização — mora num repositório separado, linkado lá no fim desta página.

## 🎬 Veja em ação

<p align="center">
  <img src="./docs/demo.gif" alt="Demonstração do Envio2p em uso" width="80%" />
</p>

## 🤔 Motivos para usar o Envio2p

A ideia nasceu de uma irritação simples: por que preciso subir um arquivo pra algum serviço, esperar processar, esperar o outro lado baixar — e ainda confiar que aquele serviço não vai guardar (ou perder) meus dados? Daí vieram os motivos:

- 🔒 **Privacidade de verdade** — o arquivo nunca fica salvo em nenhum servidor, nem por um segundo. Vai direto de um navegador pro outro.
- ⚡ **Sem fricção** — sem criar conta, sem confirmar e-mail. Arrastou, gerou o link, mandou.
- 📱 **Três formas de acessar** — link, QR code ou um código curto pra digitar. Você escolhe o que for mais prático na hora.
- 🎒 **Até 6 arquivos, 2GB no total** — organizados numa fila, com liberdade total pra remover algo selecionado por engano antes de confirmar.
- 🙋 **Quem recebe decide** — nada baixa sozinho. Aparece uma confirmação simples antes de qualquer coisa cair no dispositivo de quem recebe.
- 🌎 **Funciona entre redes diferentes** — alguém no Wi-Fi de casa, outro no 4G do trabalho, sem drama.

## 📸 Capturas de tela

<p align="center">
  <img src="./docs/screenshots/sender-idle.png" alt="Tela de envio" width="80%" />
</p>

<p align="center">
  <img src="./docs/screenshots/sender-queue.png" alt="Fila de arquivos" width="80%" />
</p>

<p align="center">
  <img src="./docs/screenshots/sender-queue-waiting.png" alt="Compartilhamento por link, QR code e código" width="80%" />
</p>

<p align="center">
  <img src="./docs/screenshots/receiver-waiting.png" alt="Tela de quem recebe" width="80%" />
</p>

<p align="center">
  <img src="./docs/screenshots/receiver-confirm.png" alt="Confirmação de download" width="80%" />
</p>

## 🛠️ Tecnologias usadas

- ![Astro](https://img.shields.io/badge/Astro-BC52EE?style=flat&logo=astro&logoColor=white) — estrutura das páginas do site
- ![React](https://img.shields.io/badge/React-20232A?style=flat&logo=react&logoColor=61DAFB) — interatividade das telas
- ![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat&logo=typescript&logoColor=white) — tipagem e segurança do código
- ![TailwindCSS](https://img.shields.io/badge/TailwindCSS-06B6D4?style=flat&logo=tailwindcss&logoColor=white) — estilo visual
- **WebRTC** (nativo do navegador) — a mágica da transferência direta, com criptografia embutida (DTLS)
- **sonner** — notificações (toasts)
- **qrcode** — geração do QR code de acesso à sala
- **lucide-react** — ícones da interface

## 📁 Estrutura deste repositório

```
src/
├── components/react/   → telas de envio e recebimento, e o logo
├── hooks/               → conexão P2P, fila de arquivos, QR code, etc.
├── core/                → regras de negócio (transferência de arquivo)
├── infrastructure/      → comunicação com o servidor de sinalização
└── pages/               → páginas do site (home e a página de cada sala)

public/
├── favicon.svg / favicon.ico
```

## 🚀 Rodando localmente

```bash
npm install
npm run dev
```

Você também vai precisar do servidor de sinalização rodando (veja o repositório dele, linkado abaixo) e de um `.env` — use o `.env.example` como base:

- `PUBLIC_SIGNALING_WS_URL` — endereço do servidor de sinalização
- `PUBLIC_TURN_URL` / `PUBLIC_TURN_USERNAME` / `PUBLIC_TURN_CREDENTIAL` — credenciais de um servidor TURN, necessárias pra transferência funcionar de forma confiável entre redes diferentes

## ☁️ Deploy

Publica normalmente na Vercel (ou qualquer hospedagem de sites estáticos). O servidor de sinalização precisa de um processo Node contínuo

## 🧠 Arquitetura

<p align="center">
  <img src="./docs/architecture-diagram.svg" alt="Diagrama de arquitetura do Envio2p" width="100%" />
</p>

Este repositório cuida dos dois navegadores (remetente e destinatário) e de toda a experiência de uso. O servidor de sinalização só entra na etapa 1 — apresentar um lado pro outro. A partir daí, o arquivo trafega direto entre os navegadores, criptografado, sem intermediário.

## 🗺️ Roadmap

- [x] Envio de até 6 arquivos por vez, com fila e remoção antes de confirmar
- [x] Três formas de acesso à sala: link, QR code e código
- [x] Limite de 2GB por sala
- [x] Confirmação antes de salvar o arquivo recebido
- [x] Tema claro
- [ ] Histórico local de transferências (sem servidor, só no navegador)
- [ ] Suporte a arrastar pastas inteiras
- [ ] Testes automatizados dos hooks principais

## 🔗 Servidor de sinalização

A peça que ajuda os dois lados a se encontrarem mora em outro repositório:

**[https://github.com/v3etor/2P-Server](https://github.com/v3etor/2P-Server)**
