document.addEventListener('DOMContentLoaded', () => {
  const FIREBASE_CONFIG = {
    apiKey: 'AIzaSyDmOriRwY2mHLP00Z5Pktnse_mk4RFxBrE',
    authDomain: 'finbank-7cbde.firebaseapp.com',
    projectId: 'finbank-7cbde',
    storageBucket: 'finbank-7cbde.firebasestorage.app',
    messagingSenderId: '773154340117',
    appId: '1:773154340117:web:4e76afaf84515aa0b4bd1c'
  };

  // Nome customizável do menu superior
  const MENU_DISPLAY_NAME = 'Menu';

  // Marco inicial de lançamentos: meses anteriores ficam zerados
  const LAUNCH_START_MONTH = '2026-12';

  const ACCOUNTS_REGISTRY_KEY = 'finbank_accounts_registry_v1';
  const FIRESTORE_COLLECTION = 'contas_finbank';
  const STORAGE_PREFIX = 'finbank_firebase_v1_';

  let db = null;
  let firebaseReady = false;
  let accountsList = loadCachedAccountsRegistry();
  let activeAccount = null;
  let state = getEmptyState();
  let selectedMonth = LAUNCH_START_MONTH;
  let activeInvoiceCardId = null;
  let activePurchaseCardId = null;
  let pendingDeleteAction = null;
  let isCommittedExpanded = false;
  let isIncomeSummaryExpanded = false;
  let isFixedPanelExpanded = false;
  let isIncomePanelExpanded = false;

  let accumulatedDeltaAmount = 0;
  let deltaHideTimer = null;
  let totalPulseTimer = null;

  const modalCloseTimers = new Map();

  function slugifyAccountId(name) {
    const base = String(name || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    const suffix = Date.now().toString(36).slice(-4);
    return `${base || 'conta'}_${suffix}`;
  }

  function loadCachedAccountsRegistry() {
    try {
      const raw = localStorage.getItem(ACCOUNTS_REGISTRY_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.map(acc => ({
        id: String(acc.id || '').trim(),
        name: String(acc.name || acc.id || '').trim(),
        lastModifiedAt: typeof acc.lastModifiedAt === 'string' ? acc.lastModifiedAt : ''
      })).filter(acc => acc.id && acc.name);
    } catch {
      return [];
    }
  }

  function saveAccountsRegistry(list) {
    localStorage.setItem(ACCOUNTS_REGISTRY_KEY, JSON.stringify(list));
  }

  function applyMenuLabel() {
    const triggerLabel = document.getElementById('menuTriggerLabel');
    const drawerTitle = document.getElementById('menuDrawerTitle');
    if (triggerLabel) triggerLabel.textContent = MENU_DISPLAY_NAME;
    if (drawerTitle) drawerTitle.textContent = MENU_DISPLAY_NAME;
  }

  function initFirebase() {
    try {
      if (
        typeof firebase === 'undefined' ||
        !FIREBASE_CONFIG.apiKey ||
        FIREBASE_CONFIG.apiKey.includes('SUA_API_KEY_AQUI')
      ) {
        firebaseReady = false;
        return;
      }

      if (!firebase.apps.length) {
        firebase.initializeApp(FIREBASE_CONFIG);
      }
      db = firebase.firestore();
      firebaseReady = true;
    } catch (err) {
      console.error('Erro ao inicializar Firebase:', err);
      firebaseReady = false;
    }
  }

  function getAccountStorageKey(accountId) {
    return `${STORAGE_PREFIX}${accountId}`;
  }

  function shiftMonth(monthKey, delta) {
    const [y, m] = monthKey.split('-').map(Number);
    const date = new Date(y, m - 1 + delta, 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  }

  function monthDiff(startKey, targetKey) {
    if (!startKey || !targetKey) return 0;
    const [sy, sm] = startKey.split('-').map(Number);
    const [ty, tm] = targetKey.split('-').map(Number);
    return (ty - sy) * 12 + (tm - sm);
  }

  function isBeforeLaunchFloor(monthKey) {
    return monthDiff(LAUNCH_START_MONTH, monthKey) < 0;
  }

  function clampToLaunchFloor(monthKey) {
    if (!monthKey) return LAUNCH_START_MONTH;
    return isBeforeLaunchFloor(monthKey) ? LAUNCH_START_MONTH : monthKey;
  }

  function extractRecordTimestamp(id) {
    const match = String(id || '').match(/(\d{10,})/);
    return match ? parseInt(match[1], 10) : 0;
  }

  function computeInitialMonthFromDueDates(currentState) {
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonthNum = now.getMonth() + 1;
    const todayDay = now.getDate();
    const currentMonthKey = `${currentYear}-${String(currentMonthNum).padStart(2, '0')}`;

    const cards = Array.isArray(currentState?.cards) ? currentState.cards : [];
    const dueDays = cards
      .map(c => parseInt(c.dueDay, 10))
      .filter(d => Number.isFinite(d) && d >= 1 && d <= 31);

    if (dueDays.length === 0) {
      return clampToLaunchFloor(currentMonthKey);
    }

    const firstDueDay = Math.min(...dueDays);
    const targetMonthKey = todayDay >= firstDueDay
      ? shiftMonth(currentMonthKey, 1)
      : currentMonthKey;

    return clampToLaunchFloor(targetMonthKey);
  }

  function formatMonthLabel(monthKey) {
    const [y, m] = monthKey.split('-').map(Number);
    const date = new Date(y, m - 1, 1);
    return date.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  }

  function formatDateTimePtBr(isoStr) {
    if (!isoStr) return '';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function escapeAttr(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function roundMoney(val) {
    if (typeof val === 'number') {
      return Number.isFinite(val) ? Math.round((val + Number.EPSILON) * 100) / 100 : 0;
    }

    let raw = String(val ?? '').trim();
    if (!raw) return 0;

    raw = raw.replace(/[^\d.,-]/g, '');
    if (!raw || raw === '-') return 0;

    if (raw.includes(',') && raw.includes('.')) {
      raw = raw.replace(/\./g, '').replace(',', '.');
    } else if (raw.includes(',')) {
      raw = raw.replace(',', '.');
    } else if (/^\d{1,3}(\.\d{3})+$/.test(raw)) {
      raw = raw.replace(/\./g, '');
    }

    const num = Number(raw);
    if (!Number.isFinite(num)) return 0;
    return Math.round((num + Number.EPSILON) * 100) / 100;
  }

  function formatNumberInput(val) {
    return roundMoney(val).toLocaleString('pt-BR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  }

  function formatCentsDigits(digitsOnly) {
    const clean = String(digitsOnly ?? '').replace(/\D/g, '');
    if (!clean) return '0,00';
    const centsNumber = parseInt(clean, 10) / 100;
    return centsNumber.toLocaleString('pt-BR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  }

  function bindBankCurrencyInputs() {
    document.querySelectorAll('.currency-input').forEach(input => {
      if (!input.value.trim()) {
        input.value = '0,00';
      } else {
        input.value = formatNumberInput(input.value);
      }

      input.addEventListener('input', () => {
        input.value = formatCentsDigits(input.value);
      });

      input.addEventListener('focus', () => {
        if (!input.value.trim()) {
          input.value = '0,00';
        }
        requestAnimationFrame(() => {
          const len = input.value.length;
          input.setSelectionRange(len, len);
        });
      });

      input.addEventListener('blur', () => {
        input.value = formatNumberInput(input.value);
      });
    });
  }

  function resetCurrencyInputs(form) {
    if (!form) return;
    form.querySelectorAll('.currency-input').forEach(input => {
      input.value = '0,00';
    });
  }

  function formatBRL(val) {
    return roundMoney(val).toLocaleString('pt-BR', {
      style: 'currency',
      currency: 'BRL',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  }

  function getBankThemeClass(bank) {
    const map = {
      'Nubank': 'bank-nubank',
      'Mercado Pago': 'bank-mercadopago',
      'Itaú': 'bank-itau',
      'Inter': 'bank-inter',
      'C6 Bank': 'bank-c6',
      'Bradesco': 'bank-bradesco',
      'Santander': 'bank-santander',
      'Banco do Brasil': 'bank-bb',
      'Caixa': 'bank-caixa',
      'BTG Pactual': 'bank-btg',
      'XP': 'bank-xp'
    };
    return map[bank] || '';
  }

  function getEmptyState() {
    return {
      cards: [],
      purchases: [],
      fixedBills: [],
      incomes: [],
      paidInvoices: {},
      paidBoletos: {},
      lastModifiedAt: '',
      lastModifiedBy: ''
    };
  }

  function normalizeBehavior(rawBehavior) {
    if (rawBehavior === 'VARIABLE') return 'VARIABLE';
    if (rawBehavior === 'INSTALLMENT') return 'INSTALLMENT';
    return 'FIXED';
  }

  function normalizeState(parsed) {
    const safe = parsed && typeof parsed === 'object' ? parsed : {};
    return {
      cards: Array.isArray(safe.cards) ? safe.cards.map(c => ({
        ...c,
        limit: roundMoney(c.limit),
        closeDay: parseInt(c.closeDay, 10) || 1,
        dueDay: parseInt(c.dueDay, 10) || 10
      })) : [],
      purchases: Array.isArray(safe.purchases) ? safe.purchases.map(p => ({
        ...p,
        amount: roundMoney(p.amount),
        installments: Math.max(1, parseInt(p.installments, 10) || 1),
        startMonth: clampToLaunchFloor(p.startMonth || LAUNCH_START_MONTH),
        endMonth: typeof p.endMonth === 'string' && p.endMonth ? clampToLaunchFloor(p.endMonth) : '',
        anticipatedByMonth: p.anticipatedByMonth && typeof p.anticipatedByMonth === 'object'
          ? Object.fromEntries(
            Object.entries(p.anticipatedByMonth)
              .filter(([k]) => !isBeforeLaunchFloor(k))
              .map(([k, v]) => [k, roundMoney(v)])
          )
          : {}
      })) : [],
      fixedBills: Array.isArray(safe.fixedBills) ? safe.fixedBills.map(f => {
        const behavior = normalizeBehavior(f.behavior);
        const monthlyAmounts = f.monthlyAmounts && typeof f.monthlyAmounts === 'object'
          ? Object.fromEntries(
            Object.entries(f.monthlyAmounts)
              .filter(([k]) => !isBeforeLaunchFloor(k))
              .map(([k, v]) => [k, roundMoney(v)])
          )
          : {};
        const installments = behavior === 'INSTALLMENT'
          ? Math.max(2, parseInt(f.installments, 10) || 2)
          : 1;
        return {
          ...f,
          amount: roundMoney(f.amount),
          behavior,
          channel: f.channel || (f.method === 'CARD' ? 'Cartão de Crédito' : 'Boleto'),
          installments,
          monthlyAmounts,
          day: parseInt(f.day, 10) || 1,
          method: f.method === 'CARD' ? 'CARD' : 'BOLETO',
          cardId: f.method === 'CARD' ? (f.cardId || '') : '',
          startMonth: clampToLaunchFloor(f.startMonth || LAUNCH_START_MONTH),
          endMonth: typeof f.endMonth === 'string' && f.endMonth ? clampToLaunchFloor(f.endMonth) : ''
        };
      }) : [],
      incomes: Array.isArray(safe.incomes) ? safe.incomes.map(i => ({
        ...i,
        amount: roundMoney(i.amount),
        recurring: Boolean(i.recurring),
        month: clampToLaunchFloor(i.month || LAUNCH_START_MONTH),
        endMonth: typeof i.endMonth === 'string' && i.endMonth ? clampToLaunchFloor(i.endMonth) : ''
      })) : [],
      paidInvoices: safe.paidInvoices && typeof safe.paidInvoices === 'object' ? safe.paidInvoices : {},
      paidBoletos: safe.paidBoletos && typeof safe.paidBoletos === 'object' ? safe.paidBoletos : {},
      lastModifiedAt: typeof safe.lastModifiedAt === 'string' ? safe.lastModifiedAt : '',
      lastModifiedBy: typeof safe.lastModifiedBy === 'string' ? safe.lastModifiedBy : ''
    };
  }

  function loadLocalAccountState(accountId) {
    try {
      const raw = localStorage.getItem(getAccountStorageKey(accountId));
      if (!raw) return getEmptyState();
      return normalizeState(JSON.parse(raw));
    } catch {
      return getEmptyState();
    }
  }

  function saveLocalAccountState(accountId, dataObj) {
    localStorage.setItem(getAccountStorageKey(accountId), JSON.stringify(dataObj));
  }

  function setSyncStatus(text, isError = false) {
    let badge = document.getElementById('cloudSyncStatus');
    const brandContainer = document.querySelector('.brand-text');

    if (!badge && brandContainer) {
      badge = document.createElement('div');
      badge.id = 'cloudSyncStatus';
      badge.className = 'sync-badge';
      brandContainer.appendChild(badge);
    }

    if (badge) {
      badge.textContent = `● ${text}`;
      badge.style.color = isError ? '#f87171' : '#34d399';
      badge.style.borderColor = isError
        ? 'rgba(248, 113, 113, 0.35)'
        : 'rgba(52, 211, 153, 0.35)';
    }
  }

  function updateActiveAccountHeader() {
    const metaEl = document.getElementById('activeAccountMeta');
    const drawerNameEl = document.getElementById('drawerAccountName');
    const drawerMetaEl = document.getElementById('drawerAccountMeta');

    if (metaEl) {
      metaEl.classList.add('hidden');
    }

    if (!activeAccount) {
      if (drawerNameEl) drawerNameEl.textContent = 'Nenhuma conta conectada';
      if (drawerMetaEl) drawerMetaEl.textContent = 'Escolha uma conta no modal para iniciar';
      return;
    }

    const modInfo = state.lastModifiedAt
      ? `Última alteração: ${formatDateTimePtBr(state.lastModifiedAt)}`
      : 'Sem alterações registradas ainda';

    if (drawerNameEl) drawerNameEl.textContent = activeAccount.name;
    if (drawerMetaEl) drawerMetaEl.textContent = modInfo;
  }

  async function fetchAccountsFromFirestore() {
    if (!firebaseReady || !db) {
      setSyncStatus('Configure o firebaseConfig no script.js', true);
      return accountsList;
    }

    try {
      const snapshot = await db.collection(FIRESTORE_COLLECTION).get();
      const remoteAccounts = [];

      snapshot.forEach(doc => {
        const data = doc.data() || {};
        const name = String(data.accountName || data.name || doc.id).trim();
        const lastModifiedAt = typeof data.lastModifiedAt === 'string' ? data.lastModifiedAt : '';
        remoteAccounts.push({
          id: doc.id,
          name,
          lastModifiedAt
        });
        saveLocalAccountState(doc.id, normalizeState(data));
      });

      accountsList = remoteAccounts;
      saveAccountsRegistry(accountsList);
      setSyncStatus('Firebase sincronizado');
      return accountsList;
    } catch (err) {
      console.error('Erro ao buscar contas no Firestore:', err);
      setSyncStatus('Erro ao ler contas no Firebase', true);
      return accountsList;
    }
  }

  async function loadAccountFromFirestore(accountId) {
    if (!firebaseReady || !db) {
      setSyncStatus('Configure o firebaseConfig no script.js', true);
      return;
    }

    setSyncStatus(`Carregando ${activeAccount?.name || accountId}...`);
    try {
      const doc = await db.collection(FIRESTORE_COLLECTION).doc(accountId).get();
      if (doc.exists) {
        const data = doc.data() || {};
        const resolvedName = String(data.accountName || data.name || activeAccount?.name || accountId).trim();
        if (activeAccount && activeAccount.id === accountId) {
          activeAccount = { ...activeAccount, name: resolvedName };
        }
        state = normalizeState(data);
        selectedMonth = computeInitialMonthFromDueDates(state);
        saveLocalAccountState(accountId, state);
        renderAll();
        setSyncStatus('Firebase sincronizado');
      } else {
        const initialPayload = {
          ...getEmptyState(),
          accountId,
          accountName: activeAccount?.name || accountId,
          lastModifiedAt: new Date().toISOString(),
          lastModifiedBy: activeAccount?.name || accountId
        };
        await db.collection(FIRESTORE_COLLECTION).doc(accountId).set(initialPayload);
        state = normalizeState(initialPayload);
        selectedMonth = computeInitialMonthFromDueDates(state);
        saveLocalAccountState(accountId, state);
        renderAll();
        setSyncStatus('Conta salva no Firebase');
      }
    } catch (err) {
      console.error('Erro ao ler conta no Firestore:', err);
      setSyncStatus('Erro ao ler Firebase (usando cache local)', true);
    }
  }

  function persistState({ markModification = false } = {}) {
    if (!activeAccount) return;

    if (markModification) {
      state.lastModifiedAt = new Date().toISOString();
      state.lastModifiedBy = activeAccount.name;
    }

    saveLocalAccountState(activeAccount.id, state);
    updateActiveAccountHeader();

    if (!firebaseReady || !db) {
      setSyncStatus('Salvo localmente (Firebase não configurado)', true);
      return;
    }

    setSyncStatus('Salvando no Firebase...');
    db.collection(FIRESTORE_COLLECTION)
      .doc(activeAccount.id)
      .set({
        ...state,
        accountId: activeAccount.id,
        accountName: activeAccount.name
      })
      .then(() => {
        setSyncStatus(`Salvo em ${activeAccount.name}`);
      })
      .catch(err => {
        console.error('Erro ao salvar no Firestore:', err);
        setSyncStatus('Erro ao salvar no Firebase', true);
      });
  }

  function resetCreateAccountForm() {
    const showBtn = document.getElementById('btnShowCreateAccount');
    const form = document.getElementById('formNewAccount');
    const input = document.getElementById('newAccountName');
    if (form) form.classList.add('hidden');
    if (showBtn) showBtn.classList.remove('hidden');
    if (input) input.value = '';
  }

  function openCreateAccountForm() {
    const showBtn = document.getElementById('btnShowCreateAccount');
    const form = document.getElementById('formNewAccount');
    const input = document.getElementById('newAccountName');
    if (showBtn) showBtn.classList.add('hidden');
    if (form) form.classList.remove('hidden');
    if (input) {
      input.value = '';
      requestAnimationFrame(() => input.focus());
    }
  }

  function renderAccountChoices() {
    const list = document.getElementById('accountChoicesList');
    if (!list) return;

    if (!accountsList || accountsList.length === 0) {
      list.innerHTML = `<div class="empty-state">Nenhuma conta encontrada no banco. Clique em <strong>+ Criar Conta</strong> para cadastrar.</div>`;
      return;
    }

    list.innerHTML = accountsList.map(acc => {
      const localCached = loadLocalAccountState(acc.id);
      const lastModIso = acc.lastModifiedAt || localCached.lastModifiedAt;
      const lastModText = lastModIso
        ? `Última edição: ${formatDateTimePtBr(lastModIso)}`
        : 'Conta cadastrada';
      return `
        <button type="button" class="account-choice-btn" data-select-account="${escapeAttr(acc.id)}">
          <div>
            <strong>${escapeAttr(acc.name)}</strong>
            <small>${lastModText}</small>
          </div>
          <span class="badge">Entrar</span>
        </button>
      `;
    }).join('');

    list.querySelectorAll('[data-select-account]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const chosenId = btn.getAttribute('data-select-account');
        const found = accountsList.find(a => a.id === chosenId);
        if (!found) return;
        await selectAccount(found);
      });
    });
  }

  async function openAccountGateModal() {
    resetCreateAccountForm();
    renderAccountChoices();
    openModal('modalAccountSelect');
    await fetchAccountsFromFirestore();
    renderAccountChoices();
  }

  function closeAccountGateModal() {
    resetCreateAccountForm();
    closeModal('modalAccountSelect');
  }

  async function selectAccount(account) {
    activeAccount = account;
    state = loadLocalAccountState(account.id);
    selectedMonth = computeInitialMonthFromDueDates(state);
    closeAccountGateModal();
    renderAll();
    await loadAccountFromFirestore(account.id);
  }

  const btnShowCreateAccount = document.getElementById('btnShowCreateAccount');
  if (btnShowCreateAccount) {
    btnShowCreateAccount.addEventListener('click', openCreateAccountForm);
  }

  const btnCancelCreateAccount = document.getElementById('btnCancelCreateAccount');
  if (btnCancelCreateAccount) {
    btnCancelCreateAccount.addEventListener('click', resetCreateAccountForm);
  }

  const formNewAccount = document.getElementById('formNewAccount');
  if (formNewAccount) {
    formNewAccount.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nameInput = document.getElementById('newAccountName');
      const cleanName = nameInput ? nameInput.value.trim() : '';
      if (!cleanName) return;

      const newId = slugifyAccountId(cleanName);
      const nowIso = new Date().toISOString();
      const emptyAccountState = getEmptyState();
      emptyAccountState.lastModifiedAt = nowIso;
      emptyAccountState.lastModifiedBy = cleanName;

      const newAcc = {
        id: newId,
        name: cleanName,
        lastModifiedAt: nowIso
      };

      accountsList.push(newAcc);
      saveAccountsRegistry(accountsList);
      saveLocalAccountState(newId, emptyAccountState);

      if (firebaseReady && db) {
        try {
          await db.collection(FIRESTORE_COLLECTION).doc(newId).set({
            ...emptyAccountState,
            accountId: newId,
            accountName: cleanName
          });
        } catch (err) {
          console.error('Erro ao criar conta no Firestore:', err);
        }
      }

      await selectAccount(newAcc);
    });
  }

  function clearPurchaseAddedFeedback() {
    accumulatedDeltaAmount = 0;
    if (deltaHideTimer) {
      clearTimeout(deltaHideTimer);
      deltaHideTimer = null;
    }
    if (totalPulseTimer) {
      clearTimeout(totalPulseTimer);
      totalPulseTimer = null;
    }
    const pill = document.getElementById('purchaseDeltaBadge');
    if (pill) pill.remove();

    const modalTotalEl = document.getElementById('modalInvoicesTotalValue');
    if (modalTotalEl) modalTotalEl.classList.remove('is-invoice-updated');
  }

  function triggerPurchaseAddedAnimation(addedMonthAmount) {
    const cleanAdded = roundMoney(addedMonthAmount);
    if (cleanAdded <= 0) return;

    const modalTotalEl = document.getElementById('modalInvoicesTotalValue');
    if (!modalTotalEl || !modalTotalEl.parentNode) return;

    accumulatedDeltaAmount = roundMoney(accumulatedDeltaAmount + cleanAdded);

    let wrapper = modalTotalEl.parentElement;
    if (!wrapper.classList.contains('modal-invoice-total-group')) {
      const group = document.createElement('span');
      group.className = 'modal-invoice-total-group';
      modalTotalEl.parentNode.insertBefore(group, modalTotalEl);
      group.appendChild(modalTotalEl);
      wrapper = group;
    }

    let pill = document.getElementById('purchaseDeltaBadge');
    if (!pill && wrapper) {
      pill = document.createElement('span');
      pill.id = 'purchaseDeltaBadge';
      pill.className = 'invoice-delta-pill';
      pill.setAttribute('aria-live', 'polite');
      wrapper.insertBefore(pill, modalTotalEl);
    }

    if (pill) {
      pill.textContent = `+ ${formatBRL(accumulatedDeltaAmount)}`;
      pill.style.animation = 'none';
      void pill.offsetWidth;
      pill.style.animation = '';
    }

    modalTotalEl.classList.remove('is-invoice-updated');
    void modalTotalEl.offsetWidth;
    modalTotalEl.classList.add('is-invoice-updated');

    if (totalPulseTimer) {
      clearTimeout(totalPulseTimer);
    }
    totalPulseTimer = setTimeout(() => {
      modalTotalEl.classList.remove('is-invoice-updated');
      totalPulseTimer = null;
    }, 700);

    if (deltaHideTimer) {
      clearTimeout(deltaHideTimer);
    }
    deltaHideTimer = setTimeout(() => {
      accumulatedDeltaAmount = 0;
      const currentPill = document.getElementById('purchaseDeltaBadge');
      if (currentPill) currentPill.remove();
      deltaHideTimer = null;
    }, 2250);
  }

  function updateModalInvoicesTotal() {
    const modalTotalEl = document.getElementById('modalInvoicesTotalValue');
    if (!modalTotalEl) return;
    const data = getMonthData(selectedMonth);
    modalTotalEl.textContent = formatBRL(data.totalInvoices);
  }

  function ensureAccountSelected() {
    if (!activeAccount) {
      openAccountGateModal();
      return false;
    }
    return true;
  }

  function closeOtherModals(exceptId) {
    document.querySelectorAll('.modal-backdrop').forEach(backdrop => {
      const otherId = backdrop.id;
      if (!otherId || otherId === exceptId) return;

      if (!backdrop.classList.contains('hidden')) {
        if (modalCloseTimers.has(otherId)) {
          clearTimeout(modalCloseTimers.get(otherId));
          modalCloseTimers.delete(otherId);
        }
        backdrop.classList.add('hidden');
        backdrop.classList.remove('is-closing');
      }
    });
  }

  function openModal(id) {
    if (id !== 'modalAccountSelect' && !ensureAccountSelected()) return;
    const el = document.getElementById(id);
    if (!el) return;

    closeOtherModals(id);

    if (modalCloseTimers.has(id)) {
      clearTimeout(modalCloseTimers.get(id));
      modalCloseTimers.delete(id);
    }

    el.classList.remove('is-closing');
    el.classList.remove('hidden');

    const card = el.querySelector('.modal-card');
    if (card) {
      card.style.animation = 'none';
      void card.offsetWidth;
      card.style.animation = '';
    }

    el.querySelectorAll('.currency-input').forEach(input => {
      if (!input.value.trim()) input.value = '0,00';
    });
    if (id === 'modalPurchase') {
      clearPurchaseAddedFeedback();
      updateModalInvoicesTotal();
    }
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (!el || el.classList.contains('hidden')) return;

    if (modalCloseTimers.has(id)) {
      clearTimeout(modalCloseTimers.get(id));
    }

    el.classList.add('is-closing');
    const timer = setTimeout(() => {
      el.classList.add('hidden');
      el.classList.remove('is-closing');
      modalCloseTimers.delete(id);
    }, 190);

    modalCloseTimers.set(id, timer);

    if (id === 'modalCardInvoice') {
      activeInvoiceCardId = null;
    }
    if (id === 'modalPurchase') {
      activePurchaseCardId = null;
      clearPurchaseAddedFeedback();
    }
    if (id === 'modalDeleteConfirm') {
      pendingDeleteAction = null;
    }
  }

  function openDeleteConfirmModal({ title, message, onConfirm }) {
    if (!ensureAccountSelected()) return;
    pendingDeleteAction = typeof onConfirm === 'function' ? onConfirm : null;

    const titleEl = document.getElementById('deleteConfirmTitle');
    const msgEl = document.getElementById('deleteConfirmMessage');

    if (titleEl) titleEl.textContent = title || 'Confirmar Exclusão';
    if (msgEl) msgEl.textContent = message || 'Tem certeza de que deseja excluir este item?';

    openModal('modalDeleteConfirm');
  }

  const btnCancelDelete = document.getElementById('btnCancelDelete');
  if (btnCancelDelete) {
    btnCancelDelete.addEventListener('click', () => {
      closeModal('modalDeleteConfirm');
    });
  }

  const btnConfirmDelete = document.getElementById('btnConfirmDelete');
  if (btnConfirmDelete) {
    btnConfirmDelete.addEventListener('click', () => {
      const actionToRun = pendingDeleteAction;
      closeModal('modalDeleteConfirm');
      if (actionToRun) {
        actionToRun();
      }
    });
  }

  function startInlineRename({ titleEl, currentValue, onCommit }) {
    if (!titleEl || titleEl.dataset.renaming === 'true') return;
    titleEl.dataset.renaming = 'true';

    const input = document.createElement('input');
    input.type = 'text';
    input.value = currentValue;
    input.className = 'inline-rename-input';
    input.setAttribute('aria-label', 'Renomear item');
    input.style.cssText = [
      'width: 100%',
      'max-width: 320px',
      'padding: 3px 8px',
      'font: inherit',
      'font-weight: 600',
      'color: inherit',
      'background: rgba(15, 23, 42, 0.92)',
      'border: 1px solid #38bdf8',
      'border-radius: 6px',
      'outline: none'
    ].join(';');

    titleEl.innerHTML = '';
    titleEl.appendChild(input);

    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });

    let finished = false;

    const finish = (shouldSave) => {
      if (finished) return;
      finished = true;
      delete titleEl.dataset.renaming;

      const typed = input.value.trim();
      if (shouldSave && typed && typed !== currentValue) {
        onCommit(typed);
      } else {
        renderAll();
      }
    };

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        finish(false);
      }
    });

    input.addEventListener('blur', () => {
      finish(true);
    });
  }

  function applyPurchaseEditFromMonth(purchase, monthKey, newDesc, newTotalAmount, newInstallments) {
    const cleanDesc = newDesc.trim();
    const cleanTotal = roundMoney(newTotalAmount);
    const cleanInstallments = Math.max(1, parseInt(newInstallments, 10) || 1);
    const effectiveStart = clampToLaunchFloor(monthKey);
    const originMonth = clampToLaunchFloor(purchase.startMonth || effectiveStart);

    if (monthDiff(originMonth, effectiveStart) <= 0) {
      purchase.desc = cleanDesc;
      purchase.amount = cleanTotal;
      purchase.installments = cleanInstallments;
      purchase.startMonth = effectiveStart;
      purchase.endMonth = '';
      return;
    }

    const prevMonth = shiftMonth(effectiveStart, -1);
    const existingEnd = purchase.endMonth || '';
    purchase.endMonth = existingEnd && monthDiff(existingEnd, prevMonth) > 0 ? existingEnd : prevMonth;

    const continuationPurchase = {
      id: `p_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      cardId: purchase.cardId,
      desc: cleanDesc,
      amount: cleanTotal,
      installments: cleanInstallments,
      startMonth: effectiveStart,
      endMonth: existingEnd,
      anticipatedByMonth: {}
    };
    state.purchases.push(continuationPurchase);
  }

  function editPurchaseInline(rowEl, id) {
    if (!ensureAccountSelected()) return;
    const purchase = state.purchases.find(p => p.id === id);
    if (!purchase) return;
    const titleEl = rowEl ? rowEl.querySelector('.item-title-text') : null;

    startInlineRename({
      titleEl,
      currentValue: purchase.desc,
      onCommit: (nextDesc) => {
        applyPurchaseEditFromMonth(
          purchase,
          selectedMonth,
          nextDesc,
          purchase.amount,
          purchase.installments
        );
        persistState({ markModification: true });
        renderAll();
      }
    });
  }

  function getPurchaseProgressInMonth(purchase, monthKey) {
    const safeStart = clampToLaunchFloor(purchase.startMonth);
    const totalInstallments = Math.max(1, parseInt(purchase.installments, 10) || 1);
    const diff = monthDiff(safeStart, monthKey);
    const currentIndex = diff + 1;
    const remainingFromCurrent = Math.max(0, totalInstallments - diff);

    return {
      totalInstallments,
      currentIndex,
      remainingFromCurrent
    };
  }

  function anticipatePurchaseInstallments(purchaseId, monthKey, countToAnticipate) {
    const idx = state.purchases.findIndex(p => p.id === purchaseId);
    if (idx === -1) return;

    const purchase = state.purchases[idx];
    const progress = getPurchaseProgressInMonth(purchase, monthKey);
    const maxAnticipable = progress.remainingFromCurrent;
    const qty = Math.min(Math.max(1, parseInt(countToAnticipate, 10) || 1), maxAnticipable);

    if (qty <= 0) return;

    const parcelaVal = roundMoney(roundMoney(purchase.amount) / progress.totalInstallments);
    const anticipatedAmount = roundMoney(parcelaVal * qty);
    const remainingAfter = progress.totalInstallments - qty;

    if (!purchase.anticipatedByMonth || typeof purchase.anticipatedByMonth !== 'object') {
      purchase.anticipatedByMonth = {};
    }
    const existingAnt = roundMoney(purchase.anticipatedByMonth[monthKey] || 0);
    purchase.anticipatedByMonth[monthKey] = roundMoney(existingAnt + anticipatedAmount);

    if (remainingAfter <= 0) {
      state.purchases.splice(idx, 1);
      return;
    }

    purchase.installments = remainingAfter;
    purchase.amount = roundMoney(parcelaVal * remainingAfter);
  }

  function openCardInvoiceModal(cardId) {
    if (!ensureAccountSelected()) return;
    activeInvoiceCardId = cardId;
    renderCardInvoiceModal(true);
    openModal('modalCardInvoice');
  }

  function renderInvoiceItemRowHtml(item) {
    const canAnticipate =
      item.sourceType === 'PURCHASE' &&
      Number.isFinite(item.remainingFromCurrent) &&
      item.remainingFromCurrent > 1;

    let optionsHtml = '';
    if (canAnticipate) {
      for (let k = 1; k <= item.remainingFromCurrent; k++) {
        const totalAnt = roundMoney(item.unitInstallmentAmount * k);
        const labelText = k === item.remainingFromCurrent
          ? `${k}x (Todas restantes) — ${formatBRL(totalAnt)}`
          : `${k}x parcela(s) — ${formatBRL(totalAnt)}`;
        optionsHtml += `<option value="${k}">${escapeAttr(labelText)}</option>`;
      }
    }

    const editBtnHtml = item.sourceType === 'PURCHASE'
      ? `<button type="button" class="btn-icon item-pin-right" data-modal-edit-purchase="${escapeAttr(item.id)}" title="Renomear a partir deste mês">&#9998;</button>`
      : `<button type="button" class="btn-icon item-pin-right" data-modal-edit-fixed="${escapeAttr(item.id)}" title="Renomear a partir deste mês">&#9998;</button>`;

    const bottomRightActionsHtml = item.sourceType === 'PURCHASE'
      ? `
        ${canAnticipate
          ? `<button type="button" class="btn btn-primary btn-sm" data-toggle-prepay="${escapeAttr(item.id)}">Antecipar</button>`
          : ''
        }
        <button type="button" class="btn btn-ghost btn-sm" data-modal-delete-purchase="${escapeAttr(item.id)}">Excluir</button>
      `
      : `<span class="badge">Recorrente</span>`;

    return `
      <div class="item-row">
        <div class="item-header-line">
          <div class="item-info">
            <strong class="item-title-text">${escapeAttr(item.desc)}</strong>
            <small>${escapeAttr(item.installmentLabel)}</small>
          </div>
          ${editBtnHtml}
        </div>

        <div class="item-actions-bar">
          <strong>${formatBRL(item.amount)}</strong>
          <div class="item-right">
            ${bottomRightActionsHtml}
          </div>
        </div>

        ${canAnticipate ? `
          <div class="prepay-panel hidden" data-prepay-box="${escapeAttr(item.id)}">
            <div class="prepay-controls">
              <label for="prepaySelect_${escapeAttr(item.id)}">Antecipar:</label>
              <select id="prepaySelect_${escapeAttr(item.id)}" class="prepay-select" data-prepay-select="${escapeAttr(item.id)}">
                ${optionsHtml}
              </select>
            </div>
            <div class="prepay-summary" id="prepaySummary_${escapeAttr(item.id)}">
              Soma ${formatBRL(item.unitInstallmentAmount)} na fatura de ${formatMonthLabel(selectedMonth)}.
            </div>
            <div class="prepay-actions">
              <button type="button" class="btn btn-ghost btn-sm" data-cancel-prepay="${escapeAttr(item.id)}">Cancelar</button>
              <button type="button" class="btn btn-primary btn-sm" data-confirm-prepay="${escapeAttr(item.id)}">Confirmar Antecipação</button>
            </div>
          </div>
        ` : ''}
      </div>
    `;
  }

  function renderCardInvoiceModal(forceRender = false) {
    const modalEl = document.getElementById('modalCardInvoice');
    if (!modalEl) return;
    if (!forceRender && modalEl.classList.contains('hidden')) return;
    if (!activeInvoiceCardId) return;

    const card = state.cards.find(c => c.id === activeInvoiceCardId);
    if (!card) {
      closeModal('modalCardInvoice');
      return;
    }

    const data = getMonthData(selectedMonth);
    const cardItems = data.monthCardItems.filter(item => item.cardId === card.id);
    const recurringItems = cardItems.filter(item => item.sourceType === 'FIXED_CARD');
    const installmentItems = cardItems
      .filter(item => item.sourceType !== 'FIXED_CARD')
      .sort((a, b) => {
        const monthCmp = String(b.startMonth || '').localeCompare(String(a.startMonth || ''));
        if (monthCmp !== 0) return monthCmp;
        return (b.createdAt || 0) - (a.createdAt || 0);
      });

    const recurringTotal = roundMoney(
      recurringItems.reduce((sum, item) => sum + roundMoney(item.amount), 0)
    );
    const installmentTotal = roundMoney(
      installmentItems.reduce((sum, item) => sum + roundMoney(item.amount), 0)
    );
    const invoiceTotal = roundMoney(
      cardItems.reduce((sum, item) => sum + roundMoney(item.amount), 0)
    );
    const availableLimit = roundMoney(Math.max(0, roundMoney(card.limit) - invoiceTotal));
    const paidKey = `${selectedMonth}_${card.id}`;
    const isPaid = Boolean(state.paidInvoices[paidKey]);

    const titleEl = document.getElementById('invoiceModalTitle');
    const subtitleEl = document.getElementById('invoiceModalSubtitle');
    const summaryEl = document.getElementById('invoiceModalSummary');
    const itemsEl = document.getElementById('invoiceModalItems');

    if (titleEl) titleEl.textContent = `${card.bank} • ${card.alias}`;
    if (subtitleEl) {
      subtitleEl.textContent = `Fatura de ${formatMonthLabel(selectedMonth)} • Fecha dia ${card.closeDay} • Vence dia ${card.dueDay}`;
    }

    if (summaryEl) {
      summaryEl.innerHTML = `
        <div class="invoice-modal-summary-top">
          <span>Valor total da fatura:</span>
          <strong>${formatBRL(invoiceTotal)}</strong>
        </div>
        <div class="invoice-modal-summary-meta">
          <span>Limite disponível: ${formatBRL(availableLimit)} de ${formatBRL(card.limit)}</span>
          <button type="button" class="status-pill ${isPaid ? 'status-paid' : 'status-open'}" data-modal-toggle-invoice="${escapeAttr(paidKey)}">
            ${isPaid ? 'Fatura Paga' : 'Fatura Aberta'}
          </button>
        </div>
      `;

      summaryEl.querySelectorAll('[data-modal-toggle-invoice]').forEach(btn => {
        btn.addEventListener('click', () => {
          const key = btn.getAttribute('data-modal-toggle-invoice');
          state.paidInvoices[key] = !state.paidInvoices[key];
          persistState({ markModification: true });
          renderAll();
        });
      });
    }

    if (itemsEl) {
      if (cardItems.length === 0) {
        itemsEl.innerHTML = `<div class="empty-state">Nenhum lançamento nesta fatura para ${formatMonthLabel(selectedMonth)}.</div>`;
      } else {
        const installmentHtml = installmentItems.length === 0
          ? `<div class="empty-state">Nenhuma compra parcelada ou à vista nesta fatura.</div>`
          : installmentItems.map(renderInvoiceItemRowHtml).join('');

        const recurringSectionHtml = recurringItems.length > 0
          ? `
            <div class="expanded-group-box">
              <div class="expanded-group-header">
                <span>Cobranças Recorrentes (${recurringItems.length})</span>
                <strong>${formatBRL(recurringTotal)}</strong>
              </div>
              <div class="item-list">
                ${recurringItems.map(renderInvoiceItemRowHtml).join('')}
              </div>
            </div>
          `
          : '';

        itemsEl.innerHTML = `
          <div class="expanded-group-box">
            <div class="expanded-group-header">
              <span>Compras Parceladas / À Vista (${installmentItems.length})</span>
              <strong>${formatBRL(installmentTotal)}</strong>
            </div>
            <div class="item-list">
              ${installmentHtml}
            </div>
          </div>

          ${recurringSectionHtml}
        `;
      }

      itemsEl.querySelectorAll('[data-toggle-prepay]').forEach(btn => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-toggle-prepay');
          const box = itemsEl.querySelector(`[data-prepay-box="${id}"]`);
          if (box) box.classList.toggle('hidden');
        });
      });

      itemsEl.querySelectorAll('[data-cancel-prepay]').forEach(btn => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-cancel-prepay');
          const box = itemsEl.querySelector(`[data-prepay-box="${id}"]`);
          if (box) box.classList.add('hidden');
        });
      });

      itemsEl.querySelectorAll('[data-prepay-select]').forEach(sel => {
        sel.addEventListener('change', () => {
          const id = sel.getAttribute('data-prepay-select');
          const qty = parseInt(sel.value, 10) || 1;
          const targetItem = cardItems.find(it => it.id === id);
          const summaryBox = itemsEl.querySelector(`#prepaySummary_${id}`);
          if (targetItem && summaryBox) {
            const totalAnt = roundMoney(targetItem.unitInstallmentAmount * qty);
            summaryBox.textContent = `Soma ${formatBRL(totalAnt)} na fatura de ${formatMonthLabel(selectedMonth)}.`;
          }
        });
      });

      itemsEl.querySelectorAll('[data-confirm-prepay]').forEach(btn => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-confirm-prepay');
          const sel = itemsEl.querySelector(`[data-prepay-select="${id}"]`);
          const qty = sel ? (parseInt(sel.value, 10) || 1) : 1;
          anticipatePurchaseInstallments(id, selectedMonth, qty);
          persistState({ markModification: true });
          renderAll();
        });
      });

      itemsEl.querySelectorAll('[data-modal-edit-purchase]').forEach(btn => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-modal-edit-purchase');
          const rowEl = btn.closest('.item-row');
          editPurchaseInline(rowEl, id);
        });
      });

      itemsEl.querySelectorAll('[data-modal-edit-fixed]').forEach(btn => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-modal-edit-fixed');
          const rowEl = btn.closest('.item-row');
          editFixedBillInline(rowEl, id);
        });
      });

      itemsEl.querySelectorAll('[data-modal-delete-purchase]').forEach(btn => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-modal-delete-purchase');
          const targetPurchase = state.purchases.find(p => p.id === id);
          openDeleteConfirmModal({
            title: 'Excluir Lançamento',
            message: `Tem certeza de que deseja excluir "${targetPurchase?.desc || 'este lançamento'}" da fatura?`,
            onConfirm: () => {
              state.purchases = state.purchases.filter(p => p.id !== id);
              persistState({ markModification: true });
              renderAll();
            }
          });
        });
      });
    }
  }

  function applyFixedBillEditFromMonth(bill, monthKey, newDesc, newAmount) {
    const cleanDesc = newDesc.trim();
    const cleanAmount = roundMoney(newAmount);
    const effectiveStart = clampToLaunchFloor(monthKey);

    if (bill.behavior === 'VARIABLE' || bill.behavior === 'INSTALLMENT') {
      bill.desc = cleanDesc;
      setFixedBillAmountForMonth(bill, effectiveStart, cleanAmount);
      return;
    }

    const originMonth = clampToLaunchFloor(bill.startMonth || effectiveStart);
    if (monthDiff(originMonth, effectiveStart) <= 0) {
      bill.desc = cleanDesc;
      bill.amount = cleanAmount;
      bill.startMonth = effectiveStart;
      bill.endMonth = '';
      return;
    }

    const prevMonth = shiftMonth(effectiveStart, -1);
    const existingEnd = bill.endMonth || '';
    bill.endMonth = existingEnd && monthDiff(existingEnd, prevMonth) > 0 ? existingEnd : prevMonth;

    const continuationBill = {
      ...bill,
      id: `f_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      desc: cleanDesc,
      amount: cleanAmount,
      startMonth: effectiveStart,
      endMonth: existingEnd,
      monthlyAmounts: {}
    };
    state.fixedBills.push(continuationBill);
  }

  function editFixedBillInline(rowEl, id) {
    if (!ensureAccountSelected()) return;
    const bill = state.fixedBills.find(f => f.id === id);
    if (!bill) return;
    const titleEl = rowEl ? rowEl.querySelector('.item-title-text') : null;
    const currentMonthVal = getFixedBillAmountForMonth(bill, selectedMonth);

    startInlineRename({
      titleEl,
      currentValue: bill.desc,
      onCommit: (nextDesc) => {
        applyFixedBillEditFromMonth(bill, selectedMonth, nextDesc, currentMonthVal);
        persistState({ markModification: true });
        renderAll();
      }
    });
  }

  function applyIncomeEditFromMonth(inc, monthKey, newDesc, newAmount) {
    const cleanDesc = newDesc.trim();
    const cleanAmount = roundMoney(newAmount);
    const effectiveStart = clampToLaunchFloor(monthKey);

    if (!inc.recurring) {
      inc.desc = cleanDesc;
      inc.amount = cleanAmount;
      return;
    }

    const originMonth = clampToLaunchFloor(inc.month || effectiveStart);
    if (monthDiff(originMonth, effectiveStart) <= 0) {
      inc.desc = cleanDesc;
      inc.amount = cleanAmount;
      inc.month = effectiveStart;
      inc.endMonth = '';
      return;
    }

    const prevMonth = shiftMonth(effectiveStart, -1);
    const existingEnd = inc.endMonth || '';
    inc.endMonth = existingEnd && monthDiff(existingEnd, prevMonth) > 0 ? existingEnd : prevMonth;

    const continuationIncome = {
      ...inc,
      id: `i_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      desc: cleanDesc,
      amount: cleanAmount,
      month: effectiveStart,
      endMonth: existingEnd
    };
    state.incomes.push(continuationIncome);
  }

  function editIncomeInline(rowEl, id) {
    if (!ensureAccountSelected()) return;
    const inc = state.incomes.find(i => i.id === id);
    if (!inc) return;
    const titleEl = rowEl ? rowEl.querySelector('.item-title-text') : null;

    startInlineRename({
      titleEl,
      currentValue: inc.desc,
      onCommit: (nextDesc) => {
        applyIncomeEditFromMonth(inc, selectedMonth, nextDesc, inc.amount);
        persistState({ markModification: true });
        renderAll();
      }
    });
  }

  function renderFixedItemRowHtml(f) {
    const card = state.cards.find(c => c.id === f.cardId);
    const isVariable = f.behavior === 'VARIABLE';
    const isInstallment = f.behavior === 'INSTALLMENT';
    const displayAmount = getFixedBillAmountForMonth(f, selectedMonth);
    const channelName = f.channel || (f.method === 'CARD' ? 'Cartão de Crédito' : 'Boleto');

    let typeBadge = `<span class="badge">Recorrente Fixo</span>`;
    if (isInstallment) {
      const inst = getFixedInstallmentIndex(f, selectedMonth);
      typeBadge = `<span class="badge-installment">Parcela ${inst.current}/${inst.total}</span>`;
    } else if (isVariable) {
      typeBadge = `<span class="badge-variable">Recorrente Variável</span>`;
    }

    const methodLabel = f.method === 'CARD'
      ? `No Cartão: ${card ? `${card.bank} (${card.alias})` : 'Removido'} • Vence dia ${f.day}`
      : `${channelName} • Vence dia ${f.day}`;

    const boletoKey = `${selectedMonth}_${f.id}`;
    const isPaid = Boolean(state.paidBoletos[boletoKey]);

    const statusOrCardActionHtml = f.method !== 'CARD'
      ? `
        <button type="button" class="status-pill ${isPaid ? 'status-paid' : 'status-open'}" data-panel-toggle-boleto="${escapeAttr(boletoKey)}">
          ${isPaid ? 'Pago' : 'Em Aberto'}
        </button>
      `
      : `<span class="badge">Na Fatura</span>`;

    return `
      <div class="item-row">
        <div class="item-header-line">
          <div class="item-info">
            <div class="item-title-line">
              <strong class="item-title-text">${escapeAttr(f.desc)}</strong>
              ${typeBadge}
            </div>
            <small>${escapeAttr(methodLabel)}</small>
          </div>
          <button type="button" class="btn-icon item-pin-right" data-panel-edit-fixed="${escapeAttr(f.id)}" title="Renomear a partir deste mês">&#9998;</button>
        </div>

        <div class="item-actions-bar">
          <strong>${formatBRL(displayAmount)}</strong>
          <div class="item-right">
            ${statusOrCardActionHtml}
            <button type="button" class="btn btn-ghost btn-sm" data-panel-delete-fixed="${escapeAttr(f.id)}">Excluir</button>
          </div>
        </div>
      </div>
    `;
  }

  function bindFixedExpandedEvents(container) {
    if (!container) return;

    container.querySelectorAll('[data-panel-toggle-boleto]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const key = btn.getAttribute('data-panel-toggle-boleto');
        state.paidBoletos[key] = !state.paidBoletos[key];
        persistState({ markModification: true });
        renderAll();
      });
    });

    container.querySelectorAll('[data-panel-edit-fixed]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.getAttribute('data-panel-edit-fixed');
        const rowEl = btn.closest('.item-row');
        editFixedBillInline(rowEl, id);
      });
    });

    container.querySelectorAll('[data-panel-delete-fixed]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.getAttribute('data-panel-delete-fixed');
        const targetBill = state.fixedBills.find(f => f.id === id);
        openDeleteConfirmModal({
          title: 'Excluir Cobrança',
          message: `Tem certeza de que deseja excluir "${targetBill?.desc || 'esta cobrança'}"?`,
          onConfirm: () => {
            state.fixedBills = state.fixedBills.filter(f => f.id !== id);
            persistState({ markModification: true });
            renderAll();
          }
        });
      });
    });
  }

  function updatePanelGlyph(panelEl, isExpanded) {
    if (!panelEl) return;
    panelEl.classList.toggle('is-expanded', isExpanded);
    panelEl.setAttribute('aria-expanded', String(isExpanded));
    const glyph = panelEl.querySelector('.expand-glyph-badge');
    if (glyph) {
      glyph.textContent = isExpanded ? '+' : '-';
    }
  }

  function renderFixedExpandedContent() {
    const panelEl = document.getElementById('fixedExpandablePanel');
    const bodyEl = document.getElementById('fixedExpandableBody');
    const contentEl = document.getElementById('fixedExpandedContent');
    updatePanelGlyph(panelEl, isFixedPanelExpanded);
    if (bodyEl) bodyEl.classList.toggle('is-open', isFixedPanelExpanded);
    if (!contentEl) return;

    const byDay = (a, b) => (parseInt(a.day, 10) || 1) - (parseInt(b.day, 10) || 1);

    const outsideBills = state.fixedBills
      .filter(f => f.method !== 'CARD' && isFixedActiveInMonth(f, selectedMonth))
      .sort(byDay);

    const insideCardBills = state.fixedBills
      .filter(f => f.method === 'CARD' && isFixedActiveInMonth(f, selectedMonth))
      .sort(byDay);

    const outsideTotal = roundMoney(
      outsideBills.reduce((acc, f) => acc + getFixedBillAmountForMonth(f, selectedMonth), 0)
    );
    const insideCardTotal = roundMoney(
      insideCardBills.reduce((acc, f) => acc + getFixedBillAmountForMonth(f, selectedMonth), 0)
    );

    const outsideItemsHtml = outsideBills.length === 0
      ? `<div class="empty-state">Nenhuma cobrança fora do cartão neste mês.</div>`
      : outsideBills.map(renderFixedItemRowHtml).join('');

    const insideCardItemsHtml = insideCardBills.length === 0
      ? `<div class="empty-state">Nenhuma cobrança recorrente no cartão neste mês.</div>`
      : insideCardBills.map(renderFixedItemRowHtml).join('');

    contentEl.innerHTML = `
      <div class="expanded-group-box">
        <div class="expanded-group-header">
          <span>Fora do Cartão (${outsideBills.length})</span>
          <strong>${formatBRL(outsideTotal)}</strong>
        </div>
        <div class="item-list">
          ${outsideItemsHtml}
        </div>
      </div>

      <div class="expanded-group-box">
        <div class="expanded-group-header">
          <span>No Cartão — Recorrentes (${insideCardBills.length})</span>
          <strong>${formatBRL(insideCardTotal)}</strong>
        </div>
        <div class="item-list">
          ${insideCardItemsHtml}
        </div>
      </div>
    `;

    bindFixedExpandedEvents(contentEl);
  }

  function renderIncomeExpandedContent(activeIncomes) {
    const panelEl = document.getElementById('incomeExpandablePanel');
    const bodyEl = document.getElementById('incomeExpandableBody');
    const contentEl = document.getElementById('incomeExpandedContent');
    updatePanelGlyph(panelEl, isIncomePanelExpanded);
    if (bodyEl) bodyEl.classList.toggle('is-open', isIncomePanelExpanded);
    if (!contentEl) return;

    if (!activeIncomes || activeIncomes.length === 0) {
      contentEl.innerHTML = `<div class="empty-state">Nenhuma receita registrada para ${formatMonthLabel(selectedMonth)}.</div>`;
    } else {
      contentEl.innerHTML = `
        <div class="item-list">
          ${activeIncomes.map(inc => `
            <div class="item-row">
              <div class="item-header-line">
                <div class="item-info">
                  <strong class="item-title-text">${escapeAttr(inc.desc)}</strong>
                  <small>${escapeAttr(inc.type)} • ${inc.recurring ? 'Recorrente mensal' : 'Entrada pontual'}</small>
                </div>
                <button type="button" class="btn-icon item-pin-right" data-panel-edit-income="${escapeAttr(inc.id)}" title="Renomear a partir deste mês">&#9998;</button>
              </div>

              <div class="item-actions-bar">
                <strong class="income-text">${formatBRL(inc.amount)}</strong>
                <div class="item-right">
                  <button type="button" class="btn btn-ghost btn-sm" data-panel-delete-income="${escapeAttr(inc.id)}">Excluir</button>
                </div>
              </div>
            </div>
          `).join('')}
        </div>
      `;
    }

    contentEl.querySelectorAll('[data-panel-edit-income]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.getAttribute('data-panel-edit-income');
        const rowEl = btn.closest('.item-row');
        editIncomeInline(rowEl, id);
      });
    });

    contentEl.querySelectorAll('[data-panel-delete-income]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.getAttribute('data-panel-delete-income');
        const targetIncome = state.incomes.find(i => i.id === id);
        openDeleteConfirmModal({
          title: 'Excluir Receita',
          message: `Tem certeza de que deseja excluir a receita "${targetIncome?.desc || 'selecionada'}"?`,
          onConfirm: () => {
            state.incomes = state.incomes.filter(i => i.id !== id);
            persistState({ markModification: true });
            renderAll();
          }
        });
      });
    });
  }

  function renderIncomeSummaryBreakdown(activeIncomes) {
    const wrapEl = document.getElementById('incomeBreakdownWrap');
    const listEl = document.getElementById('incomeSummaryBreakdownList');
    if (wrapEl) {
      wrapEl.classList.toggle('is-open', isIncomeSummaryExpanded);
    }
    if (incomeSummaryCard) {
      incomeSummaryCard.setAttribute('aria-expanded', String(isIncomeSummaryExpanded));
    }
    if (!listEl) return;

    if (!activeIncomes || activeIncomes.length === 0) {
      listEl.innerHTML = `<span class="summary-earnings-empty">Nenhum ganho informado neste mês.</span>`;
      return;
    }

    listEl.innerHTML = activeIncomes.map(inc => `
      <div class="summary-earning-item">
        <span class="summary-earning-title">${escapeAttr(inc.desc)}</span>
        <strong class="summary-earning-value">${formatBRL(inc.amount)}</strong>
      </div>
    `).join('');
  }

  const fixedExpandablePanel = document.getElementById('fixedExpandablePanel');
  if (fixedExpandablePanel) {
    fixedExpandablePanel.addEventListener('click', (e) => {
      if (e.target.closest('button, input, select, a, label, .inline-rename-input')) return;
      isFixedPanelExpanded = !isFixedPanelExpanded;
      renderFixedExpandedContent();
    });

    fixedExpandablePanel.addEventListener('keydown', (e) => {
      if (e.target.closest('input, select, .inline-rename-input')) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        isFixedPanelExpanded = !isFixedPanelExpanded;
        renderFixedExpandedContent();
      }
    });
  }

  const incomeExpandablePanel = document.getElementById('incomeExpandablePanel');
  if (incomeExpandablePanel) {
    incomeExpandablePanel.addEventListener('click', (e) => {
      if (e.target.closest('button, input, select, a, label, .inline-rename-input')) return;
      isIncomePanelExpanded = !isIncomePanelExpanded;
      const data = getMonthData(selectedMonth);
      renderIncomeExpandedContent(data.activeIncomes);
    });

    incomeExpandablePanel.addEventListener('keydown', (e) => {
      if (e.target.closest('input, select, .inline-rename-input')) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        isIncomePanelExpanded = !isIncomePanelExpanded;
        const data = getMonthData(selectedMonth);
        renderIncomeExpandedContent(data.activeIncomes);
      }
    });
  }

  const btnToggleDataMenu = document.getElementById('btnToggleDataMenu');
  const btnCloseDataMenu = document.getElementById('btnCloseDataMenu');
  const dataActionsDrawer = document.getElementById('dataActionsDrawer');

  function setDataDrawerOpen(open) {
    if (!btnToggleDataMenu || !dataActionsDrawer) return;
    if (open && !ensureAccountSelected()) return;
    dataActionsDrawer.classList.toggle('hidden', !open);
    btnToggleDataMenu.setAttribute('aria-expanded', String(open));
  }

  if (btnToggleDataMenu && dataActionsDrawer) {
    btnToggleDataMenu.addEventListener('click', (e) => {
      e.stopPropagation();
      const isOpen = !dataActionsDrawer.classList.contains('hidden');
      setDataDrawerOpen(!isOpen);
    });

    if (btnCloseDataMenu) {
      btnCloseDataMenu.addEventListener('click', (e) => {
        e.stopPropagation();
        setDataDrawerOpen(false);
      });
    }

    document.addEventListener('click', (e) => {
      const wrapper = e.target.closest('.data-menu-wrapper');
      if (!wrapper && !dataActionsDrawer.classList.contains('hidden')) {
        setDataDrawerOpen(false);
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !dataActionsDrawer.classList.contains('hidden')) {
        setDataDrawerOpen(false);
      }
    });
  }

  const btnSwitchAccount = document.getElementById('btnSwitchAccount');
  if (btnSwitchAccount) {
    btnSwitchAccount.addEventListener('click', () => {
      setDataDrawerOpen(false);
      openAccountGateModal();
    });
  }

  const committedSummaryCard = document.getElementById('committedSummaryCard');
  const committedBreakdownWrap = document.getElementById('committedBreakdownWrap');
  const committedInvoiceEl = document.getElementById('committedInvoiceValue');
  const committedOutsideEl = document.getElementById('committedOutsideValue');

  function toggleCommittedDetails() {
    if (!committedSummaryCard || !committedBreakdownWrap) return;
    isCommittedExpanded = !isCommittedExpanded;
    committedBreakdownWrap.classList.toggle('is-open', isCommittedExpanded);
    committedSummaryCard.setAttribute('aria-expanded', String(isCommittedExpanded));
  }

  if (committedSummaryCard) {
    committedSummaryCard.addEventListener('click', () => {
      toggleCommittedDetails();
    });

    committedSummaryCard.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleCommittedDetails();
      }
    });
  }

  const incomeSummaryCard = document.getElementById('incomeSummaryCard');
  if (incomeSummaryCard) {
    incomeSummaryCard.addEventListener('click', () => {
      isIncomeSummaryExpanded = !isIncomeSummaryExpanded;
      const data = getMonthData(selectedMonth);
      renderIncomeSummaryBreakdown(data.activeIncomes);
    });

    incomeSummaryCard.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        isIncomeSummaryExpanded = !isIncomeSummaryExpanded;
        const data = getMonthData(selectedMonth);
        renderIncomeSummaryBreakdown(data.activeIncomes);
      }
    });
  }

  const purchaseSelect = document.getElementById('purchaseCardId');
  const purchaseKindSelect = document.getElementById('purchaseKind');
  const purchaseInstallmentRow = document.getElementById('purchaseInstallmentRow');
  const purchaseRecurringRow = document.getElementById('purchaseRecurringRow');
  const purchaseAmountInput = document.getElementById('purchaseAmount');
  const purchaseRecurringAmountInput = document.getElementById('purchaseRecurringAmount');
  const purchaseRecurringDayInput = document.getElementById('purchaseRecurringDay');
  const purchaseHelperText = document.getElementById('purchaseHelperText');

  function syncPurchaseKindFields() {
    if (!purchaseKindSelect) return;
    const isRecurring = purchaseKindSelect.value === 'RECURRING_CARD';

    if (purchaseInstallmentRow) purchaseInstallmentRow.classList.toggle('hidden', isRecurring);
    if (purchaseRecurringRow) purchaseRecurringRow.classList.toggle('hidden', !isRecurring);

    if (purchaseAmountInput) purchaseAmountInput.required = !isRecurring;
    if (purchaseRecurringAmountInput) purchaseRecurringAmountInput.required = isRecurring;
    if (purchaseRecurringDayInput) purchaseRecurringDayInput.required = isRecurring;

    if (purchaseHelperText) {
      purchaseHelperText.textContent = isRecurring
        ? 'Assinaturas e cobranças recorrentes entram mensalmente na fatura a partir do mês selecionado.'
        : 'Lançamentos à vista ou parcelados começam no mês selecionado no topo e seguem nos próximos meses.';
    }
  }

  if (purchaseKindSelect) {
    purchaseKindSelect.addEventListener('change', syncPurchaseKindFields);
  }

  const fixedBehaviorSelect = document.getElementById('fixedBehavior');
  const fixedSingleAmountRow = document.getElementById('fixedSingleAmountRow');
  const fixedInstallmentRow = document.getElementById('fixedInstallmentRow');
  const fixedAmountLabel = document.getElementById('fixedAmountLabel');
  const fixedAmountInput = document.getElementById('fixedAmount');
  const fixedTotalInstallmentAmountInput = document.getElementById('fixedTotalInstallmentAmount');
  const fixedHelperText = document.getElementById('fixedHelperText');

  function syncFixedBehaviorFields() {
    if (!fixedBehaviorSelect) return;
    const mode = fixedBehaviorSelect.value;
    const isInstallment = mode === 'INSTALLMENT';
    const isVariable = mode === 'VARIABLE';

    if (fixedSingleAmountRow) {
      fixedSingleAmountRow.classList.toggle('hidden', isInstallment);
    }
    if (fixedInstallmentRow) {
      fixedInstallmentRow.classList.toggle('hidden', !isInstallment);
    }

    if (fixedAmountInput) {
      fixedAmountInput.required = !isInstallment;
    }
    if (fixedTotalInstallmentAmountInput) {
      fixedTotalInstallmentAmountInput.required = isInstallment;
    }

    if (fixedAmountLabel) {
      const textNode = fixedAmountLabel.firstChild;
      if (textNode) {
        textNode.textContent = isVariable ? 'Valor Inicial / Estimado (R$) ' : 'Valor Mensal (R$) ';
      }
    }

    if (fixedHelperText) {
      if (isInstallment) {
        fixedHelperText.textContent =
          'Parcelamento fora do cartão: divide o valor total pelo número de parcelas a partir do mês selecionado no topo.';
      } else if (isVariable) {
        fixedHelperText.textContent =
          'Recorrente variável: repete todo mês e permite ajustar o valor do mês atual com facilidade.';
      } else {
        fixedHelperText.textContent =
          'Recorrente valor fixo: mantém o mesmo valor mensal a partir do mês selecionado no topo.';
      }
    }
  }

  if (fixedBehaviorSelect) {
    fixedBehaviorSelect.addEventListener('change', syncFixedBehaviorFields);
  }

  function openPurchaseModalForCard(cardId = '') {
    if (!ensureAccountSelected()) return;
    if (state.cards.length === 0) {
      alert('Cadastre pelo menos um cartão antes de realizar um lançamento.');
      openModal('modalCard');
      return;
    }

    const validCard = state.cards.find(c => c.id === cardId) || state.cards[0];
    activePurchaseCardId = validCard ? validCard.id : '';

    populateCardSelects();
    if (purchaseSelect && activePurchaseCardId) {
      purchaseSelect.value = activePurchaseCardId;
    }

    const cardFieldRow = document.getElementById('purchaseCardFieldRow');
    if (cardFieldRow) {
      cardFieldRow.classList.add('hidden');
    }

    if (purchaseKindSelect) {
      purchaseKindSelect.value = 'INSTALLMENT';
    }
    syncPurchaseKindFields();
    openModal('modalPurchase');
  }

  document.getElementById('btnPrevMonth')?.addEventListener('click', () => {
    selectedMonth = shiftMonth(selectedMonth, -1);
    renderAll();
  });

  document.getElementById('btnNextMonth')?.addEventListener('click', () => {
    selectedMonth = shiftMonth(selectedMonth, 1);
    renderAll();
  });

  document.getElementById('btnOpenCardModal')?.addEventListener('click', () => {
    openModal('modalCard');
  });

  document.getElementById('btnOpenFixedModal')?.addEventListener('click', () => {
    if (!ensureAccountSelected()) return;
    if (fixedBehaviorSelect) {
      fixedBehaviorSelect.value = 'FIXED';
    }
    syncFixedBehaviorFields();
    openModal('modalFixed');
  });

  document.getElementById('btnOpenIncomeModal')?.addEventListener('click', () => {
    openModal('modalIncome');
  });

  document.querySelectorAll('[data-close-modal]').forEach(btn => {
    btn.addEventListener('click', () => {
      closeModal(btn.getAttribute('data-close-modal'));
    });
  });

  document.querySelectorAll('.modal-backdrop').forEach(backdrop => {
    if (backdrop.id === 'modalAccountSelect') return;
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal(backdrop.id);
    });
  });

  document.getElementById('incomeType')?.addEventListener('change', (e) => {
    const recCheckbox = document.getElementById('incomeRecurring');
    if (recCheckbox) {
      recCheckbox.checked = e.target.value === 'Salário Fixo';
    }
  });

  document.getElementById('formCard')?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!ensureAccountSelected()) return;
    const limit = roundMoney(document.getElementById('cardLimit').value);
    if (limit <= 0) {
      alert('Informe um limite total maior que zero.');
      return;
    }
    const newCard = {
      id: 'c_' + Date.now(),
      bank: document.getElementById('cardBank').value,
      alias: document.getElementById('cardAlias').value.trim(),
      limit,
      closeDay: parseInt(document.getElementById('cardCloseDay').value, 10),
      dueDay: parseInt(document.getElementById('cardDueDay').value, 10)
    };
    state.cards.push(newCard);
    persistState({ markModification: true });
    e.target.reset();
    resetCurrencyInputs(e.target);
    closeModal('modalCard');
    renderAll();
  });

  document.getElementById('formPurchase')?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!ensureAccountSelected()) return;
    const effectiveStart = clampToLaunchFloor(selectedMonth);
    const kind = purchaseKindSelect ? purchaseKindSelect.value : 'INSTALLMENT';
    const cardId = activePurchaseCardId || purchaseSelect?.value || '';
    const desc = document.getElementById('purchaseDesc').value.trim();

    if (!cardId) {
      alert('Cartão não identificado para o lançamento.');
      return;
    }

    let addedMonthAmount = 0;

    if (kind === 'RECURRING_CARD') {
      const recurringAmount = roundMoney(purchaseRecurringAmountInput.value);
      const day = parseInt(purchaseRecurringDayInput.value, 10) || 10;
      if (!desc || recurringAmount <= 0) {
        alert('Informe uma descrição e um valor mensal maior que zero.');
        return;
      }
      state.fixedBills.push({
        id: 'f_' + Date.now(),
        desc,
        amount: recurringAmount,
        behavior: 'FIXED',
        channel: 'Cartão de Crédito',
        installments: 1,
        monthlyAmounts: {},
        day,
        method: 'CARD',
        cardId,
        startMonth: effectiveStart,
        endMonth: ''
      });
      if (!isBeforeLaunchFloor(selectedMonth) && monthDiff(effectiveStart, selectedMonth) >= 0) {
        addedMonthAmount = recurringAmount;
      }
    } else {
      const totalAmount = roundMoney(purchaseAmountInput.value);
      const installmentsCount = Math.max(1, parseInt(document.getElementById('purchaseInstallments').value, 10) || 1);
      if (!desc || totalAmount <= 0) {
        alert('Informe uma descrição e um valor total maior que zero.');
        return;
      }
      const newPurchase = {
        id: 'p_' + Date.now(),
        cardId,
        desc,
        amount: totalAmount,
        installments: installmentsCount,
        startMonth: effectiveStart,
        endMonth: '',
        anticipatedByMonth: {}
      };
      state.purchases.push(newPurchase);
      const diffFromStart = monthDiff(effectiveStart, selectedMonth);
      if (!isBeforeLaunchFloor(selectedMonth) && diffFromStart >= 0 && diffFromStart < installmentsCount) {
        addedMonthAmount = roundMoney(totalAmount / installmentsCount);
      }
    }

    persistState({ markModification: true });
    e.target.reset();
    resetCurrencyInputs(e.target);
    if (purchaseSelect) {
      purchaseSelect.value = cardId;
    }
    if (purchaseKindSelect) purchaseKindSelect.value = 'INSTALLMENT';
    syncPurchaseKindFields();
    renderAll();
    updateModalInvoicesTotal();
    if (addedMonthAmount > 0) {
      triggerPurchaseAddedAnimation(addedMonthAmount);
    }
  });

  document.getElementById('formFixed')?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!ensureAccountSelected()) return;
    const effectiveStart = clampToLaunchFloor(selectedMonth);
    const behavior = normalizeBehavior(fixedBehaviorSelect ? fixedBehaviorSelect.value : 'FIXED');
    const channel = document.getElementById('fixedChannel').value || 'Boleto';
    const desc = document.getElementById('fixedDesc').value.trim();

    if (!desc) {
      alert('Informe uma descrição para a cobrança.');
      return;
    }

    if (behavior === 'INSTALLMENT') {
      const totalInstallmentAmount = roundMoney(fixedTotalInstallmentAmountInput.value);
      const installments = Math.max(2, parseInt(document.getElementById('fixedInstallments').value, 10) || 2);
      const day = parseInt(document.getElementById('fixedDayInstallment').value, 10) || 10;
      if (totalInstallmentAmount <= 0) {
        alert('Informe o valor total do parcelamento maior que zero.');
        return;
      }
      state.fixedBills.push({
        id: 'f_' + Date.now(),
        desc,
        amount: totalInstallmentAmount,
        behavior: 'INSTALLMENT',
        channel,
        installments,
        monthlyAmounts: {},
        day,
        method: 'BOLETO',
        cardId: '',
        startMonth: effectiveStart,
        endMonth: ''
      });
    } else {
      const amount = roundMoney(fixedAmountInput.value);
      const day = parseInt(document.getElementById('fixedDay').value, 10) || 10;
      if (amount <= 0) {
        alert('Informe um valor maior que zero.');
        return;
      }
      state.fixedBills.push({
        id: 'f_' + Date.now(),
        desc,
        amount,
        behavior,
        channel,
        installments: 1,
        monthlyAmounts: behavior === 'VARIABLE' ? { [effectiveStart]: amount } : {},
        day,
        method: 'BOLETO',
        cardId: '',
        startMonth: effectiveStart,
        endMonth: ''
      });
    }

    persistState({ markModification: true });
    e.target.reset();
    resetCurrencyInputs(e.target);
    if (fixedBehaviorSelect) fixedBehaviorSelect.value = 'FIXED';
    syncFixedBehaviorFields();
    closeModal('modalFixed');
    renderAll();
  });

  document.getElementById('formIncome')?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!ensureAccountSelected()) return;
    const effectiveStart = clampToLaunchFloor(selectedMonth);
    const amount = roundMoney(document.getElementById('incomeAmount').value);
    if (amount <= 0) {
      alert('Informe um valor líquido maior que zero.');
      return;
    }
    const newIncome = {
      id: 'i_' + Date.now(),
      type: document.getElementById('incomeType').value,
      desc: document.getElementById('incomeDesc').value.trim(),
      amount,
      recurring: document.getElementById('incomeRecurring').checked,
      month: effectiveStart,
      endMonth: ''
    };
    state.incomes.push(newIncome);
    persistState({ markModification: true });
    e.target.reset();
    resetCurrencyInputs(e.target);
    document.getElementById('incomeRecurring').checked = true;
    closeModal('modalIncome');
    renderAll();
  });

  document.getElementById('btnResetDemo')?.addEventListener('click', () => {
    if (!ensureAccountSelected()) return;
    setDataDrawerOpen(false);
    openModal('modalResetConfirm');
  });

  document.getElementById('btnCancelReset')?.addEventListener('click', () => {
    closeModal('modalResetConfirm');
  });

  document.getElementById('btnConfirmReset')?.addEventListener('click', () => {
    if (!ensureAccountSelected()) return;
    state = getEmptyState();
    persistState({ markModification: true });
    renderAll();
    closeModal('modalResetConfirm');
  });

  function populateCardSelects() {
    const optionsHtml = state.cards.map(c =>
      `<option value="${escapeAttr(c.id)}">${escapeAttr(c.bank)} • ${escapeAttr(c.alias)}</option>`
    ).join('');

    if (purchaseSelect) purchaseSelect.innerHTML = optionsHtml;
  }

  function isWithinMonthBounds(startKey, endKey, monthKey) {
    if (isBeforeLaunchFloor(monthKey)) return false;
    const safeStart = clampToLaunchFloor(startKey);
    if (safeStart && monthDiff(safeStart, monthKey) < 0) return false;
    if (endKey && monthDiff(endKey, monthKey) > 0) return false;
    return true;
  }

  function isFixedActiveInMonth(f, monthKey) {
    const safeStart = clampToLaunchFloor(f.startMonth);
    if (!isWithinMonthBounds(safeStart, f.endMonth, monthKey)) {
      return false;
    }
    if (f.behavior === 'INSTALLMENT') {
      const diff = monthDiff(safeStart, monthKey);
      const totalInstallments = Math.max(2, parseInt(f.installments, 10) || 2);
      return diff >= 0 && diff < totalInstallments;
    }
    return true;
  }

  function getFixedInstallmentIndex(f, monthKey) {
    const safeStart = clampToLaunchFloor(f.startMonth);
    const diff = monthDiff(safeStart, monthKey);
    const totalInstallments = Math.max(2, parseInt(f.installments, 10) || 2);
    return {
      current: diff + 1,
      total: totalInstallments
    };
  }

  function getFixedBillAmountForMonth(f, monthKey) {
    if (isBeforeLaunchFloor(monthKey)) return 0;
    if (f.behavior === 'INSTALLMENT') {
      const totalInstallments = Math.max(2, parseInt(f.installments, 10) || 2);
      return roundMoney(roundMoney(f.amount) / totalInstallments);
    }
    if (
      f.behavior === 'VARIABLE' &&
      f.monthlyAmounts &&
      Object.prototype.hasOwnProperty.call(f.monthlyAmounts, monthKey)
    ) {
      return roundMoney(f.monthlyAmounts[monthKey]);
    }
    return roundMoney(f.amount);
  }

  function setFixedBillAmountForMonth(f, monthKey, newAmount) {
    const clean = roundMoney(newAmount);
    const safeMonth = clampToLaunchFloor(monthKey);
    if (f.behavior === 'INSTALLMENT') {
      const totalInstallments = Math.max(2, parseInt(f.installments, 10) || 2);
      f.amount = roundMoney(clean * totalInstallments);
    } else if (f.behavior === 'VARIABLE') {
      if (!f.monthlyAmounts || typeof f.monthlyAmounts !== 'object') {
        f.monthlyAmounts = {};
      }
      f.monthlyAmounts[safeMonth] = clean;
    } else {
      f.amount = clean;
    }
  }

  function getMonthData(monthKey) {
    if (isBeforeLaunchFloor(monthKey)) {
      return {
        activeIncomes: [],
        totalIncome: 0,
        monthCardItems: [],
        outsideBills: [],
        totalBoletos: 0,
        totalInvoices: 0,
        totalCommitted: 0
      };
    }

    const activeIncomes = state.incomes.filter(inc => {
      const safeStart = clampToLaunchFloor(inc.month);
      if (!isWithinMonthBounds(safeStart, inc.endMonth, monthKey)) return false;
      if (inc.recurring) return monthDiff(safeStart, monthKey) >= 0;
      return safeStart === monthKey;
    });
    const totalIncome = roundMoney(
      activeIncomes.reduce((acc, item) => acc + roundMoney(item.amount), 0)
    );

    const monthCardItems = [];
    state.purchases.forEach(p => {
      const safeStart = clampToLaunchFloor(p.startMonth);
      const createdAt = extractRecordTimestamp(p.id);
      const diff = monthDiff(safeStart, monthKey);
      const installments = Math.max(1, parseInt(p.installments, 10) || 1);
      const antMap = p.anticipatedByMonth && typeof p.anticipatedByMonth === 'object'
        ? p.anticipatedByMonth
        : {};
      const antVal = roundMoney(antMap[monthKey] || 0);

      const withinBounds = isWithinMonthBounds(safeStart, p.endMonth, monthKey);

      if (withinBounds && diff >= 0 && diff < installments) {
        const parcelaVal = roundMoney(roundMoney(p.amount) / installments);
        const remainingFromCurrent = installments - diff;
        const baseLabel = installments > 1 ? `Parcela ${diff + 1}/${installments}` : 'À vista';
        const labelWithAnt = antVal > 0
          ? `${baseLabel} (+ ${formatBRL(antVal)} antecipado)`
          : baseLabel;

        monthCardItems.push({
          id: p.id,
          sourceType: 'PURCHASE',
          cardId: p.cardId,
          desc: p.desc,
          startMonth: safeStart,
          createdAt,
          installmentLabel: labelWithAnt,
          amount: roundMoney(parcelaVal + antVal),
          unitInstallmentAmount: parcelaVal,
          remainingFromCurrent
        });
      } else if (antVal > 0) {
        monthCardItems.push({
          id: p.id,
          sourceType: 'PURCHASE',
          cardId: p.cardId,
          desc: p.desc,
          startMonth: safeStart,
          createdAt,
          installmentLabel: 'Antecipação de parcelas',
          amount: antVal,
          unitInstallmentAmount: antVal,
          remainingFromCurrent: 0
        });
      }
    });

    state.fixedBills.forEach(f => {
      if (f.method === 'CARD' && isFixedActiveInMonth(f, monthKey)) {
        const billVal = getFixedBillAmountForMonth(f, monthKey);
        monthCardItems.push({
          id: f.id,
          sourceType: 'FIXED_CARD',
          cardId: f.cardId,
          desc: f.desc,
          installmentLabel: f.behavior === 'VARIABLE' ? 'Recorrente Variável' : 'Recorrente',
          amount: billVal
        });
      }
    });

    const outsideBills = state.fixedBills.filter(f => f.method !== 'CARD' && isFixedActiveInMonth(f, monthKey));
    const totalOutsideBills = roundMoney(
      outsideBills.reduce((acc, b) => acc + getFixedBillAmountForMonth(b, monthKey), 0)
    );
    const totalInvoices = roundMoney(
      monthCardItems.reduce((acc, item) => acc + roundMoney(item.amount), 0)
    );

    return {
      activeIncomes,
      totalIncome,
      monthCardItems,
      outsideBills,
      totalBoletos: totalOutsideBills,
      totalInvoices,
      totalCommitted: roundMoney(totalInvoices + totalOutsideBills)
    };
  }

  function renderAll() {
    const monthLabelEl = document.getElementById('currentMonthLabel');
    if (monthLabelEl) {
      monthLabelEl.textContent = formatMonthLabel(selectedMonth);
    }

    updateActiveAccountHeader();
    populateCardSelects();

    const data = getMonthData(selectedMonth);
    const freeBalance = roundMoney(data.totalIncome - data.totalCommitted);
    const pct = data.totalIncome > 0
      ? Math.min(100, Math.round((data.totalCommitted / data.totalIncome) * 100))
      : 0;

    const totalIncomeEl = document.getElementById('totalIncomeValue');
    if (totalIncomeEl) totalIncomeEl.textContent = formatBRL(data.totalIncome);

    const totalExpenseEl = document.getElementById('totalExpenseValue');
    if (totalExpenseEl) totalExpenseEl.textContent = formatBRL(data.totalCommitted);

    if (committedInvoiceEl) {
      committedInvoiceEl.textContent = formatBRL(data.totalInvoices);
    }

    if (committedOutsideEl) {
      committedOutsideEl.textContent = formatBRL(data.totalBoletos);
    }

    const cardsPanelTotalEl = document.getElementById('cardsPanelTotalValue');
    if (cardsPanelTotalEl) {
      cardsPanelTotalEl.textContent = formatBRL(data.totalInvoices);
    }

    const freeEl = document.getElementById('freeBalanceValue');
    if (freeEl) {
      freeEl.textContent = formatBRL(freeBalance);
      freeEl.style.color = freeBalance >= 0 ? 'var(--success)' : 'var(--danger)';
    }

    const barEl = document.getElementById('commitmentBar');
    if (barEl) {
      barEl.style.width = `${pct}%`;
      barEl.style.backgroundColor = pct > 85 ? 'var(--danger)' : pct > 65 ? 'var(--warning)' : 'var(--success)';
    }

    const commitmentTextEl = document.getElementById('commitmentText');
    if (commitmentTextEl) {
      commitmentTextEl.textContent = `${pct}% da renda comprometida no mês`;
    }

    renderCards(data.monthCardItems);
    renderFixedBills();
    renderIncomes(data.activeIncomes);
    renderIncomeSummaryBreakdown(data.activeIncomes);
    renderFixedExpandedContent();
    renderIncomeExpandedContent(data.activeIncomes);
    updateModalInvoicesTotal();
    renderCardInvoiceModal(false);
  }

  function renderCards(monthCardItems) {
    const grid = document.getElementById('cardsGrid');
    const badgeEl = document.getElementById('cardsCountBadge');
    if (badgeEl) {
      badgeEl.textContent = `${state.cards.length} cartão(ões)`;
    }
    if (!grid) return;

    if (state.cards.length === 0) {
      grid.innerHTML = `<div class="empty-state">Nenhum cartão cadastrado. Clique em <strong>+ Novo Cartão</strong> para começar.</div>`;
      return;
    }

    grid.innerHTML = state.cards.map(card => {
      const cardItems = monthCardItems.filter(item => item.cardId === card.id);
      const invoiceTotal = roundMoney(
        cardItems.reduce((sum, item) => sum + roundMoney(item.amount), 0)
      );

      const availableLimit = roundMoney(Math.max(0, roundMoney(card.limit) - invoiceTotal));
      const paidKey = `${selectedMonth}_${card.id}`;
      const isPaid = Boolean(state.paidInvoices[paidKey]);

      return `
        <article class="bank-card ${getBankThemeClass(card.bank)}">
          <div class="bank-card-top">
            <div>
              <div class="bank-name">${escapeAttr(card.bank)}</div>
              <div class="card-alias">${escapeAttr(card.alias)}</div>
            </div>
            <div class="card-top-actions">
              <button type="button" class="btn-icon card-add-btn" data-add-purchase-card="${escapeAttr(card.id)}" title="Lançar compra neste cartão">+</button>
              <button type="button" class="btn-icon" data-delete-card="${escapeAttr(card.id)}" title="Excluir cartão">&#128465;</button>
            </div>
          </div>

          <div class="card-invoice-box">
            <span>Fatura de ${formatMonthLabel(selectedMonth)}</span>
            <strong>${formatBRL(invoiceTotal)}</strong>
            <span>Limite disponível: ${formatBRL(availableLimit)} de ${formatBRL(card.limit)}</span>
          </div>

          <button type="button" class="btn btn-sm card-expand-btn" data-expand-card="${escapeAttr(card.id)}">
            Expandir Fatura (${cardItems.length})
          </button>

          <div class="bank-card-footer">
            <span>Fecha dia ${card.closeDay} • Vence dia ${card.dueDay}</span>
            <button type="button" class="status-pill ${isPaid ? 'status-paid' : 'status-open'}" data-toggle-invoice="${escapeAttr(paidKey)}">
              ${isPaid ? 'Fatura Paga' : 'Fatura Aberta'}
            </button>
          </div>
        </article>
      `;
    }).join('');

    grid.querySelectorAll('[data-add-purchase-card]').forEach(btn => {
      btn.addEventListener('click', () => {
        openPurchaseModalForCard(btn.getAttribute('data-add-purchase-card'));
      });
    });

    grid.querySelectorAll('[data-expand-card]').forEach(btn => {
      btn.addEventListener('click', () => {
        openCardInvoiceModal(btn.getAttribute('data-expand-card'));
      });
    });

    grid.querySelectorAll('[data-toggle-invoice]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (!ensureAccountSelected()) return;
        const key = btn.getAttribute('data-toggle-invoice');
        state.paidInvoices[key] = !state.paidInvoices[key];
        persistState({ markModification: true });
        renderAll();
      });
    });

    grid.querySelectorAll('[data-delete-card]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-delete-card');
        const targetCard = state.cards.find(c => c.id === id);
        openDeleteConfirmModal({
          title: 'Excluir Cartão',
          message: `Tem certeza de que deseja excluir o cartão "${targetCard ? `${targetCard.bank} • ${targetCard.alias}` : 'selecionado'}" e seus lançamentos vinculados?`,
          onConfirm: () => {
            state.cards = state.cards.filter(c => c.id !== id);
            state.purchases = state.purchases.filter(p => p.cardId !== id);
            state.fixedBills = state.fixedBills.filter(f => f.cardId !== id);
            if (activeInvoiceCardId === id) {
              closeModal('modalCardInvoice');
            }
            if (activePurchaseCardId === id) {
              activePurchaseCardId = null;
            }
            persistState({ markModification: true });
            renderAll();
          }
        });
      });
    });
  }

  function renderFixedBills() {
    const activeBills = state.fixedBills.filter(f => isFixedActiveInMonth(f, selectedMonth));

    const outsideTotal = roundMoney(
      activeBills
        .filter(f => f.method !== 'CARD')
        .reduce((acc, f) => acc + getFixedBillAmountForMonth(f, selectedMonth), 0)
    );
    const insideCardTotal = roundMoney(
      activeBills
        .filter(f => f.method === 'CARD')
        .reduce((acc, f) => acc + getFixedBillAmountForMonth(f, selectedMonth), 0)
    );
    const totalFixed = roundMoney(outsideTotal + insideCardTotal);

    const collapsedTotalEl = document.getElementById('fixedCollapsedTotal');
    const collapsedOutsideEl = document.getElementById('fixedCollapsedOutsideTotal');
    const collapsedInsideCardEl = document.getElementById('fixedCollapsedInsideCardTotal');

    if (collapsedTotalEl) collapsedTotalEl.textContent = formatBRL(totalFixed);
    if (collapsedOutsideEl) collapsedOutsideEl.textContent = formatBRL(outsideTotal);
    if (collapsedInsideCardEl) collapsedInsideCardEl.textContent = formatBRL(insideCardTotal);
  }

  function renderIncomes(activeIncomes) {
    const badgeEl = document.getElementById('incomeCountBadge');
    if (badgeEl) {
      badgeEl.textContent = `${activeIncomes.length} entrada(s)`;
    }

    const totalIncome = roundMoney(
      activeIncomes.reduce((acc, item) => acc + roundMoney(item.amount), 0)
    );
    const collapsedTotalEl = document.getElementById('incomeCollapsedTotal');
    if (collapsedTotalEl) {
      collapsedTotalEl.textContent = formatBRL(totalIncome);
    }
  }

  document.getElementById('btnExportCsv')?.addEventListener('click', () => {
    if (!ensureAccountSelected()) return;
    setDataDrawerOpen(false);
    const lines = ['TIPO;ID;CAMPO1;CAMPO2;VALOR;EXTRA1;EXTRA2;EXTRA3'];

    state.cards.forEach(c => {
      lines.push(`CARTAO;${c.id};${c.bank};${c.alias};${String(roundMoney(c.limit)).replace('.', ',')};${c.closeDay};${c.dueDay};`);
    });

    state.purchases.forEach(p => {
      lines.push(`COMPRA;${p.id};${p.cardId};${p.desc};${String(roundMoney(p.amount)).replace('.', ',')};${p.installments};${p.startMonth};${p.endMonth || ''}`);
    });

    state.fixedBills.forEach(f => {
      const behavior = normalizeBehavior(f.behavior);
      const exportVal = behavior === 'INSTALLMENT'
        ? roundMoney(f.amount)
        : getFixedBillAmountForMonth(f, selectedMonth);
      const channel = f.channel || (f.method === 'CARD' ? 'Cartão de Crédito' : 'Boleto');
      const instCount = behavior === 'INSTALLMENT' ? Math.max(2, parseInt(f.installments, 10) || 2) : 1;
      lines.push(`FIXO;${f.id};${f.desc};${f.method};${String(exportVal).replace('.', ',')};${f.day};${f.cardId};${f.startMonth || ''}|${behavior}|${channel}|${instCount}|${f.endMonth || ''}`);
    });

    state.incomes.forEach(i => {
      lines.push(`GANHO;${i.id};${i.type};${i.desc};${String(roundMoney(i.amount)).replace('.', ',')};${i.recurring ? 'SIM' : 'NAO'};${i.month};${i.endMonth || ''}`);
    });

    const csvContent = '\uFEFF' + lines.join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `finbank_${activeAccount.id}_${selectedMonth}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  });

  document.getElementById('inputImportCsv')?.addEventListener('change', (e) => {
    if (!ensureAccountSelected()) return;
    setDataDrawerOpen(false);
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target.result.replace(/^\uFEFF/, '');
      const rows = text.split(/\r?\n/).filter(r => r.trim() !== '');
      const imported = getEmptyState();
      imported.paidInvoices = state.paidInvoices;
      imported.paidBoletos = state.paidBoletos;

      rows.slice(1).forEach(line => {
        const cols = line.split(';');
        const tipo = cols[0];
        const val = roundMoney(cols[4] || '0');

        if (tipo === 'CARTAO') {
          imported.cards.push({
            id: cols[1],
            bank: cols[2],
            alias: cols[3],
            limit: val,
            closeDay: parseInt(cols[5], 10) || 5,
            dueDay: parseInt(cols[6], 10) || 12
          });
        } else if (tipo === 'COMPRA') {
          imported.purchases.push({
            id: cols[1],
            cardId: cols[2],
            desc: cols[3],
            amount: val,
            installments: parseInt(cols[5], 10) || 1,
            startMonth: clampToLaunchFloor(cols[6] || selectedMonth),
            endMonth: cols[7] ? clampToLaunchFloor(cols[7]) : '',
            anticipatedByMonth: {}
          });
        } else if (tipo === 'FIXO') {
          const extraParts = (cols[7] || '').split('|');
          const startMonth = clampToLaunchFloor(extraParts[0] || selectedMonth);
          const behavior = normalizeBehavior(extraParts[1]);
          const channel = extraParts[2] || (cols[3] === 'CARD' ? 'Cartão de Crédito' : 'Boleto');
          const installments = behavior === 'INSTALLMENT' ? Math.max(2, parseInt(extraParts[3], 10) || 2) : 1;
          const endMonth = extraParts[4] ? clampToLaunchFloor(extraParts[4]) : '';
          imported.fixedBills.push({
            id: cols[1],
            desc: cols[2],
            method: cols[3] || 'BOLETO',
            amount: val,
            behavior,
            channel,
            installments,
            monthlyAmounts: behavior === 'VARIABLE' ? { [clampToLaunchFloor(selectedMonth)]: val } : {},
            day: parseInt(cols[5], 10) || 10,
            cardId: cols[6] || '',
            startMonth,
            endMonth
          });
        } else if (tipo === 'GANHO') {
          imported.incomes.push({
            id: cols[1],
            type: cols[2],
            desc: cols[3],
            amount: val,
            recurring: cols[5] === 'SIM',
            month: clampToLaunchFloor(cols[6] || selectedMonth),
            endMonth: cols[7] ? clampToLaunchFloor(cols[7]) : ''
          });
        }
      });

      state = imported;
      persistState({ markModification: true });
      renderAll();
      alert('Planilha importada com sucesso!');
      e.target.value = '';
    };
    reader.readAsText(file, 'UTF-8');
  });

  applyMenuLabel();
  bindBankCurrencyInputs();
  syncFixedBehaviorFields();
  initFirebase();
  renderAll();
  openAccountGateModal();
});