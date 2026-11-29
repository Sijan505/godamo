/**
 * Stock: balances by godown (from movements), stock card per product, low
 * stock, expiry, transfers, adjustments/damage, physical counts, valuation,
 * and the product master (Products tab).
 */
import {
  apiFetch,
  createList,
  dateCell,
  dateText,
  debounce,
  errMsg,
  esc,
  facts,
  field,
  formDialog,
  godownOptions,
  has,
  icon,
  lineEditor,
  loadInto,
  money,
  mountTabs,
  pageHead,
  qs,
  qty,
  statusBadge,
  table,
  timeText,
  titleCase,
  toast,
  viewDialog,
  badge,
} from '../kit.js';
import { renderProductsTab } from './products.js';

export function renderStock(main, me) {
  const canTransfer = has(me, 'OWNER', 'MANAGER', 'GODOWN');
  const canAdjust = has(me, 'OWNER', 'MANAGER');
  const seesValue = !has(me, 'GODOWN');
  main.innerHTML = `<div class="page-inner">
    ${pageHead(
      'Stock',
      'Stock is always the sum of movements: purchases, sales, returns, transfers and adjustments',
      `${canTransfer ? `<button type="button" class="btn btn-outline" id="st-transfer">${icon('ArrowLeftRight')} Transfer</button>` : ''}
       ${canAdjust ? `<button type="button" class="btn btn-outline" id="st-adjust">${icon('Pencil')} Adjust / damage</button>` : ''}
       ${canTransfer ? `<button type="button" class="btn btn-outline" id="st-count">${icon('ClipboardList')} New count</button>` : ''}`,
    )}
    <div class="card"><div class="card-content"><div id="st-tabs"></div></div></div>
  </div>`;

  let refresh = () => {};
  const tabs = mountTabs(
    main.querySelector('#st-tabs'),
    [
      { id: 'stock', label: 'Stock' },
      { id: 'low', label: 'Low stock' },
      { id: 'expiring', label: 'Expiring' },
      ...(canTransfer ? [{ id: 'counts', label: 'Counts' }] : []),
      { id: 'products', label: 'Products' },
      ...(seesValue ? [{ id: 'valuation', label: 'Valuation' }] : []),
    ],
    (tab, panel) => {
      refresh = () => {};
      if (tab === 'stock') refresh = stockTab(panel, seesValue);
      if (tab === 'low') refresh = lowTab(panel);
      if (tab === 'expiring') refresh = expiringTab(panel);
      if (tab === 'counts') refresh = countsTab(panel, me);
      if (tab === 'products') renderProductsTab(panel, me);
      if (tab === 'valuation') refresh = valuationTab(panel);
    },
  );
  const after = () => refresh();
  main.querySelector('#st-transfer')?.addEventListener('click', () => transferDialog(after));
  main.querySelector('#st-adjust')?.addEventListener('click', () => adjustDialog(after));
  main.querySelector('#st-count')?.addEventListener('click', () =>
    countDialog((c) => {
      if (tabs.current === 'counts') refresh();
      else tabs.select('counts');
      openCount(c.id, me, () => refresh());
    }),
  );
}

// ─── Tabs ───────────────────────────────────────────────────────────────────

async function godownFilter() {
  try {
    return field({ name: 'godownId', label: 'Godown', options: await godownOptions(true) });
  } catch {
    return '';
  }
}

function stockTab(panel, seesValue) {
  const filter = {};
  panel.innerHTML = `<form class="toolbar">
      <div class="field grow"><label class="label" for="st-search">Search</label><input class="input" id="st-search" name="search" type="search" placeholder="Name, SKU or barcode" /></div>
      <span id="st-gd"></span>
    </form><div id="st-list"></div>`;
  godownFilter().then((html) => {
    const host = panel.querySelector('#st-gd');
    if (!host) return;
    host.outerHTML = html;
    panel.querySelector('[name=godownId]')?.addEventListener('change', (e) => {
      filter.godownId = e.target.value || undefined;
      list.reset();
    });
  });
  panel.querySelector('#st-search').addEventListener(
    'input',
    debounce((e) => {
      filter.search = e.target.value.trim() || undefined;
      list.reset();
    }, 300),
  );
  const list = createList(panel.querySelector('#st-list'), {
    fetch: ({ page, limit }) => apiFetch(`/stock${qs({ ...filter, page, limit })}`),
    head: `<th>Product</th><th>Category</th><th class="text-right">In stock</th><th>By godown</th>${seesValue ? '<th class="text-right">Avg cost</th><th class="text-right">Value</th>' : ''}`,
    row: (s) => `<td class="wrap"><span class="font-medium">${esc(s.name)}</span><span class="sub">${esc(s.sku)}</span></td>
      <td>${esc(s.category?.name ?? '')}</td>
      <td class="text-right num ${Number(s.baseQty) <= 0 ? 'text-danger' : 'font-medium'}">${esc(s.text)}</td>
      <td class="wrap muted" style="font-size: 0.8125rem">${s.byGodown.length ? s.byGodown.map((g) => `${esc(g.godownName)}: ${esc(g.text)}`).join('<br>') : '–'}</td>
      ${seesValue ? `<td class="text-right num">${money(s.avgCost)}</td><td class="text-right num">${money(s.value)}</td>` : ''}`,
    empty: 'No products found.',
    onOpen: (s) => openStockCard(s, filter.godownId),
  });
  list.reset();
  return () => list.reload();
}

function lowTab(panel) {
  panel.innerHTML = `<form class="toolbar"><span id="lw-gd"></span></form><div id="lw-list"></div>`;
  let godownId;
  const list = createList(panel.querySelector('#lw-list'), {
    fetch: () => apiFetch(`/stock/low${qs({ godownId })}`),
    head: '<th>Product</th><th class="text-right">In stock</th><th class="text-right">Reorder level</th><th class="text-right">Short by</th>',
    row: (r) => `<td class="wrap"><span class="font-medium">${esc(r.name)}</span><span class="sub">${esc(r.sku)}</span></td>
      <td class="text-right num text-danger">${esc(r.text)}</td><td class="text-right num">${esc(r.reorderText)}</td>
      <td class="text-right num font-medium">${qty(r.shortBy)} ${esc(r.baseUnit)}</td>`,
    empty: 'Nothing is at or below its reorder level.',
    onOpen: (r) => openStockCard({ productId: r.productId, name: r.name, sku: r.sku }, godownId),
  });
  godownFilter().then((html) => {
    const host = panel.querySelector('#lw-gd');
    if (!host) return;
    host.outerHTML = html;
    panel.querySelector('[name=godownId]')?.addEventListener('change', (e) => {
      godownId = e.target.value || undefined;
      list.reset();
    });
  });
  list.reset();
  return () => list.reload();
}

function expiringTab(panel) {
  let godownId;
  let days = 30;
  panel.innerHTML = `<form class="toolbar">
      ${field({ name: 'days', label: 'Expiring within', options: [['30', '30 days'], ['60', '60 days'], ['90', '90 days'], ['180', '6 months'], ['365', '1 year']], value: '30' })}
      <span id="ex-gd"></span>
    </form><div id="ex-list"></div>`;
  const list = createList(panel.querySelector('#ex-list'), {
    fetch: async () => (await apiFetch(`/stock/expiring${qs({ godownId, days })}`)).items,
    head: '<th>Product</th><th>Batch</th><th>Godown</th><th>Expiry</th><th>Status</th><th class="text-right">Quantity</th>',
    row: (b) => `<td class="wrap"><span class="font-medium">${esc(b.product.name)}</span><span class="sub">${esc(b.product.sku)}</span></td>
      <td class="num">${esc(b.batchNo)}</td><td>${esc(b.godown.name)}</td>${dateCell(b.expiryDate)}
      <td>${b.expired ? badge('Expired', 'danger') : badge(`${b.daysLeft} days left`, b.daysLeft <= 7 ? 'danger' : 'warning')}</td>
      <td class="text-right num">${esc(b.text)}</td>`,
    empty: 'No batches expire in this period.',
  });
  panel.querySelector('[name=days]').addEventListener('change', (e) => {
    days = Number(e.target.value);
    list.reset();
  });
  godownFilter().then((html) => {
    const host = panel.querySelector('#ex-gd');
    if (!host) return;
    host.outerHTML = html;
    panel.querySelector('[name=godownId]')?.addEventListener('change', (e) => {
      godownId = e.target.value || undefined;
      list.reset();
    });
  });
  list.reset();
  return () => list.reload();
}

function countsTab(panel, me) {
  panel.innerHTML = `<form class="toolbar">${field({ name: 'status', label: 'Status', options: [['', 'All'], ['PENDING', 'Pending'], ['APPLIED', 'Applied']] })}</form><div id="ct-list"></div>`;
  let status;
  const list = createList(panel.querySelector('#ct-list'), {
    fetch: ({ page, limit }) => apiFetch(`/stock/counts${qs({ status, page, limit })}`),
    head: '<th>Counted</th><th>Godown</th><th class="text-right">Lines</th><th>By</th><th>Note</th><th>Status</th>',
    row: (c) => `${dateCell(c.createdAt)}<td>${esc(c.godown.name)}</td><td class="text-right">${c._count?.items ?? ''}</td>
      <td>${esc(c.createdBy.name)}</td><td class="cell-name">${esc(c.note ?? '')}</td><td>${statusBadge(c.status)}</td>`,
    empty: 'No stock counts yet. Use “New count” after counting a shelf or the whole godown.',
    onOpen: (c) => openCount(c.id, me, () => list.reload()),
  });
  panel.querySelector('[name=status]').addEventListener('change', (e) => {
    status = e.target.value || undefined;
    list.reset();
  });
  list.reset();
  return () => list.reload();
}

function valuationTab(panel) {
  const load = () =>
    loadInto(panel, () => apiFetch('/stock/valuation'), (v) => `
      ${table(
        '<th>Godown</th><th class="text-right">Products in stock</th><th class="text-right">Value</th>',
        v.godowns.map((g) => `<td>${esc(g.godownName)}${g.isActive ? '' : ' ' + badge('Inactive', 'outline')}</td><td class="text-right">${g.productsInStock}</td><td class="text-right num">${money(g.value)}</td>`),
        { foot: `<tr><td>Total</td><td></td><td class="text-right num">${money(v.total)}</td></tr>`, empty: 'No stock yet.' },
      )}
      <p class="hint">${esc(v.method)}.</p>`);
  load();
  return load;
}

// ─── Stock card ─────────────────────────────────────────────────────────────

const MOVE_LABELS = {
  OPENING: 'Opening',
  PURCHASE: 'Purchase',
  SALE: 'Sale',
  SALES_RETURN: 'Sales return',
  PURCHASE_RETURN: 'Purchase return',
  TRANSFER_IN: 'Transfer in',
  TRANSFER_OUT: 'Transfer out',
  ADJUSTMENT: 'Adjustment',
  DAMAGE: 'Damage',
};

async function openStockCard(item, godownId) {
  const dlg = viewDialog({ title: `Stock card: ${item.name}` });
  let gOpts = [];
  try {
    gOpts = await godownOptions(true);
  } catch {
    /* filter just won't show */
  }
  const filter = { godownId };
  dlg.setBody(`<form class="toolbar">
      ${gOpts.length ? field({ name: 'godownId', label: 'Godown', options: gOpts, value: godownId ?? '' }) : ''}
      ${field({ name: 'from', label: 'From', type: 'date' })}
      ${field({ name: 'to', label: 'To', type: 'date' })}
    </form><div id="sc-body"></div>`);
  const body = dlg.root.querySelector('#sc-body');
  const load = () =>
    loadInto(body, () => apiFetch(`/stock/${item.productId}/card${qs(filter)}`), (c) => `
      ${facts([
        ['SKU', esc(c.product.sku)],
        ['Opening', esc(c.openingText)],
        ['Closing', `<span class="font-semibold">${esc(c.closingText)}</span>`],
      ])}
      ${table(
        `<th>When</th><th>Type</th><th>Godown</th><th>Batch</th><th class="text-right">In</th><th class="text-right">Out</th><th class="text-right">Balance (${esc(c.product.baseUnit)})</th><th>By</th>`,
        c.movements.map(
          (m) => `<td>${esc(timeText(m.at))}</td><td>${esc(MOVE_LABELS[m.type] ?? titleCase(m.type))}${m.isReversal ? ' ' + badge('Reversal', 'outline') : ''}</td>
            <td>${esc(m.godown.name)}</td><td>${m.batch ? esc(m.batch.batchNo) : '<span class="muted">–</span>'}</td>
            <td class="text-right num text-success">${Number(m.in) ? qty(m.in) : ''}</td><td class="text-right num text-danger">${Number(m.out) ? qty(m.out) : ''}</td>
            <td class="text-right num font-medium">${qty(m.balance)}</td><td>${esc(m.by?.name ?? '')}</td>`,
        ),
        { empty: 'No movements in this period.' },
      )}
      ${c.truncated ? '<p class="hint">Only the first rows are shown; narrow the dates to see the rest.</p>' : ''}`);
  dlg.root.querySelector('form').addEventListener('change', (e) => {
    filter[e.target.name] = e.target.value || undefined;
    load();
  });
  load();
}

// ─── Transfers, adjustments, counts ─────────────────────────────────────────

async function needGodowns(min = 1) {
  const opts = await godownOptions();
  if (opts.length < min) {
    toast(min > 1 ? 'You need at least two godowns to transfer stock (Settings → Godowns).' : 'Add a godown first (Settings → Godowns).', { type: 'error' });
    return null;
  }
  return opts;
}

async function transferDialog(onDone) {
  let opts;
  try {
    opts = await needGodowns(2);
  } catch (e) {
    return toast(errMsg(e), { type: 'error' });
  }
  if (!opts) return;
  let lines;
  formDialog({
    title: 'Transfer stock',
    description: 'Moves stock between godowns. Batches are picked first-expiry-first unless you choose one.',
    wide: true,
    submitLabel: 'Transfer',
    body: `<div class="form-cols">
        ${field({ name: 'fromGodownId', label: 'From godown', options: opts, value: opts[0][0], required: true })}
        ${field({ name: 'toGodownId', label: 'To godown', options: opts, value: opts[1][0], required: true })}
      </div><div id="tr-lines"></div>${field({ name: 'note', label: 'Note', type: 'textarea' })}`,
    onOpen: ({ form }) => {
      lines = lineEditor(form.querySelector('#tr-lines'), { mode: 'transfer', getGodownId: () => form.elements.fromGodownId.value });
      form.elements.fromGodownId.addEventListener('change', () => lines.reloadBatches());
    },
    onSubmit: async (v) => {
      if (v.fromGodownId === v.toGodownId) throw new Error('Choose two different godowns.');
      await apiFetch('/stock/transfers', { method: 'POST', body: JSON.stringify({ fromGodownId: v.fromGodownId, toGodownId: v.toGodownId, items: lines.items(), note: v.note }) });
      toast('Stock transferred.', { type: 'success' });
      onDone?.();
    },
  });
}

async function adjustDialog(onDone) {
  let opts;
  try {
    opts = await needGodowns();
  } catch (e) {
    return toast(errMsg(e), { type: 'error' });
  }
  if (!opts) return;
  let lines;
  formDialog({
    title: 'Adjust stock',
    description: 'Positive quantities add stock, negative ones remove it. Use <strong>Damage</strong> for broken or expired goods written off.',
    wide: true,
    submitLabel: 'Post adjustment',
    body: `<div class="form-cols">
        ${field({ name: 'godownId', label: 'Godown', options: opts, required: true })}
        ${field({ name: 'type', label: 'Type', options: [['ADJUSTMENT', 'Adjustment (correction)'], ['DAMAGE', 'Damage / write-off']], required: true })}
      </div><div id="ad-lines"></div>${field({ name: 'reason', label: 'Reason', type: 'textarea', required: true })}`,
    onOpen: ({ form }) => {
      lines = lineEditor(form.querySelector('#ad-lines'), { mode: 'adjust', getGodownId: () => form.elements.godownId.value });
      form.elements.godownId.addEventListener('change', () => lines.reloadBatches());
    },
    onSubmit: async (v) => {
      if (!v.reason || v.reason.length < 3) throw new Error('Write the reason (at least 3 characters).');
      const items = lines.items();
      if (v.type === 'DAMAGE' && items.some((i) => i.quantity > 0)) throw new Error('Damage removes stock: use negative quantities.');
      await apiFetch('/stock/adjustments', { method: 'POST', body: JSON.stringify({ godownId: v.godownId, type: v.type, reason: v.reason, items }) });
      toast('Adjustment posted.', { type: 'success' });
      onDone?.();
    },
  });
}

async function countDialog(onDone) {
  let opts;
  try {
    opts = await needGodowns();
  } catch (e) {
    return toast(errMsg(e), { type: 'error' });
  }
  if (!opts) return;
  let lines;
  formDialog({
    title: 'Record a stock count',
    description: 'Enter what you physically counted. The system compares it with its own figures; an owner or manager then applies the differences.',
    wide: true,
    submitLabel: 'Save count',
    body: `${field({ name: 'godownId', label: 'Godown', options: opts, required: true })}<div id="ct-lines"></div>${field({ name: 'note', label: 'Note', type: 'textarea', placeholder: 'e.g. Shelf A, monthly count' })}`,
    onOpen: ({ form }) => {
      lines = lineEditor(form.querySelector('#ct-lines'), { mode: 'count', getGodownId: () => form.elements.godownId.value });
      form.elements.godownId.addEventListener('change', () => lines.reloadBatches());
    },
    onSubmit: async (v) => {
      const c = await apiFetch('/stock/counts', { method: 'POST', body: JSON.stringify({ godownId: v.godownId, note: v.note, items: lines.items() }) });
      toast('Count saved. Review the differences, then apply them.', { type: 'success' });
      onDone?.(c);
    },
  });
}

async function openCount(id, me, onChange) {
  const dlg = viewDialog({ title: 'Stock count' });
  const load = async () => {
    try {
      const c = await apiFetch(`/stock/counts/${id}`);
      const diffs = c.items.filter((i) => Number(i.differenceBaseQty) !== 0).length;
      dlg.setTitle(`Stock count · ${c.godown.name}`);
      dlg.setBody(`<div class="badges">${statusBadge(c.status)}</div>
        ${facts([
          ['Counted', esc(dateText(c.createdAt))],
          ['By', esc(c.createdBy.name)],
          c.appliedBy && ['Applied by', `${esc(c.appliedBy.name)}<span class="sub">${esc(dateText(c.appliedAt))}</span>`],
          ['Differences', `${diffs} of ${c.items.length} lines`],
        ])}
        ${c.note ? `<div class="note-box">${esc(c.note)}</div>` : ''}
        ${table(
          '<th>Product</th><th>Batch</th><th class="text-right">System</th><th class="text-right">Counted</th><th class="text-right">Difference</th>',
          c.items.map((i) => {
            const d = Number(i.differenceBaseQty);
            return `<td class="wrap"><span class="font-medium">${esc(i.product.name)}</span><span class="sub">${esc(i.product.sku)}</span></td>
              <td>${i.batch ? esc(i.batch.batchNo) : '<span class="muted">–</span>'}</td>
              <td class="text-right num">${esc(i.systemText)}</td><td class="text-right num">${esc(i.countedText)}</td>
              <td class="text-right num ${d > 0 ? 'text-success' : d < 0 ? 'text-danger' : 'muted'}">${esc(i.differenceText)}</td>`;
          }),
        )}
        ${c.status === 'PENDING' ? '<p class="hint">System figures are as at the time of counting. Applying posts an adjustment for each difference.</p>' : ''}
        <div class="dialog-foot">
          <button type="button" class="btn btn-outline" data-close>Close</button>
          ${c.status === 'PENDING' && has(me, 'OWNER', 'MANAGER') ? `<button type="button" class="btn btn-primary" data-apply>${icon('Check')} Apply differences</button>` : ''}
        </div>`);
      dlg.root.querySelector('[data-apply]')?.addEventListener('click', () =>
        formDialog({
          title: 'Apply this count?',
          description: `Posts adjustment movements for ${diffs} line(s) so the system stock matches what was counted. This cannot be undone (only corrected with a new adjustment).`,
          submitLabel: 'Apply',
          body: '',
          onSubmit: async () => {
            await apiFetch(`/stock/counts/${c.id}/apply`, { method: 'POST' });
            toast('Count applied.', { type: 'success' });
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
