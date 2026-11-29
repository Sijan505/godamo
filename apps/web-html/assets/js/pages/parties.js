/**
 * Parties: customers and suppliers, their ledger (always calculated from
 * entries), credit limits, special prices, payment reminders, opening
 * balances, and the credit-approval queue.
 */
import {
  apiFetch,
  badge,
  combobox,
  createList,
  dateCell,
  debounce,
  drCr,
  errMsg,
  esc,
  field,
  formDialog,
  go,
  has,
  icon,
  invoiceNo,
  invoicePayBadge,
  loadInto,
  money,
  mountTabs,
  nepalTodayISO,
  num,
  openPdf,
  pageHead,
  param,
  partyPicker,
  priceTiers,
  qs,
  searchProducts,
  statusBadge,
  table,
  titleCase,
  toast,
  viewDialog,
} from '../kit.js';

const TYPES = [
  ['CUSTOMER', 'Customer'],
  ['SUPPLIER', 'Supplier'],
  ['BOTH', 'Customer & supplier'],
];
const typeLabel = (t) => TYPES.find(([k]) => k === t)?.[1] ?? t;
const isCustomer = (p) => p.type !== 'SUPPLIER';
const isSupplier = (p) => p.type !== 'CUSTOMER';
const canWrite = (me) => has(me, 'OWNER', 'MANAGER', 'OFFICE');

export function renderParties(main, me) {
  const id = param('id');
  if (id) return renderPartyDetail(main, me, id);

  main.innerHTML = `<div class="page-inner">
    ${pageHead('Parties', 'Customers and suppliers, balances and credit control', canWrite(me) ? `<button type="button" class="btn btn-primary" id="new-party">${icon('Plus')} New party</button>` : '')}
    <div class="card"><div class="card-content"><div id="pa-tabs"></div></div></div>
  </div>`;
  let list;
  mountTabs(
    main.querySelector('#pa-tabs'),
    [
      { id: 'parties', label: 'All parties' },
      { id: 'approvals', label: 'Credit approvals' },
    ],
    (tab, panel) => {
      if (tab === 'approvals') return approvalsTab(panel, me);
      const filter = { isActive: true };
      panel.innerHTML = `<form class="toolbar">
          <div class="field grow"><label class="label" for="pa-search">Search</label><input class="input" id="pa-search" type="search" placeholder="Name, phone or PAN" /></div>
          ${field({ name: 'type', label: 'Type', options: [['', 'All'], ['CUSTOMER', 'Customers'], ['SUPPLIER', 'Suppliers']] })}
          ${field({ name: 'isActive', label: 'Show', options: [['true', 'Active'], ['false', 'Inactive'], ['', 'All']], value: 'true' })}
        </form><div id="pa-list"></div>`;
      panel.querySelector('#pa-search').addEventListener(
        'input',
        debounce((e) => {
          filter.search = e.target.value.trim() || undefined;
          list.reset();
        }, 300),
      );
      panel.querySelector('form').addEventListener('change', (e) => {
        if (['type', 'isActive'].includes(e.target.name)) {
          filter[e.target.name] = e.target.value || undefined;
          list.reset();
        }
      });
      list = createList(panel.querySelector('#pa-list'), {
        fetch: ({ page, limit }) => apiFetch(`/parties${qs({ ...filter, page, limit })}`),
        head: '<th>Party</th><th>Type</th><th>Phone</th><th>PAN/VAT</th><th>Price tier</th><th class="text-right">Credit limit</th><th class="text-right">Credit days</th>',
        row: (p) => `<td class="wrap"><span class="font-medium">${esc(p.name)}</span>${p.ownerName ? `<span class="sub">${esc(p.ownerName)}</span>` : ''}${p.isActive ? '' : ' ' + badge('Inactive', 'outline')}</td>
          <td>${badge(typeLabel(p.type), p.type === 'SUPPLIER' ? 'outline' : 'secondary')}</td>
          <td>${esc(p.phone ?? '–')}</td><td class="num">${esc(p.panVatNo ?? '–')}</td><td>${esc(p.priceTier?.name ?? '–')}</td>
          <td class="text-right num">${isCustomer(p) ? (Number(p.creditLimit) ? money(p.creditLimit) : '<span class="muted">Cash only</span>') : '–'}</td>
          <td class="text-right">${isCustomer(p) ? p.creditDays : '–'}</td>`,
        empty: 'No parties found.',
        onOpen: (p) => go(`/parties?id=${p.id}`),
      });
      list.reset();
    },
  );
  main.querySelector('#new-party')?.addEventListener('click', () => partyDialog({ onDone: (p) => go(`/parties?id=${p.id}`) }));
}

// ─── Create / edit ──────────────────────────────────────────────────────────

async function partyDialog({ party, onDone } = {}) {
  let tiers = [];
  try {
    tiers = await priceTiers();
  } catch {
    /* tier select will be empty */
  }
  const p = party ?? { type: 'CUSTOMER', creditLimit: 0, creditDays: 0 };
  formDialog({
    title: party ? `Edit ${party.name}` : 'New party',
    wide: true,
    body: `<div class="form-cols">
      ${field({ name: 'type', label: 'Type', options: TYPES, value: p.type, required: true })}
      ${field({ name: 'name', label: 'Business name', value: p.name ?? '', required: true, attrs: 'maxlength="200"' })}
      ${field({ name: 'ownerName', label: 'Owner / contact person', value: p.ownerName ?? '', attrs: 'maxlength="200"' })}
      ${field({ name: 'phone', label: 'Phone', type: 'tel', value: p.phone ?? '', attrs: 'maxlength="20"', hint: 'A 98/97 mobile number enables WhatsApp reminders' })}
      ${field({ name: 'panVatNo', label: 'PAN / VAT no.', value: p.panVatNo ?? '', attrs: 'inputmode="numeric" maxlength="9"', hint: '9 digits' })}
      ${field({ name: 'address', label: 'Address', value: p.address ?? '', attrs: 'maxlength="300"' })}
    </div>
    <div class="form-cols three" data-customer>
      ${field({ name: 'priceTierId', label: 'Price tier', options: [['', '– None –'], ...tiers.map((t) => [t.id, t.name])], value: p.priceTierId ?? '' })}
      ${field({ name: 'creditLimit', label: 'Credit limit (Rs)', type: 'number', value: Number(p.creditLimit) || 0, attrs: 'min="0" step="0.01"', hint: '0 = cash only' })}
      ${field({ name: 'creditDays', label: 'Credit days', type: 'number', value: p.creditDays ?? 0, attrs: 'min="0" step="1"' })}
    </div>`,
    onOpen: ({ form }) => {
      const sync = () => {
        const cust = form.elements.type.value !== 'SUPPLIER';
        form.querySelector('[data-customer]').hidden = !cust;
      };
      form.elements.type.addEventListener('change', sync);
      sync();
    },
    onSubmit: async (v) => {
      if (!v.name) throw new Error('Enter the business name.');
      if (v.panVatNo && !/^\d{9}$/.test(v.panVatNo)) throw new Error('PAN / VAT number must be 9 digits.');
      const body = {
        type: v.type,
        name: v.name,
        ownerName: v.ownerName ?? (party ? null : undefined),
        phone: v.phone ?? (party ? null : undefined),
        panVatNo: v.panVatNo ?? (party ? null : undefined),
        address: v.address ?? (party ? null : undefined),
        priceTierId: v.priceTierId ?? (party ? null : undefined),
        creditLimit: num(v.creditLimit) ?? 0,
        creditDays: num(v.creditDays) ?? 0,
      };
      const saved = party
        ? await apiFetch(`/parties/${party.id}`, { method: 'PATCH', body: JSON.stringify(body) })
        : await apiFetch('/parties', { method: 'POST', body: JSON.stringify(body) });
      toast(party ? 'Party saved.' : `${saved.name} added.`, { type: 'success' });
      onDone?.(saved);
    },
  });
}

// ─── Party detail ───────────────────────────────────────────────────────────

function renderPartyDetail(main, me, id) {
  main.innerHTML = `<div class="page-inner">
    <a href="/parties" data-link class="back-link">${icon('ArrowLeft')} All parties</a>
    <div id="pd-head">${'<div class="skeleton" style="height: 8rem; border-radius: 0.875rem"></div>'}</div>
    <div class="card"><div class="card-content"><div id="pd-tabs"></div></div></div>
  </div>`;
  const head = main.querySelector('#pd-head');
  let party;
  let tabs;

  const load = async () => {
    try {
      party = await apiFetch(`/parties/${id}`);
    } catch (e) {
      head.innerHTML = `<div class="card"><div class="card-content"><p class="field-error">${esc(errMsg(e))}</p></div></div>`;
      return;
    }
    document.title = `${party.name} · Godamo`;
    let credit = null;
    if (isCustomer(party)) credit = await apiFetch(`/parties/${id}/credit`).catch(() => null);
    head.innerHTML = headCard(party, credit, me);
    wireHead();
    if (!tabs) {
      tabs = mountTabs(
        main.querySelector('#pd-tabs'),
        [
          { id: 'ledger', label: 'Ledger' },
          ...(isCustomer(party) ? [{ id: 'invoices', label: 'Invoices' }] : []),
          ...(isSupplier(party) ? [{ id: 'purchases', label: 'Purchases' }] : []),
          { id: 'payments', label: 'Payments' },
          ...(isCustomer(party) ? [{ id: 'prices', label: 'Special prices' }] : []),
        ],
        (tab, panel) => {
          if (tab === 'ledger') ledgerTab(panel, party);
          if (tab === 'invoices') invoicesTab(panel, party, me, load);
          if (tab === 'purchases') purchasesTab(panel, party);
          if (tab === 'payments') paymentsTab(panel, party, me, load);
          if (tab === 'prices') pricesTab(panel, party, me);
        },
        { param: 'view' },
      );
    }
  };

  const reloadAll = () => {
    load().then(() => tabs && tabs.select(tabs.current));
  };

  const wireHead = () => {
    const on = (sel, fn) => head.querySelector(sel)?.addEventListener('click', fn);
    on('[data-edit]', () => partyDialog({ party, onDone: reloadAll }));
    on('[data-active]', async (e) => {
      e.target.closest('button').disabled = true;
      try {
        if (party.isActive) await apiFetch(`/parties/${id}/deactivate`, { method: 'PATCH' });
        else await apiFetch(`/parties/${id}`, { method: 'PATCH', body: JSON.stringify({ isActive: true }) });
        toast(party.isActive ? 'Party deactivated.' : 'Party re-activated.', { type: 'success' });
      } catch (err) {
        toast(errMsg(err), { type: 'error' });
      }
      load();
    });
    on('[data-receive]', async () => {
      const { openReceivePayment } = await import('./payments.js');
      openReceivePayment(me, { party, onDone: reloadAll });
    });
    on('[data-pay]', async () => {
      const { openPaySupplier } = await import('./payments.js');
      openPaySupplier({ party, onDone: reloadAll });
    });
    on('[data-invoice]', async () => {
      const { newInvoiceDialog, openInvoice } = await import('./invoices.js');
      newInvoiceDialog(me, { party, onDone: (inv) => (reloadAll(), openInvoice(inv.id, me, { onChange: reloadAll })) });
    });
    on('[data-reminder]', () => reminderDialog(party));
    on('[data-opening]', () => openingDialog(party, reloadAll));
  };
  load();
}

function headCard(p, credit, me) {
  const bal = Number(p.balance);
  const overdue = Number(p.overdueAmount) > 0;
  const contact = [p.ownerName, p.phone, p.address, p.panVatNo && `PAN ${p.panVatNo}`].filter(Boolean).map(esc).join(' · ');
  return `<div class="card"><div class="card-content" style="display: grid; gap: 1rem">
    <div class="page-head" style="align-items: flex-start">
      <div style="display: grid; gap: 0.25rem">
        <h1 class="page-title">${esc(p.name)}</h1>
        <div class="badges">${badge(typeLabel(p.type))}${p.priceTier ? badge(`Tier: ${p.priceTier.name}`, 'outline') : ''}${p.isActive ? '' : badge('Inactive', 'danger')}</div>
        ${contact ? `<p class="muted" style="font-size: 0.875rem">${contact}</p>` : ''}
      </div>
      <div class="actions">
        ${isCustomer(p) && has(me, 'OWNER', 'MANAGER', 'OFFICE') ? `<button type="button" class="btn btn-outline btn-sm" data-invoice>${icon('FileText')} New invoice</button>` : ''}
        ${isCustomer(p) ? `<button type="button" class="btn btn-outline btn-sm" data-receive>${icon('HandCoins')} Receive</button>` : ''}
        ${isSupplier(p) ? `<button type="button" class="btn btn-outline btn-sm" data-pay>${icon('Wallet')} Pay</button>` : ''}
        ${isCustomer(p) && bal > 0 ? `<button type="button" class="btn btn-outline btn-sm" data-reminder>${icon('MessageCircle')} Reminder</button>` : ''}
        ${has(me, 'OWNER') ? `<button type="button" class="btn btn-ghost btn-sm" data-opening>Opening balance</button>` : ''}
        ${canWrite(me) ? `<button type="button" class="btn btn-ghost btn-sm" data-active>${p.isActive ? 'Deactivate' : 'Re-activate'}</button><button type="button" class="btn btn-primary btn-sm" data-edit>${icon('Pencil')} Edit</button>` : ''}
      </div>
    </div>
    <div class="mini-stats">
      <div class="mini-stat ${bal > 0 ? '' : 'success'}"><p class="k">${bal >= 0 ? 'They owe us' : 'We owe them'}</p><p class="v">${money(Math.abs(bal).toFixed(2))}</p></div>
      ${isCustomer(p) ? `<div class="mini-stat ${overdue ? 'danger' : ''}"><p class="k">Overdue</p><p class="v">${money(p.overdueAmount)}</p><p class="hint">${p.overdueInvoiceCount} bill${p.overdueInvoiceCount === 1 ? '' : 's'}</p></div>` : ''}
      ${credit ? `<div class="mini-stat"><p class="k">Credit limit</p><p class="v">${Number(credit.creditLimit) ? money(credit.creditLimit) : 'Cash only'}</p><p class="hint">${credit.creditDays} credit days</p></div>
        <div class="mini-stat ${Number(credit.available) <= 0 ? 'danger' : 'success'}"><p class="k">Credit available</p><p class="v">${money(credit.available)}</p></div>` : ''}
    </div>
  </div></div>`;
}

const ENTRY_LABELS = {
  OPENING: 'Opening',
  INVOICE: 'Invoice',
  PAYMENT: 'Payment',
  SALES_RETURN: 'Sales return',
  PURCHASE: 'Purchase',
  PURCHASE_PAYMENT: 'Payment made',
  PURCHASE_RETURN: 'Purchase return',
  ADJUSTMENT: 'Adjustment',
};

function ledgerTab(panel, party) {
  const filter = {};
  panel.innerHTML = `<form class="toolbar">
      ${field({ name: 'from', label: 'From', type: 'date' })}
      ${field({ name: 'to', label: 'To', type: 'date' })}
      <div class="actions" style="margin-left: auto"><button type="button" class="btn btn-outline btn-sm" data-pdf>${icon('Printer')} Statement PDF</button></div>
    </form><div id="lg-body"></div>`;
  const body = panel.querySelector('#lg-body');
  const load = () =>
    loadInto(body, () => apiFetch(`/parties/${party.id}/ledger${qs(filter)}`), (s) =>
      table(
        '<th>Date</th><th>Document</th><th>Type</th><th>Narration</th><th class="text-right">Debit</th><th class="text-right">Credit</th><th class="text-right">Balance</th>',
        [
          `<td colspan="6" class="font-medium">Opening balance${s.from ? ` (as at ${esc(s.from)})` : ''}</td><td class="text-right num">${drCr(s.openingBalance)}</td>`,
          ...s.entries.map(
            (e) => `<td class="date-cell"><span class="bs">${esc(e.dateBs)}</span><span class="ad">${esc(e.date)}</span></td>
              <td class="num">${esc(e.documentNo ?? '')}</td><td>${esc(ENTRY_LABELS[e.type] ?? titleCase(e.type))}</td>
              <td class="wrap muted">${esc(e.narration ?? '')}</td>
              <td class="text-right num">${Number(e.debit) ? money(e.debit) : ''}</td>
              <td class="text-right num">${Number(e.credit) ? money(e.credit) : ''}</td>
              <td class="text-right num font-medium">${drCr(e.balance)}</td>`,
          ),
        ],
        {
          foot: `<tr><td colspan="4">Closing balance</td><td class="text-right num">${money(s.totalDebit)}</td><td class="text-right num">${money(s.totalCredit)}</td><td class="text-right num">${drCr(s.closingBalance)}</td></tr>`,
        },
      ) + '<p class="hint">Dr = the party owes us · Cr = we owe the party. Dates in BS, with AD below.</p>',
    );
  panel.querySelector('form').addEventListener('change', (e) => {
    if (['from', 'to'].includes(e.target.name)) {
      filter[e.target.name] = e.target.value || undefined;
      load();
    }
  });
  panel.querySelector('[data-pdf]').addEventListener('click', () => openPdf(`/parties/${party.id}/ledger/pdf${qs(filter)}`, `ledger-${party.name}.pdf`));
  load();
}

function invoicesTab(panel, party, me, onChange) {
  panel.innerHTML = '<div id="pi-list"></div>';
  const list = createList(panel.querySelector('#pi-list'), {
    fetch: ({ page, limit }) => apiFetch(`/invoices${qs({ partyId: party.id, page, limit })}`),
    head: '<th>Invoice</th><th>Date</th><th class="text-right">Total</th><th class="text-right">Outstanding</th><th>Status</th>',
    row: (i) => `<td class="num font-medium">${esc(invoiceNo(i))}</td>${dateCell(i.invoiceDate)}
      <td class="text-right num${i.status === 'CANCELLED' ? ' cell-strike' : ''}">${money(i.total)}</td>
      <td class="text-right num">${i.status === 'CANCELLED' ? '–' : money(i.outstanding)}</td><td>${invoicePayBadge(i)}</td>`,
    empty: 'No invoices for this party yet.',
    onOpen: async (i) => {
      const { openInvoice } = await import('./invoices.js');
      openInvoice(i.id, me, { onChange: () => (list.reload(), onChange()) });
    },
  });
  list.reset();
}

function purchasesTab(panel, party) {
  panel.innerHTML = '<div id="pp-list"></div>';
  createList(panel.querySelector('#pp-list'), {
    fetch: ({ page, limit }) => apiFetch(`/purchases${qs({ supplierId: party.id, page, limit })}`),
    head: '<th>Date</th><th>Supplier bill</th><th>Godown</th><th class="text-right">Total</th><th>Status</th>',
    row: (p) => `${dateCell(p.purchaseDate)}<td class="num font-medium">${esc(p.supplierBillNo)}</td><td>${esc(p.godown.name)}</td>
      <td class="text-right num${p.status === 'CANCELLED' ? ' cell-strike' : ''}">${money(p.total)}</td><td>${statusBadge(p.status)}</td>`,
    empty: 'No purchases from this supplier yet.',
  }).reset();
}

function paymentsTab(panel, party, me, onChange) {
  panel.innerHTML = '<div id="pm-list"></div>';
  const list = createList(panel.querySelector('#pm-list'), {
    fetch: ({ page, limit }) => apiFetch(`/payments${qs({ partyId: party.id, page, limit })}`),
    head: '<th>No.</th><th>Date</th><th>Method</th><th class="text-right">Amount</th><th>Status</th>',
    row: (p) => `<td class="num font-medium">${p.direction === 'OUT' ? 'PV' : 'RC'} ${esc(p.fiscalYear)}-${esc(p.receiptNo)}</td>${dateCell(p.paymentDate)}
      <td>${esc(titleCase(p.method))}${p.chequeStatus ? ' ' + statusBadge(p.chequeStatus) : ''}</td>
      <td class="text-right num${p.status === 'REVERSED' ? ' cell-strike' : ''}">${money(p.amount)}</td><td>${statusBadge(p.status)}</td>`,
    empty: 'No payments yet.',
    onOpen: async (p) => {
      const { openPayment } = await import('./payments.js');
      openPayment(p.id, me, () => (list.reload(), onChange()));
    },
  });
  list.reset();
}

function pricesTab(panel, party, me) {
  const write = canWrite(me);
  panel.innerHTML = `<p class="hint">Special prices override the party’s price tier for one product and unit (per unit, before VAT).</p>
    ${write ? `<div><button type="button" class="btn btn-outline btn-sm" data-add>${icon('Plus')} Add special price</button></div>` : ''}
    <div id="sp-body"></div>`;
  const body = panel.querySelector('#sp-body');
  let rows = [];
  const load = () =>
    loadInto(body, () => apiFetch(`/parties/${party.id}/special-prices`), (data) => {
      rows = data;
      return table(
        `<th>Product</th><th>Unit</th><th class="text-right">Price</th><th>Updated</th>${write ? '<th><span class="sr-only">Actions</span></th>' : ''}`,
        rows.map(
          (r, i) => `<td class="wrap"><span class="font-medium">${esc(r.productName)}</span><span class="sub">${esc(r.sku)}</span></td><td>${esc(r.unitName)}</td>
            <td class="text-right num">${money(r.price)}</td>${dateCell(r.updatedAt)}
            ${write ? `<td><span class="actions"><button type="button" class="btn btn-ghost btn-sm" data-editp="${i}">${icon('Pencil')}<span class="sr-only">Change</span></button><button type="button" class="btn btn-ghost btn-sm" data-rm="${i}">${icon('Trash2')}<span class="sr-only">Remove</span></button></span></td>` : ''}`,
        ),
        { empty: 'No special prices: this party pays its tier prices.' },
      );
    });
  panel.addEventListener('click', async (e) => {
    if (e.target.closest('[data-add]')) specialPriceDialog(party, null, load);
    const ed = e.target.closest('[data-editp]');
    if (ed) specialPriceDialog(party, rows[Number(ed.dataset.editp)], load);
    const rm = e.target.closest('[data-rm]');
    if (rm) {
      const { productId, unitId } = rows[Number(rm.dataset.rm)];
      rm.disabled = true;
      try {
        await apiFetch(`/parties/${party.id}/special-prices/${productId}/${unitId}`, { method: 'DELETE' });
        toast('Special price removed.', { type: 'success' });
        load();
      } catch (err) {
        rm.disabled = false;
        toast(errMsg(err), { type: 'error' });
      }
    }
  });
  load();
}

function specialPriceDialog(party, existing, onDone) {
  let product = null;
  formDialog({
    title: existing ? `Special price · ${existing.productName}` : 'Add special price',
    description: `For <strong>${esc(party.name)}</strong>.`,
    body: `${existing ? '' : `<div class="field"><label class="label" for="sp-prod">Product</label><div id="sp-prod-host"></div></div>
      <div class="field"><label class="label" for="sp-unit">Unit</label><select class="input" id="sp-unit" name="unitId" disabled><option value="">Choose a product first</option></select></div>`}
      ${field({ name: 'price', label: existing ? `Price per ${existing.unitName} (Rs)` : 'Price per unit (Rs, before VAT)', type: 'number', value: existing?.price ?? '', required: true, attrs: 'min="0.01" step="0.01"' })}`,
    onOpen: ({ form }) => {
      if (existing) return;
      combobox(form.querySelector('#sp-prod-host'), {
        search: searchProducts,
        label: (p) => p.name,
        detail: (p) => p.sku,
        inputId: 'sp-prod',
        onSelect: (p) => {
          product = p;
          const sel = form.querySelector('#sp-unit');
          sel.disabled = !p;
          sel.innerHTML = p ? p.units.map((u) => `<option value="${u.id}"${u.isDefaultSale ? ' selected' : ''}>${esc(u.name)}</option>`).join('') : '<option value="">Choose a product first</option>';
        },
      });
    },
    onSubmit: async (v) => {
      const productId = existing?.productId ?? product?.id;
      const unitId = existing?.unitId ?? v.unitId;
      if (!productId || !unitId) throw new Error('Choose the product and unit.');
      if (!(Number(v.price) > 0)) throw new Error('Enter a price above 0.');
      await apiFetch(`/parties/${party.id}/special-prices`, { method: 'PUT', body: JSON.stringify([{ productId, unitId, price: Number(v.price) }]) });
      toast('Special price saved.', { type: 'success' });
      onDone?.();
    },
  });
}

async function reminderDialog(party) {
  const dlg = viewDialog({ title: `Payment reminder · ${party.name}`, wide: false });
  try {
    const r = await apiFetch(`/parties/${party.id}/reminder`);
    if (!r.message) return dlg.setBody('<p class="muted">Nothing is outstanding, so there is nothing to remind.</p>');
    dlg.setBody(`<div class="note-box" lang="ne" id="rm-text">${esc(r.message)}</div>
      ${r.whatsappNote ? `<p class="hint">${esc(r.whatsappNote)}</p>` : ''}
      <div class="dialog-foot">
        <button type="button" class="btn btn-outline" data-copy>${icon('Copy')} Copy text</button>
        ${r.whatsappUrl ? `<a class="btn btn-primary" href="${esc(r.whatsappUrl)}" target="_blank" rel="noopener noreferrer">${icon('MessageCircle')} Send on WhatsApp</a>` : ''}
      </div>`);
    dlg.root.querySelector('[data-copy]').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(r.message);
        toast('Reminder copied.', { type: 'success' });
      } catch {
        toast('Could not copy; select the text and copy it.', { type: 'error' });
      }
    });
  } catch (e) {
    dlg.setError(errMsg(e));
  }
}

function openingDialog(party, onDone) {
  formDialog({
    title: `Opening balance · ${party.name}`,
    description: 'The balance carried over from before Godamo. It can be set once per party.',
    body: `<div class="form-cols">
      ${field({ name: 'type', label: 'Who owes whom', options: [['RECEIVABLE', 'They owe us'], ['PAYABLE', 'We owe them']], value: isCustomer(party) ? 'RECEIVABLE' : 'PAYABLE', required: true })}
      ${field({ name: 'amount', label: 'Amount (Rs)', type: 'number', required: true, attrs: 'min="0.01" step="0.01"' })}
      ${field({ name: 'asOfDate', label: 'As of date (AD)', type: 'date', required: true, value: nepalTodayISO(), hint: 'Usually the day before the fiscal year starts (Asar end)' })}
    </div>`,
    onSubmit: async (v) => {
      if (!(Number(v.amount) > 0)) throw new Error('Enter the amount.');
      if (!v.asOfDate) throw new Error('Enter the date.');
      await apiFetch(`/parties/${party.id}/opening-balance`, { method: 'POST', body: JSON.stringify({ type: v.type, amount: Number(v.amount), asOfDate: v.asOfDate }) });
      toast('Opening balance set.', { type: 'success' });
      onDone?.();
    },
  });
}

// ─── Credit approvals ───────────────────────────────────────────────────────

function approvalsTab(panel, me) {
  const canDecide = has(me, 'OWNER', 'MANAGER');
  const canRequest = has(me, 'OFFICE', 'MANAGER');
  let status = 'PENDING';
  panel.innerHTML = `<form class="toolbar">
      ${field({ name: 'status', label: 'Status', options: [['PENDING', 'Waiting'], ['APPROVED', 'Approved'], ['REJECTED', 'Rejected'], ['USED', 'Used'], ['', 'All']], value: 'PENDING' })}
      ${canRequest ? `<div class="actions" style="margin-left: auto"><button type="button" class="btn btn-primary" data-request>${icon('BadgeCheck')} Request approval</button></div>` : ''}
    </form>
    <p class="hint">An approval lets one invoice go over the party’s credit limit (or past overdue bills). It is valid until the end of the day it was requested. Managers may approve below Rs 50,000 (not their own requests); the owner can approve any amount.</p>
    <div id="ap-list"></div>`;
  const list = createList(panel.querySelector('#ap-list'), {
    fetch: ({ page, limit }) => apiFetch(`/credit-approvals${qs({ status, page, limit })}`),
    head: `<th>Requested</th><th>Party</th><th class="text-right">Up to</th><th>Reason</th><th>By</th><th>Status</th>${canDecide ? '<th><span class="sr-only">Decide</span></th>' : ''}`,
    row: (a) => `${dateCell(a.createdAt)}<td class="cell-name">${esc(a.party.name)}<span class="sub">Limit ${money(a.party.creditLimit)}</span></td>
      <td class="text-right num font-medium">${money(a.amount)}</td><td class="wrap">${esc(a.reason)}${a.decisionNote ? `<span class="sub">Note: ${esc(a.decisionNote)}</span>` : ''}</td>
      <td>${esc(a.requestedBy?.name ?? '')}${a.approvedBy ? `<span class="sub">Decided: ${esc(a.approvedBy.name)}</span>` : ''}</td>
      <td>${a.expired && (a.status === 'PENDING' || a.status === 'APPROVED') ? badge('Expired', 'outline') : statusBadge(a.status)}</td>
      ${canDecide ? `<td>${a.status === 'PENDING' && !a.expired ? `<span class="actions"><button type="button" class="btn btn-success btn-sm" data-approve="${a.id}">${icon('Check')} Approve</button><button type="button" class="btn btn-ghost btn-sm" data-reject="${a.id}">Reject</button></span>` : ''}</td>` : ''}`,
    empty: status === 'PENDING' ? 'No requests waiting.' : 'No requests.',
  });
  panel.querySelector('[name=status]').addEventListener('change', (e) => {
    status = e.target.value || undefined;
    list.reset();
  });
  panel.addEventListener('click', (e) => {
    const ap = e.target.closest('[data-approve]');
    const rj = e.target.closest('[data-reject]');
    const target = ap ?? rj;
    if (target) {
      const approve = !!ap;
      formDialog({
        title: approve ? 'Approve credit?' : 'Reject request?',
        submitLabel: approve ? 'Approve' : 'Reject',
        submitClass: approve ? 'btn-success' : 'btn-danger',
        body: field({ name: 'note', label: 'Note', type: 'textarea', attrs: 'maxlength="500"' }),
        onSubmit: async (v) => {
          await apiFetch(`/credit-approvals/${target.dataset[approve ? 'approve' : 'reject']}/${approve ? 'approve' : 'reject'}`, { method: 'POST', body: JSON.stringify({ note: v.note }) });
          toast(approve ? 'Approved. The office can now issue the invoice.' : 'Request rejected.', { type: 'success' });
          list.reload();
        },
      });
    }
    if (e.target.closest('[data-request]')) {
      let party = null;
      formDialog({
        title: 'Request credit approval',
        description: 'Ask the owner to allow one invoice over this party’s credit limit today.',
        body: `<div class="field"><label class="label" for="ap-party">Customer</label><div id="ap-party-host"></div></div>
          <div id="ap-credit"></div>
          ${field({ name: 'amount', label: 'Largest invoice total to allow (Rs)', type: 'number', required: true, attrs: 'min="0.01" step="0.01"' })}
          ${field({ name: 'reason', label: 'Reason', type: 'textarea', required: true })}`,
        onOpen: ({ form }) => {
          partyPicker(form.querySelector('#ap-party-host'), 'CUSTOMER', async (p) => {
            party = p;
            const box = form.querySelector('#ap-credit');
            box.innerHTML = '';
            if (!p) return;
            try {
              const c = await apiFetch(`/parties/${p.id}/credit`);
              box.innerHTML = `<div class="note-box">Balance ${money(c.balance)} · Limit ${money(c.creditLimit)} · Available ${money(c.available)}</div>`;
            } catch {
              /* hint only */
            }
          }, { inputId: 'ap-party' });
        },
        onSubmit: async (v) => {
          if (!party) throw new Error('Choose the customer.');
          if (!v.reason || v.reason.length < 3) throw new Error('Write a reason (at least 3 characters).');
          await apiFetch('/credit-approvals', { method: 'POST', body: JSON.stringify({ partyId: party.id, amount: num(v.amount), reason: v.reason }) });
          toast('Request sent to the owner.', { type: 'success' });
          list.reset();
        },
      });
    }
  });
  list.reset();
}
