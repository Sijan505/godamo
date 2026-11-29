/**
 * Building blocks shared by the feature pages: lists with paging, tabs,
 * form dialogs, search pickers, line-item editors and small formatters.
 * Every amount and quantity shown comes from the server; the line editor's
 * totals are only an estimate until the server prices the document.
 */
import { ApiError, apiBlob, apiFetch } from './api.js';
import { esc, formatNPR, toNumber } from './format.js';
import { icon } from './icons.js';
import { formatAD, isoToBS, nepalTodayISO } from './nepali-date.js';
import { openDialog, toast } from './ui.js';

export { esc, formatNPR, icon, toast, apiFetch, ApiError, nepalTodayISO };

let uid = 0;
/** A unique id for elements created at run time. */
export const nextId = (prefix = 'k') => `${prefix}-${++uid}`;

// ─── Small helpers ──────────────────────────────────────────────────────────

/** "?a=1&b=x" from an object, skipping empty values. */
export function qs(params) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '' || v === false) continue;
    p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

export const errMsg = (e) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');

export const money = (v) => esc(formatNPR(v));
export const isZero = (v) => Math.abs(toNumber(v)) < 0.005;

/** Quantities come as decimal strings ("12.000"); show "12". */
export function qty(v) {
  const n = toNumber(v);
  return esc(String(Number(n.toFixed(3))));
}

/** BS date over the AD date, for a date-only value or a timestamp. */
export function dateCell(value, tag = 'td') {
  if (!value) return `<${tag} class="muted">–</${tag}>`;
  const iso = toNepalDate(value);
  return `<${tag} class="date-cell"><span class="bs">${esc(isoToBS(iso))}</span><span class="ad">${esc(formatAD(iso))}</span></${tag}>`;
}

/** "2083-06-08 (24 Sep 2026)" as plain text. */
export function dateText(value) {
  if (!value) return '–';
  const iso = toNepalDate(value);
  return `${isoToBS(iso)} BS · ${formatAD(iso)}`;
}

/** Date-only values are already a calendar day; timestamps are turned into the Nepal day. */
function toNepalDate(value) {
  const s = String(value);
  if (/T00:00:00(\.000)?Z$/.test(s) || /^\d{4}-\d{2}-\d{2}$/.test(s)) return s.slice(0, 10);
  return nepalTodayISO(new Date(s));
}

export function timeText(value) {
  return new Date(value).toLocaleString('en-GB', {
    timeZone: 'Asia/Kathmandu',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function badge(text, tone = 'secondary') {
  return `<span class="badge badge-${tone}">${esc(text)}</span>`;
}

const STATUS_TONES = {
  DRAFT: 'secondary',
  CONFIRMED: 'warning',
  BILLED: 'success',
  CANCELLED: 'outline',
  ISSUED: 'success',
  POSTED: 'success',
  ACTIVE: 'success',
  REVERSED: 'outline',
  PENDING: 'warning',
  CLEARED: 'success',
  BOUNCED: 'danger',
  APPROVED: 'success',
  REJECTED: 'danger',
  USED: 'secondary',
  SUBMITTED: 'warning',
  VERIFIED: 'success',
  DISPUTED: 'danger',
  APPLIED: 'success',
};
export const titleCase = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/^\w/, (c) => c.toUpperCase());
export const statusBadge = (s) => badge(titleCase(s), STATUS_TONES[s] ?? 'secondary');

/** Paid / part paid / unpaid / overdue badges for an invoice from the list or detail API. */
export function invoicePayBadge(inv) {
  if (inv.status === 'CANCELLED') return badge('Cancelled', 'outline');
  if (isZero(inv.outstanding) || toNumber(inv.outstanding) < 0) return badge('Paid', 'success');
  const part = toNumber(inv.paidAmount) > 0;
  return `<span class="badges">${badge(part ? 'Part paid' : 'Unpaid', part ? 'warning' : 'secondary')}${
    inv.isOverdue ? badge(`Overdue ${inv.daysOverdue}d`, 'danger') : ''
  }</span>`;
}

export const invoiceNo = (i) => `${i.fiscalYear}-${i.invoiceNo}`;
export const receiptNo = (p) => `${p.direction === 'OUT' ? 'PV' : 'RC'} ${p.fiscalYear}-${p.receiptNo}`;

export const METHODS = [
  ['CASH', 'Cash'],
  ['CHEQUE', 'Cheque'],
  ['BANK', 'Bank transfer'],
  ['FONEPAY', 'Fonepay'],
  ['ESEWA', 'eSewa'],
  ['KHALTI', 'Khalti'],
];
export const methodLabel = (m) => METHODS.find(([k]) => k === m)?.[1] ?? m;

/** Balance with Dr (they owe us) / Cr (we owe them). */
export function drCr(v) {
  const n = toNumber(v);
  if (Math.abs(n) < 0.005) return `${esc(formatNPR('0'))}`;
  return `${esc(formatNPR(Math.abs(n).toFixed(2)))} <span class="muted">${n > 0 ? 'Dr' : 'Cr'}</span>`;
}

export function has(me, ...roles) {
  return roles.includes(me.role);
}

/** Runs `fn` with the button disabled and spinning. */
export async function busy(btn, fn) {
  if (!btn) return fn();
  const html = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = `${icon('Loader2', 'spin')}${btn.textContent.trim() ? ` ${esc(btn.textContent.trim())}` : ''}`;
  try {
    return await fn();
  } finally {
    if (btn.isConnected) {
      btn.disabled = false;
      btn.innerHTML = html;
    }
  }
}

/** Opens a PDF from the API in a new tab (falls back to a download if pop-ups are blocked). */
export async function openPdf(path, filename = 'document.pdf') {
  const win = window.open('', '_blank');
  try {
    const blob = await apiBlob(path);
    const url = URL.createObjectURL(blob);
    if (win && !win.closed) win.location.href = url;
    else download(url, filename);
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    win?.close();
    toast(errMsg(e), { type: 'error' });
  }
}

/** Downloads a file from the API (e.g. the Excel template). */
export async function downloadFile(path, filename) {
  try {
    const url = URL.createObjectURL(await apiBlob(path));
    download(url, filename);
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    toast(errMsg(e), { type: 'error' });
  }
}

function download(url, filename) {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
}

/** Saves rows (first row = headings) as a CSV file that Excel opens. */
export function downloadCsv(filename, rows) {
  const cell = (v) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const text = `﻿${rows.map((r) => r.map(cell).join(',')).join('\r\n')}`;
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  download(url, filename);
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function debounce(fn, ms = 250) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

// ─── Page frame, states ─────────────────────────────────────────────────────

export function pageHead(title, subtitle = '', actions = '') {
  return `<div class="page-head">
    <div>
      <h1 class="page-title">${esc(title)}</h1>
      ${subtitle ? `<p class="muted" style="font-size: 0.875rem">${esc(subtitle)}</p>` : ''}
    </div>
    ${actions ? `<div class="actions">${actions}</div>` : ''}
  </div>`;
}

export function skeletonRows(n = 5) {
  return `<div style="display: grid; gap: 0.5rem; padding: 0.75rem" aria-busy="true" aria-label="Loading">${'<div class="skeleton" style="height: 2.25rem"></div>'.repeat(n)}</div>`;
}

export function errorBlock(message, retry = true) {
  return `<div role="alert" style="display: grid; justify-items: center; gap: 0.75rem; padding: 2.5rem 1rem; text-align: center">
    <span class="icon-circle danger">${icon('AlertTriangle', 'size-6')}</span>
    <p class="muted" style="max-width: 28rem; font-size: 0.875rem">${esc(message)}</p>
    ${retry ? `<button type="button" class="btn btn-outline btn-sm" data-retry>${icon('RotateCw')} Try again</button>` : ''}
  </div>`;
}

/** Loads `fetcher()` into `host`, showing a skeleton, then `render(data)`; errors get a retry. */
export async function loadInto(host, fetcher, render) {
  host.innerHTML = skeletonRows(4);
  try {
    const data = await fetcher();
    if (!host.isConnected) return;
    host.innerHTML = render(data);
    return data;
  } catch (e) {
    if (!host.isConnected) return;
    host.innerHTML = errorBlock(errMsg(e));
    host.querySelector('[data-retry]')?.addEventListener('click', () => loadInto(host, fetcher, render));
  }
}

// ─── Lists with paging ──────────────────────────────────────────────────────

/**
 * A table that loads one page at a time.
 *   const list = createList(host, {
 *     fetch: ({ page, limit }) => apiFetch(`/parties${qs({ page, limit })}`),
 *     head: '<th>Name</th>', row: (p) => `<td>${esc(p.name)}</td>`,
 *     empty: 'No parties yet.', onOpen: (p) => …,
 *   });
 *   list.reload();
 * `fetch` may return an array (no paging) or { items, total, page, limit }.
 */
export function createList(host, { fetch, head, row, empty = 'Nothing here yet.', onOpen, foot, limit = 20 }) {
  let page = 1;
  let token = 0;
  let items = [];

  async function load(p = page) {
    page = p;
    const my = ++token;
    host.innerHTML = skeletonRows(5);
    try {
      const data = await fetch({ page, limit });
      if (my !== token || !host.isConnected) return;
      items = Array.isArray(data) ? data : data.items;
      if (!items.length) {
        host.innerHTML = `<p class="empty-text">${esc(empty)}</p>`;
        return;
      }
      host.innerHTML = `<div class="table-wrap"><table class="table">
        <thead><tr>${head}</tr></thead>
        <tbody>${items
          .map(
            (it, i) =>
              `<tr data-i="${i}"${onOpen ? ' class="clickable" tabindex="0"' : ''}>${row(it)}</tr>`,
          )
          .join('')}</tbody>
        ${foot ? `<tfoot>${foot(items, data)}</tfoot>` : ''}
      </table></div>${Array.isArray(data) ? '' : pager(data)}`;
    } catch (e) {
      if (my !== token || !host.isConnected) return;
      host.innerHTML = errorBlock(errMsg(e));
    }
  }

  host.addEventListener('click', (e) => {
    if (e.target.closest('[data-retry]')) return load(page);
    const pg = e.target.closest('[data-page]');
    if (pg) return load(Number(pg.dataset.page));
    const tr = e.target.closest('tr[data-i]');
    if (tr && onOpen && !e.target.closest('button, a, input, select')) onOpen(items[Number(tr.dataset.i)]);
  });
  host.addEventListener('keydown', (e) => {
    const tr = e.target.closest?.('tr[data-i]');
    if (tr && onOpen && e.target === tr && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onOpen(items[Number(tr.dataset.i)]);
    }
  });

  return { reload: () => load(page), reset: () => load(1), items: () => items };
}

function pager({ total, page, limit }) {
  const pages = Math.max(1, Math.ceil(total / limit));
  const from = (page - 1) * limit + 1;
  const to = Math.min(total, page * limit);
  if (pages <= 1) return `<div class="pager"><span class="muted">${total} ${total === 1 ? 'record' : 'records'}</span></div>`;
  return `<div class="pager">
    <span class="muted">${from}–${to} of ${total}</span>
    <span class="controls">
      <button type="button" class="btn btn-outline btn-sm" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''} aria-label="Previous page">${icon('ChevronLeft')}</button>
      <span>Page ${page} of ${pages}</span>
      <button type="button" class="btn btn-outline btn-sm" data-page="${page + 1}" ${page >= pages ? 'disabled' : ''} aria-label="Next page">${icon('ChevronRight')}</button>
    </span>
  </div>`;
}

/** Static table markup from rows already loaded. */
export function table(head, rows, { empty = 'Nothing to show.', foot = '' } = {}) {
  if (!rows.length) return `<p class="empty-text">${esc(empty)}</p>`;
  return `<div class="table-wrap"><table class="table"><thead><tr>${head}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r}</tr>`)
    .join('')}</tbody>${foot ? `<tfoot>${foot}</tfoot>` : ''}</table></div>`;
}

// ─── Tabs ───────────────────────────────────────────────────────────────────

/**
 * Tabs remembered in the URL (?tab=…), so links and the back button work.
 * Calls onSelect(id, panel) for the chosen tab.
 */
export function mountTabs(host, tabs, onSelect, { param = 'tab' } = {}) {
  const tabId = nextId('tabs');
  const wanted = new URLSearchParams(window.location.search).get(param);
  let current = tabs.some((t) => t.id === wanted) ? wanted : tabs[0].id;
  host.innerHTML = `<div class="tabs" role="tablist">${tabs
    .map(
      (t) =>
        `<button type="button" role="tab" id="${tabId}-${t.id}" data-tab="${t.id}" aria-controls="${tabId}-panel">${esc(t.label)}</button>`,
    )
    .join('')}</div><div role="tabpanel" id="${tabId}-panel" class="tab-panel" style="display: grid; gap: 1rem; padding-top: 1rem"></div>`;
  const panel = host.querySelector('.tab-panel');
  const buttons = [...host.querySelectorAll('[data-tab]')];

  const select = (id, push) => {
    current = id;
    buttons.forEach((b) => {
      const on = b.dataset.tab === id;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    });
    panel.setAttribute('aria-labelledby', `${tabId}-${id}`);
    if (push) {
      const url = new URL(window.location.href);
      url.searchParams.set(param, id);
      history.replaceState(null, '', url.pathname + url.search);
    }
    panel.innerHTML = '';
    onSelect(id, panel);
  };
  host.querySelector('.tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (b && b.dataset.tab !== current) select(b.dataset.tab, true);
  });
  host.querySelector('.tabs').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const i = buttons.findIndex((b) => b.dataset.tab === current);
    const next = buttons[(i + (e.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length];
    select(next.dataset.tab, true);
    next.focus();
  });
  select(current, false);
  return { select: (id) => select(id, true), get current() { return current; } };
}

// ─── Form fields ────────────────────────────────────────────────────────────

/**
 * One labelled field.
 *   field({ name: 'phone', label: 'Phone', value, required: true })
 *   field({ name: 'type', label: 'Type', options: [['CUSTOMER', 'Customer']] })
 *   field({ name: 'active', label: 'Active', type: 'checkbox', value: true })
 */
export function field({
  name,
  label,
  type = 'text',
  value = '',
  options,
  required = false,
  placeholder = '',
  hint = '',
  attrs = '',
  cls = '',
  id = nextId('f'),
}) {
  if (type === 'checkbox') {
    return `<label class="checkbox-row ${cls}"><input type="checkbox" name="${name}" id="${id}" ${value ? 'checked' : ''} ${attrs} /> <span>${esc(label)}</span></label>`;
  }
  const req = required ? ' required' : '';
  let control;
  if (options) {
    control = `<select class="input" id="${id}" name="${name}"${req} ${attrs}>${options
      .map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(value ?? '') ? ' selected' : ''}>${esc(l)}</option>`)
      .join('')}</select>`;
  } else if (type === 'textarea') {
    control = `<textarea class="input" id="${id}" name="${name}" placeholder="${esc(placeholder)}"${req} ${attrs}>${esc(value)}</textarea>`;
  } else {
    control = `<input class="input" id="${id}" name="${name}" type="${type}" value="${esc(value ?? '')}" placeholder="${esc(placeholder)}"${req} ${attrs} />`;
  }
  return `<div class="field ${cls}">
    <label class="label" for="${id}">${esc(label)}${required ? '' : ' <span class="muted" style="font-weight: 400">(optional)</span>'}</label>
    ${control}
    ${hint ? `<p class="hint">${esc(hint)}</p>` : ''}
  </div>`;
}

/** Turns a form into an object; empty strings become undefined, checkboxes booleans. */
export function formValues(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled || el.closest('[data-skip]')) continue;
    if (el.type === 'checkbox') out[el.name] = el.checked;
    else if (el.type === 'radio') {
      if (el.checked) out[el.name] = el.value;
    } else {
      const v = el.value.trim();
      out[el.name] = v === '' ? undefined : v;
    }
  }
  return out;
}

export const num = (v) => (v === undefined || v === '' || v === null ? undefined : Number(v));

// ─── Dialogs ────────────────────────────────────────────────────────────────

/**
 * A dialog with a form. `onSubmit(values, ctx)` may throw (the message is
 * shown in the dialog) or return false to keep it open. ctx = { form, root, close }.
 * `onOpen(ctx)` runs once the dialog is on screen (wire up pickers there).
 */
export function formDialog({ title, description = '', body, submitLabel = 'Save', submitClass = 'btn-primary', wide = false, onSubmit, onOpen, onClose }) {
  const titleId = nextId('dlg');
  const dlg = openDialog(
    `<div class="dialog-head">
      <h2 class="dialog-title" id="${titleId}">${esc(title)}</h2>
      ${description ? `<p class="dialog-desc">${description}</p>` : ''}
    </div>
    <form class="form-grid" novalidate>
      <p class="form-error" role="alert" hidden></p>
      ${body}
      <div class="dialog-foot">
        <button type="button" class="btn btn-outline" data-close>Cancel</button>
        <button type="submit" class="btn ${submitClass}" data-submit>${esc(submitLabel)}</button>
      </div>
    </form>`,
    { label: titleId, wide, onClose },
  );
  const form = dlg.root.querySelector('form');
  const errorBox = form.querySelector('.form-error');
  const submit = form.querySelector('[data-submit]');
  const ctx = {
    form,
    root: dlg.root,
    close: dlg.close,
    setError(msg) {
      errorBox.textContent = msg;
      errorBox.hidden = !msg;
      if (msg) errorBox.scrollIntoView({ block: 'nearest' });
    },
  };
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    ctx.setError('');
    try {
      const keep = await busy(submit, () => onSubmit(formValues(form), ctx));
      if (keep !== false) dlg.close();
    } catch (err) {
      if (err?.handled) return;
      ctx.setError(err instanceof ApiError || err instanceof Error ? err.message : 'Something went wrong');
    }
  });
  onOpen?.(ctx);
  return ctx;
}

/** Asks for a reason (cancel, reverse, bounce…) and runs `onSubmit(reason)`. */
export function reasonDialog({ title, description = '', label = 'Reason', submitLabel = 'Confirm', danger = true, onSubmit }) {
  return formDialog({
    title,
    description,
    submitLabel,
    submitClass: danger ? 'btn-danger' : 'btn-primary',
    body: field({ name: 'reason', label, type: 'textarea', required: true, placeholder: 'At least 3 characters' }),
    onSubmit: async ({ reason }) => {
      if (!reason || reason.length < 3) throw new Error('Please write a reason (at least 3 characters).');
      await onSubmit(reason);
    },
  });
}

/** A yes/no question. */
export function confirmDialog({ title, description = '', confirmLabel = 'Confirm', danger = false, onConfirm }) {
  return formDialog({
    title,
    description,
    submitLabel: confirmLabel,
    submitClass: danger ? 'btn-danger' : 'btn-primary',
    body: '',
    onSubmit: () => onConfirm(),
  });
}

/** A read-only dialog (document detail). Returns { root, close, setBody }. */
export function viewDialog({ title, wide = true }) {
  const titleId = nextId('dlg');
  const dlg = openDialog(
    `<div class="dialog-head"><h2 class="dialog-title" id="${titleId}">${esc(title)}</h2></div>
     <div class="view-body" style="display: grid; gap: 1.25rem">${skeletonRows(4)}</div>`,
    { label: titleId, wide },
  );
  const body = dlg.root.querySelector('.view-body');
  return {
    ...dlg,
    body,
    setTitle: (t) => (dlg.root.querySelector(`#${titleId}`).textContent = t),
    setBody: (html) => (body.innerHTML = html),
    setError: (msg) => (body.innerHTML = errorBlock(msg, false)),
  };
}

export function facts(pairs) {
  return `<dl class="facts">${pairs
    .filter(Boolean)
    .map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`)
    .join('')}</dl>`;
}

export function totalsBlock(rows) {
  return `<dl class="totals">${rows
    .filter(Boolean)
    .map(([k, v, grand]) => `<dt class="${grand ? 'grand' : ''}">${esc(k)}</dt><dd class="${grand ? 'grand' : ''}">${v}</dd>`)
    .join('')}</dl>`;
}

// ─── Search pickers ─────────────────────────────────────────────────────────

/**
 * Search-as-you-type picker. Calls `search(text)` (debounced) and shows the
 * results; `onSelect(item | null)` fires when the choice changes.
 *   const pick = combobox(el, { search, label: (p) => p.name, detail: (p) => p.sku, onSelect });
 */
export function combobox(host, { search, label, detail = () => '', onSelect, placeholder = 'Type to search…', inputId = nextId('cb'), required = false, cls = '' }) {
  const listId = nextId('lb');
  host.innerHTML = `<div class="combo">
    <input class="input ${cls}" id="${inputId}" type="text" role="combobox" autocomplete="off" aria-autocomplete="list" aria-expanded="false" aria-controls="${listId}" placeholder="${esc(placeholder)}" ${required ? 'required' : ''} />
    <ul class="combo-list" role="listbox" id="${listId}" hidden></ul>
  </div>`;
  const input = host.querySelector('input');
  const list = host.querySelector('ul');
  let results = [];
  let active = -1;
  let selected = null;
  let token = 0;

  const open = (on) => {
    list.hidden = !on;
    input.setAttribute('aria-expanded', String(on));
  };
  const highlight = (i) => {
    active = i;
    [...list.querySelectorAll('[role=option]')].forEach((li, j) => li.setAttribute('aria-selected', String(j === i)));
    const li = list.querySelector(`[data-i="${i}"]`);
    if (li) {
      input.setAttribute('aria-activedescendant', li.id);
      li.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  };
  const choose = (item) => {
    selected = item;
    input.value = item ? label(item) : '';
    open(false);
    onSelect?.(item);
  };
  const run = async () => {
    const my = ++token;
    list.innerHTML = '<li class="combo-empty">Searching…</li>';
    open(true);
    try {
      const found = await search(input.value.trim());
      if (my !== token) return;
      results = found;
      list.innerHTML = found.length
        ? found
            .map(
              (it, i) =>
                `<li role="option" id="${listId}-${i}" data-i="${i}" aria-selected="false"><span class="font-medium">${esc(label(it))}</span>${
                  detail(it) ? `<span class="sub">${esc(detail(it))}</span>` : ''
                }</li>`,
            )
            .join('')
        : '<li class="combo-empty">No matches</li>';
      highlight(found.length ? 0 : -1);
    } catch (e) {
      if (my !== token) return;
      list.innerHTML = `<li class="combo-empty">${esc(errMsg(e))}</li>`;
    }
  };
  const runSoon = debounce(run, 250);

  input.addEventListener('input', () => {
    if (selected) {
      selected = null;
      onSelect?.(null);
    }
    runSoon();
  });
  input.addEventListener('focus', () => {
    if (!selected) run();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (list.hidden) return run();
      highlight(Math.min(results.length - 1, active + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      highlight(Math.max(0, active - 1));
    } else if (e.key === 'Enter') {
      if (!list.hidden && results[active]) {
        e.preventDefault();
        choose(results[active]);
      }
    } else if (e.key === 'Escape' && !list.hidden) {
      e.stopPropagation();
      open(false);
    }
  });
  input.addEventListener('blur', () => setTimeout(() => open(false), 150));
  list.addEventListener('mousedown', (e) => {
    const li = e.target.closest('[role=option]');
    if (!li) return;
    e.preventDefault();
    choose(results[Number(li.dataset.i)]);
  });

  return {
    input,
    get value() {
      return selected;
    },
    set(item) {
      selected = item;
      input.value = item ? label(item) : '';
    },
    focus: () => input.focus(),
  };
}

export const searchParties = (type) => async (text) =>
  (await apiFetch(`/parties${qs({ search: text || undefined, type, isActive: true, limit: 15 })}`)).items;

export const searchProducts = async (text) =>
  (await apiFetch(`/products${qs({ search: text || undefined, isActive: true, limit: 15 })}`)).items;

export const partyPicker = (host, type, onSelect, opts = {}) =>
  combobox(host, {
    search: searchParties(type),
    label: (p) => p.name,
    detail: (p) => [p.phone, p.address, p.panVatNo && `PAN ${p.panVatNo}`].filter(Boolean).join(' · '),
    onSelect,
    placeholder: type === 'SUPPLIER' ? 'Search supplier by name, phone or PAN…' : 'Search customer by name, phone or PAN…',
    ...opts,
  });

// ─── Cached lookups ─────────────────────────────────────────────────────────

const cache = new Map();
/** GET once per session (cleared by `forget`). */
export function cached(path) {
  if (!cache.has(path)) {
    const p = apiFetch(path).catch((e) => {
      cache.delete(path);
      throw e;
    });
    cache.set(path, p);
  }
  return cache.get(path);
}
export function forget(prefix) {
  for (const k of cache.keys()) if (k.startsWith(prefix)) cache.delete(k);
}
export const godowns = () => cached('/godowns');
export const priceTiers = () => cached('/price-tiers');
export const categoryTree = () => cached('/categories');

/** Flattens the category tree to [{ id, name, depth, path }]. */
export function flattenCategories(nodes, depth = 0, prefix = '') {
  return nodes.flatMap((n) => {
    const path = prefix ? `${prefix} › ${n.name}` : n.name;
    return [{ ...n, depth, path }, ...flattenCategories(n.children ?? [], depth + 1, path)];
  });
}

export async function godownOptions(withAll = false) {
  const list = await godowns();
  return [...(withAll ? [['', 'All godowns']] : []), ...list.map((g) => [g.id, g.name])];
}

// ─── Line items ─────────────────────────────────────────────────────────────

const VAT = 0.13;

/**
 * Editable product lines for a document.
 * mode: 'sale' (qty + discount %, price looked up for the party),
 *       'purchase' (qty, rate, discount amount, batch fields for batch products),
 *       'transfer' (qty), 'adjust' (signed qty), 'count' (counted qty + batch).
 * Returns { items(), refreshPrices(), setLines(lines), hasLines() }.
 */
export function lineEditor(host, { mode, getPartyId = () => null, getGodownId = () => null, getBillDiscount = () => 0 }) {
  const isSale = mode === 'sale';
  const isPurchase = mode === 'purchase';
  const qtyLabel = mode === 'count' ? 'Counted' : mode === 'adjust' ? 'Qty (+/−)' : 'Qty';
  const head = `<th class="col-product">Product</th><th class="col-unit">Unit</th><th class="col-num">${qtyLabel}</th>${
    isSale ? '<th class="col-num">Disc %</th><th class="col-num text-right">Rate</th><th class="col-amount">Amount</th>' : ''
  }${isPurchase ? '<th class="col-num">Rate</th><th class="col-num">Discount</th><th class="col-amount">Amount</th>' : ''}${
    mode === 'adjust' || mode === 'count' || mode === 'transfer' ? '<th class="col-unit">Batch</th>' : ''
  }<th><span class="sr-only">Remove</span></th>`;
  host.innerHTML = `<div class="lines">
    <div class="table-wrap"><table class="table lines-table"><thead><tr>${head}</tr></thead><tbody></tbody></table></div>
    <div><button type="button" class="btn btn-outline btn-sm" data-add>${icon('Plus')} Add line</button></div>
    ${isSale || isPurchase ? '<div class="lines-totals"></div>' : ''}
  </div>`;
  const tbody = host.querySelector('tbody');
  const totalsEl = host.querySelector('.lines-totals');
  const rows = [];

  host.querySelector('[data-add]').addEventListener('click', () => {
    const r = addRow();
    r.picker.focus();
  });

  function addRow() {
    const row = { product: null, unitId: '', batches: null };
    const tr = document.createElement('tr');
    const n = nextId('ln');
    tr.innerHTML = `<td class="col-product"><div data-picker></div></td>
      <td class="col-unit"><select class="input sm" data-unit aria-label="Unit" disabled><option value="">–</option></select></td>
      <td class="col-num"><input class="input sm num" data-qty type="number" step="any" ${mode === 'adjust' ? '' : 'min="0"'} aria-label="${qtyLabel}" /></td>
      ${isSale ? `<td class="col-num"><input class="input sm num" data-disc type="number" step="0.01" min="0" max="100" aria-label="Discount percent" placeholder="0" /></td><td class="col-amount" data-rate>–</td><td class="col-amount" data-amount>–</td>` : ''}
      ${isPurchase ? `<td class="col-num"><input class="input sm num" data-rate-in type="number" step="0.01" min="0" aria-label="Rate per unit" /></td><td class="col-num"><input class="input sm num" data-disc-amt type="number" step="0.01" min="0" aria-label="Line discount amount" placeholder="0" /></td><td class="col-amount" data-amount>–</td>` : ''}
      ${mode === 'adjust' || mode === 'count' || mode === 'transfer' ? `<td class="col-unit"><select class="input sm" data-batch aria-label="Batch" disabled><option value="">–</option></select></td>` : ''}
      <td><button type="button" class="btn btn-ghost btn-icon btn-sm" data-remove aria-label="Remove line">${icon('Trash2')}</button></td>`;
    tbody.append(tr);

    let batchTr = null;
    if (isPurchase) {
      batchTr = document.createElement('tr');
      batchTr.className = 'batch-row';
      batchTr.hidden = true;
      batchTr.innerHTML = `<td colspan="7"><div class="batch-fields">
        <div class="field"><label class="label" for="${n}-b">Batch no.</label><input class="input sm" id="${n}-b" data-batchno /></div>
        <div class="field"><label class="label" for="${n}-e">Expiry date</label><input class="input sm" id="${n}-e" type="date" data-expiry /></div>
        <div class="field"><label class="label" for="${n}-m">Mfg date</label><input class="input sm" id="${n}-m" type="date" data-mfg /></div>
      </div></td>`;
      tbody.append(batchTr);
    }

    row.tr = tr;
    row.batchTr = batchTr;
    row.picker = combobox(tr.querySelector('[data-picker]'), {
      search: searchProducts,
      label: (p) => p.name,
      detail: (p) => [p.sku, p.nameNepali, p.category?.name].filter(Boolean).join(' · '),
      placeholder: 'Product name / SKU…',
      cls: 'sm',
      onSelect: (p) => setProduct(row, p),
    });
    const unitSel = tr.querySelector('[data-unit]');
    unitSel.addEventListener('change', () => {
      row.unitId = unitSel.value;
      if (isSale) refreshPrices();
      update();
    });
    tr.querySelectorAll('input.num').forEach((inp) => inp.addEventListener('input', update));
    tr.querySelector('[data-remove]').addEventListener('click', () => {
      rows.splice(rows.indexOf(row), 1);
      tr.remove();
      batchTr?.remove();
      if (!rows.length) addRow();
      update();
    });
    rows.push(row);
    return row;
  }

  function setProduct(row, p, unitId) {
    row.product = p;
    row.rate = null;
    const unitSel = row.tr.querySelector('[data-unit]');
    if (!p) {
      unitSel.innerHTML = '<option value="">–</option>';
      unitSel.disabled = true;
      row.unitId = '';
    } else {
      const units = [...p.units].sort((a, b) => toNumber(a.factor) - toNumber(b.factor));
      const def =
        unitId ??
        (isPurchase ? units.find((u) => u.isDefaultPurchase) : units.find((u) => u.isDefaultSale))?.id ??
        units[0]?.id;
      unitSel.innerHTML = units
        .map((u) => `<option value="${u.id}"${u.id === def ? ' selected' : ''}>${esc(u.name)}${toNumber(u.factor) !== 1 ? ` (${qty(u.factor)} ${esc(p.baseUnit)})` : ''}</option>`)
        .join('');
      unitSel.disabled = false;
      row.unitId = def;
    }
    if (row.batchTr) {
      row.batchTr.hidden = !p?.trackBatch;
      row.tr.classList.toggle('has-batch', !!p?.trackBatch);
    }
    loadBatches(row);
    if (isSale) refreshPrices();
    update();
  }

  /** Batch choices for batch-tracked products (from the product's stock card). */
  async function loadBatches(row) {
    const sel = row.tr.querySelector('[data-batch]');
    if (!sel) return;
    if (!row.product?.trackBatch) {
      sel.innerHTML = '<option value="">–</option>';
      sel.disabled = true;
      return;
    }
    sel.disabled = true;
    sel.innerHTML = '<option value="">Loading…</option>';
    try {
      const card = await apiFetch(`/stock/${row.product.id}/card${qs({ godownId: getGodownId() || undefined })}`);
      const seen = new Map();
      for (const m of card.movements) if (m.batch) seen.set(m.batch.id, m.batch);
      const batches = [...seen.values()].sort((a, b) => String(a.expiryDate ?? '9').localeCompare(String(b.expiryDate ?? '9')));
      const auto = mode === 'count' ? 'Choose batch' : 'Auto (first expiry first)';
      sel.innerHTML = `<option value="">${auto}</option>${batches
        .map((b) => `<option value="${b.id}">${esc(b.batchNo)}${b.expiryDate ? ` · exp ${esc(b.expiryDate.slice(0, 10))}` : ''}</option>`)
        .join('')}`;
      sel.disabled = false;
    } catch {
      sel.innerHTML = '<option value="">Could not load batches</option>';
    }
  }

  let priceToken = 0;
  async function refreshPrices() {
    if (!isSale) return;
    const partyId = getPartyId();
    const ready = rows.filter((r) => r.product && r.unitId);
    if (!partyId || !ready.length) {
      ready.forEach((r) => (r.rate = null));
      update();
      return;
    }
    const my = ++priceToken;
    try {
      const res = await apiFetch('/pricing/resolve-bulk', {
        method: 'POST',
        body: JSON.stringify({ partyId, items: ready.map((r) => ({ productId: r.product.id, unitId: r.unitId })) }),
      });
      if (my !== priceToken) return;
      ready.forEach((r, i) => {
        r.rate = res[i]?.price ?? null;
        r.priceError = res[i]?.error ?? null;
      });
    } catch {
      ready.forEach((r) => (r.rate = null));
    }
    update();
  }

  const val = (row, sel) => row.tr.querySelector(sel)?.value ?? '';

  function update() {
    if (!isSale && !isPurchase) return;
    let subtotal = 0;
    let vatable = 0;
    let lineDisc = 0;
    let missing = false;
    for (const r of rows) {
      const amountCell = r.tr.querySelector('[data-amount]');
      const q = toNumber(val(r, '[data-qty]'));
      let amount = null;
      if (isSale) {
        const rateCell = r.tr.querySelector('[data-rate]');
        rateCell.innerHTML = r.product && r.unitId ? (r.rate != null ? money(r.rate) : `<span class="text-danger" title="${esc(r.priceError ?? '')}">${r.priceError ? 'No price' : '…'}</span>`) : '–';
        if (r.product && r.rate == null) missing = true;
        if (r.product && r.rate != null && q > 0) {
          const gross = q * toNumber(r.rate);
          const d = (gross * Math.min(100, toNumber(val(r, '[data-disc]')))) / 100;
          lineDisc += d;
          amount = gross - d;
        }
      } else if (r.product && q > 0) {
        const gross = q * toNumber(val(r, '[data-rate-in]'));
        const d = toNumber(val(r, '[data-disc-amt]'));
        lineDisc += d;
        amount = gross - d;
      }
      amountCell.innerHTML = amount == null ? '–' : money(amount.toFixed(2));
      if (amount != null) {
        subtotal += amount;
        if (r.product.vatApplicable) vatable += amount;
      }
    }
    const billDisc = Math.min(toNumber(getBillDiscount()), subtotal);
    const vatableAfter = subtotal > 0 ? vatable - (billDisc * vatable) / subtotal : 0;
    const vat = Math.round(vatableAfter * VAT * 100) / 100;
    const total = subtotal - billDisc + vat;
    totalsEl.innerHTML = `${totalsBlock([
      lineDisc > 0 && ['Line discounts', money(lineDisc.toFixed(2))],
      ['Subtotal', money(subtotal.toFixed(2))],
      billDisc > 0 && ['Bill discount', `− ${money(billDisc.toFixed(2))}`],
      ['VAT 13%', money(vat.toFixed(2))],
      ['Estimated total', money(total.toFixed(2)), true],
    ])}<p class="hint" style="text-align: right">${
      missing && isSale ? '<span class="text-danger">Some products have no price for this party. </span>' : ''
    }${isSale ? 'Estimate only: the server works out the final prices, VAT and total.' : 'The server works out the final VAT and total.'}</p>`;
  }

  /** Validated request items; throws an Error with a readable message. */
  function items() {
    const out = [];
    rows.forEach((r, i) => {
      const n = i + 1;
      const q = val(r, '[data-qty]');
      if (!r.product && !q) return; // blank line
      if (!r.product) throw new Error(`Line ${n}: choose a product`);
      if (!r.unitId) throw new Error(`Line ${n}: choose a unit`);
      const qn = Number(q);
      if (q === '' || !Number.isFinite(qn)) throw new Error(`Line ${n}: enter a quantity`);
      if (mode === 'adjust' ? qn === 0 : mode === 'count' ? qn < 0 : qn <= 0) {
        throw new Error(`Line ${n}: ${mode === 'adjust' ? 'quantity cannot be 0' : 'quantity must be more than 0'}`);
      }
      const item = { productId: r.product.id, unitId: r.unitId, [mode === 'count' ? 'countedQty' : 'quantity']: qn };
      if (isSale) {
        const d = val(r, '[data-disc]');
        if (d !== '') item.discountPercent = Number(d);
      }
      if (isPurchase) {
        const rate = val(r, '[data-rate-in]');
        if (rate === '') throw new Error(`Line ${n}: enter the rate`);
        item.rate = Number(rate);
        const d = val(r, '[data-disc-amt]');
        if (d !== '') item.discount = Number(d);
        if (r.product.trackBatch) {
          const b = r.batchTr.querySelector('[data-batchno]').value.trim();
          if (!b) throw new Error(`Line ${n}: ${r.product.name} needs a batch number`);
          item.batchNo = b;
          const exp = r.batchTr.querySelector('[data-expiry]').value;
          const mfg = r.batchTr.querySelector('[data-mfg]').value;
          if (exp) item.expiryDate = exp;
          if (mfg) item.mfgDate = mfg;
        }
      }
      const batchId = val(r, '[data-batch]');
      if (batchId) item.batchId = batchId;
      if (mode === 'count' && r.product.trackBatch && !batchId) {
        throw new Error(`Line ${n}: choose the batch you counted for ${r.product.name}`);
      }
      out.push(item);
    });
    if (!out.length) throw new Error('Add at least one product line.');
    return out;
  }

  /** Fills the editor from existing lines: [{ productId, unitId, quantity, discountPercent }]. */
  async function setLines(lines) {
    rows.splice(0).forEach((r) => {
      r.tr.remove();
      r.batchTr?.remove();
    });
    const products = await Promise.all([...new Set(lines.map((l) => l.productId))].map((id) => apiFetch(`/products/${id}`)));
    const byId = new Map(products.map((p) => [p.id, p]));
    for (const l of lines) {
      const r = addRow();
      const p = byId.get(l.productId);
      r.picker.set(p);
      r.tr.querySelector('[data-qty]').value = String(toNumber(l.quantity));
      const disc = r.tr.querySelector('[data-disc]');
      if (disc && toNumber(l.discountPercent)) disc.value = String(toNumber(l.discountPercent));
      setProduct(r, p, l.unitId);
    }
    if (!rows.length) addRow();
    refreshPrices();
  }

  addRow();
  update();
  return { items, refreshPrices, setLines, update, reloadBatches: () => rows.forEach(loadBatches) };
}

// ─── In-app navigation ──────────────────────────────────────────────────────

/** Goes to another page or view (e.g. '/parties?id=…') without a reload. */
export function go(url, { replace = false } = {}) {
  if (replace) history.replaceState(null, '', url);
  else history.pushState(null, '', url);
  window.dispatchEvent(new CustomEvent('godamo:navigate'));
}

export const param = (name) => new URLSearchParams(window.location.search).get(name);
