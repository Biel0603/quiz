# Clínica Gastrus · Desbloqueio de Agenda Médica

Formulário de **Solicitação de Desbloqueio de Agenda Médica**, no mesmo modelo do papel da clínica: o médico informa quem é, se o desbloqueio é de consulta, exame ou os dois, os dias e o motivo.

```
Médico preenche o formulário  →  resposta cai na planilha  →  dashboard no site, sempre atualizado
```

Roda no **Google Apps Script** e no **Google Planilhas**, sem custo e sem hospedagem externa.

---

## 1. Arquivos

| Arquivo (pasta `src/`) | Função |
|---|---|
| `Code.gs` | Servidor: recebe e valida as respostas, grava na planilha e calcula o dashboard |
| `Index.html` | Página do formulário |
| `CSS.html` | Visual (azul, branco e cinza; funciona no celular) |
| `JavaScript.html` | Comportamento do formulário (validação e envio) |
| `appsscript.json` | Fuso horário e permissões |

## 2. A planilha

Ao abrir a planilha, você vê **só a aba Respostas**: uma linha por resposta, com a data da solicitação automática. Editar à mão mostra um aviso de confirmação.

Duas abas de ajuste ficam **ocultas**:

| Aba oculta | Conteúdo |
|---|---|
| **Especialidades** | Lista do campo "Especialidade" (coluna "Ativa" = SIM/NÃO) |
| **Configurações** | Nome da clínica, logomarca, motivos, rodapé e **senha do dashboard** |

Para abrir: **🩺 Gastrus > Abrir configurações**, ou clique no ícone **☰** (todas as páginas), no canto inferior esquerdo da planilha.

## 2b. Dashboard

O dashboard pode ser aberto de **3 jeitos**. Todos mostram os mesmos dados:

| Jeito | Como | Senha? |
|---|---|---|
| **Dentro da planilha** (recomendado no dia a dia) | Menu **🩺 Gastrus > 📊 Abrir dashboard** | Não, porque só quem tem acesso à planilha abre |
| **Botão no formulário** | Abra o link do formulário e clique em **"Área do setor (dashboard)"**, no rodapé | Sim |
| **Link curto** | Link do formulário com **`?d`** no final: `https://script.google.com/macros/s/.../exec?d` | Sim |

- A senha é criada sozinha na instalação. Para ver os links e a senha: **🩺 Gastrus > Links e senha do dashboard**.
- Para trocar a senha: **🩺 Gastrus > Abrir configurações** e altere **SENHA_DASHBOARD**. Deixe vazio para desligar o dashboard pelo site.
- Os médicos não têm a senha, então o botão "Área do setor" não mostra nada para eles. **Não divulgue a senha**, porque o dashboard mostra os nomes dos médicos.
- Depois de 20 senhas erradas, o dashboard do site bloqueia por 10 minutos.
- Se o site mostrar *"Não foi possível abrir o arquivo"*, provavelmente há várias contas Google logadas no navegador. Use o dashboard pela planilha ou um perfil do Chrome só com a conta da clínica.

**O que ele mostra** (lido direto da aba Respostas, sempre atualizado e recarregado sozinho a cada 2 minutos):
- **Indicadores:** total de respostas, médicos que responderam, desbloqueios nos próximos 30 dias e total de dias de agenda.
- **Gráficos:** respostas por mês (últimos 12 meses), por especialidade, por motivo e por tipo de atendimento. Passe o mouse para ver os detalhes.
- **Tabelas:** próximos desbloqueios (por data) e médicos com mais respostas.

Funciona no computador e no celular.

## 3. Instalação rápida (2 arquivos, cerca de 5 minutos)

A pasta **`instalacao-rapida/`** tem o sistema inteiro em só 2 arquivos: `Code.gs` e `Index.html`, com o visual e o comportamento já embutidos.

1. Crie uma planilha em branco em [sheets.google.com](https://sheets.google.com) e abra **Extensões > Apps Script**.
2. No `Código.gs`, apague tudo e cole `instalacao-rapida/Code.gs`.
3. Clique em **"+" > HTML**, digite o nome `Index` e cole `instalacao-rapida/Index.html` (apague o conteúdo padrão antes).
4. Salve, selecione a função **`setup`**, clique em **Executar** e autorize. Se aparecer "app não verificado": **Avançado > Acessar**.
5. Clique em **Implantar > Nova implantação > App da Web**, com **Executar como: Eu** e **Quem pode acessar: Qualquer pessoa**, e depois em **Implantar**. A URL gerada é o link do formulário.

> Para desenvolvedores: a pasta `instalacao-rapida/` é gerada a partir de `src/` com `node scripts/gerar-instalacao-rapida.js`.

## 3b. Instalação completa (arquivos separados)

### 3b.1 Criar a planilha e colar os arquivos
1. Em [sheets.google.com](https://sheets.google.com), com a conta Google da clínica, crie uma planilha em branco. Exemplo de nome: **"Gastrus – Bloqueio de Agenda"**.
2. Abra **Extensões > Apps Script**.
3. No arquivo `Código.gs`, apague tudo e cole o conteúdo de `src/Code.gs`.
4. Em **"+" > HTML**, crie 3 arquivos com **exatamente** estes nomes e cole o conteúdo correspondente: `Index`, `CSS` e `JavaScript`.
5. Em **Configurações do projeto** (engrenagem), marque **"Mostrar arquivo de manifesto appsscript.json"**. Abra o `appsscript.json` e cole o conteúdo de `src/appsscript.json`.
6. Clique em **Salvar**.

### 3b.2 Preparar a planilha e autorizar
1. Selecione a função **`setup`** e clique em **Executar**.
2. Clique em **Revisar permissões**, escolha a conta e clique em **Permitir**.
   - Se aparecer *"O Google não verificou este app"*, clique em **Avançado > Acessar (não seguro)**. Esse aviso é normal em scripts próprios.
   - Permissões pedidas: **planilhas** (gravar e ler as respostas), **menu na planilha** e **seu e-mail** (confirmar que só editores usam o menu).
3. Volte à planilha e recarregue a página (F5). A aba **Respostas** e o menu **🩺 Gastrus** aparecem.

### 3b.3 Publicar o formulário
1. No Apps Script, clique em **Implantar > Nova implantação > (engrenagem) Aplicativo da Web**.
2. Preencha:
   - **Executar como:** **Eu**
   - **Quem pode acessar:** **Qualquer pessoa** (os médicos não precisam de conta Google)
3. Clique em **Implantar** e copie a **URL do app da Web**. Esse é o **link do formulário** que vai para os médicos (por WhatsApp, e-mail ou QR Code).

O menu **🩺 Gastrus > Links e senha do dashboard** mostra o link do formulário, o link do dashboard e a senha a qualquer momento.

**Depois de alterar o código:** **Implantar > Gerenciar implantações > ✏️ > Versão: Nova versão > Implantar**. O link continua o mesmo.

### Personalizar (aba Configurações)

| Chave | O que informar |
|---|---|
| `NOME_CLINICA` | Já vem como **Clínica Gastrus** |
| `SUBTITULO` | Texto abaixo do nome |
| `LOGO_URL` | A logomarca da Gastrus já vem embutida; deixe vazio. Para trocar, informe um link público. No Google Drive: compartilhe como "Qualquer pessoa com o link" e use `https://drive.google.com/thumbnail?id=ID_DO_ARQUIVO&sz=w400` |
| `SENHA_DASHBOARD` | Senha do dashboard no site (criada automaticamente). Vazio = dashboard desligado |
| `MOTIVOS` | Opções do motivo, separadas por `;`. Já vêm as do modelo oficial; mantenha `Outro` para o campo de texto aparecer |
| `ANTECEDENCIA_MINIMA_DIAS` | 0 = permite a partir de hoje |
| `PERIODO_MAXIMO_DIAS` | Máximo de dias numa única resposta |
| `TELEFONE_CONTATO_SETOR` / `MENSAGEM_RODAPE` | Texto do rodapé do formulário |

As mudanças valem na próxima vez que o formulário for aberto, sem republicar.

## 4. Como funciona para o médico

1. Abre o link, sem login.
2. Preenche:
   - **Nome do médico** e **especialidade**;
   - **consulta, exame ou consulta e exame**;
   - **data de início** e **data de término**. "Dia inteiro" já vem marcado; desmarcando, aparecem os horários;
   - **motivo do desbloqueio**: Férias / Recesso · Congresso / Curso / Evento Científico · Compromisso Pessoal / Saúde · Reunião Clínica / Administrativa · Outro. Em "Outro", aparece um campo para escrever qual.

   Erros aparecem na hora, em vermelho. A **data da solicitação** é preenchida automaticamente.
3. Clica em **Enviar** e vê **"Resposta enviada com sucesso!"**, com um botão para enviar outra.
4. Opcionalmente, marca **"Lembrar meu nome e especialidade"**. Esses dados ficam guardados só no aparelho dele.

## 5. Segurança e LGPD

- **Validação no servidor:** todos os campos são conferidos de novo no `Code.gs` antes de gravar.
- **Sem duplicidade:** clique duplo ou reenvio não geram outra linha. Uma resposta com os mesmos dados (médico, tipo, datas e horários) recebe o aviso "você já enviou". O nome é comparado sem acentos e sem "Dr./Dra.".
- **Proteção da planilha:**
  - os médicos não têm acesso à planilha, só ao formulário;
  - o dashboard do site só abre com senha;
  - a aba Respostas pede confirmação antes de qualquer edição manual;
  - textos que começam com `=` nunca viram fórmula.
- **Abuso:** há uma armadilha anti-robô e um limite de 10 respostas por médico por hora.
- **Sem credenciais no navegador:** a página só recebe o nome da clínica, a lista de opções e as regras de validação.
- **LGPD:** só são coletados o nome e a especialidade do médico, além dos dias e do motivo. O formulário avisa para não informar dados de pacientes nem de saúde.

## 6. Ajustar o questionário

As perguntas ficam na lista `FORM_FIELDS`, no início do `Code.gs`. Exemplo de campo novo:

```js
{ id: 'unidade', label: 'Unidade de atendimento', column: 'Unidade', section: 'periodo',
  type: 'select', required: true, options: ['Matriz', 'Filial Centro'], width: 'half' }
```

A coluna nova é criada sozinha na aba *Respostas*. Tipos aceitos: `text`, `email`, `tel`, `date`, `time`, `select`, `radio`, `checkbox`, `textarea`. Depois de alterar, publique uma nova versão (Implantar > Gerenciar implantações > ✏️ > Nova versão).

## 7. Problemas comuns

| Sintoma | Solução |
|---|---|
| "Formulário indisponível" | Execute `setup` no editor e confira os nomes dos arquivos (`Index`, `CSS`, `JavaScript`) |
| Mudança no código não aparece | Publique uma **nova versão** da implantação |
| Esqueci a senha do dashboard | **🩺 Gastrus > Links e senha do dashboard** |
| Logomarca não aparece | A imagem precisa estar pública (https) |

## 8. Testes (uso técnico)

```bash
node tests/test-server.js
```

Executa o `Code.gs` real com os serviços do Google simulados e confere 49 cenários: validação, gravação na planilha, duplicidade, dashboard e segurança.
