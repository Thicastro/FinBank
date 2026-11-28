document.addEventListener('DOMContentLoaded', () => {
  const STORAGE_KEY = 'finbank_data_v2';
  const CLOUD_API_URL = 'https://script.google.com/macros/s/AKfycbwZZfqxxmT03_Db8PyKZrt70qu7pkmnwOerVLI9YGuMG3SsMXBLkZfc0y_zu6R2Ofr_/exec';

  let state = getEmptyState();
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
    if (!startKey || !targetKey) return 0;
    const [sy, sm] = startKey.split('-').map(Number);
    const [ty, tm] = targetKey.split('-').map(Number);
    return (ty - sy) * 12 + (tm - sm);
  }

  function formatMonthLabel(monthKey) {
    const [y, m] = monthKey.split('-').map(Number);
    const date = new Date(y, m - 1, 1);
    return date.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  }

  function roundMoney(val) {
    const num = Number(String(val ?? 0).replace(',', '.'));
    if (!Number.isFinite(num)) return 0;
    return Math.round((num + Number.EPSILON) * 100) / 100;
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
      paidBoletos: {}
    };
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
        installments: Math.max(1, parseInt(p.installments, 10) || 1)
      })) : [],
      fixedBills: Array.isArray(safe.fixedBills) ? safe.fixedBills.map(f => ({
        ...f,
        amount: roundMoney(f.amount),
        day: parseInt(f.day, 10) || 1
      })) : [],
      incomes: Array.isArray(safe.incomes) ? safe.incomes.map(i => ({
        ...i,
        amount: roundMoney(i.amount),
        recurring: Boolean(i.recurring)
      })) : [],
      paidInvoices: safe.paidInvoices && typeof safe.paidInvoices === 'object' ? safe.paidInvoices : {},
      paidBoletos: safe.paidBoletos && typeof safe.paidBoletos === 'object' ? safe.paidBoletos : {}
    };
  }

  function loadLocalState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return getEmptyState();
      return normalizeState(JSON.parse(raw));
    } catch {
      return getEmptyState();
    }
  }

  function setSyncStatus(text, isError = false) {
    let badge = document.getElementById('cloudSyncStatus');
    const brandContainer = document.querySelector('.brand');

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

  async function loadStateFromCloud() {
    if (!CLOUD_API_URL || CLOUD_API_URL.includes('COLE_AQUI')) {
      setSyncStatus('Modo local');
      return;
    }

    setSyncStatus('Sincronizando com a nuvem...');
    try {
      const sep = CLOUD_API_URL.includes('?') ? '&' : '?';
      const urlWithCacheBust = `${CLOUD_API_URL}${sep}_ts=${Date.now()}`;
      const response = await fetch(urlWithCacheBust, {
        method: 'GET',
        redirect: 'follow',
        cache: 'no-store'
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const text = await response.text();
      const cloudData = JSON.parse(text);

      if (cloudData && typeof cloudData === 'object') {
        state = normalizeState(cloudData);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        renderAll();
        setSyncStatus('Sincronizado');
      }
    } catch (err) {
      console.error('Falha ao carregar dados da nuvem:', err);
      setSyncStatus('Offline / cache local (verifique permissões do script)', true);
    }
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));

    if (CLOUD_API_URL && !CLOUD_API_URL.includes('COLE_AQUI')) {
      setSyncStatus('Salvando na nuvem...');
      fetch(CLOUD_API_URL, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(state)
      })
        .then(() => {
          setTimeout(() => setSyncStatus('Salvo na nuvem'), 600);
        })
        .catch(err => {
          console.error('Erro ao salvar na nuvem:', err);
          setSyncStatus('Erro ao enviar para a nuvem', true);
        });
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

  // Tela de Dados e Planilha (fixa à esquerda, abre ao clicar)
  const btnToggleDataMenu = document.getElementById('btnToggleDataMenu');
  const btnCloseDataMenu = document.getElementById('btnCloseDataMenu');
  const dataActionsDrawer = document.getElementById('dataActionsDrawer');

  function setDataDrawerOpen(open) {
    if (!btnToggleDataMenu || !dataActionsDrawer) return;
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
      limit: roundMoney(document.getElementById('cardLimit').value),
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
      amount: roundMoney(document.getElementById('purchaseAmount').value),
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
      amount: roundMoney(document.getElementById('fixedAmount').value),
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
      amount: roundMoney(document.getElementById('incomeAmount').value),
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

  // Zerar dados via pop-up (modal) de confirmação irreversível
  document.getElementById('btnResetDemo').addEventListener('click', () => {
    setDataDrawerOpen(false);
    openModal('modalResetConfirm');
  });

  document.getElementById('btnCancelReset').addEventListener('click', () => {
    closeModal('modalResetConfirm');
  });

  document.getElementById('btnConfirmReset').addEventListener('click', () => {
    state = getEmptyState();
    saveState();
    renderAll();
    closeModal('modalResetConfirm');
  });

  // Popular selects de cartões
  function populateCardSelects() {
    const purchaseSelect = document.getElementById('purchaseCardId');
    const fixedCardSelect = document.getElementById('fixedCardId');
    const filterSelect = document.getElementById('filterCardSelect');
    const currentFilter = filterSelect.value;

    const optionsHtml = state.cards.map(c =>
      `<option value="${c.id}">${c.bank} • ${c.alias}</option>`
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
    const totalIncome = roundMoney(
      activeIncomes.reduce((acc, item) => acc + roundMoney(item.amount), 0)
    );

    const monthCardItems = [];
    state.purchases.forEach(p => {
      const diff = monthDiff(p.startMonth, monthKey);
      const installments = Math.max(1, parseInt(p.installments, 10) || 1);
      if (diff >= 0 && diff < installments) {
        const parcelaVal = roundMoney(roundMoney(p.amount) / installments);
        monthCardItems.push({
          id: p.id,
          sourceType: 'PURCHASE',
          cardId: p.cardId,
          desc: p.desc,
          installmentLabel: installments > 1 ? `${diff + 1}/${installments}` : 'À vista',
          amount: parcelaVal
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
          amount: roundMoney(f.amount)
        });
      }
    });

    const boletoBills = state.fixedBills.filter(f => f.method === 'BOLETO');
    const totalBoletos = roundMoney(
      boletoBills.reduce((acc, b) => acc + roundMoney(b.amount), 0)
    );
    const totalInvoices = roundMoney(
      monthCardItems.reduce((acc, item) => acc + roundMoney(item.amount), 0)
    );

    return {
      activeIncomes,
      totalIncome,
      monthCardItems,
      boletoBills,
      totalBoletos,
      totalInvoices,
      totalCommitted: roundMoney(totalInvoices + totalBoletos)
    };
  }

  // Renderização completa
  function renderAll() {
    document.getElementById('currentMonthLabel').textContent = formatMonthLabel(selectedMonth);
    populateCardSelects();

    const data = getMonthData(selectedMonth);
    const freeBalance = roundMoney(data.totalIncome - data.totalCommitted);
    const pct = data.totalIncome > 0
      ? Math.min(100, Math.round((data.totalCommitted / data.totalIncome) * 100))
      : 0;

    document.getElementById('totalIncomeValue').textContent = formatBRL(data.totalIncome);
    document.getElementById('totalExpenseValue').textContent = formatBRL(data.totalCommitted);
    document.getElementById('expenseDetailText').textContent =
      `Faturas: ${formatBRL(data.totalInvoices)} | Boletos Fixos: ${formatBRL(data.totalBoletos)}`;

    const freeEl = document.getElementById('freeBalanceValue');
    freeEl.textContent = formatBRL(freeBalance);
    freeEl.style.color = freeBalance >= 0 ? 'var(--success)' : 'var(--danger)';

    const barEl = document.getElementById('commitmentBar');
    barEl.style.width = `${pct}%`;
    barEl.style.backgroundColor = pct > 85 ? 'var(--danger)' : pct > 65 ? 'var(--warning)' : 'var(--success)';
    document.getElementById('commitmentText').textContent = `${pct}% da renda comprometida neste mês`;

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
      const invoiceTotal = roundMoney(
        monthCardItems
          .filter(item => item.cardId === card.id)
          .reduce((sum, item) => sum + roundMoney(item.amount), 0)
      );

      const availableLimit = roundMoney(Math.max(0, roundMoney(card.limit) - invoiceTotal));
      const paidKey = `${selectedMonth}_${card.id}`;
      const isPaid = Boolean(state.paidInvoices[paidKey]);

      return `
        <article class="bank-card ${getBankThemeClass(card.bank)}">
          <div class="bank-card-top">
            <div>
              <div class="bank-name">${card.bank}</div>
              <div class="card-alias">${card.alias}</div>
            </div>
            <button type="button" class="btn-icon" data-delete-card="${card.id}" title="Excluir cartão">&#128465;</button>
          </div>

          <div class="card-invoice-box">
            <span>Fatura de ${formatMonthLabel(selectedMonth)}</span>
            <strong>${formatBRL(invoiceTotal)}</strong>
            <span>Limite disponível: ${formatBRL(availableLimit)} de ${formatBRL(card.limit)}</span>
          </div>

          <div class="bank-card-footer">
            <span>Fecha dia ${card.closeDay} • Vence dia ${card.dueDay}</span>
            <button type="button" class="status-pill ${isPaid ? 'status-paid' : 'status-open'}" data-toggle-invoice="${paidKey}">
              ${isPaid ? 'Fatura Paga' : 'Fatura Aberta'}
            </button>
          </div>
        </article>
      `;
    }).join('');

    grid.querySelectorAll('[data-toggle-invoice]').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-toggle-invoice');
        state.paidInvoices[key] = !state.paidInvoices[key];
        saveState();
        renderAll();
      });
    });

    grid.querySelectorAll('[data-delete-card]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-delete-card');
        if (confirm('Excluir este cartão e seus lançamentos vinculados?')) {
          state.cards = state.cards.filter(c => c.id !== id);
          state.purchases = state.purchases.filter(p => p.cardId !== id);
          state.fixedBills = state.fixedBills.filter(f => f.cardId !== id);
          saveState();
          renderAll();
        }
      });
    });
  }

  function renderFixedBills() {
    const list = document.getElementById('fixedList');
    const totalFixed = roundMoney(
      state.fixedBills.reduce((acc, f) => acc + roundMoney(f.amount), 0)
    );
    document.getElementById('fixedTotalBadge').textContent = formatBRL(totalFixed);

    if (state.fixedBills.length === 0) {
      list.innerHTML = `<li class="empty-state">Nenhuma cobrança fixa cadastrada.</li>`;
      return;
    }

    list.innerHTML = state.fixedBills.map(f => {
      const card = state.cards.find(c => c.id === f.cardId);
      const methodLabel = f.method === 'CARD'
        ? `Cartão: ${card ? `${card.bank} (${card.alias})` : 'Removido'}`
        : `Boleto / Pix • Dia ${f.day}`;

      const boletoKey = `${selectedMonth}_${f.id}`;
      const isPaid = Boolean(state.paidBoletos[boletoKey]);

      return `
        <li class="item-row">
          <div class="item-info">
            <strong>${f.desc}</strong>
            <small>${methodLabel}</small>
          </div>
          <div class="item-right">
            <strong>${formatBRL(f.amount)}</strong>
            ${f.method === 'BOLETO' ? `
              <button type="button" class="status-pill ${isPaid ? 'status-paid' : 'status-open'}" data-toggle-boleto="${boletoKey}">
                ${isPaid ? 'Pago' : 'Pagar'}
              </button>
            ` : `<span class="badge">Na Fatura</span>`}
            <button type="button" class="btn-icon" data-edit-fixed="${f.id}" title="Editar valor/descrição">&#9998;</button>
            <button type="button" class="btn-icon" data-delete-fixed="${f.id}" title="Remover">&#10005;</button>
          </div>
        </li>
      `;
    }).join('');

    list.querySelectorAll('[data-toggle-boleto]').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-toggle-boleto');
        state.paidBoletos[key] = !state.paidBoletos[key];
        saveState();
        renderAll();
      });
    });

    list.querySelectorAll('[data-edit-fixed]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-edit-fixed');
        const bill = state.fixedBills.find(f => f.id === id);
        if (!bill) return;
        const newDesc = prompt('Descrição da cobrança fixa:', bill.desc);
        if (newDesc === null) return;
        const newValRaw = prompt('Novo valor (ex.: 119.90):', String(bill.amount));
        if (newValRaw === null) return;
        const newAmount = roundMoney(newValRaw);
        if (!newDesc.trim() || newAmount <= 0) {
          alert('Informe uma descrição válida e um valor maior que zero.');
          return;
        }
        bill.desc = newDesc.trim();
        bill.amount = newAmount;
        saveState();
        renderAll();
      });
    });

    list.querySelectorAll('[data-delete-fixed]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-delete-fixed');
        state.fixedBills = state.fixedBills.filter(f => f.id !== id);
        saveState();
        renderAll();
      });
    });
  }

  function renderIncomes(activeIncomes) {
    const list = document.getElementById('incomeList');
    document.getElementById('incomeCountBadge').textContent = `${activeIncomes.length} entrada(s)`;

    if (activeIncomes.length === 0) {
      list.innerHTML = `<li class="empty-state">Nenhuma renda registrada para este mês.</li>`;
      return;
    }

    list.innerHTML = activeIncomes.map(inc => `
      <li class="item-row">
        <div class="item-info">
          <strong>${inc.desc}</strong>
          <small>${inc.type} • ${inc.recurring ? 'Recorrente todo mês' : 'Apenas este mês'}</small>
        </div>
        <div class="item-right">
          <strong style="color: var(--success)">${formatBRL(inc.amount)}</strong>
          <button type="button" class="btn-icon" data-edit-income="${inc.id}" title="Editar valor/descrição">&#9998;</button>
          <button type="button" class="btn-icon" data-delete-income="${inc.id}" title="Remover ganho">&#10005;</button>
        </div>
      </li>
    `).join('');

    list.querySelectorAll('[data-edit-income]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-edit-income');
        const inc = state.incomes.find(i => i.id === id);
        if (!inc) return;
        const newDesc = prompt('Descrição do ganho:', inc.desc);
        if (newDesc === null) return;
        const newValRaw = prompt('Novo valor (ex.: 2663.32):', String(inc.amount));
        if (newValRaw === null) return;
        const newAmount = roundMoney(newValRaw);
        if (!newDesc.trim() || newAmount <= 0) {
          alert('Informe uma descrição válida e um valor maior que zero.');
          return;
        }
        inc.desc = newDesc.trim();
        inc.amount = newAmount;
        saveState();
        renderAll();
      });
    });

    list.querySelectorAll('[data-delete-income]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-delete-income');
        state.incomes = state.incomes.filter(i => i.id !== id);
        saveState();
        renderAll();
      });
    });
  }

  function renderPurchasesTable(monthCardItems) {
    const tbody = document.getElementById('purchasesTableBody');
    const filter = document.getElementById('filterCardSelect').value;
    const filtered = filter === 'ALL'
      ? monthCardItems
      : monthCardItems.filter(item => item.cardId === filter);

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" class="empty-state">Nenhum lançamento na fatura deste mês.</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered.map(item => {
      const card = state.cards.find(c => c.id === item.cardId);
      const cardName = card ? `${card.bank} • ${card.alias}` : 'Cartão';

      return `
        <tr>
          <td>${item.desc}</td>
          <td>${cardName}</td>
          <td>${item.installmentLabel}</td>
          <td><strong>${formatBRL(item.amount)}</strong></td>
          <td>
            ${item.sourceType === 'PURCHASE'
              ? `<button type="button" class="btn btn-ghost btn-sm" data-delete-purchase="${item.id}">Excluir</button>`
              : `<span class="helper-text">Gerenciado em Fixos</span>`
            }
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('[data-delete-purchase]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-delete-purchase');
        state.purchases = state.purchases.filter(p => p.id !== id);
        saveState();
        renderAll();
      });
    });
  }

  // Exportação para Excel (.csv com BOM UTF-8 e separador ;)
  document.getElementById('btnExportCsv').addEventListener('click', () => {
    setDataDrawerOpen(false);
    const lines = ['TIPO;ID;CAMPO1;CAMPO2;VALOR;EXTRA1;EXTRA2;EXTRA3'];

    state.cards.forEach(c => {
      lines.push(`CARTAO;${c.id};${c.bank};${c.alias};${String(roundMoney(c.limit)).replace('.', ',')};${c.closeDay};${c.dueDay};`);
    });

    state.purchases.forEach(p => {
      lines.push(`COMPRA;${p.id};${p.cardId};${p.desc};${String(roundMoney(p.amount)).replace('.', ',')};${p.installments};${p.startMonth};`);
    });

    state.fixedBills.forEach(f => {
      lines.push(`FIXO;${f.id};${f.desc};${f.method};${String(roundMoney(f.amount)).replace('.', ',')};${f.day};${f.cardId};`);
    });

    state.incomes.forEach(i => {
      lines.push(`GANHO;${i.id};${i.type};${i.desc};${String(roundMoney(i.amount)).replace('.', ',')};${i.recurring ? 'SIM' : 'NAO'};${i.month};`);
    });

    const csvContent = '\uFEFF' + lines.join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `controle_financeiro_${selectedMonth}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  });

  // Importação do Excel (.csv)
  document.getElementById('inputImportCsv').addEventListener('change', (e) => {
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
            startMonth: cols[6] || selectedMonth
          });
        } else if (tipo === 'FIXO') {
          imported.fixedBills.push({
            id: cols[1],
            desc: cols[2],
            method: cols[3] || 'BOLETO',
            amount: val,
            day: parseInt(cols[5], 10) || 10,
            cardId: cols[6] || ''
          });
        } else if (tipo === 'GANHO') {
          imported.incomes.push({
            id: cols[1],
            type: cols[2],
            desc: cols[3],
            amount: val,
            recurring: cols[5] === 'SIM',
            month: cols[6] || selectedMonth
          });
        }
      });

      state = imported;
      saveState();
      renderAll();
      alert('Planilha importada com sucesso!');
      e.target.value = '';
    };
    reader.readAsText(file, 'UTF-8');
  });

  // Inicializa com cache local e já busca os dados frescos do Google Sheets
  state = loadLocalState();
  renderAll();
  loadStateFromCloud();
});