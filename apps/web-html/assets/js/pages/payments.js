/**
 * Payments: receive from customers (allocated to bills, or oldest first),
 * pay suppliers, track cheques (cleared / bounced), reverse mistakes,
 * print receipts and verify salesmen's cash handovers.
 */
import {
  METHODS,
  apiFetch,
  badge,
  createList,
  dateCell,
  dateText,
  drCr,
  errMsg,
  esc,
  facts,
  field,
  formDialog,
  has,
  icon,
  invoiceNo,
  methodLabel,
  money,
  mountTabs,
  num,
  openPdf,
  pageHead,
  partyPicker,
  qs,
  reasonDialog,
  receiptNo,
  statusBadge,
  table,
  toast,
  totalsBlock,
  viewDialog,
} from '../kit.js';

export function renderPayments(main, me) {
  main.innerHTML = `<div class="page-inner">
    ${pageHead(
      'Payments',
      'Money received from customers and paid to suppliers',
      `<button type="button" class="btn btn-outline" id="pay-out">${icon('Wallet')} Pay supplier</button>
       <button type="button" class="btn btn-primary" id="pay-in">${icon('HandCoins')} Receive payment</button>`,
    )}
    <div class="card"><div class="card-content"><div id="pay-tabs"></div></div></div>
  </div>`;
  let refresh = () => {};
  mountTabs(
    main.querySelector('#pay-tabs'),
    [
      { id: 'received', label: 'Received' },
      { id: 'paid', label: 'Paid to suppliers' },
      { id: 'cheques', label: 'Pending cheques' },
      { id: 'handovers', label: 'Cash handovers' },
    ],
    (tab, panel) => {
      if (tab === 'received' || tab === 'paid') refresh = paymentsTab(panel, me, tab === 'received' ? 'IN' : 'OUT');
      if (tab === 'cheques') refresh = chequesTab(panel, me);
      if (tab === 'handovers') refresh = handoversTab(panel, me);
    },
  );
  main.querySelector('#pay-in').addEventListener('click', () => openReceivePayment(me, { onDone: (p) => (refresh(), openPayment(p.id, me, refresh)) }));
  main.querySelector('#pay-out').addEventListener('click', () => openPaySupplier({ onDone: (p) => (refresh(), openPayment(p.id, me, refresh)) }));
}

function paymentsTab(panel, me, direction) {
  const filter = { direction };
  panel.innerHTML = `<form class="toolbar">
      <div class="field grow"><span class="label">Party</span><div id="pt-party"></div></div>
      ${field({ name: 'method', label: 'Method', options: [['', 'All'], ...METHODS] })}
      ${field({ name: 'status', label: 'Status', options: [['', 'All'], ['ACTIVE', 'Active'], ['REVERSED', 'Reversed']] })}
      ${field({ name: 'from', label: 'From', type: 'date' })}
      ${field({ name: 'to', label: 'To', type: 'date' })}
    </form><div id="pt-list"></div>`;
  partyPicker(panel.querySelector('#pt-party'), direction === 'IN' ? 'CUSTOMER' : 'SUPPLIER', (p) => {
    filter.partyId = p?.id;
    list.reset();
  });
  panel.querySelector('form').addEventListener('change', (e) => {
    if (['method', 'status', 'from', 'to'].includes(e.target.name)) {
      filter[e.target.name] = e.target.value || undefined;
      list.reset();
    }
  });
  const list = createList(panel.querySelector('#pt-list'), {
    fetch: ({ page, limit }) => apiFetch(`/payments${qs({ ...filter, page, limit })}`),
    head: `<th>${direction === 'IN' ? 'Receipt' : 'Voucher'}</th><th>Date</th><th>Party</th><th>Method</th><th class="text-right">Amount</th>${direction === 'IN' ? '<th>Collected by</th>' : ''}<th>Status</th>`,
    row: (p) => `<td class="font-medium num">${esc(receiptNo(p))}</td>${dateCell(p.paymentDate)}
      <td class="cell-name" title="${esc(p.party.name)}">${esc(p.party.name)}</td>
      <td>${esc(methodLabel(p.method))}${p.chequeStatus ? ' ' + statusBadge(p.chequeStatus) : ''}</td>
      <td class="text-right num${p.status === 'REVERSED' ? ' cell-strike' : ''}">${money(p.amount)}</td>
      ${direction === 'IN' ? `<td>${esc(p.collectedBy?.name ?? '')}</td>` : ''}<td>${statusBadge(p.status)}</td>`,
    empty: direction === 'IN' ? 'No payments received yet.' : 'No supplier payments yet.',
    onOpen: (p) => openPayment(p.id, me, () => list.reload()),
  });
  list.reset();
  return () => list.reload();
}

function chequesTab(panel, me) {
  panel.innerHTML = `<p class="hint">Cheques received and not yet cleared by the bank. Mark them cleared when the money arrives, or bounced to put the amount back on the party’s balance.</p><div id="cq-list"></div>`;
  const canAct = has(me, 'OWNER', 'MANAGER', 'OFFICE');
  const list = createList(panel.querySelector('#cq-list'), {
    fetch: ({ page, limit }) => apiFetch(`/payments${qs({ direction: 'IN', method: 'CHEQUE', chequeStatus: 'PENDING', status: 'ACTIVE', page, limit })}`),
    head: `<th>Receipt</th><th>Received</th><th>Party</th><th class="text-right">Amount</th><th>Cheque</th>${canAct ? '<th><span class="sr-only">Actions</span></th>' : ''}`,
    row: (p) => `<td class="num font-medium">${esc(receiptNo(p))}</td>${dateCell(p.paymentDate)}<td class="cell-name">${esc(p.party.name)}</td>
      <td class="text-right num">${money(p.amount)}</td>
      <td>${esc(p.chequeNo ?? '')}<span class="sub">${esc(p.chequeBank ?? '')}${p.chequeDate ? ` · dated ${esc(p.chequeDate.slice(0, 10))}` : ''}</span></td>
      ${canAct ? `<td><span class="actions"><button type="button" class="btn btn-outline btn-sm" data-clear="${p.id}">${icon('Check')} Cleared</button><button type="button" class="btn btn-ghost btn-sm" data-bounce="${p.id}">Bounced</button></span></td>` : ''}`,
    empty: 'No pending cheques.',
    onOpen: (p) => openPayment(p.id, me, () => list.reload()),
  });
  panel.addEventListener('click', async (e) => {
    const clear = e.target.closest('[data-clear]');
    const bounce = e.target.closest('[data-bounce]');
    if (clear) {
      clear.disabled = true;
      try {
        await apiFetch(`/payments/${clear.dataset.clear}/cheque-cleared`, { method: 'POST' });
        toast('Cheque marked cleared.', { type: 'success' });
        list.reload();
      } catch (err) {
        clear.disabled = false;
        toast(errMsg(err), { type: 'error' });
      }
    }
    if (bounce) bounceDialog(bounce.dataset.bounce, () => list.reload());
  });
  list.reset();
  return () => list.reload();
}

function bounceDialog(id, onDone) {
  reasonDialog({
    title: 'Cheque bounced?',
    description: 'The payment is undone: its allocations to bills and the ledger credit are reversed, so the party owes the amount again.',
    submitLabel: 'Mark bounced',
    onSubmit: async (reason) => {
      await apiFetch(`/payments/${id}/cheque-bounced`, { method: 'POST', body: JSON.stringify({ reason }) });
      toast('Cheque marked bounced; the balance is back on the party.', { type: 'success' });
      onDone?.();
    },
  });
}

function handoversTab(panel, me) {
  panel.innerHTML = `<form class="toolbar">${field({ name: 'status', label: 'Status', options: [['SUBMITTED', 'To verify'], ['VERIFIED', 'Verified'], ['DISPUTED', 'Disputed'], ['', 'All']], value: 'SUBMITTED' })}</form>
    <p class="hint">Salesmen and drivers hand over the cash they collected from the Field app. Count it and verify here.</p>
    <div id="ho-list"></div>`;
  let status = 'SUBMITTED';
  const list = createList(panel.querySelector('#ho-list'), {
    fetch: ({ page, limit }) => apiFetch(`/handovers${qs({ status, page, limit })}`),
    head: '<th>Handover</th><th>Date</th><th>From</th><th class="text-right">Receipts</th><th class="text-right">Expected</th><th class="text-right">Received</th><th class="text-right">Difference</th><th>Status</th>',
    row: (h) => `<td class="num font-medium">${esc(h.handoverNo)}</td>${dateCell(h.createdAt)}<td>${esc(h.fromUser.name)}</td>
      <td class="text-right">${h._count?.payments ?? ''}</td><td class="text-right num">${money(h.expectedAmount)}</td>
      <td class="text-right num">${h.receivedAmount != null ? money(h.receivedAmount) : '–'}</td>
      <td class="text-right num ${Number(h.difference) < 0 ? 'text-danger' : ''}">${h.difference != null && Number(h.difference) !== 0 ? money(h.difference) : '–'}</td>
      <td>${statusBadge(h.status)}</td>`,
    empty: status === 'SUBMITTED' ? 'No handovers waiting to be verified.' : 'No handovers.',
    onOpen: (h) => openHandover(h.id, me, () => list.reload()),
  });
  panel.querySelector('[name=status]').addEventListener('change', (e) => {
    status = e.target.value || undefined;
    list.reset();
  });
  list.reset();
  return () => list.reload();
}

// ─── Receive / pay ──────────────────────────────────────────────────────────

const methodFields = (prefix) => `
  <div class="form-cols" data-when="ref">${field({ name: 'referenceNo', label: 'Transaction / reference no.', attrs: 'maxlength="100"', id: `${prefix}-ref` })}</div>
  <div class="form-cols three" data-when="cheque" hidden>
    ${field({ name: 'chequeNo', label: 'Cheque no.', required: true, attrs: 'maxlength="30"', id: `${prefix}-cno` })}
    ${field({ name: 'chequeBank', label: 'Bank', required: true, attrs: 'maxlength="100"', id: `${prefix}-cbank` })}
    ${field({ name: 'chequeDate', label: 'Cheque date', type: 'date', required: true, id: `${prefix}-cdate` })}
  </div>`;

function wireMethod(form, chequeAllowed = true) {
  const sync = () => {
    const m = form.elements.method.value;
    const cheque = chequeAllowed && m === 'CHEQUE';
    form.querySelector('[data-when=cheque]')?.toggleAttribute('hidden', !cheque);
    form.querySelector('[data-when=ref]').toggleAttribute('hidden', m === 'CASH' || cheque);
    form.querySelectorAll('[data-when=cheque] input').forEach((i) => (i.disabled = !cheque));
    form.querySelectorAll('[data-when=ref] input').forEach((i) => (i.disabled = m === 'CASH' || cheque));
  };
  form.elements.method.addEventListener('change', sync);
  sync();
}

/** Receive money from a customer. `invoice` pre-allocates to that bill. */
export function openReceivePayment(me, { party = null, invoice = null, onDone } = {}) {
  let picked = party;
  let unpaid = [];
  formDialog({
    title: 'Receive payment',
    description: 'A receipt number is issued and the money is applied to the party’s bills.',
    wide: true,
    submitLabel: 'Save receipt',
    body: `<div class="form-cols">
        <div class="field"><label class="label" for="rp-party">Customer</label><div id="rp-party-host"></div></div>
        ${field({ name: 'amount', label: 'Amount received (Rs)', type: 'number', required: true, attrs: 'min="0.01" step="0.01"', value: invoice ? Number(invoice.outstanding).toFixed(2) : '' })}
        ${field({ name: 'method', label: 'Method', options: METHODS, value: 'CASH', required: true })}
      </div>
      ${methodFields('rp')}
      <div id="rp-balance"></div>
      <div class="dialog-section"><h3>Apply to bills</h3>
        <div class="actions" role="radiogroup" aria-label="How to apply">
          <label class="checkbox-row"><input type="radio" name="mode" value="auto" ${invoice ? '' : 'checked'} /> Oldest bills first (automatic)</label>
          <label class="checkbox-row"><input type="radio" name="mode" value="manual" ${invoice ? 'checked' : ''} /> Choose bills</label>
        </div>
        <div id="rp-bills"></div>
      </div>
      ${field({ name: 'note', label: 'Note', type: 'textarea', attrs: 'maxlength="500"' })}`,
    onOpen: ({ form }) => {
      wireMethod(form);
      const pick = partyPicker(form.querySelector('#rp-party-host'), 'CUSTOMER', (p) => {
        picked = p;
        loadParty();
      }, { inputId: 'rp-party' });
      const billsBox = form.querySelector('#rp-bills');
      const balBox = form.querySelector('#rp-balance');
      const drawBills = () => {
        const manual = form.querySelector('[name=mode]:checked')?.value === 'manual';
        if (!picked) return (billsBox.innerHTML = '<p class="hint">Choose the customer to see their unpaid bills.</p>');
        if (!manual) return (billsBox.innerHTML = `<p class="hint">${unpaid.length ? `${unpaid.length} unpaid bill(s); the oldest are settled first. Anything left over is kept as an advance.` : 'No unpaid bills: the amount is kept as an advance.'}</p>`);
        billsBox.innerHTML = table(
          '<th>Invoice</th><th>Date</th><th class="text-right">Outstanding</th><th class="text-right">Apply (Rs)</th>',
          unpaid.map(
            (i) => `<td class="num">${esc(invoiceNo(i))}${i.isOverdue ? ' ' + badge('Overdue', 'danger') : ''}</td>${dateCell(i.invoiceDate)}
              <td class="text-right num">${money(i.outstanding)}</td>
              <td class="text-right"><input class="input sm num" style="width: 8rem; margin-left: auto; text-align: right" type="number" min="0" step="0.01" data-skip data-alloc="${i.id}" data-max="${esc(i.outstanding)}" aria-label="Amount for invoice ${esc(invoiceNo(i))}" value="${invoice && invoice.id === i.id ? Number(i.outstanding).toFixed(2) : ''}" /></td>`,
          ),
          { empty: 'No unpaid bills. The amount will be kept as an advance.' },
        );
        billsBox.querySelectorAll('[data-alloc]').forEach((inp) =>
          inp.addEventListener('input', () => {
            const sum = [...billsBox.querySelectorAll('[data-alloc]')].reduce((s, x) => s + (Number(x.value) || 0), 0);
            if (!form.elements.amount.dataset.touched) form.elements.amount.value = sum ? sum.toFixed(2) : '';
          }),
        );
      };
      form.elements.amount.addEventListener('input', () => (form.elements.amount.dataset.touched = '1'));
      form.querySelectorAll('[name=mode]').forEach((r) => r.addEventListener('change', drawBills));
      const loadParty = async () => {
        unpaid = [];
        balBox.innerHTML = '';
        drawBills();
        if (!picked) return;
        try {
          const [p, inv] = await Promise.all([
            apiFetch(`/parties/${picked.id}`),
            apiFetch(`/invoices${qs({ partyId: picked.id, unpaid: true, limit: 100 })}`),
          ]);
          unpaid = [...inv.items].sort((a, b) => String(a.invoiceDate).localeCompare(String(b.invoiceDate)));
          balBox.innerHTML = `<div class="note-box">Balance ${drCr(p.balance)}${Number(p.overdueAmount) > 0 ? ` · <span class="text-danger">Overdue ${money(p.overdueAmount)} (${p.overdueInvoiceCount} bill${p.overdueInvoiceCount === 1 ? '' : 's'})</span>` : ''}</div>`;
          drawBills();
        } catch (e) {
          balBox.innerHTML = `<p class="field-error">${esc(errMsg(e))}</p>`;
        }
      };
      if (picked) {
        pick.set(picked);
        loadParty();
      } else drawBills();
    },
    onSubmit: async (v, { form }) => {
      if (!picked) throw new Error('Choose the customer.');
      const amount = num(v.amount);
      if (!(amount > 0)) throw new Error('Enter the amount received.');
      const body = { partyId: picked.id, amount, method: v.method, note: v.note, clientUuid: crypto.randomUUID?.() };
      if (v.method === 'CHEQUE') {
        if (!v.chequeNo || !v.chequeBank || !v.chequeDate) throw new Error('Enter the cheque number, bank and date.');
        Object.assign(body, { chequeNo: v.chequeNo, chequeBank: v.chequeBank, chequeDate: v.chequeDate });
      } else if (v.method !== 'CASH' && v.referenceNo) body.referenceNo = v.referenceNo;
      if (v.mode === 'manual') {
        const allocations = [...form.querySelectorAll('[data-alloc]')]
          .map((i) => ({ invoiceId: i.dataset.alloc, amount: Number(i.value) || 0, max: Number(i.dataset.max) }))
          .filter((a) => a.amount > 0);
        for (const a of allocations) if (a.amount > a.max + 0.001) throw new Error('You cannot apply more than a bill’s outstanding amount.');
        const sum = allocations.reduce((s, a) => s + a.amount, 0);
        if (sum > amount + 0.001) throw new Error('The amounts applied to bills add up to more than the amount received.');
        body.allocations = allocations.map(({ invoiceId, amount: a }) => ({ invoiceId, amount: Math.round(a * 100) / 100 }));
      }
      if (!body.clientUuid) delete body.clientUuid;
      const p = await apiFetch('/payments/receive', { method: 'POST', body: JSON.stringify(body) });
      toast(`Receipt ${receiptNo(p)} saved.`, { type: 'success' });
      onDone?.(p);
    },
  });
}

/** Pay a supplier (reduces what we owe them). */
export function openPaySupplier({ party = null, onDone } = {}) {
  let picked = party;
  formDialog({
    title: 'Pay supplier',
    submitLabel: 'Save payment',
    body: `<div class="field"><label class="label" for="ps-party">Supplier</label><div id="ps-party-host"></div></div>
      <div id="ps-balance"></div>
      <div class="form-cols">
        ${field({ name: 'amount', label: 'Amount paid (Rs)', type: 'number', required: true, attrs: 'min="0.01" step="0.01"' })}
        ${field({ name: 'method', label: 'Method', options: METHODS, value: 'BANK', required: true })}
      </div>
      <div class="form-cols" data-when="ref">${field({ name: 'referenceNo', label: 'Cheque no. / transaction id', attrs: 'maxlength="100"' })}</div>
      ${field({ name: 'note', label: 'Note', type: 'textarea', attrs: 'maxlength="500"' })}`,
    onOpen: ({ form }) => {
      wireMethod(form, false);
      const bal = form.querySelector('#ps-balance');
      const show = async (p) => {
        bal.innerHTML = '';
        if (!p) return;
        try {
          const full = await apiFetch(`/parties/${p.id}`);
          const owe = -Number(full.balance);
          bal.innerHTML = `<div class="note-box">${owe > 0 ? `We owe ${money(owe.toFixed(2))}` : `Balance ${drCr(full.balance)}`}</div>`;
        } catch {
          /* balance is a hint only */
        }
      };
      const pick = partyPicker(form.querySelector('#ps-party-host'), 'SUPPLIER', (p) => {
        picked = p;
        show(p);
      }, { inputId: 'ps-party' });
      if (picked) {
        pick.set(picked);
        show(picked);
      }
    },
    onSubmit: async (v) => {
      if (!picked) throw new Error('Choose the supplier.');
      const amount = num(v.amount);
      if (!(amount > 0)) throw new Error('Enter the amount paid.');
      const p = await apiFetch('/payments/pay', {
        method: 'POST',
        body: JSON.stringify({ supplierId: picked.id, amount, method: v.method, referenceNo: v.method === 'CASH' ? undefined : v.referenceNo, note: v.note }),
      });
      toast(`Payment ${receiptNo(p)} saved.`, { type: 'success' });
      onDone?.(p);
    },
  });
}

// ─── Detail ─────────────────────────────────────────────────────────────────

export async function openPayment(id, me, onChange) {
  const dlg = viewDialog({ title: 'Payment' });
  const load = async () => {
    try {
      const p = await apiFetch(`/payments/${id}`);
      dlg.setTitle(`${p.direction === 'IN' ? 'Receipt' : 'Supplier payment'} ${receiptNo(p)}`);
      dlg.setBody(detail(p, me));
      const on = (sel, fn) => dlg.root.querySelector(sel)?.addEventListener('click', fn);
      const changed = () => {
        load();
        onChange?.();
      };
      on('[data-print]', () => openPdf(`/payments/${p.id}/receipt-pdf`, `receipt-${p.fiscalYear.replace('/', '-')}-${p.receiptNo}.pdf`));
      on('[data-clear]', async (e) => {
        e.target.closest('button').disabled = true;
        try {
          await apiFetch(`/payments/${p.id}/cheque-cleared`, { method: 'POST' });
          toast('Cheque marked cleared.', { type: 'success' });
          changed();
        } catch (err) {
          toast(errMsg(err), { type: 'error' });
          load();
        }
      });
      on('[data-bounce]', () => bounceDialog(p.id, changed));
      on('[data-reverse]', () =>
        reasonDialog({
          title: `Reverse ${receiptNo(p)}?`,
          description: 'Use this for a payment entered by mistake. The record stays, marked REVERSED; the ledger and bill allocations are undone with new rows.',
          submitLabel: 'Reverse payment',
          onSubmit: async (reason) => {
            await apiFetch(`/payments/${p.id}/reverse`, { method: 'POST', body: JSON.stringify({ reason }) });
            toast('Payment reversed.', { type: 'success' });
            changed();
          },
        }),
      );
      dlg.root.querySelectorAll('[data-invoice]').forEach((b) =>
        b.addEventListener('click', async () => {
          const { openInvoice } = await import('./invoices.js');
          openInvoice(b.dataset.invoice, me, { onChange: changed });
        }),
      );
    } catch (e) {
      dlg.setError(errMsg(e));
    }
  };
  load();
}

function detail(p, me) {
  const active = p.status === 'ACTIVE';
  const isIn = p.direction === 'IN';
  const pendingCheque = active && p.method === 'CHEQUE' && p.chequeStatus === 'PENDING';
  return `<div class="badges">${statusBadge(p.status)}${p.chequeStatus ? statusBadge(p.chequeStatus) : ''}</div>
    ${p.status === 'REVERSED' ? `<div class="warn-box">Reversed ${esc(dateText(p.reversedAt))} by ${esc(p.reversedBy?.name ?? '')}: ${esc(p.reversalReason ?? '')}</div>` : ''}
    ${facts([
      [isIn ? 'Received from' : 'Paid to', esc(p.party.name)],
      ['Date', esc(dateText(p.paymentDate))],
      ['Method', esc(methodLabel(p.method))],
      p.referenceNo && ['Reference', esc(p.referenceNo)],
      p.chequeNo && ['Cheque', `${esc(p.chequeNo)}<span class="sub">${esc(p.chequeBank ?? '')}${p.chequeDate ? ` · ${esc(p.chequeDate.slice(0, 10))}` : ''}</span>`],
      isIn && ['Collected by', esc(p.collectedBy?.name ?? '')],
      ['Entered by', esc(p.receivedBy?.name ?? '')],
      p.handover && ['Handover', `${esc(p.handover.handoverNo)} ${statusBadge(p.handover.status)}`],
    ])}
    ${totalsBlock([
      ['Amount', money(p.amount), true],
      isIn && ['Applied to bills', money(p.allocatedAmount)],
      isIn && Number(p.unallocatedAmount) > 0 && ['Advance (not yet applied)', money(p.unallocatedAmount)],
      p.balanceAfterPayment != null && ['Party balance after this', drCr(p.balanceAfterPayment)],
    ])}
    ${p.note ? `<div class="note-box">${esc(p.note)}</div>` : ''}
    ${p.allocations?.length ? `<div class="dialog-section"><h3>Bills settled</h3>${table(
      '<th>Invoice</th><th>Date</th><th class="text-right">Invoice total</th><th class="text-right">Applied</th>',
      p.allocations.map(
        (a) => `<td><button type="button" class="btn btn-ghost btn-sm num" data-invoice="${a.invoice.id}">${esc(invoiceNo(a.invoice))}</button></td>${dateCell(a.invoice.invoiceDate)}
          <td class="text-right num">${money(a.invoice.total)}</td><td class="text-right num${Number(a.amount) < 0 ? ' text-danger' : ''}">${money(a.amount)}</td>`,
      ),
    )}</div>` : ''}
    <div class="dialog-foot">
      ${active && has(me, 'OWNER', 'MANAGER') ? `<button type="button" class="btn btn-outline" data-reverse>${icon('Ban')} Reverse</button>` : ''}
      ${pendingCheque && has(me, 'OWNER', 'MANAGER', 'OFFICE') ? `<button type="button" class="btn btn-outline" data-bounce>Cheque bounced</button><button type="button" class="btn btn-outline" data-clear>${icon('Check')} Cheque cleared</button>` : ''}
      <button type="button" class="btn btn-primary" data-print>${icon('Printer')} Print ${isIn ? 'receipt' : 'voucher'}</button>
    </div>`;
}

async function openHandover(id, me, onChange) {
  const dlg = viewDialog({ title: 'Cash handover' });
  const load = async () => {
    try {
      const h = await apiFetch(`/handovers/${id}`);
      dlg.setTitle(`Cash handover ${h.handoverNo}`);
      dlg.setBody(`<div class="badges">${statusBadge(h.status)}</div>
        ${facts([
          ['From', `${esc(h.fromUser.name)}<span class="sub">${esc(h.fromUser.role ?? '')}</span>`],
          ['Submitted', esc(dateText(h.createdAt))],
          ['Expected', money(h.expectedAmount)],
          h.receivedAmount != null && ['Counted', money(h.receivedAmount)],
          h.difference != null && Number(h.difference) !== 0 && ['Difference', `<span class="${Number(h.difference) < 0 ? 'text-danger' : 'text-success'}">${money(h.difference)}</span>`],
          h.receivedBy && ['Verified by', `${esc(h.receivedBy.name)}<span class="sub">${esc(dateText(h.verifiedAt))}</span>`],
        ])}
        ${h.note ? `<div class="note-box">${esc(h.note)}</div>` : ''}
        ${table(
          '<th>Receipt</th><th>Date</th><th>Party</th><th class="text-right">Amount</th>',
          (h.payments ?? []).map((p) => `<td class="num">RC ${esc(p.fiscalYear)}-${esc(p.receiptNo)}</td>${dateCell(p.paymentDate)}<td>${esc(p.party?.name ?? '')}</td><td class="text-right num">${money(p.amount)}</td>`),
          { empty: 'No receipts.' },
        )}
        <div class="dialog-foot">
          <button type="button" class="btn btn-outline" data-close>Close</button>
          ${h.status === 'SUBMITTED' && has(me, 'OWNER', 'MANAGER', 'OFFICE') ? `<button type="button" class="btn btn-primary" data-verify>${icon('Check')} Count & verify</button>` : ''}
        </div>`);
      dlg.root.querySelector('[data-verify]')?.addEventListener('click', () =>
        formDialog({
          title: `Verify ${h.handoverNo}`,
          description: `Expected <strong>${money(h.expectedAmount)}</strong>. Enter the cash you actually counted; a difference marks the handover DISPUTED.`,
          submitLabel: 'Verify',
          body: `${field({ name: 'receivedAmount', label: 'Cash counted (Rs)', type: 'number', value: Number(h.expectedAmount).toFixed(2), required: true, attrs: 'min="0" step="0.01"' })}
            ${field({ name: 'note', label: 'Note', type: 'textarea' })}`,
          onSubmit: async (v) => {
            if (v.receivedAmount === undefined) throw new Error('Enter the amount counted.');
            const r = await apiFetch(`/handovers/${h.id}/verify`, { method: 'POST', body: JSON.stringify({ receivedAmount: Number(v.receivedAmount), note: v.note }) });
            toast(r.status === 'VERIFIED' ? 'Handover verified.' : 'Difference recorded: handover marked disputed.', { type: r.status === 'VERIFIED' ? 'success' : 'error' });
            load();
            onChange?.();
          },
        }),
      );
    } catch (e) {
      dlg.setError(errMsg(e));
    }
  };
  load();
}
