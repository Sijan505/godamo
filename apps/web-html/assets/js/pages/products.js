/**
 * Product master: list, create (with units), edit details, units and tier
 * prices, and bulk import from Excel. Shown as the Products tab on Stock.
 */
import {
  ApiError,
  apiFetch,
  badge,
  categoryTree,
  createList,
  debounce,
  downloadFile,
  errMsg,
  esc,
  field,
  flattenCategories,
  formDialog,
  has,
  icon,
  money,
  nextId,
  num,
  priceTiers,
  qs,
  qty,
  table,
  toast,
  viewDialog,
} from '../kit.js';

export function renderProductsTab(panel, me) {
  const canWrite = has(me, 'OWNER', 'MANAGER', 'OFFICE');
  const filter = { isActive: true };
  panel.innerHTML = `<form class="toolbar">
      <div class="field grow"><label class="label" for="pr-search">Search</label><input class="input" id="pr-search" type="search" placeholder="Name, SKU or barcode" /></div>
      <span id="pr-cat"></span>
      ${field({ name: 'isActive', label: 'Show', options: [['true', 'Active'], ['false', 'Inactive'], ['', 'All']], value: 'true' })}
      ${canWrite ? `<div class="actions" style="margin-left: auto">
        <button type="button" class="btn btn-outline" id="pr-import">${icon('Upload')} Import Excel</button>
        <button type="button" class="btn btn-primary" id="pr-new">${icon('Plus')} New product</button>
      </div>` : ''}
    </form><div id="pr-list"></div>`;
  const list = createList(panel.querySelector('#pr-list'), {
    fetch: ({ page, limit }) => apiFetch(`/products${qs({ ...filter, page, limit })}`),
    head: '<th>SKU</th><th>Product</th><th>Category</th><th>Units</th><th class="text-right">Reorder at</th><th>Flags</th>',
    row: (p) => `<td class="num font-medium">${esc(p.sku)}</td>
      <td class="wrap"><span class="font-medium">${esc(p.name)}</span>${p.nameNepali ? `<span class="sub nepali" lang="ne">${esc(p.nameNepali)}</span>` : ''}${p.brand ? `<span class="sub">${esc(p.brand)}</span>` : ''}</td>
      <td>${esc(p.category?.name ?? '')}</td>
      <td class="wrap" style="font-size: 0.8125rem">${unitsText(p)}</td>
      <td class="text-right num">${Number(p.reorderLevel) ? `${qty(p.reorderLevel)} ${esc(p.baseUnit)}` : '–'}</td>
      <td><span class="badges">${p.vatApplicable ? badge('VAT') : badge('No VAT', 'outline')}${p.trackBatch ? badge('Batch', 'warning') : ''}${p.isActive ? '' : badge('Inactive', 'outline')}</span></td>`,
    empty: 'No products yet. Add one, or import your product list from Excel.',
    onOpen: (p) => openProduct(p.id, me, () => list.reload()),
  });
  categoryTree()
    .then((tree) => {
      const host = panel.querySelector('#pr-cat');
      if (!host) return;
      host.outerHTML = field({ name: 'categoryId', label: 'Category', options: [['', 'All categories'], ...flattenCategories(tree).map((c) => [c.id, c.path])] });
      panel.querySelector('[name=categoryId]').addEventListener('change', (e) => {
        filter.categoryId = e.target.value || undefined;
        list.reset();
      });
    })
    .catch(() => {});
  panel.querySelector('#pr-search').addEventListener(
    'input',
    debounce((e) => {
      filter.search = e.target.value.trim() || undefined;
      list.reset();
    }, 300),
  );
  panel.querySelector('[name=isActive]').addEventListener('change', (e) => {
    filter.isActive = e.target.value || undefined;
    list.reset();
  });
  panel.querySelector('#pr-new')?.addEventListener('click', () => newProductDialog((p) => (list.reload(), openProduct(p.id, me, () => list.reload()))));
  panel.querySelector('#pr-import')?.addEventListener('click', () => importDialog(() => list.reset()));
  list.reset();
}

function unitsText(p) {
  const units = [...p.units].sort((a, b) => Number(a.factor) - Number(b.factor));
  return units
    .map((u) => `${esc(u.name)}${Number(u.factor) !== 1 ? ` <span class="muted">= ${qty(u.factor)} ${esc(p.baseUnit)}</span>` : ''}`)
    .join(' · ');
}

async function categoryOptions() {
  const cats = flattenCategories(await categoryTree());
  return cats.map((c) => [c.id, c.path]);
}

// ─── Create ─────────────────────────────────────────────────────────────────

async function newProductDialog(onDone) {
  let cats;
  try {
    cats = await categoryOptions();
  } catch (e) {
    return toast(errMsg(e), { type: 'error' });
  }
  if (!cats.length) return toast('Create a category first (Settings → Categories).', { type: 'error' });
  formDialog({
    title: 'New product',
    description: 'Stock is kept in the <strong>base unit</strong> (the smallest you sell, e.g. pcs). Add bigger units with how many base units they hold.',
    wide: true,
    submitLabel: 'Create product',
    body: `<div class="form-cols three">
        ${field({ name: 'sku', label: 'SKU / code', required: true, attrs: 'maxlength="50"' })}
        ${field({ name: 'name', label: 'Name', required: true, attrs: 'maxlength="200"' })}
        ${field({ name: 'nameNepali', label: 'Name in Nepali', attrs: 'lang="ne" maxlength="200"' })}
        ${field({ name: 'categoryId', label: 'Category', options: cats, required: true })}
        ${field({ name: 'brand', label: 'Brand', attrs: 'maxlength="100"' })}
        ${field({ name: 'barcode', label: 'Barcode', attrs: 'maxlength="50"' })}
        ${field({ name: 'baseUnit', label: 'Base unit', value: 'pcs', required: true, attrs: 'maxlength="20"', hint: 'e.g. pcs, kg, ltr, packet' })}
        ${field({ name: 'reorderLevel', label: 'Reorder level (base units)', type: 'number', attrs: 'min="0" step="any"' })}
        <div class="field" style="align-content: end; gap: 0.5rem">
          ${field({ name: 'vatApplicable', label: 'VAT applies (13%)', type: 'checkbox', value: true })}
          ${field({ name: 'trackBatch', label: 'Track batch & expiry', type: 'checkbox' })}
        </div>
      </div>
      <div class="dialog-section"><h3>Bigger units</h3>
        <div id="np-units" style="display: grid; gap: 0.5rem"></div>
        <div><button type="button" class="btn btn-outline btn-sm" id="np-add-unit">${icon('Plus')} Add unit</button></div>
        <p class="hint">Example: box = 12 pcs, carton = 144 pcs. Pick which unit you usually sell and buy in.</p>
      </div>`,
    onOpen: ({ form }) => {
      const host = form.querySelector('#np-units');
      const addUnit = (name = '', factor = '') => {
        const id = nextId('u');
        const row = document.createElement('div');
        row.className = 'toolbar';
        row.dataset.skip = '';
        row.innerHTML = `<div class="field"><label class="label" for="${id}-n">Unit name</label><input class="input sm" id="${id}-n" data-uname value="${esc(name)}" maxlength="20" /></div>
          <div class="field"><label class="label" for="${id}-f">Base units in one</label><input class="input sm" id="${id}-f" data-ufactor type="number" min="0" step="any" value="${esc(factor)}" /></div>
          <button type="button" class="btn btn-ghost btn-icon btn-sm" aria-label="Remove unit" data-urm>${icon('Trash2')}</button>`;
        row.querySelector('[data-urm]').addEventListener('click', () => {
          row.remove();
          drawDefaults();
        });
        row.querySelectorAll('input').forEach((i) => i.addEventListener('input', drawDefaults));
        host.append(row);
        drawDefaults();
      };
      const defaults = document.createElement('div');
      defaults.className = 'form-cols';
      defaults.dataset.skip = '';
      form.querySelector('#np-units').after(defaults);
      const drawDefaults = () => {
        const names = [form.elements.baseUnit.value.trim().toLowerCase() || 'pcs', ...[...host.querySelectorAll('[data-uname]')].map((i) => i.value.trim().toLowerCase()).filter(Boolean)];
        const keep = (sel) => defaults.querySelector(sel)?.value;
        const sale = keep('[data-dsale]');
        const buy = keep('[data-dbuy]');
        const opt = (v) => names.map((n) => `<option${n === v ? ' selected' : ''}>${esc(n)}</option>`).join('');
        defaults.innerHTML = `<div class="field"><label class="label" for="np-ds">Usually sold in</label><select class="input sm" id="np-ds" data-dsale>${opt(sale)}</select></div>
          <div class="field"><label class="label" for="np-db">Usually bought in</label><select class="input sm" id="np-db" data-dbuy>${opt(buy ?? names[names.length - 1])}</select></div>`;
      };
      form.elements.baseUnit.addEventListener('input', drawDefaults);
      form.querySelector('#np-add-unit').addEventListener('click', () => addUnit());
      drawDefaults();
    },
    onSubmit: async (v, { form }) => {
      for (const k of ['sku', 'name', 'baseUnit']) if (!v[k]) throw new Error(`Enter the ${k === 'baseUnit' ? 'base unit' : k.toUpperCase() === 'SKU' ? 'SKU' : k}.`);
      const base = v.baseUnit.toLowerCase();
      const sale = form.querySelector('[data-dsale]')?.value ?? base;
      const buy = form.querySelector('[data-dbuy]')?.value ?? base;
      const units = [{ name: base, factor: 1 }];
      for (const row of form.querySelectorAll('#np-units > div')) {
        const name = row.querySelector('[data-uname]').value.trim().toLowerCase();
        const factor = Number(row.querySelector('[data-ufactor]').value);
        if (!name && !factor) continue;
        if (!name) throw new Error('Every extra unit needs a name.');
        if (!(factor > 1)) throw new Error(`“${name}” must hold more than 1 ${base}.`);
        units.push({ name, factor });
      }
      units.forEach((u) => {
        u.isDefaultSale = u.name === sale;
        u.isDefaultPurchase = u.name === buy;
      });
      const body = {
        sku: v.sku,
        name: v.name,
        nameNepali: v.nameNepali,
        categoryId: v.categoryId,
        brand: v.brand,
        barcode: v.barcode,
        baseUnit: base,
        vatApplicable: v.vatApplicable,
        trackBatch: v.trackBatch,
        units,
      };
      if (v.reorderLevel) body.reorderLevel = num(v.reorderLevel);
      const p = await apiFetch('/products', { method: 'POST', body: JSON.stringify(body) });
      toast(`Product ${p.name} created. Now set its prices.`, { type: 'success' });
      onDone?.(p);
    },
  });
}

// ─── View / edit ────────────────────────────────────────────────────────────

async function openProduct(id, me, onChange) {
  const canWrite = has(me, 'OWNER', 'MANAGER', 'OFFICE');
  const dlg = viewDialog({ title: 'Product' });
  const load = async () => {
    try {
      const [p, tiers] = await Promise.all([apiFetch(`/products/${id}`), priceTiers()]);
      dlg.setTitle(p.name);
      dlg.setBody(view(p, tiers, canWrite));
      wire(p);
    } catch (e) {
      dlg.setError(errMsg(e));
    }
  };
  const changed = () => {
    load();
    onChange?.();
  };
  const wire = (p) => {
    const root = dlg.root;
    root.querySelector('[data-edit]')?.addEventListener('click', () => editDetails(p, changed));
    root.querySelector('[data-add-unit]')?.addEventListener('click', () => addUnitDialog(p, changed));
    root.querySelectorAll('[data-default]').forEach((b) =>
      b.addEventListener('click', async () => {
        const [unitId, kind] = b.dataset.default.split(':');
        try {
          await apiFetch(`/products/${p.id}/units/${unitId}`, { method: 'PATCH', body: JSON.stringify({ [kind]: true }) });
          changed();
        } catch (e) {
          toast(errMsg(e), { type: 'error' });
        }
      }),
    );
    root.querySelector('[data-active]')?.addEventListener('click', async (e) => {
      try {
        e.target.closest('button').disabled = true;
        if (p.isActive) await apiFetch(`/products/${p.id}/deactivate`, { method: 'PATCH' });
        else await apiFetch(`/products/${p.id}`, { method: 'PATCH', body: JSON.stringify({ isActive: true }) });
        toast(p.isActive ? 'Product deactivated.' : 'Product re-activated.', { type: 'success' });
        changed();
      } catch (err) {
        toast(errMsg(err), { type: 'error' });
      }
    });
    const priceForm = root.querySelector('#price-form');
    priceForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const items = [...priceForm.querySelectorAll('input[data-unit]')]
        .filter((i) => i.value.trim() !== '' && i.value !== i.defaultValue)
        .map((i) => ({ unitId: i.dataset.unit, priceTierId: i.dataset.tier, price: Number(i.value) }));
      const err = priceForm.querySelector('.form-error');
      err.hidden = true;
      if (!items.length) return toast('No price changed.');
      if (items.some((i) => !(i.price > 0))) {
        err.textContent = 'Prices must be more than 0.';
        err.hidden = false;
        return;
      }
      const btn = priceForm.querySelector('[type=submit]');
      btn.disabled = true;
      try {
        await apiFetch(`/products/${p.id}/prices`, { method: 'PUT', body: JSON.stringify(items) });
        toast('Prices saved.', { type: 'success' });
        load();
      } catch (ex) {
        err.textContent = errMsg(ex);
        err.hidden = false;
        btn.disabled = false;
      }
    });
    root.querySelector('[data-history]')?.addEventListener('click', () => priceHistory(p));
  };
  load();
}

function view(p, tiers, canWrite) {
  const units = [...p.units].sort((a, b) => Number(a.factor) - Number(b.factor));
  const price = (unitId, tierId) => p.prices.find((x) => x.unitId === unitId && x.priceTierId === tierId)?.price ?? '';
  return `<div class="badges">${p.isActive ? badge('Active', 'success') : badge('Inactive', 'outline')}${p.vatApplicable ? badge('VAT 13%') : badge('VAT exempt', 'outline')}${p.trackBatch ? badge('Batch & expiry', 'warning') : ''}</div>
    <dl class="facts">
      <div><dt>SKU</dt><dd class="num">${esc(p.sku)}</dd></div>
      <div><dt>Barcode</dt><dd>${esc(p.barcode ?? '–')}</dd></div>
      <div><dt>Category</dt><dd>${esc(p.category?.name ?? '')}</dd></div>
      <div><dt>Brand</dt><dd>${esc(p.brand ?? '–')}</dd></div>
      <div><dt>Nepali name</dt><dd class="nepali" lang="ne">${esc(p.nameNepali ?? '–')}</dd></div>
      <div><dt>Reorder level</dt><dd>${Number(p.reorderLevel) ? `${qty(p.reorderLevel)} ${esc(p.baseUnit)}` : '–'}</dd></div>
    </dl>
    <div class="dialog-section"><h3>Units</h3>
      ${table(
        '<th>Unit</th><th class="text-right">Holds</th><th>Sale default</th><th>Purchase default</th>',
        units.map(
          (u) => `<td class="font-medium">${esc(u.name)}</td><td class="text-right num">${qty(u.factor)} ${esc(p.baseUnit)}</td>
            <td>${u.isDefaultSale ? badge('Default', 'success') : canWrite ? `<button type="button" class="btn btn-ghost btn-sm" data-default="${u.id}:isDefaultSale">Make default</button>` : ''}</td>
            <td>${u.isDefaultPurchase ? badge('Default', 'success') : canWrite ? `<button type="button" class="btn btn-ghost btn-sm" data-default="${u.id}:isDefaultPurchase">Make default</button>` : ''}</td>`,
        ),
      )}
      ${canWrite ? `<div><button type="button" class="btn btn-outline btn-sm" data-add-unit>${icon('Plus')} Add unit</button></div>` : ''}
    </div>
    <div class="dialog-section"><h3>Selling prices (per unit, before VAT)</h3>
      ${tiers.length ? `<form id="price-form" class="form-grid" novalidate>
        <p class="form-error" role="alert" hidden></p>
        <div class="table-wrap"><table class="table"><thead><tr><th>Unit</th>${tiers.map((t) => `<th class="text-right">${esc(t.name)}</th>`).join('')}</tr></thead>
        <tbody>${units
          .map(
            (u) => `<tr><td class="font-medium">${esc(u.name)}</td>${tiers
              .map((t) => {
                const v = price(u.id, t.id);
                return `<td class="text-right">${canWrite ? `<input class="input sm num" style="width: 7.5rem; margin-left: auto; text-align: right" type="number" min="0" step="0.01" value="${esc(v)}" data-unit="${u.id}" data-tier="${t.id}" aria-label="${esc(t.name)} price per ${esc(u.name)}" placeholder="–" />` : v ? money(v) : '–'}</td>`;
              })
              .join('')}</tr>`,
          )
          .join('')}</tbody></table></div>
        <p class="hint">A blank price for a bigger unit is worked out from the base-unit price × units. Party special prices (Parties) override these.</p>
        ${canWrite ? `<div class="actions"><button type="submit" class="btn btn-primary btn-sm">${icon('Check')} Save prices</button><button type="button" class="btn btn-ghost btn-sm" data-history>${icon('History')} Price history</button></div>` : ''}
      </form>` : '<p class="hint">Create price tiers first (Settings → Price tiers), e.g. Retailer, Wholesale.</p>'}
    </div>
    <div class="dialog-foot">
      ${canWrite ? `<button type="button" class="btn btn-outline" data-active>${p.isActive ? `${icon('Ban')} Deactivate` : `${icon('RotateCw')} Re-activate`}</button><button type="button" class="btn btn-primary" data-edit>${icon('Pencil')} Edit details</button>` : '<button type="button" class="btn btn-primary" data-close>Close</button>'}
    </div>`;
}

async function editDetails(p, onDone) {
  let cats;
  try {
    cats = await categoryOptions();
  } catch (e) {
    return toast(errMsg(e), { type: 'error' });
  }
  formDialog({
    title: `Edit ${p.name}`,
    description: `The base unit (${esc(p.baseUnit)}) can’t change once created.`,
    wide: true,
    body: `<div class="form-cols three">
      ${field({ name: 'sku', label: 'SKU / code', value: p.sku, required: true })}
      ${field({ name: 'name', label: 'Name', value: p.name, required: true })}
      ${field({ name: 'nameNepali', label: 'Name in Nepali', value: p.nameNepali ?? '', attrs: 'lang="ne"' })}
      ${field({ name: 'categoryId', label: 'Category', options: cats, value: p.categoryId, required: true })}
      ${field({ name: 'brand', label: 'Brand', value: p.brand ?? '' })}
      ${field({ name: 'barcode', label: 'Barcode', value: p.barcode ?? '' })}
      ${field({ name: 'reorderLevel', label: `Reorder level (${p.baseUnit})`, type: 'number', value: Number(p.reorderLevel) || '', attrs: 'min="0" step="any"' })}
      <div class="field" style="align-content: end; gap: 0.5rem">
        ${field({ name: 'vatApplicable', label: 'VAT applies (13%)', type: 'checkbox', value: p.vatApplicable })}
        ${field({ name: 'trackBatch', label: 'Track batch & expiry', type: 'checkbox', value: p.trackBatch })}
      </div>
    </div>`,
    onSubmit: async (v) => {
      if (!v.sku || !v.name) throw new Error('SKU and name are required.');
      const body = {
        sku: v.sku,
        name: v.name,
        nameNepali: v.nameNepali ?? null,
        categoryId: v.categoryId,
        brand: v.brand ?? null,
        barcode: v.barcode ?? null,
        vatApplicable: v.vatApplicable,
        trackBatch: v.trackBatch,
        reorderLevel: num(v.reorderLevel) ?? 0,
      };
      await apiFetch(`/products/${p.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      toast('Product saved.', { type: 'success' });
      onDone?.();
    },
  });
}

function addUnitDialog(p, onDone) {
  formDialog({
    title: `Add a unit to ${p.name}`,
    body: `<div class="form-cols">
      ${field({ name: 'name', label: 'Unit name', required: true, placeholder: 'e.g. box', attrs: 'maxlength="20"' })}
      ${field({ name: 'factor', label: `How many ${p.baseUnit} in one`, type: 'number', required: true, attrs: 'min="0" step="any"' })}
      ${field({ name: 'isDefaultSale', label: 'Make it the default sale unit', type: 'checkbox' })}
      ${field({ name: 'isDefaultPurchase', label: 'Make it the default purchase unit', type: 'checkbox' })}
    </div>`,
    onSubmit: async (v) => {
      if (!v.name) throw new Error('Enter the unit name.');
      if (!(Number(v.factor) > 0)) throw new Error('Enter how many base units it holds.');
      await apiFetch(`/products/${p.id}/units`, {
        method: 'POST',
        body: JSON.stringify({ name: v.name, factor: Number(v.factor), isDefaultSale: v.isDefaultSale, isDefaultPurchase: v.isDefaultPurchase }),
      });
      toast('Unit added.', { type: 'success' });
      onDone?.();
    },
  });
}

async function priceHistory(p) {
  const dlg = viewDialog({ title: `Price history · ${p.name}` });
  try {
    const h = await apiFetch(`/products/${p.id}/price-history${qs({ limit: 50 })}`);
    const rows = h.items ?? h;
    dlg.setBody(
      table(
        '<th>When</th><th>By</th><th>Change</th>',
        rows.map((r) => {
          const nv = r.newValue ?? {};
          const ov = r.oldValue ?? {};
          return `<td>${esc(new Date(r.changedAt).toLocaleString('en-GB', { timeZone: 'Asia/Kathmandu' }))}</td><td>${esc(r.changedBy?.name ?? '')}</td>
            <td class="wrap">${esc(nv.tierName ?? '')} · per ${esc(nv.unitName ?? '')}: ${ov.price ? `${money(ov.price)} → ` : ''}${money(nv.price ?? '')}</td>`;
        }),
        { empty: 'No price changes recorded yet.' },
      ),
    );
  } catch (e) {
    dlg.setError(errMsg(e));
  }
}

// ─── Excel import ───────────────────────────────────────────────────────────

function importDialog(onDone) {
  formDialog({
    title: 'Import products from Excel',
    description: 'Download the template, fill one product per row, then upload it. New SKUs are created and existing SKUs are updated. If any row has a problem nothing is imported.',
    submitLabel: 'Upload and import',
    body: `<div><button type="button" class="btn btn-outline btn-sm" id="imp-template">${icon('Download')} Download template</button></div>
      <div class="field"><label class="label" for="imp-file">Filled template (.xlsx)</label><input class="input" id="imp-file" name="file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" style="padding-top: 0.375rem" /></div>
      <div id="imp-errors"></div>`,
    onOpen: ({ form }) => {
      form.querySelector('#imp-template').addEventListener('click', () => downloadFile('/products/import/template', 'godamo-products-template.xlsx'));
    },
    onSubmit: async (_v, { form }) => {
      const file = form.querySelector('#imp-file').files[0];
      const errBox = form.querySelector('#imp-errors');
      errBox.innerHTML = '';
      if (!file) throw new Error('Choose the .xlsx file to upload.');
      const data = new FormData();
      data.append('file', file);
      try {
        const res = await apiFetch('/products/import', { method: 'POST', body: data });
        toast(`Import done: ${res.created ?? 0} created, ${res.updated ?? 0} updated.`, { type: 'success', ms: 6000 });
        onDone?.();
      } catch (e) {
        const rows = e instanceof ApiError ? e.body?.errors : null;
        if (rows?.length) {
          errBox.innerHTML = table(
            '<th>Row</th><th>Problem</th>',
            rows.map((r) => `<td class="num">${esc(r.row)}</td><td class="wrap">${esc(r.errors.join('; '))}</td>`),
          );
        }
        throw e;
      }
    },
  });
}
