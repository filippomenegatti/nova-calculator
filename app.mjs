import { calculate, CalculatorError, MAX_EXPRESSION_LENGTH, isValidVariableName } from './engine.mjs';

// UI state lives here; mathematical operations live in engine.mjs.
const $ = (id) => document.getElementById(id);
const expression = $('expression');
const result = $('result');
const approximateMarker = $('approximate-marker');
const status = $('status-message');
const copyButton = $('copy-current');
const historyList = $('history-list');
const historyCount = $('history-count');
const clearHistoryButton = $('clear-history');
const installButton = $('install-button');
const offlineState = $('offline-state');
const angleToggle = $('angle-toggle');
const memoryValue = $('memory-value');
const scientificToggle = $('scientific-toggle');
const historyToggle = $('history-toggle');
const varChips = $('var-chips');
const STATE_KEY = 'nova.calculator.state.v1';
const MAX_VARIABLES = 30;
const STORED_VALUE = /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i;
const HISTORY_KEY = 'nova.calculator.history.v1';
const MAX_HISTORY = 80;
let history = loadHistory();
let state = loadState();
let validResult = null;
let evaluated = false;
let timer = null;
let deferredInstallPrompt = null;
let selection = { start: 0, end: 0 };

function syncSelection() {
  if (document.activeElement === expression) {
    selection = {
      start: expression.selectionStart ?? expression.value.length,
      end: expression.selectionEnd ?? expression.value.length
    };
  }
}

function loadHistory() {
  try {
    const parsed = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(item => item && typeof item.expression === 'string'
      && item.expression.length <= MAX_EXPRESSION_LENGTH
      && typeof item.value === 'string' && item.value.length <= 110
      && Number.isFinite(item.time) && Math.abs(item.time) < 8640000000000000
      && typeof item.approximate === 'boolean').slice(0, MAX_HISTORY);
  } catch { return []; }
}
function saveHistory() {
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(history)); }
  catch { setStatus('Cronologia temporanea: il browser non consente il salvataggio.', 'error'); }
}

function bindExpander(toggle, panel, labels) {
  toggle.addEventListener('click', () => {
    const open = toggle.getAttribute('aria-expanded') !== 'true';
    toggle.setAttribute('aria-expanded', String(open));
    panel.hidden = !open;
    if (labels) {
      toggle.firstChild.textContent = labels[open ? 1 : 0] + ' ';
      toggle.setAttribute('aria-label', open ? 'Nascondi cronologia' : 'Mostra cronologia');
    }
  });
}
bindExpander(scientificToggle, $('scientific-panel'));
bindExpander(historyToggle, $('history-body'), ['MOSTRA', 'NASCONDI']);

function loadState() {
  const fresh = { angle: 'deg', memory: null, ans: null, vars: {} };
  try {
    const parsed = JSON.parse(localStorage.getItem(STATE_KEY) || '{}');
    if (!parsed || typeof parsed !== 'object') return fresh;
    const isValue = (v) => typeof v === 'string' && v.length <= 110 && STORED_VALUE.test(v);
    if (parsed.angle === 'rad') fresh.angle = 'rad';
    if (isValue(parsed.memory)) fresh.memory = parsed.memory;
    if (isValue(parsed.ans)) fresh.ans = parsed.ans;
    if (parsed.vars && typeof parsed.vars === 'object') {
      for (const [name, value] of Object.entries(parsed.vars).slice(0, MAX_VARIABLES)) {
        if (isValidVariableName(name) && isValue(value)) fresh.vars[name] = value;
      }
    }
  } catch { /* ignore corrupted state */ }
  return fresh;
}
function saveState() {
  try { localStorage.setItem(STATE_KEY, JSON.stringify(state)); }
  catch { setStatus('Memoria temporanea: il browser non consente il salvataggio.', 'error'); }
}
function engineEnv() {
  return { angle: state.angle, ans: state.ans ?? undefined, vars: Object.assign(Object.create(null), state.vars) };
}
const wrapValue = (value) => (value.startsWith('-') ? `(${value})` : value);
function renderState() {
  angleToggle.textContent = state.angle === 'deg' ? 'DEG' : 'RAD';
  angleToggle.setAttribute('aria-label', `Angoli in ${state.angle === 'deg' ? 'gradi' : 'radianti'}: tocca per cambiare`);
  memoryValue.textContent = state.memory === null ? '' : `M = ${state.memory}`;
  varChips.replaceChildren();
  const entries = [];
  if (state.ans !== null) entries.push(['Ans', state.ans]);
  entries.push(...Object.entries(state.vars));
  for (const [name, value] of entries) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'var-chip';
    chip.dataset.insert = name;
    chip.title = `Inserisci ${name}`;
    const label = document.createElement('strong');
    label.textContent = name;
    chip.append(label, value);
    varChips.append(chip);
  }
}

function setStatus(message, kind = '') {
  status.textContent = message;
  status.classList.toggle('error', kind === 'error');
  status.classList.toggle('ok', kind === 'ok');
}
function showResult(computation, completed = false) {
  validResult = computation;
  result.textContent = computation.value;
  result.classList.remove('is-error');
  result.classList.toggle('is-long', computation.value.length > 23);
  result.classList.toggle('is-success', completed);
  approximateMarker.hidden = !computation.approximate;
  copyButton.disabled = false;
  setStatus(completed
    ? 'Calcolo completato. Tocca COPIA per ottenere il risultato.'
    : 'Anteprima aggiornata mentre scrivi.', completed ? 'ok' : '');
}
function resetDisplay() {
  validResult = null;
  result.textContent = '0';
  result.classList.remove('is-error', 'is-success', 'is-long');
  approximateMarker.hidden = true;
  copyButton.disabled = true;
  setStatus('Pronta per il prossimo calcolo.');
}
function preview() {
  clearTimeout(timer);
  evaluated = false;
  if (!expression.value.trim()) { resetDisplay(); return; }
  try {
    showResult(calculate(expression.value, engineEnv()));
  } catch (error) {
    validResult = null;
    copyButton.disabled = true;
    approximateMarker.hidden = true;
    result.classList.remove('is-error', 'is-success', 'is-long');
    result.textContent = '…';
    // While typing, incomplete expressions are expected, not alarming errors.
    setStatus(error instanceof CalculatorError && error.name === 'CalculationLimitError'
      ? error.message : 'Completa l’espressione per vedere il risultato.');
  }
}
function schedulePreview() {
  clearTimeout(timer);
  timer = setTimeout(preview, 110);
}
function evaluate() {
  clearTimeout(timer);
  try {
    const computation = calculate(expression.value, engineEnv());
    if (computation.assigned && !(computation.assigned in state.vars)
      && Object.keys(state.vars).length >= MAX_VARIABLES) {
      throw new CalculatorError(`Hai raggiunto il limite di ${MAX_VARIABLES} variabili.`);
    }
    showResult(computation, true);
    evaluated = true;
    state.ans = computation.value;
    if (computation.assigned) state.vars[computation.assigned] = computation.value;
    saveState();
    renderState();
    history.unshift({
      expression: expression.value.trim(), value: computation.value,
      approximate: computation.approximate, time: Date.now()
    });
    history = history.slice(0, MAX_HISTORY);
    saveHistory();
    renderHistory();
  } catch (error) {
    evaluated = false;
    validResult = null;
    approximateMarker.hidden = true;
    copyButton.disabled = true;
    result.textContent = 'Errore';
    result.classList.remove('is-success', 'is-long');
    result.classList.add('is-error');
    setStatus(error instanceof CalculatorError ? error.message : 'Impossibile completare il calcolo.', 'error');
  }
}
function setExpression(value, caret = value.length) {
  if (value.length > MAX_EXPRESSION_LENGTH) {
    setStatus(`Limite di ${MAX_EXPRESSION_LENGTH} caratteri raggiunto.`, 'error');
    return;
  }
  expression.value = value;
  selection = { start: caret, end: caret };
  try { expression.setSelectionRange(caret, caret); } catch { /* selection not available */ }
  preview();
}
function insert(text) {
  if (evaluated) {
    if (/^(?:[+*/^\-!%]| mod )$/.test(text) && validResult) {
      setExpression(validResult.value);
    } else {
      setExpression('');
    }
  }
  const { start, end } = selection;
  const value = expression.value.slice(0, start) + text + expression.value.slice(end);
  setExpression(value, start + text.length);
}
function deleteCharacter() {
  if (evaluated) evaluated = false;
  const { start, end } = selection;
  const from = start === end ? Math.max(0, start - 1) : start;
  setExpression(expression.value.slice(0, from) + expression.value.slice(end), from);
}
function performAction(action) {
  switch (action) {
    case 'clear': setExpression(''); break;
    case 'delete': deleteCharacter(); break;
    case 'evaluate': evaluate(); break;
    case 'square': {
      const base = evaluated && validResult ? validResult.value : expression.value.trim();
      if (base) setExpression(`(${base})^2`);
      break;
    }
    case 'reciprocal': {
      const base = evaluated && validResult ? validResult.value : expression.value.trim();
      if (base) setExpression(`1/(${base})`);
      break;
    }
    case 'sign': {
      const base = evaluated && validResult ? validResult.value : expression.value.trim();
      setExpression(base ? `-(${base})` : '-');
      break;
    }
    case 'memory-clear':
      state.memory = null;
      saveState(); renderState();
      setStatus('Memoria azzerata.', 'ok');
      break;
    case 'memory-recall':
      if (state.memory === null) setStatus('La memoria è vuota.', 'error');
      else insert(wrapValue(state.memory));
      break;
    case 'memory-add':
    case 'memory-subtract': {
      if (!validResult) { setStatus('Calcola prima un risultato valido da salvare in memoria.', 'error'); break; }
      const sign = action === 'memory-add' ? '+' : '-';
      try {
        state.memory = calculate(`${wrapValue(state.memory ?? '0')}${sign}${wrapValue(validResult.value)}`).value;
        saveState(); renderState();
        setStatus(`Memoria aggiornata: ${state.memory}`, 'ok');
      } catch (error) {
        setStatus(error instanceof CalculatorError ? error.message : 'Impossibile aggiornare la memoria.', 'error');
      }
      break;
    }
    case 'angle-toggle':
      state.angle = state.angle === 'deg' ? 'rad' : 'deg';
      saveState(); renderState(); preview();
      break;
    default: break;
  }
}

async function copyResult() {
  if (!validResult) return;
  const value = validResult.value;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
    } else {
      // For older browsers, keep the same zero-network behavior.
      const textarea = document.createElement('textarea');
      textarea.value = value;
      textarea.style.position = 'absolute';
      textarea.style.left = '-9999px';
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand('copy');
      textarea.remove();
      if (!copied) throw new Error('clipboard unavailable');
    }
    setStatus('Risultato copiato negli appunti.', 'ok');
  } catch { setStatus('Copia non disponibile: puoi selezionare il risultato sul display.', 'error'); }
}

function renderHistory() {
  historyCount.textContent = String(history.length);
  clearHistoryButton.disabled = history.length === 0;
  historyList.replaceChildren();
  if (history.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'history-empty';
    const icon = document.createElement('div');
    icon.className = 'history-empty-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = '↶';
    const heading = document.createElement('strong');
    heading.textContent = 'Ancora nessun calcolo';
    const description = document.createElement('span');
    description.textContent = 'Le operazioni completate compariranno qui.';
    empty.append(icon, heading, description);
    historyList.append(empty);
    return;
  }
  const fragment = document.createDocumentFragment();
  const formatDate = new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  for (const item of history) {
    const button = document.createElement('button');
    button.className = 'history-item';
    button.type = 'button';
    button.title = 'Riutilizza questa espressione';
    button.setAttribute('aria-label', `Riutilizza ${item.expression}, risultato ${item.value}`);
    const expressionLine = document.createElement('span');
    expressionLine.className = 'history-expression';
    expressionLine.textContent = item.expression;
    const answerLine = document.createElement('strong');
    answerLine.className = 'history-value';
    answerLine.textContent = (item.approximate ? '≈ ' : '') + item.value;
    const meta = document.createElement('span');
    meta.className = 'history-meta';
    const date = document.createElement('span');
    date.textContent = formatDate.format(new Date(item.time));
    const reUse = document.createElement('span');
    reUse.textContent = 'TOCCA PER RIUTILIZZARE ↗';
    meta.append(date, reUse);
    button.append(expressionLine, answerLine, meta);
    button.addEventListener('click', () => {
      setExpression(item.expression);
      expression.focus();
      expression.setSelectionRange(expression.value.length, expression.value.length);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    fragment.append(button);
  }
  historyList.append(fragment);
}

$('nova-app').addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button === angleToggle) performAction('angle-toggle');
  else if (button.hasAttribute('data-insert')) insert(button.dataset.insert);
  else if (button.dataset.action) performAction(button.dataset.action);
});
expression.addEventListener('input', () => {
  syncSelection();
  evaluated = false;
  schedulePreview();
});
expression.addEventListener('click', syncSelection);
expression.addEventListener('keyup', syncSelection);
expression.addEventListener('select', syncSelection);
expression.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') { event.preventDefault(); evaluate(); }
  else if (event.key === 'Escape') { event.preventDefault(); performAction('clear'); }
  else if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'c') {
    event.preventDefault(); copyResult();
  }
});
copyButton.addEventListener('click', copyResult);
clearHistoryButton.addEventListener('click', () => {
  if (!history.length) return;
  if (!window.confirm(`Eliminare tutti i ${history.length} calcoli salvati su questo dispositivo?`)) return;
  history = [];
  saveHistory();
  renderHistory();
  setStatus('Cronologia cancellata.', 'ok');
});

// Android install prompt (the browser decides when it is offered).
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  installButton.hidden = false;
});
installButton.addEventListener('click', async () => {
  if (!deferredInstallPrompt) return;
  const prompt = deferredInstallPrompt;
  deferredInstallPrompt = null;
  installButton.hidden = true;
  try { await prompt.prompt(); await prompt.userChoice; } catch { /* user dismissed */ }
});
window.addEventListener('appinstalled', () => { installButton.hidden = true; });

if ('serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).then(() => navigator.serviceWorker.ready).then(() => {
      offlineState.textContent = 'Disponibile offline';
    }).catch(() => {
      offlineState.textContent = 'Offline non disponibile in questo browser';
    });
  });
} else {
  offlineState.textContent = 'Pubblica su HTTPS per installare e usare offline';
}

renderHistory();
renderState();
resetDisplay();
