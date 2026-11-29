/**
 * Sales orders: book (server-priced), edit drafts, confirm, cancel and bill
 * into a VAT invoice. Salesmen book from the Field app; the office sees all.
 */
import {
  apiFetch,
  badge,
  cached,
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
  lineEditor,
  money,
  mountTabs,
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
import { issueInvoice, openInvoice } from './invoices.js';

export function renderSalesOrders(main, me) {
  main.innerHTML = `<div class="page-inner">
    ${pageHead('Sales orders', 'Orders booked by salesmen and the office, from draft to billed', `<button type="button" class="btn btn-primary" id="new-order">${icon('Plus')} New order</button>`)}
    <div class="card"><div class="card-content"><div id="so-tabs"></div></div></div>
  </div>`;
  let list;
  mountTabs(
    main.querySelector('#so-tabs'),
    [
      { id: 'open', label: 'To bill' },
      { id: 'DRAFT', label: 'Drafts' },
      { id: 'BILLED', label: 'Billed' },
      { id: 'CANCELLED', label: 'Cancelled' },
      { id: 'all', label: 'All' },
    ],
    (tab, panel) => {
      panel.innerHTML = `<form class="toolbar">
        <div class="field grow"><span class="label">Party</span><div id="so-party"></div></div>
        ${field({ name: 'from', label: 'From', type: 'date' })}
        ${field({ name: 'to', label: 'To', type: 'date' })}
      </form><div id="so-list"></div>`;
      const filter = {};
      partyPicker(panel.querySelector('#so-party'), 'CUSTOMER', (p) => {
        filter.partyId = p?.id;
        list.reset();
      });
      panel.querySelector('form').addEventListener('change', (e) => {
        if (['from', 'to'].includes(e.target.name)) {
          filter[e.target.name] = e.target.value || undefined;
          list.reset();
        }
      });
      const status = tab === 'open' ? 'CONFIRMED' : tab === 'all' ? undefined : tab;
      list = createList(panel.querySelector('#so-list'), {
        fetch: ({ page, limit }) => apiFetch(`/sales-orders${qs({ ...filter, status, page, limit })}`),
        head: '<th>Order</th><th>Date</th><th>Party</th><th>Salesman</th><th>Godown</th><th class="text-right">Total (est.)</th><th>Status</th>',
        row: (o) => `<td class="font-medium num">${esc(o.orderNo)}</td>${dateCell(o.orderDate)}
          <td class="cell-name" title="${esc(o.party.name)}">${esc(o.party.name)}</td>
          <td>${esc(o.salesman.name)}</td><td>${esc(o.godown.name)}</td>
          <td class="text-right num">${money(o.total)}</td><td>${statusBadge(o.status)}</td>`,
        empty: tab === 'open' ? 'No confirmed orders waiting to be billed.' : 'No orders here.',
        onOpen: (o) => openOrder(o.id, me, () => list.reload()),
      });
      list.reset();
    },
  );
  main.querySelector('#new-order').addEventListener('click', () => orderDialog(me, { onDone: (o) => (list?.reload(), openOrder(o.id, me, () => list?.reload())) }));
}

/** New order, or edit a DRAFT (`order` given). */
async function orderDialog(me, { order, onDone } = {}) {
  let gOpts;
  let salesmen = [];
  try {
    gOpts = await godownOptions();
    if (!order && has(me, 'OWNER', 'MANAGER')) {
      salesmen = (await cached('/users')).filter((u) => u.role === 'SALESMAN' && u.isActive);
    }
  } catch (e) {
    return toast(errMsg(e), { type: 'error' });
  }
  if (!gOpts.length) return toast('Add a godown first (Settings → Godowns).', { type: 'error' });
  let party = order ? order.party : null;
  let lines;
  formDialog({
    title: order ? `Edit order ${order.orderNo}` : 'New sales order',
    description: 'Rates come from the party’s price tier or special prices. Stock is not reserved until the order is billed.',
    wide: true,
    submitLabel: order ? 'Save changes' : 'Save as draft',
    body: `<div class="form-cols">
        <div class="field"><label class="label" for="so-party-in">Customer</label><div id="so-party-host"></div></div>
        ${field({ name: 'godownId', label: 'Godown', options: gOpts, value: order?.godown.id, required: true })}
        ${salesmen.length ? field({ name: 'salesmanId', label: 'Booked for salesman', options: [['', 'Me (office)'], ...salesmen.map((s) => [s.id, s.name])] }) : ''}
      </div>
      <div id="so-lines"></div>
      ${field({ name: 'notes', label: 'Notes', type: 'textarea', value: order?.notes ?? '' })}`,
    onOpen: ({ form }) => {
      const pick = partyPicker(form.querySelector('#so-party-host'), 'CUSTOMER', (p) => {
        party = p;
        lines.refreshPrices();
      }, { inputId: 'so-party-in' });
      if (party) {
        pick.set(party);
        pick.input.disabled = !!order; // an order's party can't change
      }
      lines = lineEditor(form.querySelector('#so-lines'), { mode: 'sale', getPartyId: () => party?.id, getGodownId: () => form.elements.godownId.value });
      if (order) {
        lines.setLines(order.items.map((i) => ({ productId: i.product.id, unitId: i.unit.id, quantity: i.quantity, discountPercent: i.discountPercent }))).catch((e) => toast(errMsg(e), { type: 'error' }));
      }
    },
    onSubmit: async (v) => {
      if (!party) throw new Error('Choose the customer.');
      const items = lines.items();
      const saved = order
        ? await apiFetch(`/sales-orders/${order.id}`, { method: 'PATCH', body: JSON.stringify({ godownId: v.godownId, items, notes: v.notes }) })
        : await apiFetch('/sales-orders', {
            method: 'POST',
            body: JSON.stringify({ partyId: party.id, godownId: v.godownId, items, notes: v.notes, salesmanId: v.salesmanId }),
          });
      toast(order ? 'Order updated.' : `Order ${saved.orderNo} saved as draft.`, { type: 'success' });
      if (saved.stockWarnings?.length) toast(saved.stockWarnings.map((w) => w.message).join(' · '), { type: 'error', ms: 8000 });
      onDone?.(saved);
    },
  });
}

export async function openOrder(id, me, onChange) {
  const dlg = viewDialog({ title: 'Sales order' });
  const load = async () => {
    try {
      const o = await apiFetch(`/sales-orders/${id}`);
      dlg.setTitle(`Sales order ${o.orderNo}`);
      dlg.setBody(detail(o));
      wire(o);
    } catch (e) {
      dlg.setError(errMsg(e));
    }
  };
  const changed = () => {
    load();
    onChange?.();
  };
  const wire = (o) => {
    const on = (sel, fn) => dlg.root.querySelector(sel)?.addEventListener('click', fn);
    on('[data-edit]', () => orderDialog(me, { order: o, onDone: changed }));
    on('[data-confirm]', async (e) => {
      try {
        e.target.closest('button').disabled = true;
        await apiFetch(`/sales-orders/${o.id}/confirm`, { method: 'POST' });
        toast(`Order ${o.orderNo} confirmed.`, { type: 'success' });
        changed();
      } catch (err) {
        toast(errMsg(err), { type: 'error' });
        load();
      }
    });
    on('[data-cancel]', () =>
      reasonDialog({
        title: `Cancel order ${o.orderNo}?`,
        submitLabel: 'Cancel order',
        onSubmit: async (reason) => {
          await apiFetch(`/sales-orders/${o.id}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) });
          toast('Order cancelled.', { type: 'success' });
          changed();
        },
      }),
    );
    on('[data-bill]', () =>
      formDialog({
        title: `Bill order ${o.orderNo}`,
        description: `Issues a VAT invoice to <strong>${esc(o.party.name)}</strong> for the order’s items, priced again today. Stock leaves <strong>${esc(o.godown.name)}</strong> (first expiry first).`,
        submitLabel: 'Issue invoice',
        body: field({ name: 'discountAmount', label: 'Bill discount (Rs, before VAT)', type: 'number', attrs: 'min="0" step="0.01"', placeholder: '0' }),
        onSubmit: async (v) => {
          const body = { partyId: o.party.id, orderId: o.id };
          if (v.discountAmount) body.discountAmount = Number(v.discountAmount);
          const inv = await issueInvoice(body, me, o.party.name);
          if (!inv) return false;
          toast(`Invoice ${invoiceNo(inv)} issued.`, { type: 'success' });
          changed();
          openInvoice(inv.id, me, { onChange });
        },
      }),
    );
    dlg.root.querySelectorAll('[data-invoice]').forEach((b) => b.addEventListener('click', () => openInvoice(b.dataset.invoice, me, { onChange })));
  };
  load();
}

function detail(o) {
  const s = o.status;
  return `<div class="badges">${statusBadge(s)}</div>
    ${s === 'CANCELLED' && o.cancelReason ? `<div class="warn-box">Cancelled: ${esc(o.cancelReason)}</div>` : ''}
    ${facts([
      ['Customer', `${esc(o.party.name)}${o.party.phone ? `<span class="sub">${esc(o.party.phone)}</span>` : ''}`],
      ['Order date', esc(dateText(o.orderDate))],
      ['Salesman', esc(o.salesman.name)],
      ['Godown', esc(o.godown.name)],
    ])}
    ${table(
      '<th>Product</th><th class="text-right">Qty</th><th class="text-right">Rate</th><th class="text-right">Disc %</th><th class="text-right">Amount</th>',
      o.items.map(
        (i) => `<td class="wrap"><span class="font-medium">${esc(i.product.name)}</span><span class="sub">${esc(i.product.sku)}</span></td>
          <td class="text-right num">${qty(i.quantity)} ${esc(i.unit.name)}</td><td class="text-right num">${money(i.rate)}</td>
          <td class="text-right num">${Number(i.discountPercent) ? qty(i.discountPercent) : '–'}</td><td class="text-right num">${money(i.amount)}</td>`,
      ),
    )}
    ${totalsBlock([
      ['Subtotal', money(o.subtotal)],
      ['VAT', money(o.vatAmount)],
      ['Total (estimate)', money(o.total), true],
    ])}
    ${o.notes ? `<div class="note-box">${esc(o.notes)}</div>` : ''}
    ${o.invoices?.length ? `<div class="dialog-section"><h3>Invoices</h3><div class="actions">${o.invoices
      .map((i) => `<button type="button" class="btn btn-outline btn-sm" data-invoice="${i.id}">${icon('FileText')} ${esc(invoiceNo(i))} ${i.status === 'CANCELLED' ? badge('Cancelled', 'outline') : ''}</button>`)
      .join('')}</div></div>` : ''}
    <div class="dialog-foot">
      ${s === 'DRAFT' || s === 'CONFIRMED' ? `<button type="button" class="btn btn-outline" data-cancel>${icon('Ban')} Cancel order</button>` : ''}
      ${s === 'DRAFT' ? `<button type="button" class="btn btn-outline" data-edit>${icon('Pencil')} Edit</button><button type="button" class="btn btn-primary" data-confirm>${icon('Check')} Confirm order</button>` : ''}
      ${s === 'CONFIRMED' ? `<button type="button" class="btn btn-primary" data-bill>${icon('FileText')} Bill this order</button>` : ''}
    </div>`;
}
