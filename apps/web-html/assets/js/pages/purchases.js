/**
 * Purchases: enter supplier bills (stock in + supplier ledger), view and
 * cancel (owner/manager; stock goes back out).
 */
import {
  apiFetch,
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
  lineEditor,
  money,
  nepalTodayISO,
  num,
  pageHead,
  partyPicker,
  qs,
  qty,
  reasonDialog,
  statusBadge,
  table,
  toast,
  totalsBlock,
  viewDialog,
} from '../kit.js';

export function renderPurchases(main, me) {
  main.innerHTML = `<div class="page-inner">
    ${pageHead('Purchases', 'Supplier bills: stock and the supplier ledger update automatically', `<button type="button" class="btn btn-primary" id="new-pur">${icon('Plus')} New purchase</button>`)}
    <div class="card"><div class="card-content" style="display: grid; gap: 1rem">
      <form class="toolbar">
        <div class="field grow"><span class="label">Supplier</span><div id="pur-sup"></div></div>
        ${field({ name: 'status', label: 'Status', options: [['', 'All'], ['POSTED', 'Posted'], ['CANCELLED', 'Cancelled']] })}
        ${field({ name: 'from', label: 'From', type: 'date' })}
        ${field({ name: 'to', label: 'To', type: 'date' })}
      </form>
      <div id="pur-list"></div>
    </div></div>
  </div>`;
  const filter = {};
  partyPicker(main.querySelector('#pur-sup'), 'SUPPLIER', (p) => {
    filter.supplierId = p?.id;
    list.reset();
  });
  main.querySelector('form').addEventListener('change', (e) => {
    if (['status', 'from', 'to'].includes(e.target.name)) {
      filter[e.target.name] = e.target.value || undefined;
      list.reset();
    }
  });
  const list = createList(main.querySelector('#pur-list'), {
    fetch: ({ page, limit }) => apiFetch(`/purchases${qs({ ...filter, page, limit })}`),
    head: '<th>Date</th><th>Supplier bill</th><th>Supplier</th><th>Godown</th><th class="text-right">Total</th><th>Status</th>',
    row: (p) => `${dateCell(p.purchaseDate)}<td class="font-medium num">${esc(p.supplierBillNo)}</td>
      <td class="cell-name" title="${esc(p.supplier.name)}">${esc(p.supplier.name)}</td><td>${esc(p.godown.name)}</td>
      <td class="text-right num${p.status === 'CANCELLED' ? ' cell-strike' : ''}">${money(p.total)}</td><td>${statusBadge(p.status)}</td>`,
    empty: 'No purchases yet. Enter a supplier bill with “New purchase”.',
    onOpen: (p) => openPurchase(p.id, me, () => list.reload()),
  });
  list.reset();
  main.querySelector('#new-pur').addEventListener('click', () => purchaseDialog({ onDone: (p) => (list.reload(), openPurchase(p.id, me, () => list.reload())) }));
}

async function purchaseDialog({ onDone }) {
  let gOpts;
  try {
    gOpts = await godownOptions();
  } catch (e) {
    return toast(errMsg(e), { type: 'error' });
  }
  if (!gOpts.length) return toast('Add a godown first (Settings → Godowns).', { type: 'error' });
  let supplier = null;
  let lines;
  formDialog({
    title: 'New purchase',
    description: 'Enter the supplier’s bill as printed. Rates are per unit, before VAT. Batch products need a batch number.',
    wide: true,
    submitLabel: 'Post purchase',
    body: `<div class="form-cols">
        <div class="field"><label class="label" for="pd-sup">Supplier</label><div id="pd-sup-host"></div></div>
        ${field({ name: 'godownId', label: 'Receive into godown', options: gOpts, required: true })}
        ${field({ name: 'supplierBillNo', label: 'Supplier bill no.', required: true, attrs: 'maxlength="50"' })}
        ${field({ name: 'purchaseDate', label: 'Bill date', type: 'date', value: nepalTodayISO(), required: true })}
      </div>
      <div id="pd-lines"></div>
      <div class="form-cols">${field({ name: 'discount', label: 'Bill discount (Rs)', type: 'number', attrs: 'min="0" step="0.01"', placeholder: '0' })}</div>`,
    onOpen: ({ form }) => {
      partyPicker(form.querySelector('#pd-sup-host'), 'SUPPLIER', (p) => (supplier = p), { inputId: 'pd-sup' });
      lines = lineEditor(form.querySelector('#pd-lines'), { mode: 'purchase', getBillDiscount: () => form.elements.discount.value });
      form.elements.discount.addEventListener('input', () => lines.update());
    },
    onSubmit: async (v) => {
      if (!supplier) throw new Error('Choose the supplier.');
      if (!v.supplierBillNo) throw new Error('Enter the supplier bill number.');
      if (!v.purchaseDate) throw new Error('Enter the bill date.');
      const body = { supplierId: supplier.id, godownId: v.godownId, supplierBillNo: v.supplierBillNo, purchaseDate: v.purchaseDate, items: lines.items() };
      if (v.discount) body.discount = num(v.discount);
      const p = await apiFetch('/purchases', { method: 'POST', body: JSON.stringify(body) });
      toast(`Purchase ${p.supplierBillNo} posted; stock added to ${p.godown.name}.`, { type: 'success' });
      onDone?.(p);
    },
  });
}

async function openPurchase(id, me, onChange) {
  const dlg = viewDialog({ title: 'Purchase' });
  const load = async () => {
    try {
      const p = await apiFetch(`/purchases/${id}`);
      dlg.setTitle(`Purchase bill ${p.supplierBillNo}`);
      dlg.setBody(detail(p, me));
      dlg.root.querySelector('[data-cancel]')?.addEventListener('click', () =>
        reasonDialog({
          title: `Cancel purchase ${p.supplierBillNo}?`,
          description: 'The stock received is taken back out of the godown and the supplier ledger is reversed. This is refused if the stock has already been sold.',
          submitLabel: 'Cancel purchase',
          onSubmit: async (reason) => {
            await apiFetch(`/purchases/${p.id}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) });
            toast('Purchase cancelled.', { type: 'success' });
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

function detail(p, me) {
  return `<div class="badges">${statusBadge(p.status)}</div>
    ${p.status === 'CANCELLED' ? `<div class="warn-box">Cancelled ${esc(dateText(p.cancelledAt))} by ${esc(p.cancelledBy?.name ?? '')}: ${esc(p.cancelReason ?? '')}</div>` : ''}
    ${facts([
      ['Supplier', `${esc(p.supplier.name)}${p.supplier.panVatNo ? `<span class="sub">PAN ${esc(p.supplier.panVatNo)}</span>` : ''}`],
      ['Bill date', esc(dateText(p.purchaseDate))],
      ['Godown', esc(p.godown.name)],
      ['Entered by', esc(p.createdBy?.name ?? '')],
    ])}
    ${table(
      '<th>Product</th><th>Batch</th><th class="text-right">Qty</th><th class="text-right">Rate</th><th class="text-right">Disc</th><th class="text-right">Amount</th>',
      p.items.map(
        (i) => `<td class="wrap"><span class="font-medium">${esc(i.product.name)}</span><span class="sub">${esc(i.product.sku)}</span></td>
          <td>${i.batch ? `${esc(i.batch.batchNo)}${i.batch.expiryDate ? `<span class="sub">exp ${esc(i.batch.expiryDate.slice(0, 10))}</span>` : ''}` : '<span class="muted">–</span>'}</td>
          <td class="text-right num">${qty(i.quantity)} ${esc(i.unit.name)}</td><td class="text-right num">${money(i.rate)}</td>
          <td class="text-right num">${Number(i.discount) ? money(i.discount) : '–'}</td><td class="text-right num">${money(i.amount)}</td>`,
      ),
    )}
    ${totalsBlock([
      ['Subtotal', money(p.subtotal)],
      Number(p.discount) > 0 && ['Discount', `− ${money(p.discount)}`],
      ['VAT', money(p.vatAmount)],
      ['Total', money(p.total), true],
    ])}
    <div class="dialog-foot">
      ${p.status === 'POSTED' && has(me, 'OWNER', 'MANAGER') ? `<button type="button" class="btn btn-outline" data-cancel>${icon('Ban')} Cancel purchase</button>` : ''}
      <button type="button" class="btn btn-primary" data-close>Close</button>
    </div>`;
}
