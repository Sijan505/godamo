/**
 * Invoices: list with payment status, issue a VAT invoice (server-priced),
 * view, print (original / copy) and cancel. Also the credit-limit flow used
 * when billing a party over its limit or with overdue bills.
 */
import {
  ApiError,
  apiFetch,
  badge,
  createList,
  dateCell,
  dateText,
  errMsg,
  esc,
  facts,
  field,
  formDialog,
  godownOptions,
  has,
  icon,
  invoiceNo,
  invoicePayBadge,
  lineEditor,
  money,
  mountTabs,
  num,
  openPdf,
  pageHead,
  partyPicker,
  qs,
  qty,
  reasonDialog,
  table,
  toast,
  totalsBlock,
  viewDialog,
} from '../kit.js';

export function renderInvoices(main, me) {
  main.innerHTML = `<div class="page-inner">
    ${pageHead('Invoices', 'VAT invoices: payment status, printing and cancellation', `<button type="button" class="btn btn-primary" id="new-inv">${icon('Plus')} New invoice</button>`)}
    <div class="card"><div class="card-content" style="display: grid; gap: 1rem">
      <div id="inv-tabs"></div>
    </div></div>
  </div>`;
  let list;
  mountTabs(
    main.querySelector('#inv-tabs'),
    [
      { id: 'all', label: 'All' },
      { id: 'unpaid', label: 'Unpaid' },
      { id: 'overdue', label: 'Overdue' },
      { id: 'cancelled', label: 'Cancelled' },
    ],
    (tab, panel) => {
      panel.innerHTML = `<form class="toolbar" id="inv-filter">
        <div class="field grow"><span class="label">Party</span><div id="inv-party"></div></div>
        ${field({ name: 'from', label: 'From', type: 'date' })}
        ${field({ name: 'to', label: 'To', type: 'date' })}
      </form>
      <div id="inv-list"></div>`;
      const filter = { partyId: undefined, from: undefined, to: undefined };
      partyPicker(panel.querySelector('#inv-party'), 'CUSTOMER', (p) => {
        filter.partyId = p?.id;
        list.reset();
      });
      panel.querySelector('#inv-filter').addEventListener('change', (e) => {
        if (e.target.name === 'from' || e.target.name === 'to') {
          filter[e.target.name] = e.target.value || undefined;
          list.reset();
        }
      });
      list = createList(panel.querySelector('#inv-list'), {
        fetch: ({ page, limit }) =>
          apiFetch(
            `/invoices${qs({
              ...filter,
              unpaid: tab === 'unpaid' || undefined,
              overdue: tab === 'overdue' || undefined,
              status: tab === 'cancelled' ? 'CANCELLED' : undefined,
              page,
              limit,
            })}`,
          ),
        head: '<th>Invoice</th><th>Date</th><th>Party</th><th class="text-right">Total</th><th class="text-right">Outstanding</th><th>Due</th><th>Status</th>',
        row: (inv) => `<td class="font-medium num">${esc(invoiceNo(inv))}</td>
          ${dateCell(inv.invoiceDate)}
          <td class="cell-name" title="${esc(inv.party.name)}">${esc(inv.party.name)}</td>
          <td class="text-right num${inv.status === 'CANCELLED' ? ' cell-strike' : ''}">${money(inv.total)}</td>
          <td class="text-right num">${inv.status === 'CANCELLED' ? '–' : money(inv.outstanding)}</td>
          ${inv.status === 'CANCELLED' ? '<td class="muted">–</td>' : dateCell(inv.dueDate)}
          <td>${invoicePayBadge(inv)}</td>`,
        empty: tab === 'all' ? 'No invoices yet. Issue the first one with “New invoice”.' : 'No invoices match.',
        onOpen: (inv) => openInvoice(inv.id, me, { onChange: () => list.reload() }),
      });
      list.reset();
    },
  );
  main.querySelector('#new-inv').addEventListener('click', () =>
    newInvoiceDialog(me, { onDone: (inv) => (list?.reload(), openInvoice(inv.id, me, { onChange: () => list?.reload() })) }),
  );
}

// ─── New invoice ────────────────────────────────────────────────────────────

/** Direct billing (no sales order). */
export async function newInvoiceDialog(me, { onDone, party } = {}) {
  let gOpts;
  try {
    gOpts = await godownOptions();
  } catch (e) {
    return toast(errMsg(e), { type: 'error' });
  }
  if (!gOpts.length) return toast('Add a godown first (Settings → Godowns).', { type: 'error' });
  let picked = party ?? null;
  let lines;
  formDialog({
    title: 'New invoice',
    description: 'Prices, VAT and the total are worked out by the server from the party’s price tier and special prices.',
    wide: true,
    submitLabel: 'Issue invoice',
    body: `<div class="form-cols">
        <div class="field"><label class="label" for="ni-party">Customer</label><div id="ni-party-host"></div></div>
        ${field({ name: 'godownId', label: 'Godown (stock goes out from)', options: gOpts, required: true })}
      </div>
      <div id="ni-credit"></div>
      <div id="ni-lines"></div>
      <div class="form-cols">
        ${field({ name: 'discountAmount', label: 'Bill discount (Rs, before VAT)', type: 'number', attrs: 'min="0" step="0.01"', placeholder: '0' })}
      </div>`,
    onOpen: ({ form }) => {
      const creditBox = form.querySelector('#ni-credit');
      const pick = partyPicker(form.querySelector('#ni-party-host'), 'CUSTOMER', (p) => {
        picked = p;
        lines.refreshPrices();
        showCredit(creditBox, p);
      }, { inputId: 'ni-party' });
      if (picked) {
        pick.set(picked);
        showCredit(creditBox, picked);
      }
      lines = lineEditor(form.querySelector('#ni-lines'), {
        mode: 'sale',
        getPartyId: () => picked?.id,
        getGodownId: () => form.elements.godownId.value,
        getBillDiscount: () => form.elements.discountAmount.value,
      });
      form.elements.discountAmount.addEventListener('input', () => lines.update());
    },
    onSubmit: async (v) => {
      if (!picked) throw new Error('Choose the customer.');
      const body = { partyId: picked.id, godownId: v.godownId, items: lines.items() };
      if (v.discountAmount) body.discountAmount = num(v.discountAmount);
      const inv = await issueInvoice(body, me, picked.name);
      if (!inv) return false;
      toast(`Invoice ${invoiceNo(inv)} issued for ${money(inv.total).replace(/&[^;]+;/g, '')}.`, { type: 'success' });
      onDone?.(inv);
    },
  });
}

/** Balance and credit left, shown when a customer is picked. */
async function showCredit(box, party) {
  if (!party) return (box.innerHTML = '');
  box.innerHTML = '<p class="hint">Checking credit…</p>';
  try {
    const c = await apiFetch(`/parties/${party.id}/credit`);
    const over = Number(c.available) <= 0 && Number(c.creditLimit) >= 0;
    box.innerHTML = `<div class="${over ? 'warn-box' : 'note-box'}">Balance ${money(c.balance)} · Credit limit ${money(c.creditLimit)} · Available ${money(c.available)} · ${c.creditDays} credit days${
      Number(c.creditLimit) === 0 ? ' · <strong>Cash only</strong> (credit limit 0)' : ''
    }</div>`;
  } catch {
    box.innerHTML = '';
  }
}

/**
 * POST /invoices. If the credit check blocks it (409 with a code), offers an
 * approved credit approval or a new request. Returns the invoice, or null.
 */
export async function issueInvoice(body, me, partyName) {
  try {
    return await apiFetch('/invoices', { method: 'POST', body: JSON.stringify(body) });
  } catch (e) {
    const blocked = ['OVERDUE_INVOICES', 'CREDIT_LIMIT_EXCEEDED'].includes(e?.body?.code);
    if (!(e instanceof ApiError) || e.status !== 409 || !blocked) throw e;
    const approvalId = await creditBlockedDialog(e.body, body.partyId, partyName, me);
    if (!approvalId) {
      const err = new Error(e.message);
      err.handled = false;
      throw err;
    }
    return apiFetch('/invoices', { method: 'POST', body: JSON.stringify({ ...body, creditApprovalId: approvalId }) });
  }
}

/** Explains the block; resolves with an approval id to use, or null. */
function creditBlockedDialog(info, partyId, partyName, me) {
  return new Promise((resolve) => {
    let result = null;
    const canRequest = has(me, 'OFFICE', 'MANAGER');
    const dlg = viewDialog({ title: 'Credit check: owner approval needed', wide: false });
    const close = dlg.close;
    dlg.root.addEventListener('click', (ev) => {
      const use = ev.target.closest('[data-use]');
      if (use) {
        result = use.dataset.use;
        close();
      }
      if (ev.target.closest('[data-request]')) requestApproval();
    });
    // Resolve when the dialog goes away, however it was closed.
    const obs = new MutationObserver(() => {
      if (!dlg.root.isConnected) {
        obs.disconnect();
        resolve(result);
      }
    });
    obs.observe(document.body, { childList: true });

    const overdue = info.overdueInvoices ?? [];
    const intro = `<div class="warn-box">${esc(info.message)}</div>
      ${facts([
        ['Current balance', money(info.balance)],
        ['Credit limit', money(info.creditLimit)],
        ['This invoice', money(info.invoiceTotal)],
        ['Balance after', money(info.balanceAfterInvoice)],
      ])}
      ${overdue.length ? `<div class="dialog-section"><h3>Overdue bills</h3>${table(
        '<th>Invoice</th><th>Date</th><th class="text-right">Outstanding</th><th class="text-right">Days overdue</th>',
        overdue.map((o) => `<td class="num">${esc(o.fiscalYear)}-${esc(o.invoiceNo)}</td>${dateCell(o.invoiceDate)}<td class="text-right num">${money(o.outstanding)}</td><td class="text-right">${esc(o.daysOverdue ?? '')}</td>`),
      )}</div>` : ''}`;
    dlg.setBody(`${intro}<div id="cb-approvals">${'<p class="hint">Looking for an approved request…</p>'}</div>`);

    apiFetch(`/credit-approvals${qs({ partyId, status: 'APPROVED', limit: 20 })}`)
      .then((res) => {
        const usable = res.items.filter((a) => !a.expired && Number(a.amount) >= Number(info.invoiceTotal));
        const box = dlg.root.querySelector('#cb-approvals');
        if (!box) return;
        box.innerHTML = `${usable.length ? `<div class="dialog-section"><h3>Approved for today</h3>${usable
          .map(
            (a) => `<div class="note-box" style="display: flex; align-items: center; justify-content: space-between; gap: 0.75rem">
              <span>Up to ${money(a.amount)} · approved by ${esc(a.approvedBy?.name ?? '')}${a.decisionNote ? ` · “${esc(a.decisionNote)}”` : ''}</span>
              <button type="button" class="btn btn-primary btn-sm" data-use="${a.id}">Use it</button>
            </div>`,
          )
          .join('')}</div>` : ''}
          <div class="dialog-foot">
            <button type="button" class="btn btn-outline" data-close>Close</button>
            ${canRequest ? `<button type="button" class="btn btn-primary" data-request>${icon('BadgeCheck')} Ask the owner to approve</button>` : ''}
          </div>
          ${!canRequest && !usable.length ? '<p class="hint">Collect a payment first, or ask office staff / a manager to request a credit approval.</p>' : ''}`;
      })
      .catch(() => {});

    function requestApproval() {
      formDialog({
        title: 'Request credit approval',
        description: `For <strong>${esc(partyName ?? 'this party')}</strong>. Valid until the end of today, for one invoice.`,
        submitLabel: 'Send request',
        body: `${field({ name: 'amount', label: 'Largest invoice total to allow (Rs)', type: 'number', value: info.invoiceTotal, required: true, attrs: 'min="0.01" step="0.01"' })}
          ${field({ name: 'reason', label: 'Reason', type: 'textarea', required: true, placeholder: 'e.g. Festival stock, party promised payment on Friday' })}`,
        onSubmit: async (v) => {
          if (!v.reason || v.reason.length < 3) throw new Error('Write a reason (at least 3 characters).');
          await apiFetch('/credit-approvals', { method: 'POST', body: JSON.stringify({ partyId, amount: num(v.amount), reason: v.reason }) });
          toast('Request sent. Once the owner approves it (Parties → Credit approvals), issue the invoice again.', { type: 'success', ms: 7000 });
          close();
        },
      });
    }
  });
}

// ─── Invoice detail ─────────────────────────────────────────────────────────

export async function openInvoice(id, me, { onChange } = {}) {
  const dlg = viewDialog({ title: 'Invoice' });
  const load = async () => {
    try {
      const inv = await apiFetch(`/invoices/${id}`);
      dlg.setTitle(`Tax invoice ${invoiceNo(inv)}`);
      dlg.setBody(detail(inv, me));
      wire(inv);
    } catch (e) {
      dlg.setError(errMsg(e));
    }
  };
  const wire = (inv) => {
    dlg.root.querySelector('[data-print]')?.addEventListener('click', async () => {
      await openPdf(`/invoices/${inv.id}/pdf`, `invoice-${inv.fiscalYear.replace('/', '-')}-${inv.invoiceNo}.pdf`);
      load();
    });
    dlg.root.querySelector('[data-pay]')?.addEventListener('click', async () => {
      const { openReceivePayment } = await import('./payments.js');
      openReceivePayment(me, { party: inv.party, invoice: inv, onDone: () => (load(), onChange?.()) });
    });
    dlg.root.querySelector('[data-cancel]')?.addEventListener('click', () =>
      reasonDialog({
        title: `Cancel invoice ${invoiceNo(inv)}?`,
        description: 'The invoice keeps its number and stays on record as CANCELLED. Stock goes back to the godown and the party ledger is credited.',
        submitLabel: 'Cancel invoice',
        onSubmit: async (reason) => {
          await apiFetch(`/invoices/${inv.id}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) });
          toast(`Invoice ${invoiceNo(inv)} cancelled.`, { type: 'success' });
          load();
          onChange?.();
        },
      }),
    );
  };
  load();
}

function detail(inv, me) {
  const cancelled = inv.status === 'CANCELLED';
  const owes = !cancelled && Number(inv.outstanding) > 0;
  return `
    <div class="badges">${invoicePayBadge(inv)}${inv.printCount ? badge(`Printed ${inv.printCount}×`, 'outline') : badge('Not printed yet', 'outline')}</div>
    ${cancelled ? `<div class="warn-box">Cancelled ${esc(dateText(inv.cancelledAt))} by ${esc(inv.cancelledBy?.name ?? '')}: ${esc(inv.cancelReason ?? '')}</div>` : ''}
    ${facts([
      ['Customer', `${esc(inv.party.name)}${inv.party.panVatNo ? `<span class="sub">PAN ${esc(inv.party.panVatNo)}</span>` : ''}${inv.party.address ? `<span class="sub">${esc(inv.party.address)}</span>` : ''}`],
      ['Invoice date', esc(dateText(inv.invoiceDate))],
      ['Due date', cancelled ? '–' : esc(dateText(inv.dueDate))],
      ['Godown', esc(inv.godown.name)],
      inv.order && ['Sales order', esc(inv.order.orderNo)],
      ['Issued by', esc(inv.createdBy?.name ?? '')],
      inv.creditApproval && ['Credit approval', `Up to ${money(inv.creditApproval.amount)}`],
    ])}
    ${table(
      '<th>#</th><th>Product</th><th>Batch</th><th class="text-right">Qty</th><th class="text-right">Rate</th><th class="text-right">Disc</th><th class="text-right">Amount</th>',
      inv.items.map(
        (it, i) => `<td class="muted">${i + 1}</td>
          <td class="wrap"><span class="font-medium">${esc(it.product.name)}</span><span class="sub">${esc(it.product.sku)}</span></td>
          <td>${it.batch ? `${esc(it.batch.batchNo)}${it.batch.expiryDate ? `<span class="sub">exp ${esc(it.batch.expiryDate.slice(0, 10))}</span>` : ''}` : '<span class="muted">–</span>'}</td>
          <td class="text-right num">${qty(it.quantity)} ${esc(it.unit.name)}</td>
          <td class="text-right num">${money(it.rate)}</td>
          <td class="text-right num">${Number(it.discount) ? money(it.discount) : '<span class="muted">–</span>'}</td>
          <td class="text-right num">${money(it.amount)}</td>`,
      ),
    )}
    ${totalsBlock([
      ['Subtotal', money(inv.subtotal)],
      Number(inv.discount) > 0 && ['Discount', `− ${money(inv.discount)}`],
      ['Taxable amount', money(inv.taxableAmount)],
      ['VAT 13%', money(inv.vatAmount)],
      ['Total', money(inv.total), true],
      !cancelled && ['Paid', money(inv.paidAmount)],
      !cancelled && ['Outstanding', `<span class="${owes ? 'text-danger font-semibold' : ''}">${money(inv.outstanding)}</span>`],
    ])}
    ${inv.allocations?.length ? `<div class="dialog-section"><h3>Payments applied</h3>${table(
      '<th>Receipt</th><th>Date</th><th>Method</th><th class="text-right">Amount</th>',
      inv.allocations.map(
        (a) => `<td class="num">RC ${esc(a.payment.fiscalYear)}-${esc(a.payment.receiptNo)}${a.payment.status === 'REVERSED' ? ' ' + badge('Reversed', 'outline') : ''}</td>${dateCell(a.payment.paymentDate)}<td>${esc(a.payment.method)}</td><td class="text-right num${Number(a.amount) < 0 ? ' text-danger' : ''}">${money(a.amount)}</td>`,
      ),
    )}</div>` : ''}
    <div class="dialog-foot">
      ${!cancelled && has(me, 'OWNER', 'MANAGER') ? `<button type="button" class="btn btn-outline" data-cancel>${icon('Ban')} Cancel invoice</button>` : ''}
      ${owes ? `<button type="button" class="btn btn-outline" data-pay>${icon('HandCoins')} Receive payment</button>` : ''}
      <button type="button" class="btn btn-primary" data-print>${icon('Printer')} ${inv.printCount ? 'Print copy' : 'Print original'}</button>
    </div>`;
}
