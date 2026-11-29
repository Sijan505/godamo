/**
 * Reports: outstanding (receivable / payable), receivable ageing,
 * collections for a period, and cash held by salesmen/drivers.
 * Tables can be saved as CSV for Excel.
 */
import {
  apiFetch,
  dateCell,
  downloadCsv,
  esc,
  field,
  go,
  icon,
  loadInto,
  methodLabel,
  money,
  mountTabs,
  nepalTodayISO,
  pageHead,
  qs,
  table,
  titleCase,
} from '../kit.js';
import { isoToBS } from '../nepali-date.js';

export function renderReports(main) {
  main.innerHTML = `<div class="page-inner">
    ${pageHead('Reports', 'Money owed, ageing, collections and cash in hand')}
    <div class="card"><div class="card-content"><div id="rp-tabs"></div></div></div>
  </div>`;
  mountTabs(
    main.querySelector('#rp-tabs'),
    [
      { id: 'outstanding', label: 'Outstanding' },
      { id: 'ageing', label: 'Ageing' },
      { id: 'collections', label: 'Collections' },
      { id: 'cash', label: 'Cash in hand' },
    ],
    (tab, panel) => {
      if (tab === 'outstanding') outstandingTab(panel);
      if (tab === 'ageing') ageingTab(panel);
      if (tab === 'collections') collectionsTab(panel);
      if (tab === 'cash') cashTab(panel);
    },
  );
}

const stat = (k, v, tone = '') => `<div class="mini-stat ${tone}"><p class="k">${esc(k)}</p><p class="v">${v}</p></div>`;
const csvBtn = '<button type="button" class="btn btn-outline btn-sm" data-csv>' + icon('Download') + ' Save as CSV</button>';
const plain = (v) => Number(v ?? 0).toFixed(2);

function partyLink(p) {
  return `<a href="/parties?id=${p.id}" data-link class="font-medium" style="text-decoration: underline; text-underline-offset: 2px">${esc(p.name)}</a>`;
}

function outstandingTab(panel) {
  loadInto(panel, () => apiFetch('/reports/outstanding'), (d) => `
    <div class="mini-stats">
      ${stat('Total receivable (they owe us)', money(d.totalReceivable))}
      ${stat('Total payable (we owe)', money(d.totalPayable))}
      ${stat('Net', money(d.net), Number(d.net) >= 0 ? 'success' : 'danger')}
    </div>
    <div class="dialog-section"><h3>Top 10 debtors</h3>
      ${table(
        '<th>Party</th><th>Phone</th><th class="text-right">Credit limit</th><th class="text-right">Balance</th>',
        d.topDebtors.map(
          (t) => `<td>${partyLink(t.party)}</td><td>${esc(t.party.phone ?? '–')}</td>
            <td class="text-right num">${money(t.party.creditLimit)}</td>
            <td class="text-right num font-semibold ${Number(t.balance) > Number(t.party.creditLimit) && Number(t.party.creditLimit) > 0 ? 'text-danger' : ''}">${money(t.balance)}</td>`,
        ),
        { empty: 'No one owes you money right now.' },
      )}
    </div>`);
}

function ageingTab(panel) {
  const filter = { sort: 'total' };
  panel.innerHTML = `<form class="toolbar">
      ${field({ name: 'asOf', label: 'As of', type: 'date', value: nepalTodayISO() })}
      ${field({ name: 'sort', label: 'Sort by', options: [['total', 'Total owed'], ['90plus', 'Oldest (90+ days)']], value: 'total' })}
      <div class="actions" style="margin-left: auto">${csvBtn}</div>
    </form><div id="ag-body"></div>`;
  const body = panel.querySelector('#ag-body');
  let data = null;
  const load = async () => {
    data = await loadInto(body, () => apiFetch(`/reports/ageing${qs(filter)}`), (d) => {
      const b = d.buckets;
      return `${table(
        `<th>Party</th>${b.map((x) => `<th class="text-right">${esc(x)} days</th>`).join('')}<th class="text-right">Total</th><th class="text-right">Overdue</th><th class="text-right">Ledger balance</th>`,
        d.items.map(
          (i) => `<td>${partyLink(i.party)}<span class="sub">${i.party.creditDays} credit days</span></td>
            ${b.map((x) => `<td class="text-right num ${x === '90+' && Number(i.buckets[x]) > 0 ? 'text-danger font-semibold' : ''}">${Number(i.buckets[x]) ? money(i.buckets[x]) : '<span class="muted">–</span>'}</td>`).join('')}
            <td class="text-right num font-semibold">${money(i.total)}</td>
            <td class="text-right num ${Number(i.overdue) > 0 ? 'text-danger' : 'muted'}">${Number(i.overdue) ? money(i.overdue) : '–'}</td>
            <td class="text-right num">${money(i.ledgerBalance)}</td>`,
        ),
        {
          empty: 'No unpaid invoices on this date.',
          foot: `<tr><td>Total</td>${b.map((x) => `<td class="text-right num">${money(d.totals[x])}</td>`).join('')}<td class="text-right num">${money(d.totals.total)}</td><td class="text-right num">${money(d.totals.overdue)}</td><td></td></tr>`,
        },
      )}<p class="hint">Invoices are aged from their invoice date. “Overdue” is past the party’s credit days. The ledger balance also includes opening balances and advances.</p>`;
    });
  };
  panel.querySelector('form').addEventListener('change', (e) => {
    if (['asOf', 'sort'].includes(e.target.name)) {
      filter[e.target.name] = e.target.value || undefined;
      load();
    }
  });
  panel.querySelector('[data-csv]').addEventListener('click', () => {
    if (!data) return;
    downloadCsv(`ageing-${data.asOf}.csv`, [
      ['Party', 'Phone', ...data.buckets.map((b) => `${b} days`), 'Total', 'Overdue', 'Ledger balance'],
      ...data.items.map((i) => [i.party.name, i.party.phone ?? '', ...data.buckets.map((b) => plain(i.buckets[b])), plain(i.total), plain(i.overdue), plain(i.ledgerBalance)]),
    ]);
  });
  load();
}

function collectionsTab(panel) {
  const today = nepalTodayISO();
  const filter = { from: today, to: today };
  panel.innerHTML = `<form class="toolbar">
      ${field({ name: 'range', label: 'Period', options: [['today', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['custom', 'Custom']], value: 'today' })}
      ${field({ name: 'from', label: 'From', type: 'date', value: today })}
      ${field({ name: 'to', label: 'To', type: 'date', value: today })}
      <div class="actions" style="margin-left: auto">${csvBtn}</div>
    </form><div id="cl-body"></div>`;
  const form = panel.querySelector('form');
  const body = panel.querySelector('#cl-body');
  let data = null;
  const load = async () => {
    data = await loadInto(body, () => apiFetch(`/reports/collections${qs(filter)}`), (d) => `
      <div class="mini-stats">
        ${stat('Total collected', money(d.total), 'success')}
        ${stat('Receipts', String(d.count))}
        ${stat('Cheques not yet cleared', `${money(d.pendingCheques.amount)} <span class="hint">(${d.pendingCheques.count})</span>`)}
      </div>
      <div class="grid-split">
        <div class="span-2 dialog-section"><h3>By method</h3>${table(
          '<th>Method</th><th class="text-right">Receipts</th><th class="text-right">Amount</th>',
          d.byMethod.map((m) => `<td>${esc(methodLabel(m.method))}</td><td class="text-right">${m.count}</td><td class="text-right num">${money(m.amount)}</td>`),
          { empty: 'Nothing collected in this period.' },
        )}</div>
        <div class="span-3 dialog-section"><h3>By collector</h3>${table(
          '<th>Collected by</th><th>Role</th><th class="text-right">Receipts</th><th class="text-right">Amount</th>',
          d.byCollector.map((c) => `<td class="font-medium">${esc(c.collector?.name ?? '')}</td><td>${esc(titleCase(c.collector?.role ?? ''))}</td><td class="text-right">${c.count}</td><td class="text-right num">${money(c.amount)}</td>`),
          { empty: 'Nothing collected in this period.' },
        )}</div>
      </div>
      ${d.byDay.length > 1 ? `<div class="dialog-section"><h3>By day</h3>${table(
        '<th>Date</th><th class="text-right">Receipts</th><th class="text-right">Amount</th>',
        d.byDay.map((x) => `${dateCell(x.date)}<td class="text-right">${x.count}</td><td class="text-right num">${money(x.amount)}</td>`),
      )}</div>` : ''}`);
  };
  const shift = (days) => {
    const d = new Date(`${today}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - days + 1);
    return d.toISOString().slice(0, 10);
  };
  form.addEventListener('change', (e) => {
    const name = e.target.name;
    if (name === 'range') {
      const r = e.target.value;
      if (r === 'custom') return;
      filter.to = today;
      filter.from = r === 'today' ? today : shift(Number(r));
      form.elements.from.value = filter.from;
      form.elements.to.value = filter.to;
    } else if (name === 'from' || name === 'to') {
      form.elements.range.value = 'custom';
      filter[name] = e.target.value || undefined;
    } else return;
    load();
  });
  panel.querySelector('[data-csv]').addEventListener('click', () => {
    if (!data) return;
    downloadCsv(`collections-${data.from}-to-${data.to}.csv`, [
      ['Date (AD)', 'Date (BS)', 'Receipts', 'Amount'],
      ...data.byDay.map((x) => [x.date, isoToBS(x.date), x.count, plain(x.amount)]),
      [],
      ['Method', '', 'Receipts', 'Amount'],
      ...data.byMethod.map((m) => [methodLabel(m.method), '', m.count, plain(m.amount)]),
      [],
      ['Collector', 'Role', 'Receipts', 'Amount'],
      ...data.byCollector.map((c) => [c.collector?.name ?? '', c.collector?.role ?? '', c.count, plain(c.amount)]),
    ]);
  });
  load();
}

function cashTab(panel) {
  loadInto(panel, () => apiFetch('/reports/cash-in-hand'), (d) => `
    <div class="mini-stats">
      ${stat('Cash held by staff', money(d.totalCashInHand))}
      ${stat('Handed over, not yet counted', money(d.totalSubmittedNotVerified))}
    </div>
    ${table(
      '<th>Person</th><th>Role</th><th class="text-right">Cash in hand</th><th class="text-right">Receipts</th><th class="text-right">Submitted, not verified</th><th class="text-right">Disputed shortfall</th>',
      d.items.map(
        (i) => `<td class="font-medium">${esc(i.user.name)}<span class="sub">${esc(i.user.phone ?? '')}</span></td><td>${esc(titleCase(i.user.role))}</td>
          <td class="text-right num font-semibold">${money(i.cashInHand)}</td><td class="text-right">${i.receipts}</td>
          <td class="text-right num">${Number(i.submittedNotVerified) ? `${money(i.submittedNotVerified)} <span class="sub">${i.handoversPending} handover(s)</span>` : '–'}</td>
          <td class="text-right num ${Number(i.disputedShortfall) > 0 ? 'text-danger' : 'muted'}">${Number(i.disputedShortfall) ? money(i.disputedShortfall) : '–'}</td>`,
      ),
      { empty: 'No one is holding collected cash.' },
    )}
    <div class="actions"><button type="button" class="btn btn-outline btn-sm" data-go>${icon('ArrowRight')} Verify handovers</button></div>`).then(() => {
    panel.querySelector('[data-go]')?.addEventListener('click', () => go('/payments?tab=handovers'));
  });
}
