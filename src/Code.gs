/**
 * =============================================================================
 *  CLÍNICA GASTRUS · SOLICITAÇÕES DE BLOQUEIO DE AGENDA
 *  Formulário do médico  ->  Google Planilhas  ->  Dashboard
 * =============================================================================
 *  Arquivo: Code.gs (lado servidor)
 *
 *  Organização:
 *    1. Configuração geral e ESQUEMA DO FORMULÁRIO  <-- personalize aqui
 *    2. Aplicativo web (doGet / include)
 *    3. Instalação da planilha (setup, menu, proteções)
 *    4. Leitura e escrita na planilha
 *    5. Configurações (aba "Configurações")
 *    6. Validação dos dados (servidor)
 *    7. Recebimento das respostas (chamado pelo formulário)
 *    8. Dashboard (aba "Dashboard")
 *    9. Utilitários
 *
 *  Segurança: só funções SEM "_" no final podem ser chamadas pelo navegador.
 * =============================================================================
 */

// =============================================================================
// 1. CONFIGURAÇÃO GERAL E ESQUEMA DO FORMULÁRIO
// =============================================================================

const APP = Object.freeze({
  VERSION: '2.0.0',
  STRUCTURE_VERSION: '4',
  DEFAULT_TIMEZONE: 'America/Sao_Paulo',
  LOCK_TIMEOUT_MS: 25000,
  SUBMIT_LIMIT_PER_HOUR: 10,   // respostas por médico, por hora
  MAX_TEXT_LENGTH: 5000
});

/** Abas criadas automaticamente. */
const SHEETS = Object.freeze({
  DASHBOARD: 'Dashboard',
  RESPONSES: 'Respostas',
  SPECIALTIES: 'Especialidades',
  SETTINGS: 'Configurações'
});

/** Seções do formulário (ícones: Google Material Symbols). */
const FORM_SECTIONS = [
  { id: 'medico',  title: 'Profissional',          icon: 'stethoscope', description: 'Quem está solicitando.' },
  { id: 'periodo', title: 'Atendimento e dias',    icon: 'event_busy',  description: 'O que será desbloqueado e em quais dias.' },
  { id: 'motivo',  title: 'Motivo do desbloqueio', icon: 'edit_note',   description: 'Não informe dados de pacientes nem detalhes de saúde.' }
];

/**
 * ESQUEMA DO FORMULÁRIO — personalize conforme o questionário oficial da clínica.
 *
 *  id            identificador interno (não altere os ids usados em FIELD_ROLES)
 *  label         texto exibido ao médico
 *  column        nome da coluna na aba "Respostas" (colunas novas são criadas sozinhas)
 *  section       id da seção em FORM_SECTIONS
 *  type          text | email | tel | date | time | select | radio | checkbox | textarea
 *  required      obrigatório
 *  requiredWhen  { field, equals } obrigatório só nessa condição
 *  hideWhen      { field, equals } oculto (e ignorado) nessa condição
 *  showWhen      { field, equals } exibido somente nessa condição
 *  default       valor inicial (ex.: true para checkbox já marcado)
 *  options       opções fixas (texto ou { value, label, icon })
 *  optionsSource 'especialidades' (aba Especialidades) ou 'motivos' (aba Configurações)
 *  minLength / maxLength / pattern / patternMessage / placeholder / help / autocomplete
 *  transform     name | crm | phone | email
 *  width         full | half
 *  remember      pode ser lembrado no aparelho do médico (opcional)
 */
const FORM_FIELDS = [
  { id: 'nome', label: 'Nome do médico', column: 'Profissional', section: 'medico', type: 'text',
    required: true, minLength: 3, maxLength: 120, transform: 'name', width: 'half', remember: true,
    autocomplete: 'name', placeholder: 'Ex.: Dra. Maria Souza',
    pattern: "^[A-Za-zÀ-ÖØ-öø-ÿ'.\\- ]+$", patternMessage: 'Use apenas letras, espaços, pontos, hífens ou apóstrofos.' },

  { id: 'especialidade', label: 'Especialidade', column: 'Especialidade', section: 'medico', type: 'select',
    required: true, optionsSource: 'especialidades', width: 'half', remember: true },

  { id: 'tipoAtendimento', label: 'O desbloqueio é de', column: 'Tipo de Atendimento', section: 'periodo', type: 'radio',
    required: true, width: 'full',
    options: [
      { value: 'Consulta', icon: 'stethoscope' },
      { value: 'Exame', icon: 'biotech' },
      { value: 'Ambos', label: 'Consulta e exame', icon: 'done_all' }
    ] },

  { id: 'dataInicial', label: 'Data de início', column: 'Data de Início', section: 'periodo', type: 'date',
    required: true, width: 'half' },

  { id: 'dataFinal', label: 'Data de término', column: 'Data de Término', section: 'periodo', type: 'date',
    required: true, width: 'half', help: 'Se for um único dia, repita a data de início.' },

  { id: 'diaInteiro', label: 'Dia inteiro', column: 'Dia Inteiro', section: 'periodo', type: 'checkbox', default: true,
    width: 'full', help: 'Desmarque para informar um horário específico.' },

  { id: 'horaInicial', label: 'Horário inicial', column: 'Horário Inicial', section: 'periodo', type: 'time',
    required: true, hideWhen: { field: 'diaInteiro', equals: true }, width: 'half' },

  { id: 'horaFinal', label: 'Horário final', column: 'Horário Final', section: 'periodo', type: 'time',
    required: true, hideWhen: { field: 'diaInteiro', equals: true }, width: 'half' },

  { id: 'motivo', label: 'Selecione o motivo', column: 'Motivo', section: 'motivo', type: 'radio',
    required: true, optionsSource: 'motivos', width: 'full' },

  { id: 'outroMotivo', label: 'Qual o motivo?', column: 'Outro Motivo', section: 'motivo', type: 'text',
    required: true, showWhen: { field: 'motivo', equals: 'Outro' }, maxLength: 200, width: 'full',
    placeholder: 'Descreva brevemente o motivo' }
];

/** Papel de cada campo nas regras (datas, duplicidade, dashboard). */
const FIELD_ROLES = Object.freeze({
  name: 'nome', specialty: 'especialidade', type: 'tipoAtendimento',
  startDate: 'dataInicial', endDate: 'dataFinal', fullDay: 'diaInteiro',
  startTime: 'horaInicial', endTime: 'horaFinal',
  reason: 'motivo', otherReason: 'outroMotivo'
});

/** Colunas de controle da aba "Respostas". */
const COL = Object.freeze({
  SUBMITTED_AT: 'Data/Hora da Resposta',
  SUBMISSION_ID: 'ID de Envio',
  DEDUP_KEY: 'Chave de Duplicidade'
});
const HIDDEN_COLUMNS = [COL.SUBMISSION_ID, COL.DEDUP_KEY];

const SPECIALTY_HEADERS = ['Especialidade', 'Ativa (SIM/NÃO)'];
const SETTINGS_HEADERS = ['Chave', 'Valor', 'Descrição'];

const DEFAULT_SPECIALTIES = [
  'Anestesiologia', 'Cardiologia', 'Cirurgia Geral', 'Clínica Médica', 'Coloproctologia', 'Dermatologia',
  'Endocrinologia', 'Endoscopia Digestiva', 'Gastroenterologia', 'Geriatria', 'Ginecologia e Obstetrícia',
  'Hepatologia', 'Infectologia', 'Nefrologia', 'Neurologia', 'Nutrologia', 'Oftalmologia', 'Oncologia',
  'Ortopedia e Traumatologia', 'Otorrinolaringologia', 'Pediatria', 'Pneumologia', 'Psiquiatria',
  'Radiologia e Diagnóstico por Imagem', 'Reumatologia', 'Urologia', 'Outra'
];

/**
 * Logomarca padrão (Gastrus Medicina Diagnóstica), embutida no código para
 * não depender de hospedagem. Para trocar, preencha LOGO_URL na aba Configurações.
 */
const LOGO_PADRAO = 'data:image/webp;base64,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';

/** Configurações editáveis na aba "Configurações" (sem mexer no código). */
const DEFAULT_SETTINGS = [
  { key: 'NOME_CLINICA', value: 'Clínica Gastrus', description: 'Nome exibido no topo do formulário e no dashboard.' },
  { key: 'SUBTITULO', value: 'Medicina Diagnóstica', description: 'Texto exibido abaixo do nome da clínica.' },
  { key: 'LOGO_URL', value: '',
    description: '(Opcional) Deixe vazio para usar a logomarca da Gastrus já embutida. Para trocar, informe a URL pública de outra imagem. Imagem no Google Drive: compartilhe como "Qualquer pessoa com o link" e use https://drive.google.com/thumbnail?id=ID_DO_ARQUIVO&sz=w400' },
  { key: 'MOTIVOS', value: 'Férias / Recesso;Congresso / Curso / Evento Científico;Compromisso Pessoal / Saúde;Reunião Clínica / Administrativa;Outro',
    description: 'Opções do campo "Motivo", separadas por ponto e vírgula. Mantenha "Outro" para exigir detalhamento.' },
  { key: 'ANTECEDENCIA_MINIMA_DIAS', value: '0', description: 'Dias mínimos de antecedência para a data inicial (0 = a partir de hoje).' },
  { key: 'PERIODO_MAXIMO_DIAS', value: '180', description: 'Quantidade máxima de dias em uma única resposta.' },
  { key: 'TELEFONE_CONTATO_SETOR', value: '', description: '(Opcional) Telefone exibido no rodapé para dúvidas.' },
  { key: 'MENSAGEM_RODAPE', value: 'Dúvidas? Entre em contato com o setor de agendamento.', description: 'Texto do rodapé do formulário.' }
];

// =============================================================================
// 2. APLICATIVO WEB
// =============================================================================

function doGet() {
  try {
    ensureStructure_();
    const settings = getSettings_();
    const template = HtmlService.createTemplateFromFile('Index');
    template.bootstrap = safeJson_(buildBootstrap_(settings));
    template.clinicName = settings.NOME_CLINICA;
    return template.evaluate()
      .setTitle('Desbloqueio de Agenda · ' + settings.NOME_CLINICA)
      .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
  } catch (err) {
    console.error('doGet', err && err.stack ? err.stack : err);
    const message = err instanceof AppError ? err.message : 'Não foi possível carregar o formulário. Tente novamente em instantes.';
    return HtmlService.createHtmlOutput(
      '<div style="font-family:Arial,sans-serif;max-width:560px;margin:60px auto;padding:24px;border:1px solid #cfe6b5;border-radius:12px;color:#1e293b">' +
      '<h2 style="color:#2f6b1f;margin-top:0">Formulário indisponível</h2><p>' + escapeHtml_(message) + '</p></div>')
      .setTitle('Formulário indisponível')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }
}

/** Inclui os arquivos parciais (somente os permitidos). */
function include(filename) {
  if (['CSS', 'JavaScript'].indexOf(filename) === -1) throw new Error('Arquivo não permitido.');
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

function buildBootstrap_(settings) {
  return {
    version: APP.VERSION,
    clinic: {
      name: settings.NOME_CLINICA,
      subtitle: settings.SUBTITULO,
      logoUrl: /^https:\/\//i.test(settings.LOGO_URL) ? settings.LOGO_URL : LOGO_PADRAO,
      footer: settings.MENSAGEM_RODAPE,
      phone: settings.TELEFONE_CONTATO_SETOR
    },
    timezone: tz_(),
    today: todayISO_(),
    serverTime: Date.now(),
    sections: FORM_SECTIONS,
    fields: FORM_FIELDS.map(function (f) {
      const copy = JSON.parse(JSON.stringify(f));
      if (f.type === 'select' || f.type === 'radio') copy.options = resolveOptions_(f, settings);
      return copy;
    }),
    roles: FIELD_ROLES,
    rules: {
      minAdvanceDays: intSetting_(settings.ANTECEDENCIA_MINIMA_DIAS, 0, 0, 365),
      maxRangeDays: intSetting_(settings.PERIODO_MAXIMO_DIAS, 180, 1, 3650)
    }
  };
}

// =============================================================================
// 3. INSTALAÇÃO DA PLANILHA
// =============================================================================

/** Executar UMA VEZ pelo editor do Apps Script (aberto a partir da planilha). */
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Abra o editor pela planilha (Extensões > Apps Script) e execute setup() novamente.');
  requireSpreadsheetEditor_(ss);
  PropertiesService.getScriptProperties().setProperty('SPREADSHEET_ID', ss.getId());
  buildStructure_(ss);
  const msg = 'Planilha preparada com sucesso: abas Dashboard, Respostas, Especialidades e Configurações.';
  console.log(msg);
  return msg;
}

/** Garante a estrutura (rápido quando nada mudou). Novos campos viram novas colunas. */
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
  return APP.STRUCTURE_VERSION + ':' + sha256Hex_(responseHeaders_().join('|')).slice(0, 16);
}

function responseHeaders_() {
  return [COL.SUBMITTED_AT]
    .concat(FORM_FIELDS.map(function (f) { return f.column; }))
    .concat([COL.SUBMISSION_ID, COL.DEDUP_KEY]);
}

function buildStructure_(ss) {
  try { ss.setSpreadsheetTimeZone(tz_()); } catch (e) { console.warn('Fuso horário: ' + e); }

  // Respostas (aviso antes de editar manualmente; colunas técnicas ocultas)
  const resp = ensureSheetWithHeaders_(ss, SHEETS.RESPONSES, responseHeaders_());
  const map = headerMap_(resp).map;
  HIDDEN_COLUMNS.forEach(function (h) { if (map[h] !== undefined) resp.hideColumns(map[h] + 1); });
  protectSheet_(resp, true);

  // Especialidades
  const spec = ensureSheetWithHeaders_(ss, SHEETS.SPECIALTIES, SPECIALTY_HEADERS);
  if (spec.getLastRow() < 2) {
    spec.getRange(2, 1, DEFAULT_SPECIALTIES.length, 2)
      .setValues(DEFAULT_SPECIALTIES.map(function (s) { return [s, 'SIM']; }));
  }

  // Configurações (só acrescenta chaves que faltam; nunca sobrescreve valores)
  const set = ensureSheetWithHeaders_(ss, SHEETS.SETTINGS, SETTINGS_HEADERS);
  const existing = {};
  if (set.getLastRow() > 1) {
    set.getRange(2, 1, set.getLastRow() - 1, 1).getDisplayValues()
      .forEach(function (r) { existing[String(r[0]).trim()] = true; });
  }
  const missing = DEFAULT_SETTINGS.filter(function (s) { return !existing[s.key]; })
    .map(function (s) { return [s.key, s.value, s.description]; });
  if (missing.length) set.getRange(set.getLastRow() + 1, 1, missing.length, 3).setNumberFormat('@').setValues(missing);
  set.setColumnWidth(1, 240).setColumnWidth(2, 320).setColumnWidth(3, 560);
  set.getRange(1, 3, Math.max(set.getLastRow(), 1), 1).setWrap(true);

  // Dashboard (primeira aba)
  ensureDashboardSheet_(ss);

  // Remove a aba padrão vazia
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
    const needed = startCol + toAdd.length - 1;
    if (sheet.getMaxColumns() < needed) sheet.insertColumnsAfter(sheet.getMaxColumns(), needed - sheet.getMaxColumns());
    sheet.getRange(1, startCol, 1, toAdd.length).setValues([toAdd]);
  }
  sheet.getRange(1, 1, 1, sheet.getLastColumn())
    .setFontWeight('bold').setFontColor('#ffffff').setBackground('#3a7d24')
    .setVerticalAlignment('middle').setWrap(true);
  sheet.setFrozenRows(1);
  sheet.setRowHeight(1, 36);
  return sheet;
}

/** warningOnly=true: editores recebem um aviso antes de editar. false: só o proprietário edita. */
function protectSheet_(sheet, warningOnly) {
  try {
    const protections = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET);
    const p = protections.length ? protections[0] : sheet.protect();
    p.setDescription(warningOnly
      ? 'Respostas recebidas pelo formulário. Edite com cuidado.'
      : 'Aba gerada automaticamente pelo sistema.');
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

/** Menu exibido ao abrir a planilha. */
function onOpen() {
  try {
    SpreadsheetApp.getUi()
      .createMenu('🩺 Gastrus')
      .addItem('Atualizar dashboard', 'menuRefreshDashboard')
      .addItem('Exibir link do formulário', 'menuShowLink')
      .addSeparator()
      .addItem('Instalar / reparar planilha', 'menuSetup')
      .addToUi();
  } catch (e) { /* fora da planilha: ignora */ }
}

function menuSetup() {
  const ui = SpreadsheetApp.getUi();
  try { ui.alert('Gastrus', setup(), ui.ButtonSet.OK); } catch (e) { ui.alert('Erro', String(e.message || e), ui.ButtonSet.OK); }
}

function menuRefreshDashboard() {
  requireSpreadsheetEditor_();
  renderDashboardSheet_(computeDashboard_(readAllResponses_()));
  const ss = getSpreadsheet_();
  ss.setActiveSheet(ss.getSheetByName(SHEETS.DASHBOARD));
  ss.toast('Dashboard atualizado.', 'Gastrus', 4);
}

function menuShowLink() {
  requireSpreadsheetEditor_();
  const ui = SpreadsheetApp.getUi();
  let url = '';
  try { url = ScriptApp.getService().getUrl() || ''; } catch (e) { url = ''; }
  if (!url) {
    ui.alert('Formulário ainda não publicado', 'No editor do Apps Script: Implantar > Nova implantação > Aplicativo da Web.', ui.ButtonSet.OK);
    return;
  }
  const html = '<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6">' +
    '<p><b>Link do formulário para os médicos:</b><br><a href="' + escapeHtml_(url) + '" target="_blank">' + escapeHtml_(url) + '</a></p></div>';
  ui.showModalDialog(HtmlService.createHtmlOutput(html).setWidth(560).setHeight(160), 'Link do formulário');
}

// =============================================================================
// 4. LEITURA E ESCRITA NA PLANILHA
// =============================================================================

let SS_MEMO_ = null;

function getSpreadsheet_() {
  if (SS_MEMO_) return SS_MEMO_;
  const id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (id) return (SS_MEMO_ = SpreadsheetApp.openById(id));
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (!active) throw new AppError('SETUP', 'O sistema ainda não foi instalado. Execute a função setup() no editor do Apps Script.');
  PropertiesService.getScriptProperties().setProperty('SPREADSHEET_ID', active.getId());
  return (SS_MEMO_ = active);
}

function getSheet_(name) {
  const sheet = getSpreadsheet_().getSheetByName(name);
  if (!sheet) throw new AppError('SETUP', 'A aba "' + name + '" não foi encontrada. Use o menu "Instalar / reparar planilha".');
  return sheet;
}

function headerMap_(sheet) {
  const lastCol = sheet.getLastColumn();
  const headers = lastCol ? sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0] : [];
  const map = {};
  headers.forEach(function (h, i) { const k = String(h).trim(); if (k && map[k] === undefined) map[k] = i; });
  return { headers: headers, map: map };
}

function readTable_(sheet) {
  const hm = headerMap_(sheet);
  const lastRow = sheet.getLastRow();
  const rows = lastRow > 1 ? sheet.getRange(2, 1, lastRow - 1, hm.headers.length).getDisplayValues() : [];
  return { headers: hm.headers, map: hm.map, rows: rows };
}

function cell_(row, map, header) {
  const i = map[header];
  return i === undefined ? '' : String(row[i] == null ? '' : row[i]);
}

/** Todas as respostas, como texto exibido, das mais recentes para as mais antigas. */
function readAllResponses_() {
  const table = readTable_(getSheet_(SHEETS.RESPONSES));
  return table.rows
    .filter(function (r) { return cell_(r, table.map, COL.SUBMITTED_AT); })
    .map(function (r) {
      const values = {};
      FORM_FIELDS.forEach(function (f) { values[f.id] = stripApostrophe_(cell_(r, table.map, f.column)); });
      return { submittedAt: cell_(r, table.map, COL.SUBMITTED_AT), values: values };
    })
    .reverse();
}

function columnFormat_(header) {
  if (header === COL.SUBMITTED_AT) return 'dd/MM/yyyy HH:mm:ss';
  const field = FORM_FIELDS.filter(function (f) { return f.column === header; })[0];
  return field && field.type === 'date' ? 'dd/MM/yyyy' : '@';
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
  if (!result.NOME_CLINICA) result.NOME_CLINICA = 'Clínica Gastrus';
  return (SETTINGS_MEMO_ = result);
}

function settingList_(v) {
  return uniq_(String(v || '').split(/[;\n]/).map(function (s) { return s.trim(); }).filter(String));
}

function intSetting_(v, def, min, max) {
  const n = parseInt(String(v), 10);
  return isNaN(n) ? def : Math.min(max, Math.max(min, n));
}

function resolveOptions_(field, settings) {
  let opts = field.options || [];
  if (field.optionsSource === 'especialidades') opts = getActiveSpecialties_();
  if (field.optionsSource === 'motivos') opts = settingList_(settings.MOTIVOS);
  return opts.map(function (o) {
    return typeof o === 'string' ? { value: o, label: o } : { value: o.value, label: o.label || o.value, icon: o.icon || '' };
  });
}

// =============================================================================
// 6. VALIDAÇÃO DOS DADOS (SERVIDOR)
// =============================================================================

function getField_(id) { return FORM_FIELDS.filter(function (f) { return f.id === id; })[0] || null; }

function conditionMet_(cond, values) {
  if (!cond) return false;
  const v = values[cond.field];
  return Array.isArray(cond.equals) ? cond.equals.indexOf(v) !== -1 : v === cond.equals;
}

function isFieldHidden_(field, values) {
  return conditionMet_(field.hideWhen, values) || (!!field.showWhen && !conditionMet_(field.showWhen, values));
}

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
  }
  return s;
}

/** Valida e normaliza. Lança AppError VALIDATION com a mensagem de cada campo. */
function validateResponse_(raw, settings) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new AppError('VALIDATION', 'Dados do formulário ausentes.');
  const values = {};
  const errors = {};
  FORM_FIELDS.forEach(function (f) { values[f.id] = normalizeFieldValue_(f, raw[f.id]); });
  FORM_FIELDS.forEach(function (f) { if (isFieldHidden_(f, values)) values[f.id] = f.type === 'checkbox' ? false : ''; });
  FORM_FIELDS.forEach(function (f) { const msg = validateField_(f, values, settings); if (msg) errors[f.id] = msg; });
  if (!Object.keys(errors).length) {
    const rules = validateBusinessRules_(values, settings);
    Object.keys(rules).forEach(function (k) { errors[k] = rules[k]; });
  }
  if (Object.keys(errors).length) throw new AppError('VALIDATION', 'Verifique os campos destacados e tente novamente.', { fields: errors });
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
    if (end >= start && diffDaysISO_(start, end) + 1 > maxDays) errors[R.endDate] = 'O período máximo por resposta é de ' + maxDays + ' dias.';
  }
  if (getField_(R.fullDay) && !values[R.fullDay]) {
    const st = values[R.startTime];
    const et = values[R.endTime];
    if (st && et && et <= st) errors[R.endTime] = 'O horário final deve ser posterior ao horário inicial.';
    if (start === today && et && !errors[R.endTime] && et <= Utilities.formatDate(new Date(), tz_(), 'HH:mm')) {
      errors[R.endTime] = 'Este horário de hoje já passou.';
    }
  }
  return errors;
}

function storeValue_(field, v) {
  if (field.type === 'checkbox') return v ? 'Sim' : 'Não';
  if (field.type === 'date') return v ? isoToDate_(v) : '';
  return sanitizeCell_(v);
}

/** Identifica respostas com o mesmo conteúdo essencial (evita duplicidade). */
function dedupKey_(values) {
  const R = FIELD_ROLES;
  return sha256Hex_([R.name, R.type, R.startDate, R.endDate, R.fullDay, R.startTime, R.endTime]
    .map(function (id) { return id === R.name ? normalizeKey_(values[id]) : String(values[id] == null ? '' : values[id]).toLowerCase(); })
    .join('|')).slice(0, 40);
}

// =============================================================================
// 7. RECEBIMENTO DAS RESPOSTAS (chamado pelo formulário)
// =============================================================================

/**
 * payload = { submissionId, data: {...}, website: '' }
 * Retorno: { ok: true, data: { submittedAt, alreadyRegistered } } ou { ok: false, error }
 */
function submitResponse(payload) {
  return respond_(function () { return submitResponse_(payload); });
}

function submitResponse_(payload) {
  if (!payload || typeof payload !== 'object') throw new AppError('BAD_REQUEST', 'Requisição inválida.');
  if (payload.website) throw new AppError('BAD_REQUEST', 'Não foi possível processar a resposta.'); // armadilha anti-robô
  const submissionId = String(payload.submissionId || '');
  if (!/^[A-Za-z0-9-]{16,64}$/.test(submissionId)) throw new AppError('BAD_REQUEST', 'Recarregue a página e tente novamente.');

  const settings = getSettings_();
  const values = validateResponse_(payload.data, settings);
  enforceRateLimit_('submit:' + normalizeKey_(values[FIELD_ROLES.name]), APP.SUBMIT_LIMIT_PER_HOUR, 3600,
    'Muitas respostas enviadas por este médico. Aguarde alguns minutos.');

  const result = withLock_(function () { return saveResponse_(values, submissionId); });
  if (!result.alreadyRegistered) refreshDashboardSafe_();
  return result;
}

/** Grava a resposta sem duplicidade. Executado sob bloqueio. */
function saveResponse_(values, submissionId) {
  const sheet = getSheet_(SHEETS.RESPONSES);
  const table = readTable_(sheet);
  const m = table.map;
  const key = dedupKey_(values);

  for (let i = 0; i < table.rows.length; i++) {
    const row = table.rows[i];
    // Mesmo envio repetido (duplo clique, conexão instável): não grava de novo.
    if (cell_(row, m, COL.SUBMISSION_ID) === submissionId) {
      return { submittedAt: cell_(row, m, COL.SUBMITTED_AT), alreadyRegistered: true };
    }
    // Mesmo conteúdo já enviado antes.
    if (cell_(row, m, COL.DEDUP_KEY) === key) {
      throw new AppError('DUPLICATE', 'Você já enviou uma resposta com estes mesmos dados em ' +
        cell_(row, m, COL.SUBMITTED_AT).slice(0, 16) + '. Não é necessário enviar novamente.');
    }
  }

  const now = new Date();
  const rowValues = table.headers.map(function () { return ''; });
  const formats = table.headers.map(function (h) { return columnFormat_(String(h).trim()); });
  const put = function (header, value) { if (m[header] !== undefined) rowValues[m[header]] = value; };
  put(COL.SUBMITTED_AT, now);
  FORM_FIELDS.forEach(function (f) { put(f.column, storeValue_(f, values[f.id])); });
  put(COL.SUBMISSION_ID, submissionId);
  put(COL.DEDUP_KEY, key);

  const range = sheet.getRange(Math.max(sheet.getLastRow(), 1) + 1, 1, 1, rowValues.length);
  range.setNumberFormats([formats]);
  range.setValues([rowValues]);
  SpreadsheetApp.flush();
  return { submittedAt: Utilities.formatDate(now, tz_(), 'dd/MM/yyyy HH:mm'), alreadyRegistered: false };
}

// =============================================================================
// 8. DASHBOARD (aba "Dashboard")
// =============================================================================
// Atualizado automaticamente a cada nova resposta. Também pelo menu
// "🩺 Gastrus > Atualizar dashboard" (útil após editar a aba Respostas).

const DASH = Object.freeze({
  CHART_COLOR: '#5a9e32',   // verde (contraste 3,3:1 com o fundo branco)
  CHART_W: 600,
  CHART_H: 310,
  KPI_ROW: 4,          // linhas 4 (rótulo) e 5 (valor)
  CHART_ROW: 7,        // gráficos nas linhas 7 e 23
  CHART_ROW_STEP: 16,
  UPCOMING_ROW: 40,    // até 15 próximos bloqueios
  DOCTORS_ROW: 59,     // até 10 médicos
  DATA_ROW: 73,        // dados que alimentam os gráficos
  LAST_COL: 13         // colunas B..M
});

const DASH_KPIS = [
  { key: 'total', label: 'Total de respostas' },
  { key: 'doctors', label: 'Médicos que responderam' },
  { key: 'upcoming30', label: 'Nos próximos 30 dias' },
  { key: 'blockedDays', label: 'Total de dias de agenda' }
];

const DASH_CHARTS = [
  { key: 'byMonth', title: 'Respostas por mês (últimos 12 meses)', header: ['Mês', 'Respostas'], type: 'COLUMN' },
  { key: 'bySpecialty', title: 'Respostas por especialidade', header: ['Especialidade', 'Respostas'], type: 'BAR' },
  { key: 'byReason', title: 'Motivos do desbloqueio', header: ['Motivo', 'Respostas'], type: 'BAR' },
  { key: 'byType', title: 'Tipo de atendimento', header: ['Tipo', 'Respostas'], type: 'BAR' }
];

const MONTHS_PT_ = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** Calcula os indicadores a partir das respostas (mais recentes primeiro). */
function computeDashboard_(responses) {
  const R = FIELD_ROLES;
  const today = todayISO_();
  const in30 = addDaysISO_(today, 30);
  const spec = {}, reason = {}, type = {}, doctors = {}, months = {};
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
  responses.forEach(function (r) {
    const v = r.values;
    inc(spec, v[R.specialty] || 'Não informada');
    inc(reason, v[R.reason] || 'Não informado');
    if (v[R.type]) inc(type, v[R.type]);
    const mk = brToISO_(String(r.submittedAt).slice(0, 10)).slice(0, 7);
    if (Object.prototype.hasOwnProperty.call(months, mk)) months[mk]++;

    const s = brToISO_(v[R.startDate]);
    const e = brToISO_(v[R.endDate]) || s;
    const days = s && e && e >= s ? diffDaysISO_(s, e) + 1 : 0;
    blockedDays += days;
    if (s && e >= today) {
      if (s <= in30) upcoming30++;
      upcoming.push({
        start: s, name: v[R.name] || '', specialty: v[R.specialty] || '',
        period: s === e ? isoToBR_(s) : isoToBR_(s) + ' a ' + isoToBR_(e),
        hours: v[R.fullDay] === 'Sim' ? 'Dia inteiro' : (v[R.startTime] ? v[R.startTime] + '–' + v[R.endTime] : ''),
        type: v[R.type] || '', reason: v[R.reason] === 'Outro' && v[R.otherReason] ? 'Outro: ' + v[R.otherReason] : (v[R.reason] || '')
      });
    }
    const key = normalizeKey_(v[R.name]);
    if (key) {
      const d = doctors[key] || (doctors[key] = { name: v[R.name] || '', specialty: v[R.specialty] || '', total: 0, days: 0 });
      d.total++;
      d.days += days;
    }
  });

  const typeField = getField_(R.type);
  const typeOrder = typeField && typeField.options
    ? typeField.options.map(function (o) { return typeof o === 'string' ? o : o.value; }) : Object.keys(type);

  return {
    generatedAt: Utilities.formatDate(new Date(), tz_(), 'dd/MM/yyyy HH:mm'),
    kpis: { total: responses.length, doctors: Object.keys(doctors).length, upcoming30: upcoming30, blockedDays: blockedDays },
    byMonth: monthKeys.map(function (k) { return { label: MONTHS_PT_[+k.slice(5, 7) - 1] + '/' + k.slice(2, 4), value: months[k] }; }),
    bySpecialty: rankedList_(spec, 8, 'Outras'),
    byReason: rankedList_(reason, 8, 'Outros'),
    byType: typeOrder.filter(function (t) { return type[t]; }).map(function (t) { return { label: t, value: type[t] }; }),
    topDoctors: Object.keys(doctors).map(function (k) { return doctors[k]; })
      .sort(function (a, b) { return b.total - a.total || b.days - a.days || a.name.localeCompare(b.name); })
      .slice(0, 10),
    upcoming: upcoming.sort(function (a, b) { return a.start < b.start ? -1 : a.start > b.start ? 1 : a.name.localeCompare(b.name); }).slice(0, 15)
  };
}

/** Maior primeiro; o excedente é agrupado em "Outras/Outros". */
function rankedList_(map, limit, otherLabel) {
  const list = Object.keys(map).map(function (k) { return { label: k, value: map[k] }; })
    .sort(function (a, b) { return b.value - a.value || a.label.localeCompare(b.label); });
  if (list.length <= limit) return list;
  const rest = list.slice(limit - 1).reduce(function (sum, x) { return sum + x.value; }, 0);
  return list.slice(0, limit - 1).concat([{ label: otherLabel, value: rest }]);
}

/** Atualiza o dashboard sem nunca impedir o registro da resposta. */
function refreshDashboardSafe_() {
  try {
    renderDashboardSheet_(computeDashboard_(readAllResponses_()));
  } catch (e) {
    console.warn('Dashboard não atualizado: ' + (e && e.stack ? e.stack : e));
  }
}

function ensureDashboardSheet_(ss) {
  let sheet = ss.getSheetByName(SHEETS.DASHBOARD);
  if (!sheet) {
    sheet = ss.insertSheet(SHEETS.DASHBOARD);
    ss.setActiveSheet(sheet);
    ss.moveActiveSheet(1);
  }
  if (sheet.getMaxColumns() < DASH.LAST_COL + 1) sheet.insertColumnsAfter(sheet.getMaxColumns(), DASH.LAST_COL + 1 - sheet.getMaxColumns());
  const needRows = DASH.DATA_ROW + 20;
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
  const settings = getSettings_();
  const W = DASH.LAST_COL - 1;
  const ink = '#191919', muted = '#666666', line = '#cfe6b5', tile = '#f1f8e9', brand = '#2f6b1f', headerBg = '#3a7d24';

  // Título
  sheet.getRange(1, 2, 2, W).clearContent();
  sheet.getRange(1, 2).setValue('Dashboard · ' + settings.NOME_CLINICA + ' · Desbloqueios de agenda')
    .setFontSize(18).setFontWeight('bold').setFontColor(brand);
  sheet.getRange(2, 2).setValue('Atualizado automaticamente em ' + dash.generatedAt +
    '. Esta aba é gerada pelo sistema a partir da aba "Respostas": não edite manualmente.')
    .setFontColor(muted).setFontSize(10);
  sheet.setRowHeight(1, 34);

  // Indicadores (4 blocos de 3 colunas)
  DASH_KPIS.forEach(function (k, i) {
    const row = DASH.KPI_ROW;
    const col = 2 + i * 3;
    const labelR = sheet.getRange(row, col, 1, 3);
    const valueR = sheet.getRange(row + 1, col, 1, 3);
    labelR.merge();
    valueR.merge();
    sheet.getRange(row, col).setValue(k.label);
    sheet.getRange(row + 1, col).setNumberFormat('0').setValue(dash.kpis[k.key]);
    labelR.setFontColor(muted).setFontSize(10).setBackground(tile).setVerticalAlignment('bottom').setHorizontalAlignment('left');
    valueR.setFontColor(ink).setFontSize(22).setFontWeight('bold').setBackground(tile).setVerticalAlignment('middle').setHorizontalAlignment('left');
    sheet.getRange(row, col, 2, 3).setBorder(true, true, true, true, false, false, line, SpreadsheetApp.BorderStyle.SOLID);
  });
  sheet.setRowHeight(DASH.KPI_ROW, 24);
  sheet.setRowHeight(DASH.KPI_ROW + 1, 42);

  // Tabelas (área limpa e reescrita a cada atualização)
  sheet.getRange(DASH.UPCOMING_ROW, 2, sheet.getMaxRows() - DASH.UPCOMING_ROW + 1, W).clear();
  const writeTable = function (row, title, header, rows, emptyText) {
    sheet.getRange(row, 2).setValue(title).setFontSize(13).setFontWeight('bold').setFontColor(brand);
    sheet.getRange(row + 1, 2, 1, header.length).setValues([header]).setFontWeight('bold').setFontColor('#ffffff').setBackground(headerBg);
    if (!rows.length) { sheet.getRange(row + 2, 2).setValue(emptyText).setFontColor(muted); return; }
    const body = sheet.getRange(row + 2, 2, rows.length, header.length);
    body.setNumberFormat('@');
    body.setValues(rows.map(function (r) { return r.map(function (x) { return typeof x === 'number' ? String(x) : sanitizeCell_(String(x == null ? '' : x)); }); }));
    body.setFontColor(ink).setBorder(true, true, true, true, false, true, line, SpreadsheetApp.BorderStyle.SOLID);
  };
  // Colunas vazias ('') dão espaço para textos longos ocuparem a célula ao lado.
  writeTable(DASH.UPCOMING_ROW, 'Próximos desbloqueios',
    ['Médico', '', 'Especialidade', '', 'Período', '', 'Horário', 'Tipo', 'Motivo', '', ''],
    dash.upcoming.map(function (u) { return [u.name, '', u.specialty, '', u.period, '', u.hours, u.type, u.reason, '', '']; }),
    'Nenhum desbloqueio futuro.');
  writeTable(DASH.DOCTORS_ROW, 'Médicos com mais respostas',
    ['Médico', '', '', 'Especialidade', '', '', 'Respostas', 'Dias'],
    dash.topDoctors.map(function (d) { return [d.name, '', '', d.specialty, '', '', d.total, d.days]; }),
    'Nenhuma resposta recebida ainda.');

  // Dados dos gráficos (também servem como tabela de leitura)
  sheet.getRange(DASH.DATA_ROW, 2).setValue('Dados dos gráficos').setFontSize(13).setFontWeight('bold').setFontColor(brand);
  DASH_CHARTS.forEach(function (spec, idx) {
    const items = dash[spec.key].length ? dash[spec.key] : [{ label: 'Sem dados', value: 0 }];
    const row = DASH.DATA_ROW + 2;
    const col = 2 + idx * 3;
    const range = sheet.getRange(row, col, items.length + 1, 2);
    range.setValues([spec.header].concat(items.map(function (it) { return [sanitizeCell_(String(it.label)), it.value]; })));
    sheet.getRange(row, col, 1, 2).setFontWeight('bold').setFontColor('#ffffff').setBackground(headerBg);
    sheet.getRange(row + 1, col, items.length, 1).setNumberFormat('@');
    sheet.getRange(row + 1, col + 1, items.length, 1).setNumberFormat('0');
    range.setBorder(true, true, true, true, false, true, line, SpreadsheetApp.BorderStyle.SOLID);
    ensureDashboardChart_(sheet, spec, idx, range);
  });
  SpreadsheetApp.flush();
}

/** Cria cada gráfico uma única vez; depois só ajusta o intervalo quando o tamanho muda. */
function ensureDashboardChart_(sheet, spec, idx, range) {
  const existing = sheet.getCharts().filter(function (c) { return c.getOptions().get('title') === spec.title; })[0];
  if (existing) {
    const cur = existing.getRanges()[0];
    if (cur && cur.getA1Notation() === range.getA1Notation()) return;
    sheet.updateChart(existing.modify().clearRanges().addRange(range).build());
    return;
  }
  const axisText = { color: '#666666', fontSize: 10 };
  const valueAxis = { minValue: 0, format: '0', gridlines: { color: '#e6e6e6' }, baselineColor: '#bdbdbd', textStyle: axisText };
  const catAxis = { textStyle: axisText, gridlines: { color: 'transparent' } };
  const isBar = spec.type === 'BAR';
  sheet.insertChart(sheet.newChart()
    .setChartType(isBar ? Charts.ChartType.BAR : Charts.ChartType.COLUMN)
    .addRange(range)
    .setNumHeaders(1)
    .setPosition(DASH.CHART_ROW + Math.floor(idx / 2) * DASH.CHART_ROW_STEP, idx % 2 === 0 ? 2 : 8, 0, 0)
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
    .build());
}

// =============================================================================
// 9. UTILITÁRIOS
// =============================================================================

class AppError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.details = details || null;
  }
}

/** Envelope das respostas ao navegador: { ok, data } ou { ok:false, error }. */
function respond_(fn) {
  try {
    return { ok: true, data: fn() };
  } catch (err) {
    if (err instanceof AppError) return { ok: false, error: { code: err.code, message: err.message, details: err.details } };
    console.error(err && err.stack ? err.stack : err);
    return { ok: false, error: { code: 'INTERNAL', message: 'Ocorreu um erro inesperado. Tente novamente em instantes.' } };
  }
}

/** Bloqueio global: evita gravações simultâneas e duplicidade. */
function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(APP.LOCK_TIMEOUT_MS)) throw new AppError('BUSY', 'O sistema está ocupado. Tente novamente em alguns segundos.');
  try { return fn(); } finally { lock.releaseLock(); }
}

function enforceRateLimit_(key, max, seconds, message) {
  const cache = CacheService.getScriptCache();
  const k = 'rl:' + sha256Hex_(key).slice(0, 40);
  const count = Number(cache.get(k) || 0);
  if (count >= max) throw new AppError('RATE_LIMIT', message);
  cache.put(k, String(count + 1), seconds);
}

/** Permite apenas o proprietário ou editores da planilha (funções do menu/instalação). */
function requireSpreadsheetEditor_(ss) {
  const active = String(Session.getActiveUser().getEmail() || '').toLowerCase();
  if (!active) throw new AppError('FORBIDDEN', 'Operação permitida somente pela planilha, para editores autorizados.');
  if (active === String(Session.getEffectiveUser().getEmail() || '').toLowerCase()) return active;
  const editors = (ss || getSpreadsheet_()).getEditors().map(function (u) { return String(u.getEmail()).toLowerCase(); });
  if (editors.indexOf(active) === -1) throw new AppError('FORBIDDEN', 'Você não tem permissão para esta operação.');
  return active;
}

/** Fuso horário fixo da clínica (não depende da configuração do projeto). */
function tz_() { return APP.DEFAULT_TIMEZONE; }

function todayISO_() { return Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd'); }

function isValidISODate_(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] && +m[1] >= 2000 && +m[1] <= 2100;
}

/** Data ISO -> Date ao meio-dia (evita deslocamento de fuso). */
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
  return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + days)).toISOString().slice(0, 10);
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

/** JSON seguro para inserir dentro de <script>. */
function safeJson_(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/** Chave sem acentos/maiúsculas/títulos (ex.: "Dra. Maria" = "maria"). */
function normalizeKey_(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/\b(dr|dra|doutor|doutora)\b\.?/g, '').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
}

function uniq_(arr) {
  const seen = {};
  return arr.filter(function (x) { if (seen[x]) return false; seen[x] = true; return true; });
}
