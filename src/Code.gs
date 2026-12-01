/**
 * =============================================================================
 *  SISTEMA DE SOLICITAÇÃO DE BLOQUEIO / CANCELAMENTO DE AGENDAS MÉDICAS
 *  Google Apps Script + Google Planilhas (sem hospedagem externa)
 * =============================================================================
 *  Arquivo: Code.gs (lado servidor)
 *
 *  Organização do arquivo:
 *    1.  Configuração geral e ESQUEMA DO FORMULÁRIO  <-- personalize aqui
 *    2.  Roteamento do aplicativo web (doGet / include)
 *    3.  Instalação e estrutura da planilha (setup, menus, proteções)
 *    4.  Camada de dados (leitura/escrita na planilha)
 *    5.  Configurações (aba "Configurações")
 *    6.  Validação e normalização dos dados (servidor)
 *    7.  Protocolo, duplicidade e integridade
 *    8.  Notificações (e-mail e WhatsApp)
 *    9.  API pública (formulário do médico)
 *    10. Autenticação do painel administrativo
 *    11. API administrativa
 *    12. Dashboard (aba da planilha + painel)
 *    13. Histórico de alterações
 *    14. Gestão de administradores (menu da planilha)
 *    15. Utilitários
 *
 *  Regra de segurança importante: toda função de nível superior SEM "_" no
 *  final pode ser chamada pelo navegador via google.script.run. Funções
 *  internas terminam com "_" e NÃO são acessíveis pelo navegador.
 * =============================================================================
 */

// =============================================================================
// 1. CONFIGURAÇÃO GERAL E ESQUEMA DO FORMULÁRIO
// =============================================================================

const APP = Object.freeze({
  NAME: 'Bloqueio de Agendas Médicas',
  VERSION: '1.0.0',
  STRUCTURE_VERSION: '2',
  DEFAULT_TIMEZONE: 'America/Sao_Paulo',
  PROTOCOL_PREFIX: 'BLQ',            // Ex.: BLQ-2026-00001
  LOCK_TIMEOUT_MS: 25000,
  SESSION_MAX_SECONDS: 21600,        // limite do CacheService (6 h)
  LOGIN_MAX_ATTEMPTS: 5,
  LOGIN_LOCK_SECONDS: 900,           // 15 min de bloqueio após tentativas inválidas
  SUBMIT_LIMIT_PER_HOUR: 10,         // por CRM
  STATUS_QUERY_LIMIT: 20,            // consultas de protocolo por 10 min
  PASSWORD_MIN_LENGTH: 8,
  HASH_ITERATIONS: 1000,
  HISTORY_MAX_ROWS: 500,
  MAX_TEXT_LENGTH: 5000
});

/** Nomes das abas criadas automaticamente. */
const SHEETS = Object.freeze({
  REQUESTS: 'Solicitações',
  DOCTORS: 'Médicos',
  SPECIALTIES: 'Especialidades',
  SETTINGS: 'Configurações',
  HISTORY: 'Histórico de alterações',
  DASHBOARD: 'Dashboard'
});

/** Status possíveis. O registro NUNCA nasce aprovado: sempre "Pendente". */
const STATUS = Object.freeze({
  PENDING: 'Pendente',
  APPROVED: 'Aprovada',
  REJECTED: 'Recusada',
  DONE: 'Concluída'
});
const STATUS_LIST = [STATUS.PENDING, STATUS.APPROVED, STATUS.REJECTED, STATUS.DONE];

/** Transições de status permitidas no painel administrativo. */
const STATUS_FLOW = Object.freeze({
  'Pendente': ['Aprovada', 'Recusada'],
  'Aprovada': ['Concluída', 'Recusada', 'Pendente'],
  'Recusada': ['Pendente'],
  'Concluída': ['Aprovada']
});

/** Canais de envio. */
const CHANNELS = Object.freeze({ whatsapp: 'WhatsApp', email: 'E-mail' });

/**
 * Seções do formulário (ordem de exibição).
 * Ícones: nomes do Google Material Symbols (https://fonts.google.com/icons).
 */
const FORM_SECTIONS = [
  { id: 'medico',  title: 'Dados do médico',       icon: 'stethoscope', description: 'Identificação profissional do solicitante.' },
  { id: 'periodo', title: 'Período do bloqueio',    icon: 'event_busy',  description: 'Informe quando a agenda deverá ficar indisponível.' },
  { id: 'motivo',  title: 'Motivo e observações',   icon: 'edit_note',   description: 'Não informe dados de pacientes nem detalhes de saúde.' }
];

/**
 * ESQUEMA DO FORMULÁRIO — personalize conforme o questionário oficial da clínica.
 *
 * Propriedades de cada campo:
 *  id            identificador interno (letras, sem espaço). NÃO altere ids usados em FIELD_ROLES.
 *  label         rótulo exibido ao médico.
 *  column        nome da coluna na aba "Solicitações" (novas colunas são criadas automaticamente).
 *  section       id da seção em FORM_SECTIONS.
 *  type          text | email | tel | date | time | select | radio | checkbox | textarea
 *  required      true/false
 *  requiredWhen  { field, equals } -> obrigatório somente quando a condição for verdadeira
 *  hideWhen      { field, equals } -> oculto (e ignorado) quando a condição for verdadeira
 *  options       lista fixa de opções (texto ou { value, label, icon })
 *  optionsSource 'especialidades' (aba Especialidades) ou 'motivos' (aba Configurações)
 *  minLength / maxLength / pattern / patternMessage / placeholder / help / autocomplete
 *  transform     name | crm | phone | email (normalização aplicada no servidor e no navegador)
 *  width         full | half
 *  remember      true -> pode ser lembrado no dispositivo do médico (opcional, com consentimento)
 */
const FORM_FIELDS = [
  { id: 'nome', label: 'Nome completo do médico', column: 'Nome do Médico', section: 'medico', type: 'text',
    required: true, minLength: 5, maxLength: 120, transform: 'name', width: 'full', remember: true,
    autocomplete: 'name', placeholder: 'Ex.: Maria Fernanda Souza',
    pattern: "^[A-Za-zÀ-ÖØ-öø-ÿ'.\\- ]+$", patternMessage: 'Use apenas letras, espaços, pontos, hífens ou apóstrofos.' },

  { id: 'crm', label: 'CRM', column: 'CRM', section: 'medico', type: 'text',
    required: true, maxLength: 12, transform: 'crm', width: 'half', remember: true,
    placeholder: 'Ex.: 123456-SP', help: 'Número do CRM com a UF.',
    pattern: '^[0-9]{4,8}(-[A-Z]{2})?$', patternMessage: 'Informe de 4 a 8 dígitos, opcionalmente seguidos da UF. Ex.: 123456-SP' },

  { id: 'especialidade', label: 'Especialidade médica', column: 'Especialidade', section: 'medico', type: 'select',
    required: true, optionsSource: 'especialidades', width: 'half', remember: true },

  { id: 'telefone', label: 'Telefone para contato', column: 'Telefone', section: 'medico', type: 'tel',
    required: true, transform: 'phone', width: 'half', remember: true, autocomplete: 'tel',
    placeholder: '(11) 91234-5678' },

  { id: 'email', label: 'E-mail', column: 'E-mail', section: 'medico', type: 'email',
    required: true, maxLength: 120, transform: 'email', width: 'half', remember: true, autocomplete: 'email',
    placeholder: 'nome@exemplo.com' },

  { id: 'tipoAtendimento', label: 'Tipo de atendimento', column: 'Tipo de Atendimento', section: 'periodo', type: 'radio',
    required: true, width: 'full',
    options: [
      { value: 'Consulta', icon: 'stethoscope' },
      { value: 'Exame', icon: 'biotech' },
      { value: 'Ambos', icon: 'done_all' }
    ] },

  { id: 'dataInicial', label: 'Data inicial do bloqueio', column: 'Data Inicial', section: 'periodo', type: 'date',
    required: true, width: 'half' },

  { id: 'dataFinal', label: 'Data final do bloqueio', column: 'Data Final', section: 'periodo', type: 'date',
    required: true, width: 'half' },

  { id: 'diaInteiro', label: 'Bloquear o dia inteiro', column: 'Dia Inteiro', section: 'periodo', type: 'checkbox',
    width: 'full', help: 'Marque para bloquear todos os horários das datas informadas.' },

  { id: 'horaInicial', label: 'Horário inicial', column: 'Horário Inicial', section: 'periodo', type: 'time',
    required: true, hideWhen: { field: 'diaInteiro', equals: true }, width: 'half' },

  { id: 'horaFinal', label: 'Horário final', column: 'Horário Final', section: 'periodo', type: 'time',
    required: true, hideWhen: { field: 'diaInteiro', equals: true }, width: 'half' },

  { id: 'previsaoRetorno', label: 'Previsão de retorno', column: 'Previsão de Retorno', section: 'periodo', type: 'date',
    required: false, width: 'half', help: 'Data prevista para retomar os atendimentos (opcional).' },

  { id: 'motivo', label: 'Motivo do bloqueio da agenda', column: 'Motivo', section: 'motivo', type: 'select',
    required: true, optionsSource: 'motivos', width: 'full' },

  { id: 'observacoes', label: 'Observações adicionais', column: 'Observações', section: 'motivo', type: 'textarea',
    required: false, requiredWhen: { field: 'motivo', equals: 'Outro' }, maxLength: 1000, width: 'full',
    placeholder: 'Ex.: remarcar pacientes já agendados para a semana seguinte.',
    help: 'Obrigatório quando o motivo for "Outro". Não inclua dados de pacientes nem informações de saúde.' }
];

/**
 * Papel de cada campo nas regras de negócio (datas, duplicidade, e-mails).
 * Se renomear o id de um campo acima, ajuste aqui também.
 */
const FIELD_ROLES = Object.freeze({
  name: 'nome',
  crm: 'crm',
  specialty: 'especialidade',
  phone: 'telefone',
  email: 'email',
  type: 'tipoAtendimento',
  startDate: 'dataInicial',
  endDate: 'dataFinal',
  fullDay: 'diaInteiro',
  startTime: 'horaInicial',
  endTime: 'horaFinal',
  returnDate: 'previsaoRetorno',
  reason: 'motivo',
  notes: 'observacoes'
});

/** Colunas de controle da aba "Solicitações". */
const COL = Object.freeze({
  PROTOCOL: 'Protocolo',
  REQUESTED_AT: 'Data/Hora da Solicitação',
  CHANNEL: 'Canal de Envio',
  STATUS: 'Status',
  ADMIN_NOTES: 'Observações Administrativas',
  UPDATED_AT: 'Atualizado em',
  UPDATED_BY: 'Atualizado por',
  EMAIL_SENT_AT: 'E-mail ao Setor Enviado em',
  SUBMISSION_ID: 'ID de Envio',
  DEDUP_KEY: 'Chave de Duplicidade',
  INTEGRITY: 'Hash de Integridade'
});
const HIDDEN_COLUMNS = [COL.SUBMISSION_ID, COL.DEDUP_KEY, COL.INTEGRITY];

const DOCTOR_HEADERS = ['CRM', 'Nome', 'Especialidade', 'Telefone', 'E-mail', 'Primeira Solicitação', 'Última Solicitação', 'Total de Solicitações'];
const SPECIALTY_HEADERS = ['Especialidade', 'Ativa (SIM/NÃO)'];
const SETTINGS_HEADERS = ['Chave', 'Valor', 'Descrição'];
const HISTORY_HEADERS = ['Data/Hora', 'Usuário', 'Protocolo', 'Ação', 'Campo', 'Valor Anterior', 'Novo Valor', 'Detalhes'];

const DEFAULT_SPECIALTIES = [
  'Anestesiologia', 'Cardiologia', 'Cirurgia Geral', 'Clínica Médica', 'Dermatologia', 'Endocrinologia',
  'Gastroenterologia', 'Geriatria', 'Ginecologia e Obstetrícia', 'Hematologia', 'Infectologia', 'Mastologia',
  'Nefrologia', 'Neurologia', 'Nutrologia', 'Oftalmologia', 'Oncologia', 'Ortopedia e Traumatologia',
  'Otorrinolaringologia', 'Pediatria', 'Pneumologia', 'Psiquiatria', 'Radiologia e Diagnóstico por Imagem',
  'Reumatologia', 'Urologia', 'Outra'
];

/**
 * Configurações editáveis na aba "Configurações" (sem alterar o código).
 * public:true -> pode ser enviada ao navegador. As demais NUNCA saem do servidor.
 */
const DEFAULT_SETTINGS = [
  { key: 'NOME_CLINICA', value: 'Clínica Gastruns', public: true,
    description: 'Nome exibido no topo do sistema, nos e-mails e nas mensagens de WhatsApp.' },
  { key: 'SUBTITULO', value: 'Setor de Gestão de Agendas', public: true,
    description: 'Texto exibido abaixo do nome da clínica.' },
  { key: 'LOGO_URL', value: '', public: true,
    description: 'URL pública da logomarca (PNG/JPG/SVG). Imagem no Google Drive: compartilhe como "Qualquer pessoa com o link" e use https://drive.google.com/thumbnail?id=ID_DO_ARQUIVO&sz=w400' },
  { key: 'WHATSAPP_SETOR', value: '', public: false,
    description: 'WhatsApp do setor responsável, somente números com DDI 55 e DDD. Ex.: 5511912345678. Vazio = opção WhatsApp desativada.' },
  { key: 'EMAIL_SETOR', value: '', public: false,
    description: 'E-mail do setor que recebe as solicitações. Vazio = opção e-mail desativada.' },
  { key: 'EMAIL_COPIA', value: '', public: false,
    description: '(Opcional) Outros e-mails que recebem cópia, separados por vírgula.' },
  { key: 'ENVIAR_COMPROVANTE_AO_MEDICO', value: 'SIM', public: false,
    description: 'SIM = o médico recebe um comprovante por e-mail quando escolhe o envio por e-mail.' },
  { key: 'NOTIFICAR_SETOR_SEMPRE_POR_EMAIL', value: 'NÃO', public: false,
    description: 'SIM = o setor também recebe e-mail quando o médico escolhe o envio por WhatsApp.' },
  { key: 'PERMITIR_NOTIFICAR_MEDICO_STATUS', value: 'SIM', public: false,
    description: 'SIM = o painel permite avisar o médico por e-mail quando o status mudar.' },
  { key: 'MOTIVOS', value: 'Férias;Congresso ou evento científico;Curso ou capacitação;Compromisso pessoal;Licença ou afastamento;Atividade administrativa ou reunião;Plantão em outra unidade;Outro', public: true,
    description: 'Opções do campo "Motivo", separadas por ponto e vírgula. Mantenha "Outro" para exigir detalhamento.' },
  { key: 'ANTECEDENCIA_MINIMA_DIAS', value: '0', public: true,
    description: 'Dias mínimos de antecedência para a data inicial (0 = permite a partir de hoje).' },
  { key: 'PERIODO_MAXIMO_DIAS', value: '180', public: true,
    description: 'Quantidade máxima de dias em uma única solicitação.' },
  { key: 'TELEFONE_CONTATO_SETOR', value: '', public: true,
    description: '(Opcional) Telefone exibido aos médicos no rodapé para dúvidas.' },
  { key: 'MENSAGEM_RODAPE', value: 'Dúvidas? Entre em contato com o setor de agendamento.', public: true,
    description: 'Texto exibido no rodapé do formulário.' },
  { key: 'SESSAO_ADMIN_HORAS', value: '4', public: false,
    description: 'Horas de inatividade (1 a 6) até a sessão do painel administrativo expirar.' }
];

// =============================================================================
// 2. ROTEAMENTO DO APLICATIVO WEB
// =============================================================================

/**
 * Ponto de entrada do aplicativo web.
 *   /exec               -> formulário do médico
 *   /exec?page=admin    -> painel administrativo (exige login)
 *   /exec?action=export -> download de relatório (link de uso único)
 */
function doGet(e) {
  const params = (e && e.parameter) || {};
  try {
    ensureStructure_();
    if (params.action === 'export') return exportDownload_(params.id);

    const isAdmin = String(params.page || '').toLowerCase() === 'admin';
    const settings = getSettings_();
    const template = HtmlService.createTemplateFromFile(isAdmin ? 'Admin' : 'Index');
    template.bootstrap = safeJson_(isAdmin ? buildAdminBootstrap_(settings) : buildPublicBootstrap_(settings));
    template.clinicName = settings.NOME_CLINICA;

    return template.evaluate()
      .setTitle((isAdmin ? 'Painel Administrativo' : 'Bloqueio de Agenda') + ' · ' + settings.NOME_CLINICA)
      .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
  } catch (err) {
    console.error('doGet', err && err.stack ? err.stack : err);
    const message = err instanceof AppError ? err.message : 'Não foi possível carregar o sistema. Tente novamente em instantes.';
    return HtmlService.createHtmlOutput(
      '<div style="font-family:Arial,sans-serif;max-width:560px;margin:60px auto;padding:24px;border:1px solid #dbe3ee;border-radius:12px;color:#1e293b">' +
      '<h2 style="color:#0d47a1;margin-top:0">Sistema indisponível</h2><p>' + escapeHtml_(message) + '</p></div>')
      .setTitle('Sistema indisponível')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }
}

/** Inclui arquivos HTML parciais (somente os permitidos). */
function include(filename) {
  const allowed = ['CSS', 'JavaScript'];
  if (allowed.indexOf(filename) === -1) throw new Error('Arquivo não permitido.');
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

function clinicInfo_(settings) {
  return {
    name: settings.NOME_CLINICA,
    subtitle: settings.SUBTITULO,
    logoUrl: /^https:\/\//i.test(settings.LOGO_URL) ? settings.LOGO_URL : '',
    footer: settings.MENSAGEM_RODAPE,
    phone: settings.TELEFONE_CONTATO_SETOR
  };
}

function buildPublicBootstrap_(settings) {
  return {
    page: 'form',
    version: APP.VERSION,
    clinic: clinicInfo_(settings),
    timezone: tz_(),
    today: todayISO_(),
    serverTime: Date.now(),
    sections: FORM_SECTIONS,
    fields: clientFields_(settings),
    roles: FIELD_ROLES,
    rules: {
      minAdvanceDays: intSetting_(settings.ANTECEDENCIA_MINIMA_DIAS, 0, 0, 365),
      maxRangeDays: intSetting_(settings.PERIODO_MAXIMO_DIAS, 180, 1, 3650)
    },
    // Somente indicadores booleanos: o número e o e-mail do setor não são enviados ao navegador.
    channels: {
      whatsapp: isWhatsAppConfigured_(settings),
      email: isEmailConfigured_(settings)
    }
  };
}

function buildAdminBootstrap_(settings) {
  return {
    page: 'admin',
    version: APP.VERSION,
    clinic: clinicInfo_(settings),
    timezone: tz_(),
    today: todayISO_(),
    sections: FORM_SECTIONS,
    fields: clientFields_(settings),
    roles: FIELD_ROLES,
    statuses: STATUS_LIST,
    statusFlow: STATUS_FLOW,
    notifyDoctorEnabled: settingBool_(settings.PERMITIR_NOTIFICAR_MEDICO_STATUS)
  };
}

/** Campos com opções resolvidas, prontos para o navegador. */
function clientFields_(settings) {
  return FORM_FIELDS.map(function (f) {
    const copy = JSON.parse(JSON.stringify(f));
    if (f.type === 'select' || f.type === 'radio') copy.options = resolveOptions_(f, settings);
    return copy;
  });
}

// =============================================================================
// 3. INSTALAÇÃO E ESTRUTURA DA PLANILHA
// =============================================================================

/**
 * Executar UMA VEZ pelo editor do Apps Script (vinculado à planilha).
 * Cria/repara abas, cabeçalhos, configurações padrão e proteções.
 */
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error('Abra o editor pela planilha (Extensões > Apps Script) e execute setup() novamente.');
  }
  requireTrustedOperator_(ss);
  PropertiesService.getScriptProperties().setProperty('SPREADSHEET_ID', ss.getId());
  buildStructure_(ss);
  const msg = 'Estrutura criada/atualizada com sucesso na planilha "' + ss.getName() + '".';
  console.log(msg);
  return msg;
}

/** Verifica (rapidamente) se a estrutura está atualizada; cria o que faltar. */
function ensureStructure_() {
  const props = PropertiesService.getScriptProperties();
  const signature = structureSignature_();
  if (props.getProperty('STRUCTURE_SIGNATURE') === signature) return;
  withLock_(function () {
    if (props.getProperty('STRUCTURE_SIGNATURE') === signature) return;
    buildStructure_(getSpreadsheet_());
  });
}

function structureSignature_() {
  return APP.STRUCTURE_VERSION + ':' + sha256Hex_(requestHeaders_().join('|')).slice(0, 16);
}

function requestHeaders_() {
  return [COL.PROTOCOL, COL.REQUESTED_AT]
    .concat(FORM_FIELDS.map(function (f) { return f.column; }))
    .concat([COL.CHANNEL, COL.STATUS, COL.ADMIN_NOTES, COL.UPDATED_AT, COL.UPDATED_BY,
      COL.EMAIL_SENT_AT, COL.SUBMISSION_ID, COL.DEDUP_KEY, COL.INTEGRITY]);
}

function buildStructure_(ss) {
  try { ss.setSpreadsheetTimeZone(tz_()); } catch (e) { console.warn('Fuso horário:', e); }

  // Solicitações
  const req = ensureSheetWithHeaders_(ss, SHEETS.REQUESTS, requestHeaders_());
  const reqMap = headerMap_(req).map;
  HIDDEN_COLUMNS.forEach(function (h) {
    if (reqMap[h] !== undefined) req.hideColumns(reqMap[h] + 1);
  });
  protectSheet_(req, false);

  // Médicos
  const doc = ensureSheetWithHeaders_(ss, SHEETS.DOCTORS, DOCTOR_HEADERS);
  protectSheet_(doc, false);

  // Especialidades
  const spec = ensureSheetWithHeaders_(ss, SHEETS.SPECIALTIES, SPECIALTY_HEADERS);
  if (spec.getLastRow() < 2) {
    spec.getRange(2, 1, DEFAULT_SPECIALTIES.length, 2)
      .setValues(DEFAULT_SPECIALTIES.map(function (s) { return [s, 'SIM']; }));
  }
  protectSheet_(spec, true);

  // Configurações (adiciona somente chaves ausentes; nunca sobrescreve valores)
  const set = ensureSheetWithHeaders_(ss, SHEETS.SETTINGS, SETTINGS_HEADERS);
  const existing = {};
  if (set.getLastRow() > 1) {
    set.getRange(2, 1, set.getLastRow() - 1, 1).getDisplayValues()
      .forEach(function (r) { existing[String(r[0]).trim()] = true; });
  }
  const missing = DEFAULT_SETTINGS.filter(function (s) { return !existing[s.key]; })
    .map(function (s) { return [s.key, s.value, s.description]; });
  if (missing.length) {
    const start = set.getLastRow() + 1;
    set.getRange(start, 1, missing.length, 3).setNumberFormat('@').setValues(missing);
  }
  set.setColumnWidth(1, 260).setColumnWidth(2, 320).setColumnWidth(3, 560);
  set.getRange(1, 3, Math.max(set.getLastRow(), 1), 1).setWrap(true);
  protectSheet_(set, true);

  // Histórico
  const hist = ensureSheetWithHeaders_(ss, SHEETS.HISTORY, HISTORY_HEADERS);
  protectSheet_(hist, false);

  // Dashboard (primeira aba da planilha)
  ensureDashboardSheet_(ss);

  // Remove a aba padrão vazia ("Página1"/"Sheet1"), se existir
  ['Página1', 'Sheet1', 'Planilha1'].forEach(function (name) {
    const sh = ss.getSheetByName(name);
    if (sh && sh.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(sh);
  });

  PropertiesService.getScriptProperties().setProperty('STRUCTURE_SIGNATURE', structureSignature_());
  refreshDashboardSafe_();
}

function ensureSheetWithHeaders_(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  const lastCol = sheet.getLastColumn();
  const current = lastCol ? sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map(function (h) { return String(h).trim(); }) : [];
  const toAdd = headers.filter(function (h) { return current.indexOf(h) === -1; });
  if (toAdd.length) {
    const startCol = current.filter(String).length ? lastCol + 1 : 1;
    if (startCol === 1 && lastCol > 0) sheet.getRange(1, 1, 1, lastCol).clearContent();
    const needed = startCol + toAdd.length - 1;
    if (sheet.getMaxColumns() < needed) sheet.insertColumnsAfter(sheet.getMaxColumns(), needed - sheet.getMaxColumns());
    sheet.getRange(1, startCol, 1, toAdd.length).setValues([toAdd]);
  }
  const total = sheet.getLastColumn();
  sheet.getRange(1, 1, 1, total)
    .setFontWeight('bold').setFontColor('#ffffff').setBackground('#0d47a1')
    .setVerticalAlignment('middle').setWrap(true);
  sheet.setFrozenRows(1);
  sheet.setRowHeight(1, 36);
  return sheet;
}

/**
 * Protege a aba: somente o proprietário (conta que executa o app) pode editar.
 * warningOnly=true apenas exibe um aviso antes de editar (abas de configuração).
 */
function protectSheet_(sheet, warningOnly) {
  try {
    const protections = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET);
    const p = protections.length ? protections[0] : sheet.protect();
    p.setDescription(warningOnly
      ? 'Configuração do sistema de bloqueio de agendas: edite com cuidado.'
      : 'Registro do sistema de bloqueio de agendas: alterações somente pelo painel administrativo.');
    if (warningOnly) { p.setWarningOnly(true); return; }
    p.setWarningOnly(false);
    const me = Session.getEffectiveUser();
    p.addEditor(me);
    const others = p.getEditors().filter(function (u) { return u.getEmail() !== me.getEmail(); });
    if (others.length) p.removeEditors(others);
    if (p.canDomainEdit()) p.setDomainEdit(false);
  } catch (e) {
    console.warn('Não foi possível proteger a aba ' + sheet.getName() + ': ' + e);
  }
}

/** Menu personalizado exibido ao abrir a planilha. */
function onOpen() {
  try {
    SpreadsheetApp.getUi()
      .createMenu('🩺 Bloqueio de Agendas')
      .addItem('Instalar / reparar estrutura', 'menuSetup')
      .addItem('Gerenciar administradores do painel', 'menuManageAdmins')
      .addSeparator()
      .addItem('Testar envio de e-mail ao setor', 'menuTestEmail')
      .addItem('Atualizar dashboard', 'menuRefreshDashboard')
      .addItem('Exibir links do sistema', 'menuShowLinks')
      .addToUi();
  } catch (e) {
    // onOpen também é chamado fora da planilha em alguns contextos; ignora.
  }
}

function menuSetup() {
  const ui = SpreadsheetApp.getUi();
  try {
    ui.alert('Bloqueio de Agendas', setup() + '\n\nPróximo passo: "Gerenciar administradores do painel".', ui.ButtonSet.OK);
  } catch (e) {
    ui.alert('Erro', String(e.message || e), ui.ButtonSet.OK);
  }
}

function menuShowLinks() {
  requireTrustedOperator_();
  const ui = SpreadsheetApp.getUi();
  let url = '';
  try { url = ScriptApp.getService().getUrl() || ''; } catch (e) { url = ''; }
  if (!url) {
    ui.alert('Aplicativo ainda não publicado',
      'Publique em Implantar > Nova implantação > Aplicativo da Web e abra este menu novamente.', ui.ButtonSet.OK);
    return;
  }
  const html = '<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6">' +
    '<p><b>Formulário dos médicos:</b><br><a href="' + escapeHtml_(url) + '" target="_blank">' + escapeHtml_(url) + '</a></p>' +
    '<p><b>Painel administrativo:</b><br><a href="' + escapeHtml_(url) + '?page=admin" target="_blank">' + escapeHtml_(url) + '?page=admin</a></p>' +
    '<p style="color:#64748b;font-size:12px">Compartilhe somente o link do formulário com os médicos.</p></div>';
  ui.showModalDialog(HtmlService.createHtmlOutput(html).setWidth(560).setHeight(240), 'Links do sistema');
}

function menuTestEmail() {
  requireTrustedOperator_();
  const ui = SpreadsheetApp.getUi();
  const settings = getSettings_();
  if (!isEmailConfigured_(settings)) {
    ui.alert('E-mail não configurado', 'Preencha EMAIL_SETOR na aba "Configurações".', ui.ButtonSet.OK);
    return;
  }
  try {
    MailApp.sendEmail({
      to: settings.EMAIL_SETOR,
      subject: '[Teste] Sistema de Bloqueio de Agendas · ' + settings.NOME_CLINICA,
      htmlBody: emailLayout_(settings, 'Teste de envio', '<p>Este é um e-mail de teste. A configuração de envio está funcionando corretamente.</p>'),
      name: settings.NOME_CLINICA
    });
    ui.alert('Sucesso', 'E-mail de teste enviado para ' + settings.EMAIL_SETOR +
      '.\nCota restante hoje: ' + MailApp.getRemainingDailyQuota() + ' e-mail(s).', ui.ButtonSet.OK);
  } catch (e) {
    ui.alert('Falha no envio', String(e.message || e), ui.ButtonSet.OK);
  }
}

// =============================================================================
// 4. CAMADA DE DADOS
// =============================================================================

let SS_MEMO_ = null;

function getSpreadsheet_() {
  if (SS_MEMO_) return SS_MEMO_;
  const id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (id) {
    SS_MEMO_ = SpreadsheetApp.openById(id);
    return SS_MEMO_;
  }
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (!active) throw new AppError('SETUP', 'O sistema ainda não foi instalado. Execute a função setup() no editor do Apps Script.');
  PropertiesService.getScriptProperties().setProperty('SPREADSHEET_ID', active.getId());
  SS_MEMO_ = active;
  return active;
}

function getSheet_(name) {
  const sheet = getSpreadsheet_().getSheetByName(name);
  if (!sheet) throw new AppError('SETUP', 'A aba "' + name + '" não foi encontrada. Use o menu "Instalar / reparar estrutura".');
  return sheet;
}

function headerMap_(sheet) {
  const lastCol = sheet.getLastColumn();
  const headers = lastCol ? sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0] : [];
  const map = {};
  headers.forEach(function (h, i) { const k = String(h).trim(); if (k && map[k] === undefined) map[k] = i; });
  return { headers: headers, map: map };
}

/** Lê a aba inteira como texto exibido (datas já formatadas). */
function readTable_(sheet) {
  const hm = headerMap_(sheet);
  const lastRow = sheet.getLastRow();
  const rows = lastRow > 1 ? sheet.getRange(2, 1, lastRow - 1, hm.headers.length).getDisplayValues() : [];
  return { headers: hm.headers, map: hm.map, rows: rows, firstRow: 2 };
}

function cell_(row, map, header) {
  const i = map[header];
  return i === undefined ? '' : String(row[i] == null ? '' : row[i]);
}

/** Converte uma linha da aba Solicitações em objeto. */
function rowToRequest_(row, map) {
  const values = {};
  FORM_FIELDS.forEach(function (f) { values[f.id] = stripApostrophe_(cell_(row, map, f.column)); });
  return {
    protocol: cell_(row, map, COL.PROTOCOL),
    requestedAt: cell_(row, map, COL.REQUESTED_AT),
    channel: cell_(row, map, COL.CHANNEL),
    status: cell_(row, map, COL.STATUS),
    adminNotes: stripApostrophe_(cell_(row, map, COL.ADMIN_NOTES)),
    updatedAt: cell_(row, map, COL.UPDATED_AT),
    updatedBy: cell_(row, map, COL.UPDATED_BY),
    emailSentAt: cell_(row, map, COL.EMAIL_SENT_AT),
    values: values,
    _submissionId: cell_(row, map, COL.SUBMISSION_ID),
    _dedupKey: cell_(row, map, COL.DEDUP_KEY),
    _integrity: cell_(row, map, COL.INTEGRITY)
  };
}

/** Remove campos internos antes de enviar ao navegador. */
function publicRecord_(rec) {
  return {
    protocol: rec.protocol,
    requestedAt: rec.requestedAt,
    channel: rec.channel,
    status: rec.status,
    adminNotes: rec.adminNotes,
    updatedAt: rec.updatedAt,
    updatedBy: rec.updatedBy,
    emailSentAt: rec.emailSentAt,
    values: rec.values
  };
}

/** Localiza a linha (1-based) de um protocolo. Retorna 0 se não existir. */
function findRowByProtocol_(sheet, map, protocol) {
  const col = map[COL.PROTOCOL];
  if (col === undefined || sheet.getLastRow() < 2) return 0;
  const found = sheet.getRange(2, col + 1, sheet.getLastRow() - 1, 1)
    .createTextFinder(protocol).matchEntireCell(true).matchCase(true).findNext();
  return found ? found.getRow() : 0;
}

function readRequestAt_(sheet, rowIndex, headers, map) {
  const row = sheet.getRange(rowIndex, 1, 1, headers.length).getDisplayValues()[0];
  return rowToRequest_(row, map);
}

/** Formato numérico de cada coluna (datas reais para facilitar ordenação na planilha). */
function columnFormat_(header) {
  if (header === COL.REQUESTED_AT || header === COL.UPDATED_AT || header === COL.EMAIL_SENT_AT) return 'dd/MM/yyyy HH:mm:ss';
  const field = FORM_FIELDS.filter(function (f) { return f.column === header; })[0];
  if (field && field.type === 'date') return 'dd/MM/yyyy';
  return '@';
}

function upsertDoctor_(values, now) {
  const sheet = getSheet_(SHEETS.DOCTORS);
  const crm = values[FIELD_ROLES.crm];
  const data = [
    sanitizeCell_(values[FIELD_ROLES.name] || ''),
    sanitizeCell_(values[FIELD_ROLES.specialty] || ''),
    sanitizeCell_(values[FIELD_ROLES.phone] || ''),
    sanitizeCell_(values[FIELD_ROLES.email] || '')
  ];
  let rowIndex = 0;
  if (sheet.getLastRow() > 1) {
    const f = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1)
      .createTextFinder(crm).matchEntireCell(true).findNext();
    if (f) rowIndex = f.getRow();
  }
  if (rowIndex) {
    const total = Number(sheet.getRange(rowIndex, 8).getValue()) || 0;
    sheet.getRange(rowIndex, 2, 1, 4).setValues([data]);
    sheet.getRange(rowIndex, 7, 1, 2).setValues([[now, total + 1]]);
  } else {
    rowIndex = sheet.getLastRow() + 1;
    const range = sheet.getRange(rowIndex, 1, 1, 8);
    range.setNumberFormats([['@', '@', '@', '@', '@', 'dd/MM/yyyy HH:mm', 'dd/MM/yyyy HH:mm', '0']]);
    range.setValues([[crm].concat(data).concat([now, now, 1])]);
  }
}

function getActiveSpecialties_() {
  try {
    const sheet = getSheet_(SHEETS.SPECIALTIES);
    if (sheet.getLastRow() < 2) return DEFAULT_SPECIALTIES.slice();
    const list = sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getDisplayValues()
      .filter(function (r) { return String(r[0]).trim() && !/^(n[aã]o|n|false|0|inativa?)$/i.test(String(r[1]).trim()); })
      .map(function (r) { return String(r[0]).trim(); });
    return list.length ? uniq_(list) : DEFAULT_SPECIALTIES.slice();
  } catch (e) {
    return DEFAULT_SPECIALTIES.slice();
  }
}

// =============================================================================
// 5. CONFIGURAÇÕES
// =============================================================================

let SETTINGS_MEMO_ = null;

function getSettings_() {
  if (SETTINGS_MEMO_) return SETTINGS_MEMO_;
  const result = {};
  DEFAULT_SETTINGS.forEach(function (s) { result[s.key] = s.value; });
  try {
    const sheet = getSpreadsheet_().getSheetByName(SHEETS.SETTINGS);
    if (sheet && sheet.getLastRow() > 1) {
      sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getDisplayValues().forEach(function (r) {
        const key = String(r[0]).trim();
        if (key) result[key] = String(r[1]).trim();
      });
    }
  } catch (e) {
    console.warn('Configurações indisponíveis, usando padrões: ' + e);
  }
  if (!result.NOME_CLINICA) result.NOME_CLINICA = 'Clínica';
  SETTINGS_MEMO_ = result;
  return result;
}

function settingBool_(v) { return /^(sim|s|yes|y|true|1|verdadeiro)$/i.test(String(v || '').trim()); }

function settingList_(v) {
  return uniq_(String(v || '').split(/[;\n]/).map(function (s) { return s.trim(); }).filter(String));
}

function intSetting_(v, def, min, max) {
  const n = parseInt(String(v), 10);
  if (isNaN(n)) return def;
  return Math.min(max, Math.max(min, n));
}

function isWhatsAppConfigured_(settings) {
  const digits = String(settings.WHATSAPP_SETOR || '').replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 15;
}

function isEmailConfigured_(settings) { return isValidEmail_(settings.EMAIL_SETOR); }

/** Opções de select/radio: fixas no esquema ou vindas da planilha. */
function resolveOptions_(field, settings) {
  let opts = field.options || [];
  if (field.optionsSource === 'especialidades') opts = getActiveSpecialties_();
  if (field.optionsSource === 'motivos') opts = settingList_(settings.MOTIVOS);
  return opts.map(function (o) {
    return typeof o === 'string' ? { value: o, label: o } : { value: o.value, label: o.label || o.value, icon: o.icon || '' };
  });
}

// =============================================================================
// 6. VALIDAÇÃO E NORMALIZAÇÃO (SERVIDOR)
// =============================================================================

function getField_(id) { return FORM_FIELDS.filter(function (f) { return f.id === id; })[0] || null; }

function conditionMet_(cond, values) {
  if (!cond) return false;
  const v = values[cond.field];
  return Array.isArray(cond.equals) ? cond.equals.indexOf(v) !== -1 : v === cond.equals;
}

function isFieldHidden_(field, values) { return conditionMet_(field.hideWhen, values); }

function isFieldRequired_(field, values) {
  if (isFieldHidden_(field, values)) return false;
  return field.required === true || conditionMet_(field.requiredWhen, values);
}

function normalizeFieldValue_(field, raw) {
  if (field.type === 'checkbox') return raw === true || raw === 'true' || raw === 'on' || raw === 'Sim';
  let s = raw == null ? '' : String(raw);
  if (s.length > APP.MAX_TEXT_LENGTH) s = s.slice(0, APP.MAX_TEXT_LENGTH);
  s = field.type === 'textarea'
    ? s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '').replace(/\n{3,}/g, '\n\n')
    : s.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ');
  s = s.trim();
  switch (field.transform) {
    case 'crm': s = s.toUpperCase().replace(/\s+/g, '').replace(/[\/.]/g, '-').replace(/^CRM-?/, ''); break;
    case 'email': s = s.toLowerCase(); break;
    case 'phone': s = formatPhone_(s); break;
    case 'name': s = s.replace(/\s+/g, ' '); break;
  }
  return s;
}

/** Valida e normaliza os dados enviados. Lança AppError VALIDATION com erros por campo. */
function validateRequestData_(raw, settings) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new AppError('VALIDATION', 'Dados do formulário ausentes.');
  const values = {};
  const errors = {};
  FORM_FIELDS.forEach(function (f) { values[f.id] = normalizeFieldValue_(f, raw[f.id]); });
  FORM_FIELDS.forEach(function (f) {
    if (isFieldHidden_(f, values)) values[f.id] = f.type === 'checkbox' ? false : '';
  });
  FORM_FIELDS.forEach(function (f) {
    const msg = validateField_(f, values, settings);
    if (msg) errors[f.id] = msg;
  });
  if (!Object.keys(errors).length) {
    const rules = validateBusinessRules_(values, settings);
    Object.keys(rules).forEach(function (k) { errors[k] = rules[k]; });
  }
  if (Object.keys(errors).length) {
    throw new AppError('VALIDATION', 'Verifique os campos destacados e tente novamente.', { fields: errors });
  }
  return values;
}

function validateField_(f, values, settings) {
  const v = values[f.id];
  const required = isFieldRequired_(f, values);
  if (f.type === 'checkbox') return required && !v ? 'Marque esta opção para continuar.' : null;
  if (!v) return required ? 'Campo obrigatório.' : null;
  if (f.minLength && v.length < f.minLength) return 'Informe ao menos ' + f.minLength + ' caracteres.';
  if (f.maxLength && v.length > f.maxLength) return 'Máximo de ' + f.maxLength + ' caracteres.';
  switch (f.type) {
    case 'email': if (!isValidEmail_(v)) return 'Informe um e-mail válido.'; break;
    case 'tel': {
      const d = v.replace(/\D/g, '');
      if (d.length < 10 || d.length > 11) return 'Informe o telefone com DDD. Ex.: (11) 91234-5678';
      break;
    }
    case 'date': if (!isValidISODate_(v)) return 'Data inválida.'; break;
    case 'time': if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) return 'Horário inválido.'; break;
    case 'select':
    case 'radio': {
      const allowed = resolveOptions_(f, settings).map(function (o) { return o.value; });
      if (allowed.indexOf(v) === -1) return 'Selecione uma opção válida.';
      break;
    }
  }
  if (f.pattern && !new RegExp(f.pattern).test(v)) return f.patternMessage || 'Formato inválido.';
  return null;
}

/** Regras que envolvem mais de um campo (datas, horários, período). */
function validateBusinessRules_(values, settings) {
  const R = FIELD_ROLES;
  const errors = {};
  const today = todayISO_();
  const start = values[R.startDate];
  const end = values[R.endDate];
  if (start && end) {
    const minAdvance = intSetting_(settings.ANTECEDENCIA_MINIMA_DIAS, 0, 0, 365);
    const minStart = addDaysISO_(today, minAdvance);
    if (start < minStart) {
      errors[R.startDate] = minAdvance
        ? 'É necessária antecedência mínima de ' + minAdvance + ' dia(s): use a partir de ' + isoToBR_(minStart) + '.'
        : 'A data inicial não pode estar no passado.';
    }
    if (end < start) errors[R.endDate] = 'A data final não pode ser anterior à data inicial.';
    const maxDays = intSetting_(settings.PERIODO_MAXIMO_DIAS, 180, 1, 3650);
    if (end >= start && diffDaysISO_(start, end) + 1 > maxDays) {
      errors[R.endDate] = 'O período máximo por solicitação é de ' + maxDays + ' dias.';
    }
  }
  if (getField_(R.fullDay) && !values[R.fullDay]) {
    const st = values[R.startTime];
    const et = values[R.endTime];
    if (st && et && et <= st) errors[R.endTime] = 'O horário final deve ser posterior ao horário inicial.';
    if (start === today && et && !errors[R.endTime]) {
      const nowHM = Utilities.formatDate(new Date(), tz_(), 'HH:mm');
      if (et <= nowHM) errors[R.endTime] = 'Este horário de hoje já passou.';
    }
  }
  const ret = values[R.returnDate];
  if (ret && end && ret < end) errors[R.returnDate] = 'A previsão de retorno não pode ser anterior à data final do bloqueio.';
  return errors;
}

/** Valor exibido (texto) de um campo normalizado. */
function displayValue_(field, v) {
  if (field.type === 'checkbox') return v ? 'Sim' : 'Não';
  if (field.type === 'date') return v ? isoToBR_(v) : '';
  return v == null ? '' : String(v);
}

/** Valor gravado na planilha. */
function storeValue_(field, v) {
  if (field.type === 'checkbox') return v ? 'Sim' : 'Não';
  if (field.type === 'date') return v ? isoToDate_(v) : '';
  return sanitizeCell_(v);
}

// =============================================================================
// 7. PROTOCOLO, DUPLICIDADE E INTEGRIDADE
// =============================================================================

/** Gera protocolo sequencial anual. DEVE ser chamado dentro de withLock_. */
function nextProtocol_(existingProtocols, now) {
  const year = Utilities.formatDate(now, tz_(), 'yyyy');
  const props = PropertiesService.getScriptProperties();
  const key = 'PROTOCOL_SEQ_' + year;
  let seq = Number(props.getProperty(key) || 0);
  let protocol;
  do {
    seq++;
    protocol = APP.PROTOCOL_PREFIX + '-' + year + '-' + ('00000' + seq).slice(-5);
  } while (existingProtocols[protocol]);
  props.setProperty(key, String(seq));
  return protocol;
}

/** Chave que identifica solicitações com o mesmo conteúdo essencial. */
function dedupKey_(values) {
  const R = FIELD_ROLES;
  const parts = [R.crm, R.type, R.startDate, R.endDate, R.fullDay, R.startTime, R.endTime]
    .map(function (id) { return String(values[id] == null ? '' : values[id]).toLowerCase(); });
  return sha256Hex_(parts.join('|')).slice(0, 40);
}

/** Hash dos dados originais do médico: detecta edições manuais na planilha. */
function integrityHash_(protocol, requestedAt, displayValues) {
  const payload = [protocol, requestedAt].concat(FORM_FIELDS.map(function (f) {
    return stripApostrophe_(String(displayValues[f.id] == null ? '' : displayValues[f.id]));
  }));
  return sha256Hex_(JSON.stringify(payload));
}

// =============================================================================
// 8. NOTIFICAÇÕES (E-MAIL E WHATSAPP)
// =============================================================================

function periodText_(v) {
  const R = FIELD_ROLES;
  const start = v[R.startDate] || '';
  const end = v[R.endDate] || '';
  const dates = start && end && start !== end ? start + ' a ' + end : (start || end);
  const hours = v[R.fullDay] === 'Sim' ? 'dia inteiro' : (v[R.startTime] && v[R.endTime] ? v[R.startTime] + ' às ' + v[R.endTime] : '');
  return dates + (hours ? ' (' + hours + ')' : '');
}

/** Resumo [{section, items:[{label,value}]}] com valores de exibição. */
function buildSummary_(record) {
  return FORM_SECTIONS.map(function (s) {
    const items = FORM_FIELDS.filter(function (f) { return f.section === s.id; })
      .filter(function (f) {
        // Campos ocultos são gravados vazios, portanto basta ignorar valores vazios.
        const v = record.values[f.id];
        return v !== '' && v != null;
      })
      .map(function (f) { return { label: f.label, value: record.values[f.id] }; });
    return { title: s.title, icon: s.icon, items: items };
  }).filter(function (s) { return s.items.length; });
}

function buildWhatsAppMessage_(record, settings) {
  const lines = [];
  lines.push('*SOLICITAÇÃO DE BLOQUEIO DE AGENDA*');
  lines.push('_' + settings.NOME_CLINICA + '_');
  lines.push('');
  lines.push('*Protocolo:* ' + record.protocol);
  lines.push('*Solicitado em:* ' + record.requestedAt);
  buildSummary_(record).forEach(function (section) {
    lines.push('');
    lines.push('*' + section.title.toUpperCase() + '*');
    section.items.forEach(function (it) {
      const value = String(it.value).replace(/\n+/g, ' / ');
      lines.push('• *' + it.label + ':* ' + value);
    });
  });
  lines.push('');
  lines.push('_Status: ' + STATUS.PENDING + ' — aguardando análise do setor responsável. O bloqueio só é efetivado após aprovação._');
  return lines.join('\n');
}

function whatsappUrl_(number, text) {
  const digits = String(number || '').replace(/\D/g, '');
  return 'https://wa.me/' + digits + '?text=' + encodeURIComponent(text);
}

function plainTextFromWhatsApp_(text) { return String(text).replace(/[*_]/g, ''); }

/** Layout HTML (estilos inline, compatível com clientes de e-mail). */
function emailLayout_(settings, title, bodyHtml, footerHtml) {
  const logo = /^https:\/\//i.test(settings.LOGO_URL)
    ? '<img src="' + escapeHtml_(settings.LOGO_URL) + '" alt="" style="max-height:44px;max-width:180px;display:block;margin-bottom:10px">' : '';
  return '<!DOCTYPE html><html><body style="margin:0;padding:0;background:#f1f5f9">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:24px 12px"><tr><td align="center">' +
    '<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="max-width:640px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #dbe3ee;font-family:Segoe UI,Arial,sans-serif;color:#1e293b">' +
    '<tr><td style="background:#0d47a1;padding:22px 28px;color:#ffffff">' + logo +
    '<div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;opacity:.85">' + escapeHtml_(settings.NOME_CLINICA) + '</div>' +
    '<div style="font-size:20px;font-weight:700;margin-top:4px">' + escapeHtml_(title) + '</div></td></tr>' +
    '<tr><td style="padding:24px 28px;font-size:14px;line-height:1.55">' + bodyHtml + '</td></tr>' +
    '<tr><td style="padding:16px 28px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b">' +
    (footerHtml || 'Mensagem automática do Sistema de Bloqueio de Agendas. Não contém dados de pacientes.') +
    '</td></tr></table></td></tr></table></body></html>';
}

function summaryTableHtml_(record) {
  return buildSummary_(record).map(function (section) {
    const rows = section.items.map(function (it) {
      return '<tr><td style="padding:8px 10px;border-bottom:1px solid #eef2f7;color:#64748b;width:42%;vertical-align:top">' + escapeHtml_(it.label) +
        '</td><td style="padding:8px 10px;border-bottom:1px solid #eef2f7;font-weight:600;white-space:pre-line">' + escapeHtml_(it.value) + '</td></tr>';
    }).join('');
    return '<div style="margin:18px 0 6px;font-size:13px;font-weight:700;color:#0d47a1;text-transform:uppercase;letter-spacing:.05em">' + escapeHtml_(section.title) + '</div>' +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:14px">' + rows + '</table>';
  }).join('');
}

function protocolBoxHtml_(record, statusLabel) {
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#e8f1fd;border:1px solid #bfd6f6;border-radius:10px"><tr>' +
    '<td style="padding:14px 16px"><div style="font-size:12px;color:#475569">Protocolo</div>' +
    '<div style="font-size:20px;font-weight:700;color:#0d47a1;letter-spacing:.03em">' + escapeHtml_(record.protocol) + '</div></td>' +
    '<td style="padding:14px 16px" align="right"><div style="font-size:12px;color:#475569">Status</div>' +
    '<div style="font-size:14px;font-weight:700;color:#92400e">' + escapeHtml_(statusLabel || record.status || STATUS.PENDING) + '</div></td></tr></table>';
}

function assertMailQuota_() {
  if (MailApp.getRemainingDailyQuota() < 1) {
    throw new AppError('EMAIL_QUOTA', 'O limite diário de e-mails da conta foi atingido. Utilize o WhatsApp ou tente amanhã.');
  }
}

/** E-mail ao setor responsável. */
function sendSectorEmail_(record, settings) {
  assertMailQuota_();
  const R = FIELD_ROLES;
  const v = record.values;
  const subject = '[Bloqueio de Agenda] ' + record.protocol + ' · ' + (v[R.name] || '') + ' · ' + periodText_(v);
  const body =
    '<p>Uma nova solicitação de <b>bloqueio de agenda</b> foi registrada e aguarda análise.</p>' +
    protocolBoxHtml_(record, STATUS.PENDING) +
    '<p style="margin:14px 0 0;color:#475569;font-size:13px">Solicitado em <b>' + escapeHtml_(record.requestedAt) + '</b>.</p>' +
    summaryTableHtml_(record) +
    '<p style="margin-top:22px;padding:12px 14px;background:#fff7ed;border:1px solid #fed7aa;border-radius:8px;font-size:13px;color:#7c2d12">' +
    'O registro <b>não</b> representa aprovação automática. Analise e atualize o status no painel administrativo.</p>';
  const options = {
    to: settings.EMAIL_SETOR,
    subject: subject.slice(0, 250),
    htmlBody: emailLayout_(settings, 'Nova solicitação de bloqueio de agenda', body),
    body: plainTextFromWhatsApp_(buildWhatsAppMessage_(record, settings)),
    name: settings.NOME_CLINICA
  };
  const cc = String(settings.EMAIL_COPIA || '').split(/[,;]/).map(function (s) { return s.trim(); }).filter(isValidEmail_);
  if (cc.length) options.cc = cc.join(',');
  if (isValidEmail_(v[R.email])) options.replyTo = v[R.email];
  MailApp.sendEmail(options);
}

/** Comprovante ao médico (não expõe o e-mail do setor). */
function sendDoctorReceipt_(record, settings) {
  const to = record.values[FIELD_ROLES.email];
  if (!isValidEmail_(to)) return;
  assertMailQuota_();
  const body =
    '<p>Olá, <b>' + escapeHtml_(record.values[FIELD_ROLES.name] || '') + '</b>.</p>' +
    '<p>Recebemos sua solicitação de bloqueio de agenda. Guarde o número de protocolo para acompanhamento.</p>' +
    protocolBoxHtml_(record, STATUS.PENDING) +
    summaryTableHtml_(record) +
    '<p style="margin-top:22px;font-size:13px;color:#475569">A solicitação será analisada pelo setor responsável. ' +
    '<b>O bloqueio só é efetivado após a aprovação.</b></p>';
  MailApp.sendEmail({
    to: to,
    subject: 'Recebemos sua solicitação · Protocolo ' + record.protocol,
    htmlBody: emailLayout_(settings, 'Comprovante de solicitação', body),
    name: settings.NOME_CLINICA
  });
}

/** Aviso ao médico sobre mudança de status. */
function sendStatusEmail_(record, settings, message) {
  const to = record.values[FIELD_ROLES.email];
  if (!isValidEmail_(to)) throw new AppError('EMAIL', 'O e-mail do médico é inválido.');
  assertMailQuota_();
  const msgHtml = message
    ? '<p style="margin-top:18px;padding:12px 14px;background:#f8fafc;border-left:4px solid #1565c0;white-space:pre-line">' + escapeHtml_(message) + '</p>' : '';
  const body =
    '<p>Olá, <b>' + escapeHtml_(record.values[FIELD_ROLES.name] || '') + '</b>.</p>' +
    '<p>O status da sua solicitação de bloqueio de agenda foi atualizado.</p>' +
    protocolBoxHtml_(record, record.status) + msgHtml +
    '<p style="margin-top:18px"><b>Período:</b> ' + escapeHtml_(periodText_(record.values)) + '</p>';
  MailApp.sendEmail({
    to: to,
    subject: 'Solicitação ' + record.protocol + ': ' + record.status,
    htmlBody: emailLayout_(settings, 'Atualização da sua solicitação', body),
    name: settings.NOME_CLINICA
  });
}

// =============================================================================
// 9. API PÚBLICA (FORMULÁRIO DO MÉDICO)
// =============================================================================

/**
 * Registra a solicitação e executa o canal escolhido.
 * payload = { submissionId, channel: 'whatsapp'|'email', data: {...}, website: '' }
 * Reenviar o mesmo submissionId NÃO cria novo registro (idempotente).
 */
function submitRequest(payload) {
  return respond_(function () { return submitRequest_(payload); });
}

/** Consulta pública de andamento: exige protocolo + CRM. */
function checkRequestStatus(protocol, crm) {
  return respond_(function () { return checkRequestStatus_(protocol, crm); });
}

function submitRequest_(payload) {
  if (!payload || typeof payload !== 'object') throw new AppError('BAD_REQUEST', 'Requisição inválida.');
  if (payload.website) throw new AppError('BAD_REQUEST', 'Não foi possível processar a solicitação.'); // armadilha anti-robô
  const channel = String(payload.channel || '');
  if (!Object.prototype.hasOwnProperty.call(CHANNELS, channel)) throw new AppError('BAD_REQUEST', 'Canal de envio inválido.');
  const submissionId = String(payload.submissionId || '');
  if (!/^[A-Za-z0-9-]{16,64}$/.test(submissionId)) throw new AppError('BAD_REQUEST', 'Identificador de envio inválido. Recarregue a página.');

  const settings = getSettings_();
  if (channel === 'whatsapp' && !isWhatsAppConfigured_(settings)) throw new AppError('CHANNEL', 'O envio por WhatsApp não está disponível no momento.');
  if (channel === 'email' && !isEmailConfigured_(settings)) throw new AppError('CHANNEL', 'O envio por e-mail não está disponível no momento.');

  const values = validateRequestData_(payload.data, settings);
  enforceRateLimit_('submit:' + values[FIELD_ROLES.crm], APP.SUBMIT_LIMIT_PER_HOUR, 3600,
    'Limite de solicitações atingido para este CRM. Aguarde alguns minutos ou contate o setor.');

  const saved = withLock_(function () { return persistRequest_(values, submissionId, channel); });
  const record = saved.record;

  const result = {
    protocol: record.protocol,
    requestedAt: record.requestedAt,
    status: record.status,
    isNew: saved.isNew,
    channel: channel,
    summary: buildSummary_(record)
  };

  if (channel === 'email') {
    result.email = deliverEmail_(record, settings);
  } else {
    const message = buildWhatsAppMessage_(record, settings);
    result.whatsapp = { url: whatsappUrl_(settings.WHATSAPP_SETOR, message), message: message };
    if (saved.isNew && settingBool_(settings.NOTIFICAR_SETOR_SEMPRE_POR_EMAIL) && isEmailConfigured_(settings) && !record.emailSentAt) {
      try { sendSectorEmail_(record, settings); markEmailSent_(record.protocol); } catch (e) { console.warn('Aviso por e-mail (WhatsApp): ' + e); }
    }
  }
  if (saved.isNew) refreshDashboardSafe_();
  return result;
}

/** Grava a solicitação (sem duplicidade). Executado sob bloqueio. */
function persistRequest_(values, submissionId, channel) {
  const sheet = getSheet_(SHEETS.REQUESTS);
  const table = readTable_(sheet);
  const m = table.map;
  const channelLabel = CHANNELS[channel];

  // 1) Idempotência: mesmo envio repetido (duplo clique, reenvio, outro canal)
  for (let i = 0; i < table.rows.length; i++) {
    if (cell_(table.rows[i], m, COL.SUBMISSION_ID) === submissionId) {
      const rec = rowToRequest_(table.rows[i], m);
      const merged = mergeChannels_(rec.channel, channelLabel);
      if (merged !== rec.channel && m[COL.CHANNEL] !== undefined) {
        sheet.getRange(table.firstRow + i, m[COL.CHANNEL] + 1).setValue(merged);
        logHistory_([{ user: 'Médico (formulário)', protocol: rec.protocol, action: 'CANAL ADICIONAL', field: COL.CHANNEL, from: rec.channel, to: merged, details: 'Reenvio da mesma solicitação por ' + channelLabel }]);
        rec.channel = merged;
      }
      return { isNew: false, record: rec };
    }
  }

  // 2) Duplicidade de conteúdo (mesmo CRM, tipo, datas e horários) ainda ativa
  const key = dedupKey_(values);
  const protocols = {};
  for (let j = 0; j < table.rows.length; j++) {
    const row = table.rows[j];
    protocols[cell_(row, m, COL.PROTOCOL)] = true;
    if (cell_(row, m, COL.DEDUP_KEY) === key && cell_(row, m, COL.STATUS) !== STATUS.REJECTED) {
      const p = cell_(row, m, COL.PROTOCOL);
      throw new AppError('DUPLICATE',
        'Já existe uma solicitação com os mesmos dados (protocolo ' + p + ', status ' + cell_(row, m, COL.STATUS) + '). Não é necessário enviar novamente.',
        { protocol: p });
    }
  }

  // 3) Novo registro
  const now = new Date();
  const protocol = nextProtocol_(protocols, now);
  const requestedAt = Utilities.formatDate(now, tz_(), 'dd/MM/yyyy HH:mm:ss');
  const display = {};
  FORM_FIELDS.forEach(function (f) { display[f.id] = displayValue_(f, values[f.id]); });

  const rowValues = table.headers.map(function () { return ''; });
  const formats = table.headers.map(function (h) { return columnFormat_(String(h).trim()); });
  const put = function (header, value) { if (m[header] !== undefined) rowValues[m[header]] = value; };
  put(COL.PROTOCOL, protocol);
  put(COL.REQUESTED_AT, now);
  FORM_FIELDS.forEach(function (f) { put(f.column, storeValue_(f, values[f.id])); });
  put(COL.CHANNEL, channelLabel);
  put(COL.STATUS, STATUS.PENDING);
  put(COL.SUBMISSION_ID, submissionId);
  put(COL.DEDUP_KEY, key);
  put(COL.INTEGRITY, integrityHash_(protocol, requestedAt, display));

  const rowIndex = Math.max(sheet.getLastRow(), 1) + 1;
  const range = sheet.getRange(rowIndex, 1, 1, rowValues.length);
  range.setNumberFormats([formats]);
  range.setValues([rowValues]);

  upsertDoctor_(values, now);
  logHistory_([{ user: 'Médico (formulário)', protocol: protocol, action: 'CRIAÇÃO', field: COL.STATUS, from: '', to: STATUS.PENDING, details: 'Solicitação registrada via ' + channelLabel }]);
  SpreadsheetApp.flush();

  return {
    isNew: true,
    record: {
      protocol: protocol, requestedAt: requestedAt, channel: channelLabel, status: STATUS.PENDING,
      adminNotes: '', updatedAt: '', updatedBy: '', emailSentAt: '', values: display
    }
  };
}

function mergeChannels_(current, add) {
  const list = String(current || '').split(',').map(function (s) { return s.trim(); }).filter(String);
  if (list.indexOf(add) === -1) list.push(add);
  return list.join(', ');
}

/** Envia o e-mail ao setor (+ comprovante ao médico) e registra o resultado. */
function deliverEmail_(record, settings) {
  const out = { sent: false, receiptSent: false, alreadySent: !!record.emailSentAt, error: '' };
  if (record.emailSentAt) {
    out.sent = true;
    return out; // evita e-mails duplicados para a mesma solicitação
  }
  try {
    sendSectorEmail_(record, settings);
    out.sent = true;
    markEmailSent_(record.protocol);
  } catch (e) {
    console.error('E-mail ao setor', e);
    out.error = e instanceof AppError ? e.message : 'Não foi possível enviar o e-mail agora. Sua solicitação foi registrada; tente novamente ou use o WhatsApp.';
    logHistory_([{ user: 'Sistema', protocol: record.protocol, action: 'FALHA E-MAIL', details: String(e.message || e).slice(0, 300) }]);
    return out;
  }
  if (settingBool_(settings.ENVIAR_COMPROVANTE_AO_MEDICO)) {
    try { sendDoctorReceipt_(record, settings); out.receiptSent = true; } catch (e) { console.warn('Comprovante ao médico: ' + e); }
  }
  return out;
}

function markEmailSent_(protocol) {
  withLock_(function () {
    const sheet = getSheet_(SHEETS.REQUESTS);
    const hm = headerMap_(sheet);
    const row = findRowByProtocol_(sheet, hm.map, protocol);
    if (row && hm.map[COL.EMAIL_SENT_AT] !== undefined) {
      sheet.getRange(row, hm.map[COL.EMAIL_SENT_AT] + 1).setNumberFormat('dd/MM/yyyy HH:mm:ss').setValue(new Date());
    }
    logHistory_([{ user: 'Sistema', protocol: protocol, action: 'E-MAIL ENVIADO', details: 'Solicitação encaminhada ao e-mail do setor' }]);
  });
}

function checkRequestStatus_(protocol, crm) {
  const p = String(protocol || '').trim().toUpperCase();
  const c = normalizeFieldValue_(getField_(FIELD_ROLES.crm) || { type: 'text', transform: 'crm' }, crm);
  if (!/^[A-Z]{2,5}-\d{4}-\d{5,}$/.test(p) || !c) throw new AppError('VALIDATION', 'Informe o protocolo (ex.: BLQ-2026-00001) e o CRM.');
  enforceRateLimit_('status:' + p, APP.STATUS_QUERY_LIMIT, 600, 'Muitas consultas. Aguarde alguns minutos.');
  const sheet = getSheet_(SHEETS.REQUESTS);
  const hm = headerMap_(sheet);
  const row = findRowByProtocol_(sheet, hm.map, p);
  const notFound = new AppError('NOT_FOUND', 'Nenhuma solicitação encontrada para este protocolo e CRM.');
  if (!row) throw notFound;
  const rec = readRequestAt_(sheet, row, hm.headers, hm.map);
  const recCrm = String(rec.values[FIELD_ROLES.crm] || '').toUpperCase();
  if (recCrm !== c && recCrm.split('-')[0] !== c.split('-')[0]) throw notFound;
  return {
    protocol: rec.protocol,
    status: rec.status,
    requestedAt: rec.requestedAt,
    updatedAt: rec.updatedAt,
    period: periodText_(rec.values),
    type: rec.values[FIELD_ROLES.type] || ''
  };
}

// =============================================================================
// 10. AUTENTICAÇÃO DO PAINEL ADMINISTRATIVO
// =============================================================================
// Administradores ficam nas Propriedades do Script (fora da planilha e do
// navegador), com senha protegida por hash SHA-256 iterado + salt.
// A sessão é um token aleatório guardado no CacheService com expiração.

const ADMIN_PREFIX_ = 'ADMIN::';

function adminLogin(email, password) {
  return respond_(function () { return adminLogin_(email, password); });
}

function adminLogout(token) {
  return respond_(function () {
    if (isTokenFormat_(token)) {
      const session = readSession_(token);
      CacheService.getScriptCache().remove('sess:' + token);
      if (session) logHistory_([{ user: session.email, action: 'LOGOUT', details: 'Saída do painel' }]);
    }
    return true;
  });
}

function adminSession(token) {
  return respond_(function () { return { user: requireSession_(token) }; });
}

function adminLogin_(email, password) {
  const user = String(email || '').trim().toLowerCase();
  const pass = String(password || '');
  if (!isValidEmail_(user) || !pass || pass.length > 200) throw new AppError('AUTH', 'Informe e-mail e senha válidos.');

  const cache = CacheService.getScriptCache();
  const failKey = 'lf:' + sha256Hex_(user).slice(0, 32);
  const fails = Number(cache.get(failKey) || 0);
  if (fails >= APP.LOGIN_MAX_ATTEMPTS) {
    throw new AppError('LOCKED', 'Acesso temporariamente bloqueado por excesso de tentativas. Tente novamente em 15 minutos.');
  }

  const admin = getAdmin_(user);
  const valid = admin && admin.active && verifyPassword_(pass, admin);
  if (!valid) {
    cache.put(failKey, String(fails + 1), APP.LOGIN_LOCK_SECONDS);
    if (fails + 1 >= APP.LOGIN_MAX_ATTEMPTS) {
      logHistory_([{ user: user, action: 'LOGIN BLOQUEADO', details: 'Excesso de tentativas inválidas' }]);
    }
    Utilities.sleep(400 + Math.floor(Math.random() * 400)); // dificulta ataques de força bruta
    throw new AppError('AUTH', 'E-mail ou senha inválidos.');
  }
  cache.remove(failKey);

  const token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').toLowerCase();
  const session = { email: admin.email, name: admin.name };
  cache.put('sess:' + token, JSON.stringify(session), sessionTtl_());
  admin.lastLoginAt = new Date().toISOString();
  saveAdmin_(admin);
  logHistory_([{ user: admin.email, action: 'LOGIN', details: 'Acesso ao painel administrativo' }]);
  return { token: token, user: session, ttlSeconds: sessionTtl_() };
}

function sessionTtl_() {
  return intSetting_(getSettings_().SESSAO_ADMIN_HORAS, 4, 1, 6) * 3600;
}

function isTokenFormat_(token) { return /^[a-f0-9]{64}$/.test(String(token || '')); }

function readSession_(token) {
  const raw = CacheService.getScriptCache().get('sess:' + token);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}

/** Valida o token em TODA chamada administrativa e renova a expiração. */
function requireSession_(token) {
  if (!isTokenFormat_(token)) throw new AppError('AUTH', 'Sessão inválida. Faça login novamente.');
  const session = readSession_(token);
  if (!session) throw new AppError('AUTH', 'Sua sessão expirou. Faça login novamente.');
  const admin = getAdmin_(session.email);
  if (!admin || !admin.active) {
    CacheService.getScriptCache().remove('sess:' + token);
    throw new AppError('AUTH', 'Acesso revogado. Procure o responsável pelo sistema.');
  }
  CacheService.getScriptCache().put('sess:' + token, JSON.stringify(session), sessionTtl_());
  return session;
}

function getAdmin_(email) {
  const raw = PropertiesService.getScriptProperties().getProperty(ADMIN_PREFIX_ + String(email || '').toLowerCase());
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}

function saveAdmin_(admin) {
  PropertiesService.getScriptProperties().setProperty(ADMIN_PREFIX_ + admin.email, JSON.stringify(admin));
}

function listAdmins_() {
  const props = PropertiesService.getScriptProperties().getProperties();
  return Object.keys(props).filter(function (k) { return k.indexOf(ADMIN_PREFIX_) === 0; })
    .map(function (k) { try { return JSON.parse(props[k]); } catch (e) { return null; } })
    .filter(Boolean)
    .sort(function (a, b) { return a.name.localeCompare(b.name); });
}

function hashPassword_(password, salt, iterations) {
  const saltBytes = Utilities.newBlob(salt).getBytes();
  let digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ':' + password, Utilities.Charset.UTF_8);
  for (let i = 1; i < iterations; i++) {
    digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, digest.concat(saltBytes));
  }
  return Utilities.base64Encode(digest);
}

function verifyPassword_(password, admin) {
  const computed = hashPassword_(password, admin.salt, admin.iterations || APP.HASH_ITERATIONS);
  if (computed.length !== admin.hash.length) return false;
  let diff = 0;
  for (let i = 0; i < computed.length; i++) diff |= computed.charCodeAt(i) ^ admin.hash.charCodeAt(i);
  return diff === 0;
}

// =============================================================================
// 11. API ADMINISTRATIVA (todas exigem token de sessão válido)
// =============================================================================

/** Lista todas as solicitações + estatísticas. */
function adminListRequests(token) {
  return respond_(function () {
    requireSession_(token);
    const table = readTable_(getSheet_(SHEETS.REQUESTS));
    const records = table.rows
      .filter(function (r) { return cell_(r, table.map, COL.PROTOCOL); })
      .map(function (r) { return publicRecord_(rowToRequest_(r, table.map)); })
      .reverse();
    const specialties = uniq_(getActiveSpecialties_().concat(records.map(function (r) { return r.values[FIELD_ROLES.specialty]; })).filter(String))
      .sort(function (a, b) { return a.localeCompare(b); });
    return { records: records, stats: computeStats_(records), specialties: specialties, generatedAt: nowBR_(), dashboard: computeDashboard_(records) };
  });
}

/** Detalhe de uma solicitação: dados, verificação de integridade e histórico. */
function adminGetRequest(token, protocol) {
  return respond_(function () {
    requireSession_(token);
    const p = assertProtocol_(protocol);
    const sheet = getSheet_(SHEETS.REQUESTS);
    const hm = headerMap_(sheet);
    const row = findRowByProtocol_(sheet, hm.map, p);
    if (!row) throw new AppError('NOT_FOUND', 'Solicitação não encontrada.');
    const rec = readRequestAt_(sheet, row, hm.headers, hm.map);
    const integrityOk = !rec._integrity || integrityHash_(rec.protocol, rec.requestedAt, rec.values) === rec._integrity;
    return {
      record: publicRecord_(rec),
      integrityOk: integrityOk,
      allowedStatuses: STATUS_FLOW[rec.status] || STATUS_LIST,
      history: readHistory_({ protocol: p, limit: 200 })
    };
  });
}

/**
 * Atualiza status e/ou observações administrativas.
 * changes = { protocol, status, adminNotes, expectedUpdatedAt, notifyDoctor, doctorMessage }
 */
function adminUpdateRequest(token, changes) {
  return respond_(function () {
    const session = requireSession_(token);
    if (!changes || typeof changes !== 'object') throw new AppError('BAD_REQUEST', 'Dados inválidos.');
    const p = assertProtocol_(changes.protocol);
    const newStatus = String(changes.status || '').trim();
    const newNotes = normalizeFieldValue_({ type: 'textarea' }, changes.adminNotes).slice(0, 2000);
    const doctorMessage = normalizeFieldValue_({ type: 'textarea' }, changes.doctorMessage).slice(0, 1000);
    if (STATUS_LIST.indexOf(newStatus) === -1) throw new AppError('VALIDATION', 'Status inválido.');

    const outcome = withLock_(function () {
      const sheet = getSheet_(SHEETS.REQUESTS);
      const hm = headerMap_(sheet);
      const m = hm.map;
      const row = findRowByProtocol_(sheet, m, p);
      if (!row) throw new AppError('NOT_FOUND', 'Solicitação não encontrada.');
      const current = readRequestAt_(sheet, row, hm.headers, m);

      if (changes.expectedUpdatedAt != null && String(changes.expectedUpdatedAt) !== current.updatedAt) {
        throw new AppError('CONFLICT', 'Esta solicitação foi alterada por outro usuário. Recarregue os dados antes de salvar.');
      }

      const entries = [];
      const statusChanged = newStatus !== current.status;
      if (statusChanged) {
        const allowed = STATUS_FLOW[current.status] || STATUS_LIST;
        if (allowed.indexOf(newStatus) === -1) {
          throw new AppError('VALIDATION', 'Não é permitido alterar de "' + current.status + '" para "' + newStatus + '".');
        }
        if (newStatus === STATUS.REJECTED && !newNotes) {
          throw new AppError('VALIDATION', 'Informe nas observações administrativas a justificativa da recusa.');
        }
        sheet.getRange(row, m[COL.STATUS] + 1).setValue(newStatus);
        entries.push({ field: COL.STATUS, from: current.status, to: newStatus, action: 'ALTERAÇÃO DE STATUS' });
      }
      if (newNotes !== current.adminNotes) {
        sheet.getRange(row, m[COL.ADMIN_NOTES] + 1).setNumberFormat('@').setValue(sanitizeCell_(newNotes));
        entries.push({ field: COL.ADMIN_NOTES, from: current.adminNotes, to: newNotes, action: 'OBSERVAÇÃO ADMINISTRATIVA' });
      }
      if (!entries.length) throw new AppError('NO_CHANGES', 'Nenhuma alteração para salvar.');

      sheet.getRange(row, m[COL.UPDATED_AT] + 1).setNumberFormat('dd/MM/yyyy HH:mm:ss').setValue(new Date());
      sheet.getRange(row, m[COL.UPDATED_BY] + 1).setNumberFormat('@').setValue(session.email);
      logHistory_(entries.map(function (e) {
        return { user: session.email, protocol: p, action: e.action, field: e.field, from: e.from, to: e.to };
      }));
      SpreadsheetApp.flush();
      return { record: readRequestAt_(sheet, row, hm.headers, m), statusChanged: statusChanged };
    });

    refreshDashboardSafe_();
    const result = { record: publicRecord_(outcome.record), notification: null };
    const settings = getSettings_();
    if (changes.notifyDoctor && outcome.statusChanged && settingBool_(settings.PERMITIR_NOTIFICAR_MEDICO_STATUS)) {
      try {
        sendStatusEmail_(outcome.record, settings, doctorMessage);
        result.notification = { sent: true };
        logHistory_([{ user: session.email, protocol: p, action: 'NOTIFICAÇÃO AO MÉDICO', field: 'E-mail', to: outcome.record.status, details: doctorMessage ? 'Mensagem: ' + doctorMessage : '' }]);
      } catch (e) {
        result.notification = { sent: false, error: e instanceof AppError ? e.message : 'Falha ao enviar o e-mail ao médico.' };
      }
    }
    return result;
  });
}

/** Histórico geral de alterações. */
function adminGetHistory(token, options) {
  return respond_(function () {
    requireSession_(token);
    const opts = options || {};
    return { entries: readHistory_({ limit: Math.min(Number(opts.limit) || APP.HISTORY_MAX_ROWS, 2000) }) };
  });
}

/** Registra no histórico uma exportação feita no navegador. */
function adminLogExport(token, info) {
  return respond_(function () {
    const session = requireSession_(token);
    const i = info || {};
    logHistory_([{ user: session.email, action: 'EXPORTAÇÃO', details: String(i.format || 'CSV').slice(0, 20) + ' · ' + (Number(i.count) || 0) + ' registro(s) · ' + String(i.filters || 'sem filtros').slice(0, 300) }]);
    return true;
  });
}

/** Gera um link de download (uso único, 5 min) — alternativa ao download no navegador. */
function adminCreateExportLink(token, filters) {
  return respond_(function () {
    const session = requireSession_(token);
    const url = ScriptApp.getService().getUrl();
    if (!url) throw new AppError('EXPORT', 'Publique o aplicativo para usar o download por link.');
    const id = Utilities.getUuid().replace(/-/g, '');
    CacheService.getScriptCache().put('exp:' + id, JSON.stringify({ email: session.email, filters: filters || {} }), 300);
    return { url: url + '?action=export&id=' + id };
  });
}

function exportDownload_(id) {
  const key = 'exp:' + String(id || '').replace(/[^a-f0-9]/gi, '');
  const cache = CacheService.getScriptCache();
  const raw = cache.get(key);
  if (!raw) {
    return HtmlService.createHtmlOutput('<p style="font-family:Arial;padding:24px">Link de exportação inválido ou expirado. Gere um novo link no painel.</p>');
  }
  cache.remove(key);
  const req = JSON.parse(raw);
  const table = readTable_(getSheet_(SHEETS.REQUESTS));
  const records = filterRecords_(table.rows
    .filter(function (r) { return cell_(r, table.map, COL.PROTOCOL); })
    .map(function (r) { return publicRecord_(rowToRequest_(r, table.map)); })
    .reverse(), req.filters);
  logHistory_([{ user: req.email, action: 'EXPORTAÇÃO', details: 'CSV (link) · ' + records.length + ' registro(s)' }]);
  const name = 'solicitacoes_bloqueio_' + Utilities.formatDate(new Date(), tz_(), 'yyyyMMdd_HHmm') + '.csv';
  return ContentService.createTextOutput('\ufeff' + recordsToCsv_(records))
    .setMimeType(ContentService.MimeType.CSV)
    .downloadAsFile(name);
}

function computeStats_(records) {
  const stats = { total: records.length };
  STATUS_LIST.forEach(function (s) { stats[s] = 0; });
  records.forEach(function (r) { if (stats[r.status] !== undefined) stats[r.status]++; });
  return stats;
}

/** Mesmo filtro aplicado no navegador (mantenha os dois alinhados). */
function filterRecords_(records, f) {
  f = f || {};
  const R = FIELD_ROLES;
  const q = normalizeSearch_(f.q || '');
  return records.filter(function (r) {
    if (f.status && r.status !== f.status) return false;
    if (f.specialty && r.values[R.specialty] !== f.specialty) return false;
    if (f.doctor && r.values[R.crm] !== f.doctor) return false;
    if (q) {
      const hay = normalizeSearch_([r.protocol, r.values[R.name], r.values[R.crm]].join(' '));
      if (hay.indexOf(q) === -1) return false;
    }
    if (f.from || f.to) {
      let s, e;
      if (f.periodType === 'solicitacao') {
        s = e = brToISO_(String(r.requestedAt).slice(0, 10));
      } else {
        s = brToISO_(r.values[R.startDate]);
        e = brToISO_(r.values[R.endDate]) || s;
      }
      if (f.from && e < f.from) return false;
      if (f.to && s > f.to) return false;
    }
    return true;
  });
}

function recordsToCsv_(records) {
  const headers = ['Protocolo', 'Data/Hora da Solicitação']
    .concat(FORM_FIELDS.map(function (f) { return f.label; }))
    .concat(['Canal de Envio', 'Status', 'Observações Administrativas', 'Atualizado em', 'Atualizado por']);
  const lines = [headers.map(csvCell_).join(';')];
  records.forEach(function (r) {
    const row = [r.protocol, r.requestedAt]
      .concat(FORM_FIELDS.map(function (f) { return r.values[f.id]; }))
      .concat([r.channel, r.status, r.adminNotes, r.updatedAt, r.updatedBy]);
    lines.push(row.map(csvCell_).join(';'));
  });
  return lines.join('\r\n');
}

function csvCell_(v) {
  let s = String(v == null ? '' : v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // evita injeção de fórmulas no Excel
  return '"' + s.replace(/"/g, '""') + '"';
}

function assertProtocol_(protocol) {
  const p = String(protocol || '').trim().toUpperCase();
  if (!/^[A-Z]{2,5}-\d{4}-\d{5,}$/.test(p)) throw new AppError('VALIDATION', 'Protocolo inválido.');
  return p;
}

// =============================================================================
// 12. DASHBOARD (aba "Dashboard" da planilha + aba Dashboard do painel)
// =============================================================================
// Os números são calculados aqui, uma única vez, e usados pelos dois
// dashboards. A aba da planilha é atualizada automaticamente a cada nova
// solicitação e a cada alteração feita no painel (e pelo menu da planilha).

const DASH = Object.freeze({
  CHART_COLOR: '#257de0',
  CHART_W: 600,
  CHART_H: 310,
  KPI_ROW: 4,          // linhas 4-5 e 7-8 (rótulo + valor)
  CHART_ROW: 10,       // 3 linhas de gráficos: 10, 26, 42
  CHART_ROW_STEP: 16,
  UPCOMING_ROW: 60,    // até 15 próximos bloqueios
  DOCTORS_ROW: 79,     // até 10 médicos
  DATA_ROW: 93,        // dados que alimentam os gráficos
  LAST_COL: 13         // colunas B..M
});

const DASH_KPIS = [
  { key: 'total', label: 'Total de solicitações' },
  { key: 'Pendente', label: 'Pendentes' },
  { key: 'Aprovada', label: 'Aprovadas' },
  { key: 'Recusada', label: 'Recusadas' },
  { key: 'Concluída', label: 'Concluídas' },
  { key: 'upcoming30', label: 'Bloqueios nos próximos 30 dias' },
  { key: 'blockedDays', label: 'Dias de agenda bloqueados (aprovados)' },
  { key: 'approvalRate', label: 'Taxa de aprovação', format: '0%' }
];

const DASH_CHARTS = [
  { key: 'byMonth', title: 'Solicitações por mês (últimos 12 meses)', header: ['Mês', 'Solicitações'], type: 'COLUMN', block: [0, 0] },
  { key: 'byStatus', title: 'Solicitações por status', header: ['Status', 'Solicitações'], type: 'BAR', block: [0, 1] },
  { key: 'bySpecialty', title: 'Solicitações por especialidade', header: ['Especialidade', 'Solicitações'], type: 'BAR', block: [0, 2] },
  { key: 'byReason', title: 'Motivos de bloqueio', header: ['Motivo', 'Solicitações'], type: 'BAR', block: [0, 3] },
  { key: 'byType', title: 'Tipo de atendimento', header: ['Tipo', 'Solicitações'], type: 'BAR', block: [1, 0] },
  { key: 'byChannel', title: 'Canal de envio', header: ['Canal', 'Solicitações'], type: 'BAR', block: [1, 1] }
];

const MONTHS_PT_ = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** Calcula todos os indicadores a partir das solicitações (mais recentes primeiro). */
function computeDashboard_(records) {
  const R = FIELD_ROLES;
  const today = todayISO_();
  const in30 = addDaysISO_(today, 30);
  const status = {};
  STATUS_LIST.forEach(function (s) { status[s] = 0; });
  const spec = {}, reason = {}, type = {}, channel = {}, doctors = {}, months = {};
  const inc = function (map, key) { map[key] = (map[key] || 0) + 1; };

  const ym = today.split('-').map(Number);
  const monthKeys = [];
  for (let i = 11; i >= 0; i--) {
    const key = new Date(Date.UTC(ym[0], ym[1] - 1 - i, 1)).toISOString().slice(0, 7);
    monthKeys.push(key);
    months[key] = 0;
  }

  let blockedDays = 0, upcoming30 = 0;
  const upcoming = [];
  records.forEach(function (r) {
    const v = r.values;
    if (Object.prototype.hasOwnProperty.call(status, r.status)) status[r.status]++;
    inc(spec, v[R.specialty] || 'Não informada');
    inc(reason, v[R.reason] || 'Não informado');
    if (v[R.type]) inc(type, v[R.type]);
    String(r.channel || '').split(',').map(function (c) { return c.trim(); }).filter(String)
      .forEach(function (c) { inc(channel, c); });
    const mk = brToISO_(String(r.requestedAt).slice(0, 10)).slice(0, 7);
    if (Object.prototype.hasOwnProperty.call(months, mk)) months[mk]++;

    const s = brToISO_(v[R.startDate]);
    const e = brToISO_(v[R.endDate]) || s;
    const days = s && e && e >= s ? diffDaysISO_(s, e) + 1 : 0;
    const approved = r.status === STATUS.APPROVED || r.status === STATUS.DONE;
    const active = r.status === STATUS.PENDING || r.status === STATUS.APPROVED;
    if (approved) blockedDays += days;
    if (active && s && e >= today) {
      if (s <= in30) upcoming30++;
      upcoming.push({
        protocol: r.protocol, name: v[R.name] || '', specialty: v[R.specialty] || '', start: s,
        period: periodText_(v).replace(/ \(.*\)$/, ''), hours: v[R.fullDay] === 'Sim' ? 'Dia inteiro' : (v[R.startTime] ? v[R.startTime] + '–' + v[R.endTime] : ''),
        type: v[R.type] || '', status: r.status
      });
    }
    const crm = v[R.crm];
    if (crm) {
      const d = doctors[crm] || (doctors[crm] = { name: v[R.name] || '', crm: crm, specialty: v[R.specialty] || '', total: 0, approvedDays: 0 });
      d.total++;
      if (approved) d.approvedDays += days;
    }
  });

  const decided = status[STATUS.APPROVED] + status[STATUS.DONE] + status[STATUS.REJECTED];
  const typeField = getField_(R.type);
  const typeOrder = typeField && typeField.options ? typeField.options.map(function (o) { return typeof o === 'string' ? o : o.value; }) : Object.keys(type);

  return {
    generatedAt: nowBR_(),
    kpis: {
      total: records.length,
      'Pendente': status[STATUS.PENDING], 'Aprovada': status[STATUS.APPROVED],
      'Recusada': status[STATUS.REJECTED], 'Concluída': status[STATUS.DONE],
      doctors: Object.keys(doctors).length,
      upcoming30: upcoming30,
      blockedDays: blockedDays,
      approvalRate: decided ? (status[STATUS.APPROVED] + status[STATUS.DONE]) / decided : null
    },
    byMonth: monthKeys.map(function (k) { return { label: MONTHS_PT_[+k.slice(5, 7) - 1] + '/' + k.slice(2, 4), value: months[k] }; }),
    byStatus: STATUS_LIST.map(function (s) { return { label: s, value: status[s] }; }),
    bySpecialty: rankedList_(spec, 8, 'Outras'),
    byReason: rankedList_(reason, 8, 'Outros'),
    byType: typeOrder.filter(function (t) { return type[t]; }).map(function (t) { return { label: t, value: type[t] }; }),
    byChannel: rankedList_(channel, 8, 'Outros'),
    topDoctors: Object.keys(doctors).map(function (k) { return doctors[k]; })
      .sort(function (a, b) { return b.total - a.total || b.approvedDays - a.approvedDays || a.name.localeCompare(b.name); })
      .slice(0, 10),
    upcoming: upcoming.sort(function (a, b) { return a.start < b.start ? -1 : a.start > b.start ? 1 : 0; }).slice(0, 15)
  };
}

/** Lista ordenada (maior primeiro); o excedente vira "Outras/Outros". */
function rankedList_(map, limit, otherLabel) {
  const list = Object.keys(map).map(function (k) { return { label: k, value: map[k] }; })
    .sort(function (a, b) { return b.value - a.value || a.label.localeCompare(b.label); });
  if (list.length <= limit) return list;
  const rest = list.slice(limit - 1).reduce(function (sum, x) { return sum + x.value; }, 0);
  return list.slice(0, limit - 1).concat([{ label: otherLabel, value: rest }]);
}

function readAllRequests_() {
  const table = readTable_(getSheet_(SHEETS.REQUESTS));
  return table.rows
    .filter(function (r) { return cell_(r, table.map, COL.PROTOCOL); })
    .map(function (r) { return publicRecord_(rowToRequest_(r, table.map)); })
    .reverse();
}

/** Atualiza a aba Dashboard sem nunca interromper o fluxo principal. */
function refreshDashboardSafe_() {
  try {
    renderDashboardSheet_(computeDashboard_(readAllRequests_()));
  } catch (e) {
    console.warn('Dashboard não atualizado: ' + (e && e.stack ? e.stack : e));
  }
}

function menuRefreshDashboard() {
  requireTrustedOperator_();
  renderDashboardSheet_(computeDashboard_(readAllRequests_()));
  const ss = getSpreadsheet_();
  ss.setActiveSheet(ss.getSheetByName(SHEETS.DASHBOARD));
  ss.toast('Dashboard atualizado.', 'Bloqueio de Agendas', 4);
}

/** Cria a aba Dashboard (layout fixo) na instalação. */
function ensureDashboardSheet_(ss) {
  let sheet = ss.getSheetByName(SHEETS.DASHBOARD);
  if (!sheet) {
    sheet = ss.insertSheet(SHEETS.DASHBOARD);
    ss.setActiveSheet(sheet);
    ss.moveActiveSheet(1);
  }
  if (sheet.getMaxColumns() < DASH.LAST_COL + 1) sheet.insertColumnsAfter(sheet.getMaxColumns(), DASH.LAST_COL + 1 - sheet.getMaxColumns());
  const needRows = DASH.DATA_ROW + 32;
  if (sheet.getMaxRows() < needRows) sheet.insertRowsAfter(sheet.getMaxRows(), needRows - sheet.getMaxRows());
  sheet.setHiddenGridlines(true);
  sheet.setColumnWidth(1, 24);
  for (let c = 2; c <= DASH.LAST_COL; c++) sheet.setColumnWidth(c, 100);
  protectSheet_(sheet, false);
  return sheet;
}

function renderDashboardSheet_(dash) {
  const ss = getSpreadsheet_();
  const sheet = ss.getSheetByName(SHEETS.DASHBOARD) || ensureDashboardSheet_(ss);
  const W = DASH.LAST_COL - 1; // colunas B..M
  const ink = '#191919', muted = '#666666', line = '#dbe3ee', tile = '#f2f7fd';

  // Título
  sheet.getRange(1, 2, 2, W).clearContent();
  sheet.getRange(1, 2).setValue('Dashboard · Solicitações de bloqueio de agenda')
    .setFontSize(18).setFontWeight('bold').setFontColor('#0d47a1');
  sheet.getRange(2, 2).setValue('Atualizado automaticamente em ' + dash.generatedAt +
    ' · ' + dash.kpis.doctors + ' médico(s) solicitante(s). Esta aba é gerada pelo sistema: não edite manualmente.')
    .setFontColor(muted).setFontSize(10);
  sheet.setRowHeight(1, 34);

  // Indicadores (4 por linha, cada um ocupando 3 colunas)
  DASH_KPIS.forEach(function (k, i) {
    const row = DASH.KPI_ROW + Math.floor(i / 4) * 3;
    const col = 2 + (i % 4) * 3;
    const labelR = sheet.getRange(row, col, 1, 3);
    const valueR = sheet.getRange(row + 1, col, 1, 3);
    labelR.merge(); valueR.merge();
    const raw = dash.kpis[k.key];
    sheet.getRange(row, col).setValue(k.label);
    sheet.getRange(row + 1, col).setNumberFormat(k.format || '0').setValue(raw == null ? '—' : raw);
    labelR.setFontColor(muted).setFontSize(10).setBackground(tile)
      .setVerticalAlignment('bottom').setHorizontalAlignment('left');
    valueR.setFontColor(ink).setFontSize(22).setFontWeight('bold').setBackground(tile)
      .setVerticalAlignment('middle').setHorizontalAlignment('left');
    sheet.getRange(row, col, 2, 3).setBorder(true, true, true, true, false, false, line, SpreadsheetApp.BorderStyle.SOLID);
    sheet.setRowHeight(row, 24);
    sheet.setRowHeight(row + 1, 42);
  });

  // Área dinâmica: limpa e reescreve tabelas
  const dynRows = sheet.getMaxRows() - DASH.UPCOMING_ROW + 1;
  sheet.getRange(DASH.UPCOMING_ROW, 2, dynRows, W).clear();

  const writeTable = function (row, col, title, header, rows, emptyText) {
    sheet.getRange(row, col).setValue(title).setFontSize(13).setFontWeight('bold').setFontColor('#0d47a1');
    const h = sheet.getRange(row + 1, col, 1, header.length);
    h.setValues([header]).setFontWeight('bold').setFontColor('#ffffff').setBackground('#0d47a1');
    if (!rows.length) {
      sheet.getRange(row + 2, col).setValue(emptyText).setFontColor(muted);
      return null;
    }
    const body = sheet.getRange(row + 2, col, rows.length, header.length);
    body.setNumberFormat('@');
    body.setValues(rows.map(function (r) { return r.map(function (x) { return typeof x === 'number' ? String(x) : sanitizeCell_(String(x == null ? '' : x)); }); }));
    body.setFontColor(ink).setBorder(true, true, true, true, false, true, line, SpreadsheetApp.BorderStyle.SOLID);
    return body;
  };

  writeTable(DASH.UPCOMING_ROW, 2, 'Próximos bloqueios (pendentes e aprovados)',
    ['Protocolo', 'Médico', '', 'Especialidade', '', 'Período', '', 'Horário', 'Tipo', 'Status'],
    dash.upcoming.map(function (u) { return [u.protocol, u.name, '', u.specialty, '', u.period, '', u.hours, u.type, u.status]; }),
    'Nenhum bloqueio futuro.');
  writeTable(DASH.DOCTORS_ROW, 2, 'Médicos com mais solicitações',
    ['Médico', '', '', 'CRM', 'Especialidade', '', '', 'Solicitações', 'Dias aprovados'],
    dash.topDoctors.map(function (d) { return [d.name, '', '', d.crm, d.specialty, '', '', d.total, d.approvedDays]; }),
    'Nenhuma solicitação registrada.');

  // Dados dos gráficos (também servem como tabela de leitura)
  sheet.getRange(DASH.DATA_ROW, 2).setValue('Dados dos gráficos').setFontSize(13).setFontWeight('bold').setFontColor('#0d47a1');
  DASH_CHARTS.forEach(function (spec, idx) {
    const items = dash[spec.key].length ? dash[spec.key] : [{ label: 'Sem dados', value: 0 }];
    const row = DASH.DATA_ROW + 2 + spec.block[0] * 16;
    const col = 2 + spec.block[1] * 3;
    const range = sheet.getRange(row, col, items.length + 1, 2);
    range.setValues([spec.header].concat(items.map(function (it) { return [sanitizeCell_(String(it.label)), it.value]; })));
    sheet.getRange(row, col, 1, 2).setFontWeight('bold').setFontColor('#ffffff').setBackground('#0d47a1');
    sheet.getRange(row + 1, col, items.length, 1).setNumberFormat('@');
    sheet.getRange(row + 1, col + 1, items.length, 1).setNumberFormat('0');
    range.setBorder(true, true, true, true, false, true, line, SpreadsheetApp.BorderStyle.SOLID);
    ensureDashboardChart_(sheet, spec, idx, range);
  });
  SpreadsheetApp.flush();
}

/** Cria o gráfico uma vez; depois só ajusta o intervalo quando o tamanho muda. */
function ensureDashboardChart_(sheet, spec, idx, range) {
  const existing = sheet.getCharts().filter(function (c) { return c.getOptions().get('title') === spec.title; })[0];
  if (existing) {
    const cur = existing.getRanges()[0];
    if (cur && cur.getA1Notation() === range.getA1Notation()) return;
    sheet.updateChart(existing.modify().clearRanges().addRange(range).build());
    return;
  }
  const row = DASH.CHART_ROW + Math.floor(idx / 2) * DASH.CHART_ROW_STEP;
  const col = idx % 2 === 0 ? 2 : 8;
  const axisText = { color: '#666666', fontSize: 10 };
  const valueAxis = { minValue: 0, format: '0', gridlines: { color: '#e6e6e6' }, baselineColor: '#bdbdbd', textStyle: axisText };
  const catAxis = { textStyle: axisText, gridlines: { color: 'transparent' } };
  const isBar = spec.type === 'BAR';
  const chart = sheet.newChart()
    .setChartType(isBar ? Charts.ChartType.BAR : Charts.ChartType.COLUMN)
    .addRange(range)
    .setNumHeaders(1)
    .setPosition(row, col, 0, 0)
    .setOption('title', spec.title)
    .setOption('titleTextStyle', { color: '#191919', fontSize: 13, bold: true })
    .setOption('width', DASH.CHART_W)
    .setOption('height', DASH.CHART_H)
    .setOption('legend', { position: 'none' })
    .setOption('colors', [DASH.CHART_COLOR])
    .setOption('backgroundColor', '#ffffff')
    .setOption('bar', { groupWidth: '62%' })
    .setOption('hAxis', isBar ? valueAxis : catAxis)
    .setOption('vAxis', isBar ? catAxis : valueAxis)
    .setOption('series', { 0: { dataLabel: 'value' } })
    .build();
  sheet.insertChart(chart);
}

// =============================================================================
// 13. HISTÓRICO DE ALTERAÇÕES
// =============================================================================

/** entries: [{ user, protocol, action, field, from, to, details }] */
function logHistory_(entries) {
  if (!entries || !entries.length) return;
  try {
    const sheet = getSheet_(SHEETS.HISTORY);
    const now = new Date();
    const rows = entries.map(function (e) {
      return [now, sanitizeCell_(e.user || ''), sanitizeCell_(e.protocol || ''), sanitizeCell_(e.action || ''),
        sanitizeCell_(e.field || ''), sanitizeCell_(String(e.from == null ? '' : e.from).slice(0, 2000)),
        sanitizeCell_(String(e.to == null ? '' : e.to).slice(0, 2000)), sanitizeCell_(String(e.details || '').slice(0, 1000))];
    });
    const start = Math.max(sheet.getLastRow(), 1) + 1;
    const range = sheet.getRange(start, 1, rows.length, HISTORY_HEADERS.length);
    range.setNumberFormats(rows.map(function () { return ['dd/MM/yyyy HH:mm:ss', '@', '@', '@', '@', '@', '@', '@']; }));
    range.setValues(rows);
  } catch (e) {
    console.error('Falha ao registrar histórico', e);
  }
}

function readHistory_(opts) {
  const sheet = getSheet_(SHEETS.HISTORY);
  const last = sheet.getLastRow();
  if (last < 2) return [];
  const limit = opts.limit || APP.HISTORY_MAX_ROWS;
  let rows;
  if (opts.protocol) {
    rows = sheet.getRange(2, 1, last - 1, HISTORY_HEADERS.length).getDisplayValues()
      .filter(function (r) { return r[2] === opts.protocol; });
  } else {
    const count = Math.min(limit, last - 1);
    rows = sheet.getRange(last - count + 1, 1, count, HISTORY_HEADERS.length).getDisplayValues();
  }
  return rows.slice(-limit).reverse().map(function (r) {
    return { at: r[0], user: r[1], protocol: r[2], action: r[3], field: r[4], from: stripApostrophe_(r[5]), to: stripApostrophe_(r[6]), details: stripApostrophe_(r[7]) };
  });
}

// =============================================================================
// 14. GESTÃO DE ADMINISTRADORES (MENU DA PLANILHA)
// =============================================================================
// Estas funções só funcionam para quem é editor da planilha (verificado no
// servidor), mesmo que alguém tente chamá-las pelo aplicativo web.

function menuManageAdmins() {
  requireTrustedOperator_();
  const html = HtmlService.createHtmlOutput(ADMIN_MANAGER_HTML_).setWidth(560).setHeight(620);
  SpreadsheetApp.getUi().showModalDialog(html, 'Administradores do painel');
}

function adminManagerList() {
  return respond_(function () {
    requireTrustedOperator_();
    return listAdmins_().map(function (a) {
      return { email: a.email, name: a.name, active: !!a.active, createdAt: a.createdAt || '', lastLoginAt: a.lastLoginAt || '' };
    });
  });
}

function adminManagerSave(data) {
  return respond_(function () {
    const operator = requireTrustedOperator_();
    const d = data || {};
    const email = String(d.email || '').trim().toLowerCase();
    const name = String(d.name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const password = String(d.password || '');
    if (!isValidEmail_(email)) throw new AppError('VALIDATION', 'Informe um e-mail válido.');
    if (name.length < 3) throw new AppError('VALIDATION', 'Informe o nome do administrador.');
    const existing = getAdmin_(email);
    if (!existing || password) {
      if (password.length < APP.PASSWORD_MIN_LENGTH || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
        throw new AppError('VALIDATION', 'A senha deve ter ao menos ' + APP.PASSWORD_MIN_LENGTH + ' caracteres, com letras e números.');
      }
    }
    const admin = existing || { email: email, createdAt: new Date().toISOString(), active: true };
    admin.name = name;
    if (password) {
      admin.salt = Utilities.getUuid();
      admin.iterations = APP.HASH_ITERATIONS;
      admin.hash = hashPassword_(password, admin.salt, admin.iterations);
    }
    admin.active = true;
    saveAdmin_(admin);
    logHistory_([{ user: operator, action: existing ? 'ADMIN ATUALIZADO' : 'ADMIN CRIADO', field: 'Administrador', to: email, details: password ? 'Senha definida' : 'Dados atualizados' }]);
    return true;
  });
}

function adminManagerToggle(email) {
  return respond_(function () {
    const operator = requireTrustedOperator_();
    const admin = getAdmin_(String(email || '').toLowerCase());
    if (!admin) throw new AppError('NOT_FOUND', 'Administrador não encontrado.');
    admin.active = !admin.active;
    saveAdmin_(admin);
    logHistory_([{ user: operator, action: admin.active ? 'ADMIN REATIVADO' : 'ADMIN DESATIVADO', field: 'Administrador', to: admin.email }]);
    return admin.active;
  });
}

function adminManagerRemove(email) {
  return respond_(function () {
    const operator = requireTrustedOperator_();
    const e = String(email || '').toLowerCase();
    if (!getAdmin_(e)) throw new AppError('NOT_FOUND', 'Administrador não encontrado.');
    PropertiesService.getScriptProperties().deleteProperty(ADMIN_PREFIX_ + e);
    logHistory_([{ user: operator, action: 'ADMIN REMOVIDO', field: 'Administrador', from: e }]);
    return true;
  });
}

/** Permite apenas o proprietário ou editores da planilha. Retorna o e-mail. */
function requireTrustedOperator_(ss) {
  const active = String(Session.getActiveUser().getEmail() || '').toLowerCase();
  if (!active) throw new AppError('FORBIDDEN', 'Operação permitida somente pela planilha, para editores autorizados.');
  const effective = String(Session.getEffectiveUser().getEmail() || '').toLowerCase();
  if (active === effective) return active;
  const sheet = ss || getSpreadsheet_();
  const editors = sheet.getEditors().map(function (u) { return String(u.getEmail()).toLowerCase(); });
  if (editors.indexOf(active) === -1) throw new AppError('FORBIDDEN', 'Você não tem permissão para esta operação.');
  return active;
}

const ADMIN_MANAGER_HTML_ = [
  '<!DOCTYPE html><html><head><base target="_top"><style>',
  'body{font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#1e293b;margin:0;padding:4px 2px}',
  'h3{margin:6px 0 10px;color:#0d47a1;font-size:15px}',
  'label{display:block;font-size:12px;font-weight:600;color:#475569;margin:10px 0 4px}',
  'input{width:100%;box-sizing:border-box;padding:9px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:14px}',
  'input:focus{outline:2px solid #90caf9;border-color:#1565c0}',
  '.btn{border:0;border-radius:8px;padding:9px 14px;font-weight:600;cursor:pointer;font-size:13px}',
  '.primary{background:#1565c0;color:#fff;margin-top:14px;width:100%}.primary:disabled{opacity:.6}',
  '.ghost{background:#eef2f7;color:#1e293b;padding:6px 10px}.danger{background:#fee2e2;color:#b91c1c;padding:6px 10px}',
  '.list{border:1px solid #e2e8f0;border-radius:10px;max-height:210px;overflow:auto}',
  '.item{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid #eef2f7}.item:last-child{border:0}',
  '.item .who{flex:1;min-width:0}.item small{color:#64748b;display:block;overflow:hidden;text-overflow:ellipsis}',
  '.tag{font-size:11px;padding:2px 8px;border-radius:99px;background:#dcfce7;color:#166534}.tag.off{background:#f1f5f9;color:#64748b}',
  '.msg{margin-top:10px;padding:9px 12px;border-radius:8px;font-size:13px;display:none}.ok{background:#dcfce7;color:#166534;display:block}.err{background:#fee2e2;color:#991b1b;display:block}',
  '.hint{font-size:12px;color:#64748b;margin-top:6px}',
  '</style></head><body>',
  '<h3>Administradores cadastrados</h3><div class="list" id="list"><div class="item">Carregando...</div></div>',
  '<h3 style="margin-top:18px">Adicionar ou redefinir senha</h3>',
  '<label>Nome</label><input id="name" maxlength="80" autocomplete="off">',
  '<label>E-mail (login)</label><input id="email" type="email" maxlength="120" autocomplete="off">',
  '<label>Senha</label><input id="pass" type="password" autocomplete="new-password">',
  '<label>Confirmar senha</label><input id="pass2" type="password" autocomplete="new-password">',
  '<div class="hint">Mínimo de 8 caracteres, com letras e números. A senha é armazenada somente como hash.</div>',
  '<button class="btn primary" id="save">Salvar administrador</button><div class="msg" id="msg"></div>',
  '<script>',
  'function $(id){return document.getElementById(id)}',
  'function esc(s){return String(s==null?"":s).replace(/[&<>"\']/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;","\\"":"&quot;","\'":"&#39;"}[c]})}',
  'function show(t,ok){var m=$("msg");m.textContent=t;m.className="msg "+(ok?"ok":"err")}',
  'function call(fn,arg,cb){google.script.run.withSuccessHandler(function(r){if(r&&r.ok)cb(r.data);else show(r&&r.error?r.error.message:"Erro inesperado.",false)}).withFailureHandler(function(e){show(e.message,false)})[fn](arg)}',
  'function load(){call("adminManagerList",null,function(list){var el=$("list");if(!list.length){el.innerHTML="<div class=item>Nenhum administrador cadastrado.</div>";return}',
  'el.innerHTML=list.map(function(a){return "<div class=item><div class=who><b>"+esc(a.name)+"</b><small>"+esc(a.email)+"</small></div><span class=\'tag "+(a.active?"":"off")+"\'>"+(a.active?"Ativo":"Inativo")+"</span>"+',
  '"<button class=\'btn ghost\' data-t=\'"+esc(a.email)+"\'>"+(a.active?"Desativar":"Ativar")+"</button><button class=\'btn danger\' data-r=\'"+esc(a.email)+"\'>Remover</button></div>"}).join("")})}',
  '$("list").addEventListener("click",function(ev){var t=ev.target;if(t.dataset.t){call("adminManagerToggle",t.dataset.t,function(){show("Situação atualizada.",true);load()})}',
  'if(t.dataset.r&&confirm("Remover o acesso de "+t.dataset.r+"?")){call("adminManagerRemove",t.dataset.r,function(){show("Administrador removido.",true);load()})}});',
  '$("save").addEventListener("click",function(){if($("pass").value!==$("pass2").value){show("As senhas não conferem.",false);return}',
  'var b=this;b.disabled=true;b.textContent="Salvando...";',
  'google.script.run.withSuccessHandler(function(r){b.disabled=false;b.textContent="Salvar administrador";if(r&&r.ok){show("Administrador salvo com sucesso.",true);$("pass").value="";$("pass2").value="";load()}else show(r.error.message,false)})',
  '.withFailureHandler(function(e){b.disabled=false;b.textContent="Salvar administrador";show(e.message,false)})',
  '.adminManagerSave({name:$("name").value,email:$("email").value,password:$("pass").value})});',
  'load();',
  '</script></body></html>'
].join('\n');

// =============================================================================
// 15. UTILITÁRIOS
// =============================================================================

class AppError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.details = details || null;
  }
}

/** Envelope padrão das respostas ao navegador: { ok, data } ou { ok:false, error }. */
function respond_(fn) {
  try {
    return { ok: true, data: fn() };
  } catch (err) {
    if (err instanceof AppError) {
      return { ok: false, error: { code: err.code, message: err.message, details: err.details } };
    }
    console.error(err && err.stack ? err.stack : err);
    return { ok: false, error: { code: 'INTERNAL', message: 'Ocorreu um erro inesperado no servidor. Tente novamente em instantes.' } };
  }
}

/** Executa com bloqueio global (evita protocolos repetidos e gravações simultâneas). */
function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(APP.LOCK_TIMEOUT_MS)) {
    throw new AppError('BUSY', 'O sistema está processando outras solicitações. Tente novamente em alguns segundos.');
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

/** Limite simples de requisições por chave, usando o CacheService. */
function enforceRateLimit_(key, max, seconds, message) {
  const cache = CacheService.getScriptCache();
  const k = 'rl:' + sha256Hex_(key).slice(0, 40);
  const count = Number(cache.get(k) || 0);
  if (count >= max) throw new AppError('RATE_LIMIT', message);
  cache.put(k, String(count + 1), seconds);
}

function tz_() {
  return Session.getScriptTimeZone() || APP.DEFAULT_TIMEZONE;
}

function nowBR_() { return Utilities.formatDate(new Date(), tz_(), 'dd/MM/yyyy HH:mm:ss'); }

function todayISO_() { return Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd'); }

function isValidISODate_(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] && +m[1] >= 2000 && +m[1] <= 2100;
}

/** Data ISO -> objeto Date ao meio-dia (evita deslocamentos de fuso). */
function isoToDate_(iso) {
  const p = iso.split('-');
  return new Date(+p[0], +p[1] - 1, +p[2], 12, 0, 0);
}

function isoToBR_(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  return m ? m[3] + '/' + m[2] + '/' + m[1] : String(iso || '');
}

function brToISO_(br) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(String(br || ''));
  return m ? m[3] + '-' + m[2] + '-' + m[1] : '';
}

function addDaysISO_(iso, days) {
  const p = iso.split('-');
  const d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + days));
  return d.toISOString().slice(0, 10);
}

function diffDaysISO_(a, b) {
  const pa = a.split('-'), pb = b.split('-');
  return Math.round((Date.UTC(+pb[0], +pb[1] - 1, +pb[2]) - Date.UTC(+pa[0], +pa[1] - 1, +pa[2])) / 86400000);
}

function formatPhone_(s) {
  let d = String(s || '').replace(/\D/g, '');
  if (d.length > 11 && d.indexOf('55') === 0) d = d.slice(2);
  if (d.length === 11) return '(' + d.slice(0, 2) + ') ' + d.slice(2, 7) + '-' + d.slice(7);
  if (d.length === 10) return '(' + d.slice(0, 2) + ') ' + d.slice(2, 6) + '-' + d.slice(6);
  return d;
}

function isValidEmail_(s) {
  return /^[A-Za-z0-9][A-Za-z0-9._%+-]{0,63}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/.test(String(s || '').trim());
}

function sha256Hex_(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(text), Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

/** Impede que textos sejam interpretados como fórmulas na planilha. */
function sanitizeCell_(v) {
  if (typeof v !== 'string') return v;
  return /^[=+\-@]/.test(v) ? "'" + v : v;
}

function stripApostrophe_(v) {
  const s = String(v == null ? '' : v);
  return /^'[=+\-@]/.test(s) ? s.slice(1) : s;
}

function escapeHtml_(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** JSON seguro para inserir em <script>. */
function safeJson_(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

function normalizeSearch_(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function uniq_(arr) {
  const seen = {};
  return arr.filter(function (x) { if (seen[x]) return false; seen[x] = true; return true; });
}
