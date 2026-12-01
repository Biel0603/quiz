# Sistema de Bloqueio de Agendas Médicas

Sistema web para os médicos da clínica solicitarem **bloqueio ou cancelamento de agenda** (consultas e/ou exames). As solicitações chegam ao setor responsável por **WhatsApp** ou **e-mail** e são registradas no **Google Planilhas**. O setor acompanha tudo por um **painel administrativo**.

Tudo roda no **Google Apps Script**, sem hospedagem paga e sem APIs pagas.

---

## 1. Arquivos do projeto

| Arquivo (pasta `src/`) | Função |
|---|---|
| `Code.gs` | Servidor: rotas, validação, protocolo, planilha, e-mails, WhatsApp, autenticação, painel, histórico |
| `Index.html` | Formulário do médico |
| `Admin.html` | Painel administrativo (login + gestão) |
| `CSS.html` | Estilos compartilhados (paleta azul, branco e cinza; layout responsivo) |
| `JavaScript.html` | Lógica do navegador (formulário dinâmico, validação, painel, exportação) |
| `appsscript.json` | Manifesto: fuso horário, permissões e configuração do aplicativo web |
| `tests/` | Testes automatizados do servidor (opcional, uso técnico) |

---

## 2. Passo a passo de instalação

### 2.1 Criar a planilha e o projeto
1. Acesse [sheets.google.com](https://sheets.google.com) com a **conta Google do setor** (de preferência uma conta institucional, não pessoal) e crie uma planilha em branco. Exemplo de nome: **"Bloqueio de Agendas – Banco de Dados"**.
2. Na planilha, abra **Extensões > Apps Script**. O editor abre com um projeto já **vinculado** à planilha.
3. Renomeie o projeto (canto superior esquerdo). Exemplo: **"Bloqueio de Agendas"**.

### 2.2 Copiar os arquivos
1. No editor, abra o arquivo `Código.gs` (ou `Code.gs`), **apague todo o conteúdo** e cole o conteúdo de `src/Code.gs`.
2. Crie os arquivos HTML em **"+" > HTML**, usando **exatamente** estes nomes (sem a extensão `.html`, que o editor adiciona sozinho):
   - `Index` → cole `src/Index.html`
   - `Admin` → cole `src/Admin.html`
   - `CSS` → cole `src/CSS.html`
   - `JavaScript` → cole `src/JavaScript.html`
3. Manifesto: em **Configurações do projeto** (ícone de engrenagem), marque **"Mostrar arquivo de manifesto appsscript.json no editor"**. Volte ao editor, abra `appsscript.json` e substitua o conteúdo pelo de `src/appsscript.json`.
4. Clique em **Salvar** (ícone de disquete).

> Usuários avançados podem publicar com o [clasp](https://github.com/google/clasp): `clasp clone <ID>`, copiar os arquivos de `src/` e rodar `clasp push`.

### 2.3 Executar a instalação e autorizar as permissões
1. Na barra superior do editor, selecione a função **`setup`** e clique em **Executar**.
2. Quando o Google pedir autorização, clique em **Revisar permissões**, escolha a conta do setor e clique em **Permitir**.
   - Se aparecer **"O Google não verificou este app"**, clique em **Avançado > Acessar Bloqueio de Agendas (não seguro)**. Esse aviso é normal em scripts próprios e não publicados na loja do Google.
   - Permissões solicitadas e para que servem:

     | Permissão | Uso |
     |---|---|
     | Ver e editar planilhas | Gravar e ler as solicitações |
     | Enviar e-mail como você | Encaminhar a solicitação ao setor e os comprovantes |
     | Exibir conteúdo em prompts e barras laterais | Menu e janela de administradores na planilha |
     | Ver seu endereço de e-mail | Confirmar que só editores da planilha gerenciam administradores |

3. Volte à planilha. As abas abaixo foram criadas:
   - **Dashboard** (primeira aba: indicadores, gráficos e tabelas, atualizados automaticamente)
   - **Solicitações** (protegida: só o proprietário edita; as colunas técnicas ficam ocultas)
   - **Médicos** (cadastro atualizado automaticamente a cada solicitação)
   - **Especialidades** (lista editável; coluna "Ativa" = SIM/NÃO)
   - **Configurações** (editável, sem alterar código)
   - **Histórico de alterações** (protegida; registro de auditoria)
4. **Recarregue a planilha** (F5). Aparece o menu **🩺 Bloqueio de Agendas**.

### 2.4 Configurar WhatsApp, e-mail e identidade visual
Na aba **Configurações**, preencha a coluna **Valor**:

| Chave | O que informar |
|---|---|
| `NOME_CLINICA` | Nome da clínica |
| `SUBTITULO` | Texto abaixo do nome. Ex.: "Setor de Gestão de Agendas" |
| `LOGO_URL` | URL pública da logomarca (veja abaixo) |
| `WHATSAPP_SETOR` | Apenas números, com DDI e DDD. Ex.: `5511912345678`. Se ficar vazio, o botão WhatsApp não aparece |
| `EMAIL_SETOR` | E-mail que recebe as solicitações. Se ficar vazio, o botão e-mail não aparece |
| `EMAIL_COPIA` | (Opcional) outros e-mails em cópia, separados por vírgula |
| `ENVIAR_COMPROVANTE_AO_MEDICO` | `SIM`/`NÃO`: comprovante por e-mail ao médico |
| `NOTIFICAR_SETOR_SEMPRE_POR_EMAIL` | `SIM` faz o setor receber e-mail também quando o médico usa o WhatsApp |
| `PERMITIR_NOTIFICAR_MEDICO_STATUS` | `SIM` habilita o aviso ao médico quando o status muda |
| `MOTIVOS` | Opções do campo Motivo, separadas por `;` |
| `ANTECEDENCIA_MINIMA_DIAS` | Antecedência mínima da data inicial (0 = a partir de hoje) |
| `PERIODO_MAXIMO_DIAS` | Duração máxima de uma solicitação, em dias |
| `TELEFONE_CONTATO_SETOR` / `MENSAGEM_RODAPE` | Texto exibido no rodapé do formulário |
| `SESSAO_ADMIN_HORAS` | Horas de inatividade (1 a 6) até o painel pedir login de novo |

As alterações valem na próxima vez que a página for aberta. Não é preciso republicar.

**Logomarca hospedada no Google Drive:** envie a imagem para o Drive, clique em **Compartilhar > Qualquer pessoa com o link (Leitor)** e copie o ID do arquivo (o trecho entre `/d/` e `/view`). Em `LOGO_URL`, use:
`https://drive.google.com/thumbnail?id=ID_DO_ARQUIVO&sz=w400`

### 2.5 Configurar o envio de e-mails
- Os e-mails saem **da conta Google que publicou o sistema**, pelo serviço `MailApp`. Não há senha SMTP para configurar.
- Para testar, use o menu **🩺 Bloqueio de Agendas > Testar envio de e-mail ao setor**.
- **Cotas gratuitas:** cerca de **100 destinatários/dia** em contas Gmail e cerca de **1.500/dia** no Google Workspace. Cada solicitação por e-mail consome 1 envio (2 com o comprovante ao médico). Se a cota acabar, o sistema **registra a solicitação mesmo assim**, avisa o médico e sugere o WhatsApp.
- Ao clicar em **Responder** no e-mail recebido, a resposta vai direto para o médico (campo *reply-to*).

### 2.6 Cadastrar os administradores do painel
1. Na planilha, abra **🩺 Bloqueio de Agendas > Gerenciar administradores do painel**.
2. Informe **nome**, **e-mail** (usado como login) e **senha** (mínimo de 8 caracteres, com letras e números) e clique em **Salvar administrador**.
3. Na mesma janela é possível **desativar**, **reativar**, **remover** ou **redefinir a senha** de um administrador. Para redefinir, basta salvar o mesmo e-mail com uma nova senha.

> As senhas ficam nas **Propriedades do Script**, guardadas apenas como hash SHA-256 com salt. Elas nunca vão para a planilha nem para o navegador. Só editores da planilha conseguem usar esse menu.

### 2.7 Publicar como aplicativo web
1. No editor, clique em **Implantar > Nova implantação**.
2. Em **Selecionar tipo** (engrenagem), escolha **Aplicativo da Web**.
3. Preencha:
   - **Descrição:** "Versão 1"
   - **Executar como:** **Eu** (a conta do setor). É isso que permite gravar na planilha sem dar acesso a ela aos médicos.
   - **Quem pode acessar:** **Qualquer pessoa** (os médicos não precisam de conta Google). Em uma organização Google Workspace, é possível escolher "Qualquer pessoa em *sua organização*".
4. Clique em **Implantar** e copie a **URL do app da Web** (termina em `/exec`).
5. Links do sistema:
   - **Formulário dos médicos:** `https://script.google.com/macros/s/.../exec`
   - **Painel administrativo:** `https://script.google.com/macros/s/.../exec?page=admin`

   O menu **🩺 Bloqueio de Agendas > Exibir links do sistema** também mostra esses endereços.
6. Divulgue **somente o link do formulário** aos médicos (por WhatsApp, e-mail ou QR Code).

**Atualizar depois de alterar o código:** **Implantar > Gerenciar implantações > ✏️ Editar > Versão: Nova versão > Implantar**. Assim a URL continua a mesma.

---

## 3. Como o sistema funciona

### Fluxo do médico
1. Preenche o formulário (há validação em tempo real e máscara de telefone). Os horários somem quando "Bloquear o dia inteiro" está marcado.
2. Escolhe **Enviar por WhatsApp** ou **Enviar por e-mail** e revisa o resumo antes de confirmar.
3. O servidor valida tudo novamente, grava na planilha com status **Pendente** e gera um **protocolo único** (`BLQ-AAAA-NNNNN`).
   - **WhatsApp:** abre uma conversa com o setor por um link `wa.me` com a mensagem pronta. O médico **confirma tocando em Enviar** no WhatsApp.
   - **E-mail:** envia automaticamente um e-mail profissional em HTML ao setor e informa se o envio deu certo.
4. A tela de confirmação mostra o protocolo, o resumo e as opções **Enviar também pelo outro canal** (o protocolo continua o mesmo, sem duplicar o registro), **Imprimir comprovante** e **Nova solicitação**.
5. O botão **Consultar andamento de protocolo** mostra o status da solicitação. É preciso informar o protocolo e o CRM.

### Painel administrativo (`?page=admin`)
- Indicadores: **Total, Pendentes, Aprovadas, Recusadas e Concluídas**. Clicar em um indicador filtra a lista.
- Filtros por **médico, especialidade, status e período** (pela data do bloqueio ou pela data da solicitação), além de **pesquisa por nome, CRM ou protocolo**.
- Detalhe de cada solicitação: todos os dados, **alteração de status**, **observações administrativas**, aviso opcional ao médico por e-mail, **verificação de integridade** e **histórico** da solicitação.
- Transições de status permitidas:
  `Pendente → Aprovada | Recusada` · `Aprovada → Concluída | Recusada | Pendente` · `Recusada → Pendente` · `Concluída → Aprovada`.
  A recusa exige justificativa.
- Aba **Histórico de alterações**: quem fez o quê e quando, com valor anterior e novo valor.
- **Exportação de relatórios:** CSV compatível com Excel, impressão/PDF e link de download de uso único (alternativa caso o navegador bloqueie o download).
- Aba **Dashboard**: os mesmos indicadores e gráficos da planilha, com detalhes ao passar o mouse e opção de imprimir/PDF.

### Dashboard (planilha e painel)
Todas as respostas caem na aba **Solicitações**. A partir delas, o sistema monta o **Dashboard** em dois lugares, com os mesmos números:

1. **Aba "Dashboard" da planilha.** É a primeira aba e se atualiza **sozinha** a cada nova solicitação e a cada alteração de status feita no painel. Também pode ser atualizada pelo menu **🩺 Bloqueio de Agendas > Atualizar dashboard**.
2. **Aba "Dashboard" do painel administrativo**, para quem não tem acesso à planilha.

Conteúdo:
- **Indicadores:** total, pendentes, aprovadas, recusadas, concluídas, bloqueios nos próximos 30 dias, dias de agenda bloqueados (aprovados) e taxa de aprovação.
- **Gráficos:** solicitações por mês (12 meses), por status, por especialidade, por motivo, por tipo de atendimento e por canal de envio.
- **Tabelas:** próximos bloqueios (pendentes e aprovados) e médicos com mais solicitações. Abaixo ficam também os dados que alimentam cada gráfico.

A aba Dashboard é gerada pelo sistema e protegida, então não a edite manualmente. Para análises próprias, crie uma aba nova, que pode consultar a aba *Solicitações* com fórmulas ou tabela dinâmica.

> Registrar uma solicitação **nunca** aprova o bloqueio. Toda solicitação começa como **Pendente** e só muda pelo painel.

---

## 4. Segurança e privacidade (LGPD)

| Requisito | Como foi atendido |
|---|---|
| Acesso restrito ao painel | Login com e-mail e senha (hash SHA-256 iterado com salt) e sessão com token aleatório de 256 bits e expiração. **Todas** as funções administrativas validam o token no servidor |
| Força bruta | Bloqueio de 15 minutos após 5 tentativas inválidas, mais um atraso em cada erro |
| Proteção dos registros | Abas *Solicitações*, *Médicos* e *Histórico* protegidas (só o proprietário edita). O painel altera apenas status e observações, nunca os dados do médico. Um hash de integridade detecta edições manuais. Edições simultâneas são detectadas (conflito) |
| Validação no servidor | Todo campo é revalidado e normalizado em `Code.gs` (formato, tamanho, opções permitidas, datas e horários) |
| Sem duplicidade | Cada preenchimento tem um ID único (reenvios e cliques duplos reaproveitam o mesmo registro), há uma chave de duplicidade (mesmo CRM, tipo, datas e horários), um `LockService` para gravações simultâneas e um limite de envios por CRM |
| Histórico | Criação, envio de e-mail, alterações de status e observações, notificações, login/logout e exportações ficam registrados |
| Sem credenciais no navegador | O número do WhatsApp e o e-mail do setor ficam só no servidor. O navegador recebe apenas "canal disponível: sim/não". O link do WhatsApp só é devolvido depois do registro |
| Injeção | Textos que começam com `=`, `+`, `-` ou `@` são gravados como texto (não viram fórmula) na planilha e no CSV. O HTML é sempre escapado |
| Robôs | Campo armadilha (*honeypot*) e limite de requisições |
| Minimização de dados (LGPD) | Só são coletados dados profissionais do médico. Avisos explícitos pedem para não informar dados de pacientes nem de saúde. Os motivos usam categorias genéricas ("Licença ou afastamento"). O "lembrar meus dados" é opcional e fica só no dispositivo do médico |

**Boas práticas recomendadas:** use uma conta institucional, ative a verificação em duas etapas, não compartilhe a planilha com quem não precisa e defina uma política de retenção (por exemplo, arquivar solicitações com mais de 5 anos).

---

## 5. Personalização

### Ajustar o formulário ao questionário oficial da clínica
O formulário é gerado a partir do esquema `FORM_FIELDS` no início de `Code.gs`. Para **adicionar um campo**, inclua um objeto na lista:

```js
{ id: 'unidade', label: 'Unidade de atendimento', column: 'Unidade', section: 'periodo',
  type: 'select', required: true, options: ['Matriz', 'Filial Centro'], width: 'half' }
```

- A **coluna é criada automaticamente** na aba *Solicitações* na próxima vez que o sistema for aberto. O campo também aparece no formulário, na validação, no e-mail, no WhatsApp, no painel e no CSV.
- Tipos disponíveis: `text`, `email`, `tel`, `date`, `time`, `select`, `radio`, `checkbox`, `textarea`.
- Regras disponíveis: `required`, `requiredWhen`, `hideWhen`, `minLength`, `maxLength`, `pattern`, `options`, `optionsSource`.
- Para **remover** um campo, apague o objeto (a coluna antiga fica na planilha, sem uso). Para **mudar o texto exibido**, altere apenas `label`.
- Se mudar o `id` de um campo usado nas regras de data, horário, CRM ou e-mail, atualize também `FIELD_ROLES`.
- Seções e ícones ficam em `FORM_SECTIONS`. Os nomes dos ícones vêm do [Google Material Symbols](https://fonts.google.com/icons).
- Cores: variáveis no início de `CSS.html` (`--primary`, `--primary-700` etc.).
- Status e transições: `STATUS` e `STATUS_FLOW` em `Code.gs`.

Depois de alterar o código: **Salvar > Implantar > Gerenciar implantações > Nova versão**.

---

## 6. Solução de problemas

| Sintoma | Solução |
|---|---|
| "Sistema indisponível" | Execute `setup` no editor e confira se os 5 arquivos têm exatamente os nomes indicados |
| Botão WhatsApp ou e-mail não aparece | Preencha `WHATSAPP_SETOR` (só números, com 55) ou `EMAIL_SETOR` na aba Configurações |
| "E-mail não pôde ser enviado" | Cota diária atingida ou `EMAIL_SETOR` inválido. Teste pelo menu da planilha |
| Login do painel não funciona | Cadastre o administrador pelo menu da planilha. Após 5 erros, aguarde 15 minutos |
| Alteração no código não aparece | Publique uma **nova versão** da implantação |
| Logomarca não aparece | Confira se a URL é pública (https) e se o arquivo do Drive está compartilhado como "Qualquer pessoa com o link" |
| Painel indica "dados alterados diretamente na planilha" | Alguém editou a aba *Solicitações* manualmente. Confira o histórico de versões da planilha (Arquivo > Histórico de versões) |

---

## 7. Testes (opcional, uso técnico)

`tests/test-server.js` executa o `Code.gs` real com os serviços do Apps Script simulados e confere 73 cenários (validação, protocolo, duplicidade, idempotência, permissões, histórico, integridade, exportação, dashboard e bloqueio por força bruta):

```bash
node tests/test-server.js
```
