document.addEventListener('DOMContentLoaded', () => {
  const STORAGE_KEY = 'finbank_data_v2';
  const CLOUD_API_URL = 'https://script.google.com/macros/s/AKfycbwZZfqxxmT03_Db8PyKZrt70qu7pkmnwOerVLI9YGuMG3SsMXBLkZfc0y_zu6R2Ofr_/exec';

  let state = loadState();
  let selectedMonth = getCurrentMonthKey();

  // Utilitários de Data e Moeda
  function getCurrentMonthKey() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
  }

  function shiftMonth(monthKey, delta) {
    const [y, m] = monthKey.split('-').map(Number);
    const date = new Date(y, m - 1 + delta, 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  }

  function monthDiff(startKey, targetKey) {
    const [sy, sm] = startKey.split('-').map(Number);
    const [ty, tm] = targetKey.split('-').map(Number);
    return (ty - sy) * 12 + (tm - sm);
  }

  function formatMonthLabel(monthKey) {
    const [y, m] = monthKey.split('-').map(Number);
    const date = new Date(y, m - 1, 1);
    return date.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  }

  function formatBRL(val) {
    return Number(val || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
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
      paidBoletos: {}
    };
  }

  function normalizeState(parsed) {
    return {
      cards: parsed.cards || [],
      purchases: parsed.purchases || [],
      fixedBills: parsed.fixedBills || [],
      incomes: parsed.incomes || [],
      paidInvoices: parsed.paidInvoices || {},
      paidBoletos: parsed.paidBoletos || {}
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return getEmptyState();
      return normalizeState(JSON.parse(raw));
    } catch {
      return getEmptyState();
    }
  }

  async function loadStateFromCloud() {
    if (!CLOUD_API_URL || CLOUD_API_URL.includes('COLE_AQUI')) return;
    try {
      const response = await fetch(CLOUD_API_URL, { cache: 'no-store' });
      const cloudData = await response.json();
      if (cloudData && Array.isArray(cloudData.cards)) {
        state = normalizeState(cloudData);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        renderAll();
      }
    } catch (err) {
      console.warn('Usando dados locais (sem conexão ou planilha ainda vazia):', err);
    }
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));

    if (CLOUD_API_URL && !CLOUD_API_URL.includes('COLE_AQUI')) {
      fetch(CLOUD_API_URL, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(state)
      }).catch(err => console.error('Erro ao salvar na nuvem:', err));
    }
  }

  // Controle de Modais
  function openModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove('hidden');
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  }

  // Eventos dos botões do topo e ações rápidas
  document.getElementById('btnPrevMonth').addEventListener('click', () => {
    selectedMonth = shiftMonth(selectedMonth, -1);
    renderAll();
  });

  document.getElementById('btnNextMonth').addEventListener('click', () => {
    selectedMonth = shiftMonth(selectedMonth, 1);
    renderAll();
  });

  document.getElementById('btnOpenCardModal').addEventListener('click', () => {
    openModal('modalCard');
  });

  document.getElementById('btnOpenPurchaseModal').addEventListener('click', () => {
    if (state.cards.length === 0) {
      alert('Cadastre pelo menos um cartão antes de lançar uma compra.');
      openModal('modalCard');
      return;
    }
    populateCardSelects();
    openModal('modalPurchase');
  });

  document.getElementById('btnOpenFixedModal').addEventListener('click', () => {
    populateCardSelects();
    toggleFixedCardField();
    openModal('modalFixed');
  });

  document.getElementById('btnOpenIncomeModal').addEventListener('click', () => {
    openModal('modalIncome');
  });

  // Fechar modais no botão X ou clicando fora
  document.querySelectorAll('[data-close-modal]').forEach(btn => {
    btn.addEventListener('click', () => {
      closeModal(btn.getAttribute('data-close-modal'));
    });
  });

  document.querySelectorAll('.modal-backdrop').forEach(backdrop => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal(backdrop.id);
    });
  });

  // Mostrar/ocultar seleção de cartão na cobrança fixa
  const fixedMethodSelect = document.getElementById('fixedMethod');
  function toggleFixedCardField() {
    const wrapper = document.getElementById('fixedCardWrapper');
    if (fixedMethodSelect.value === 'CARD') {
      wrapper.classList.remove('hidden');
    } else {
      wrapper.classList.add('hidden');
    }
  }
  fixedMethodSelect.addEventListener('change', toggleFixedCardField);

  // Ajustar checkbox de recorrência automaticamente conforme tipo de ganho
  document.getElementById('incomeType').addEventListener('change', (e) => {
    const recCheckbox = document.getElementById('incomeRecurring');
    recCheckbox.checked = e.target.value === 'Salário Fixo';
  });

  // Submissão: Novo Cartão
  document.getElementById('formCard').addEventListener('submit', (e) => {
    e.preventDefault();
    const newCard = {
      id: 'c_' + Date.now(),
      bank: document.getElementById('cardBank').value,
      alias: document.getElementById('cardAlias').value.trim(),
      limit: parseFloat(document.getElementById('cardLimit').value),
      closeDay: parseInt(document.getElementById('cardCloseDay').value, 10),
      dueDay: parseInt(document.getElementById('cardDueDay').value, 10)
    };
    state.cards.push(newCard);
    saveState();
    e.target.reset();
    closeModal('modalCard');
    renderAll();
  });

  // Submissão: Compra no Cartão
  document.getElementById('formPurchase').addEventListener('submit', (e) => {
    e.preventDefault();
    const newPurchase = {
      id: 'p_' + Date.now(),
      cardId: document.getElementById('purchaseCardId').value,
      desc: document.getElementById('purchaseDesc').value.trim(),
      amount: parseFloat(document.getElementById('purchaseAmount').value),
      installments: parseInt(document.getElementById('purchaseInstallments').value, 10),
      startMonth: selectedMonth
    };
    state.purchases.push(newPurchase);
    saveState();
    e.target.reset();
    closeModal('modalPurchase');
    renderAll();
  });

  // Submissão: Cobrança Fixa Mensal
  document.getElementById('formFixed').addEventListener('submit', (e) => {
    e.preventDefault();
    const method = document.getElementById('fixedMethod').value;
    const cardId = method === 'CARD' ? document.getElementById('fixedCardId').value : '';
    if (method === 'CARD' && !cardId) {
      alert('Selecione um cartão para a cobrança fixa recorrente no cartão.');
      return;
    }
    const newFixed = {
      id: 'f_' + Date.now(),
      desc: document.getElementById('fixedDesc').value.trim(),
      amount: parseFloat(document.getElementById('fixedAmount').value),
      day: parseInt(document.getElementById('fixedDay').value, 10),
      method,
      cardId
    };
    state.fixedBills.push(newFixed);
    saveState();
    e.target.reset();
    closeModal('modalFixed');
    renderAll();
  });

  // Submissão: Ganho / Salário
  document.getElementById('formIncome').addEventListener('submit', (e) => {
    e.preventDefault();
    const newIncome = {
      id: 'i_' + Date.now(),
      type: document.getElementById('incomeType').value,
      desc: document.getElementById('incomeDesc').value.trim(),
      amount: parseFloat(document.getElementById('incomeAmount').value),
      recurring: document.getElementById('incomeRecurring').checked,
      month: selectedMonth
    };
    state.incomes.push(newIncome);
    saveState();
    e.target.reset();
    document.getElementById('incomeRecurring').checked = true;
    closeModal('modalIncome');
    renderAll();
  });

  // Filtro de cartão na tabela
  document.getElementById('filterCardSelect').addEventListener('change', renderAll);

  // Zerar dados
  document.getElementById('btnResetDemo').addEventListener('click', () => {
    if (confirm('Deseja limpar todos os dados cadastrados para começar do zero?')) {
      state = getEmptyState();
      saveState();
      renderAll();
    }
  });

  // Popular selects de cartões
  function populateCardSelects() {
    const purchaseSelect = document.getElementById('purchaseCardId');
    const fixedCardSelect = document.getElementById('fixedCardId');
    const filterSelect = document.getElementById('filterCardSelect');
    const currentFilter = filterSelect.value;

    const optionsHtml = state.cards.map(c =>
      `<option value="${c.id}">${c.bank} •${c.alias}</option>`
    ).join('');

    purchaseSelect.innerHTML = optionsHtml;
    fixedCardSelect.innerHTML = optionsHtml;
    filterSelect.innerHTML = `<option value="ALL">Todos os cartões</option>` + optionsHtml;
    if ([...filterSelect.options].some(o => o.value === currentFilter)) {
      filterSelect.value = currentFilter;
    }
  }

  // Cálculos do mês selecionado
  function getMonthData(monthKey) {
    const activeIncomes = state.incomes.filter(inc => {
      if (inc.recurring) return monthDiff(inc.month, monthKey) >= 0;
      return inc.month === monthKey;
    });
    const totalIncome = activeIncomes.reduce((acc, item) => acc + item.amount, 0);

    const monthCardItems = [];
    state.purchases.forEach(p => {
      const diff = monthDiff(p.startMonth, monthKey);
      if (diff >= 0 && diff < p.installments) {
        monthCardItems.push({
          id: p.id,
          sourceType: 'PURCHASE',
          cardId: p.cardId,
          desc: p.desc,
          installmentLabel: p.installments > 1 ? `${diff + 1}/${p.installments}` : 'À vista',
          amount: p.amount / p.installments
        });
      }
    });

    state.fixedBills.forEach(f => {
      if (f.method === 'CARD') {
        monthCardItems.push({
          id: f.id,
          sourceType: 'FIXED_CARD',
          cardId: f.cardId,
          desc: f.desc,
          installmentLabel: 'Fixo Mensal',
          amount: f.amount
        });
      }
    });

    const boletoBills = state.fixedBills.filter(f => f.method === 'BOLETO');
    const totalBoletos = boletoBills.reduce((acc, b) => acc + b.amount, 0);
    const totalInvoices = monthCardItems.reduce((acc, item) => acc + item.amount, 0);

    return {
      activeIncomes,
      totalIncome,
      monthCardItems,
      boletoBills,
      totalBoletos,
      totalInvoices,
      totalCommitted: totalInvoices + totalBoletos
    };
  }

  // Renderização completa
  function renderAll() {
    document.getElementById('currentMonthLabel').textContent = formatMonthLabel(selectedMonth);
    populateCardSelects();

    const data = getMonthData(selectedMonth);
    const freeBalance = data.totalIncome - data.totalCommitted;
    const pct = data.totalIncome > 0 ? Math.min(100, Math.round((data.totalCommitted / data.totalIncome) * 100)) : 0;

    document.getElementById('totalIncomeValue').textContent = formatBRL(data.totalIncome);
    document.getElementById('totalExpenseValue').textContent = formatBRL(data.totalCommitted);
    document.getElementById('expenseDetailText').textContent =
      `Faturas: ${formatBRL(data.totalInvoices)} \vert{} Boletos Fixos:${formatBRL(data.totalBoletos)}`;

    const freeEl = document.getElementById('freeBalanceValue');
    freeEl.textContent = formatBRL(freeBalance);
    freeEl.style.color = freeBalance >= 0 ? 'var(--success)' : 'var(--danger)';

    const barEl = document.getElementById('commitmentBar');
    barEl.style.width = `${pct}\%`; barEl.style.backgroundColor = pct > 85 ? 'var(--danger)' : pct > 65 ? 'var(--warning)' : 'var(--success)'; document.getElementById('commitmentText').textContent = `${pct}% da renda comprometida neste mês`;

    renderCards(data.monthCardItems);
    renderFixedBills();
    renderIncomes(data.activeIncomes);
    renderPurchasesTable(data.monthCardItems);
  }

  function renderCards(monthCardItems) {
    const grid = document.getElementById('cardsGrid');
    document.getElementById('cardsCountBadge').textContent = `${state.cards.length} cartão(ões)`;

    if (state.cards.length === 0) {
      grid.innerHTML = `<div class="empty-state">Nenhum cartão cadastrado. Clique em <strong>+ Novo Cartão</strong> para começar.</div>`;
      return;
    }

    grid.innerHTML = state.cards.map(card => {
      const invoiceTotal = monthCardItems
        .filter(item => item.cardId === card.id)
        .reduce((sum, item) => sum + item.amount, 0);

      const availableLimit = Math.max(0, card.limit - invoiceTotal);
      const paidKey = `${selectedMonth}_${card.id}`;
      const isPaid = !!state.paidInvoices[paidKey];

      return `
        <article class="bank-card ${getBankThemeClass(card.bank)}">
          <div class="bank-card-top">
            <div>