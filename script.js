document.addEventListener('DOMContentLoaded', () => {
  const STORAGE_KEY = 'finbank_data_v2';
  const CLOUD_API_URL = 'https://script.google.com/macros/s/AKfycbwZZfqxxmT03_Db8PyKZrt70qu7pkmnwOerVLI9YGuMG3SsMXBLkZfc0y_zu6R2Ofr_/exec';

  // Estado inicial com exemplo prático (incluindo Mercado Pago, Fixos e Salário Recorrente)
  const defaultState = {
    cards: [
      { id: 'c1', bank: 'Nubank', alias: 'Roxo Principal', limit: 3500, closeDay: 4, dueDay: 11 },
      { id: 'c2', bank: 'Mercado Pago', alias: 'Visa Mercado Pago', limit: 2200, closeDay: 10, dueDay: 17 }
    ],
    purchases: [
      { id: 'p1', cardId: 'c1', desc: 'Supermercado Mensal', amount: 480.00, installments: 1, startMonth: getCurrentMonthKey() },
      { id: 'p2', cardId: 'c2', desc: 'Compra Parcelada Eletrônico', amount: 600.00, installments: 3, startMonth: getCurrentMonthKey() }
    ],  
    fixedBills: [
      { id: 'f1', desc: 'Internet Fibra', amount: 119.90, day: 10, method: 'BOLETO', cardId: '' },
      { id: 'f2', desc: 'Streaming / Assinatura', amount: 39.90, day: 15, method: 'CARD', cardId: 'c1' }
    ],
    incomes: [
      { id: 'i1', type: 'Salário Fixo', desc: 'Salário Mensal', amount: 3200.00, recurring: true, month: getCurrentMonthKey() }
    ],
    paidInvoices: {}, // chave: "YYYY-MM_cardId": true
    paidBoletos: {}   // chave: "YYYY-MM_fixedId": true
  };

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
      if (!raw) return JSON.parse(JSON.stringify(defaultState));
      return normalizeState(JSON.parse(raw));
    } catch {
      return JSON.parse(JSON.stringify(defaultState));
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
      state = {
        cards: [],
        purchases: [],
        fixedBills: [],
        incomes: [],
        paidInvoices: {},
        paidBoletos: {}
      };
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
    // Rendas ativas no mês
    const activeIncomes = state.incomes.filter(inc => {
      if (inc.recurring) return monthDiff(inc.month, monthKey) >= 0;
      return inc.month === monthKey;
    });
    const totalIncome = activeIncomes.reduce((acc, item) => acc + item.amount, 0);

    // Lançamentos de cartão no mês (parcelas + fixos no cartão)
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

    // Fixos em Boleto/Pix
    const boletoBills = state.fixedBills.filter(f => f.method === 'BOLETO');
    const totalBoletos = boletoBills.reduce((acc, b) => acc + b.amount, 0);

    // Total de faturas de todos os cartões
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

    // Resumo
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

    // Renderizar Cartões
    renderCards(data.monthCardItems);

    // Renderizar Cobranças Fixas
    renderFixedBills();

    // Renderizar Ganhos
    renderIncomes(data.activeIncomes);

    // Renderizar Tabela de Lançamentos nas Faturas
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

    // Eventos dinâmicos dos cartões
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
    const totalFixed = state.fixedBills.reduce((acc, f) => acc + f.amount, 0);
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
      const isPaid = !!state.paidBoletos[boletoKey];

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
          <button type="button" class="btn-icon" data-delete-income="${inc.id}" title="Remover ganho">&#10005;</button>
        </div>
      </li>
    `).join('');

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
    const lines = ['TIPO;ID;CAMPO1;CAMPO2;VALOR;EXTRA1;EXTRA2;EXTRA3'];

    state.cards.forEach(c => {
      lines.push(`CARTAO;${c.id};${c.bank};${c.alias};${String(c.limit).replace('.', ',')};${c.closeDay};${c.dueDay};`);
    });

    state.purchases.forEach(p => {
      lines.push(`COMPRA;${p.id};${p.cardId};${p.desc};${String(p.amount).replace('.', ',')};${p.installments};${p.startMonth};`);
    });

    state.fixedBills.forEach(f => {
      lines.push(`FIXO;${f.id};${f.desc};${f.method};${String(f.amount).replace('.', ',')};${f.day};${f.cardId};`);
    });

    state.incomes.forEach(i => {
      lines.push(`GANHO;${i.id};${i.type};${i.desc};${String(i.amount).replace('.', ',')};${i.recurring ? 'SIM' : 'NAO'};${i.month};`);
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
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target.result.replace(/^\uFEFF/, '');
      const rows = text.split(/\r?\n/).filter(r => r.trim() !== '');

      const imported = {
        cards: [],
        purchases: [],
        fixedBills: [],
        incomes: [],
        paidInvoices: state.paidInvoices,
        paidBoletos: state.paidBoletos
      };

      rows.slice(1).forEach(line => {
        const cols = line.split(';');
        const tipo = cols[0];
        const val = parseFloat((cols[4] || '0').replace(',', '.'));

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

  // Inicializa a interface e sincroniza com a nuvem
  renderAll();
  loadStateFromCloud();
});