/**
 * Settings (owner / manager): credit control, users, price tiers, godowns
 * and product categories.
 */
import {
  apiFetch,
  badge,
  createList,
  esc,
  field,
  flattenCategories,
  forget,
  formDialog,
  has,
  icon,
  loadInto,
  mountTabs,
  pageHead,
  table,
  timeText,
  toast,
  errMsg,
} from '../kit.js';
import { ROLE_LABELS } from '../navigation.js';

export function renderSettings(main, me) {
  main.innerHTML = `<div class="page-inner narrow">
    ${pageHead('Settings', `${me.tenantName} · company code ${me.tenantCode}`)}
    <div class="card"><div class="card-content"><div id="se-tabs"></div></div></div>
  </div>`;
  mountTabs(
    main.querySelector('#se-tabs'),
    [
      { id: 'credit', label: 'Credit control' },
      { id: 'users', label: 'Users' },
      { id: 'tiers', label: 'Price tiers' },
      { id: 'godowns', label: 'Godowns' },
      { id: 'categories', label: 'Categories' },
    ],
    (tab, panel) => {
      if (tab === 'credit') creditTab(panel, me);
      if (tab === 'users') usersTab(panel, me);
      if (tab === 'tiers') tiersTab(panel);
      if (tab === 'godowns') godownsTab(panel);
      if (tab === 'categories') categoriesTab(panel);
    },
  );
}

const addBtn = (label) => `<div class="actions"><button type="button" class="btn btn-primary btn-sm" data-add>${icon('Plus')} ${esc(label)}</button></div>`;
const activeBadge = (on) => (on ? badge('Active', 'success') : badge('Inactive', 'outline'));

// ─── Credit control ─────────────────────────────────────────────────────────

function creditTab(panel, me) {
  const owner = has(me, 'OWNER');
  loadInto(panel, () => apiFetch('/settings'), (s) => `
    <form class="form-grid" id="cr-form" novalidate style="max-width: 32rem">
      <p class="form-error" role="alert" hidden></p>
      ${field({ name: 'blockOnOverdue', label: 'Block credit sales to parties with overdue bills', type: 'checkbox', value: s.blockOnOverdue, attrs: owner ? '' : 'disabled' })}
      ${field({ name: 'overdueGraceDays', label: 'Grace days after the due date', type: 'number', value: s.overdueGraceDays, required: true, attrs: `min="0" max="365" step="1" ${owner ? '' : 'disabled'}`, hint: 'A bill counts as overdue for blocking only after its credit days plus these grace days.' })}
      <p class="hint">Billing above a party’s credit limit always needs an approval. A credit limit of 0 means cash only.</p>
      ${owner ? '<div class="actions"><button type="submit" class="btn btn-primary">Save</button></div>' : '<p class="hint">Only the owner can change these settings.</p>'}
    </form>`).then(() => {
    const form = panel.querySelector('#cr-form');
    form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = form.querySelector('.form-error');
      err.hidden = true;
      const days = Number(form.elements.overdueGraceDays.value);
      if (!Number.isInteger(days) || days < 0 || days > 365) {
        err.textContent = 'Grace days must be a whole number from 0 to 365.';
        err.hidden = false;
        return;
      }
      try {
        await apiFetch('/settings', { method: 'PATCH', body: JSON.stringify({ blockOnOverdue: form.elements.blockOnOverdue.checked, overdueGraceDays: days }) });
        toast('Settings saved.', { type: 'success' });
      } catch (ex) {
        err.textContent = errMsg(ex);
        err.hidden = false;
      }
    });
  });
}

// ─── Users ──────────────────────────────────────────────────────────────────

function usersTab(panel, me) {
  panel.innerHTML = `${addBtn('Add user')}<div id="us-list"></div>`;
  const roleOptions = Object.entries(ROLE_LABELS).filter(([r]) => r !== 'OWNER' || has(me, 'OWNER'));
  const list = createList(panel.querySelector('#us-list'), {
    fetch: () => apiFetch('/users'),
    head: '<th>Name</th><th>Phone (login)</th><th>Role</th><th>Last login</th><th>Status</th>',
    row: (u) => `<td class="font-medium">${esc(u.name)}${u.id === me.id ? ' <span class="muted">(you)</span>' : ''}</td><td class="num">${esc(u.phone)}</td>
      <td>${badge(ROLE_LABELS[u.role] ?? u.role, u.role === 'OWNER' ? 'saffron' : 'secondary')}</td>
      <td>${u.lastLoginAt ? esc(timeText(u.lastLoginAt)) : '<span class="muted">Never</span>'}</td><td>${activeBadge(u.isActive)}</td>`,
    empty: 'No users.',
    onOpen: (u) => {
      if (u.role === 'OWNER' && !has(me, 'OWNER')) return toast('Only an owner can change an owner account.', { type: 'error' });
      editUser(u, me, roleOptions, () => list.reload());
    },
  });
  panel.querySelector('[data-add]').addEventListener('click', () =>
    formDialog({
      title: 'Add user',
      description: `They log in with company code <strong>${esc(me.tenantCode)}</strong>, their mobile number and this password. Salesmen and drivers use the Field app.`,
      body: `<div class="form-cols">
        ${field({ name: 'name', label: 'Full name', required: true, attrs: 'maxlength="100"' })}
        ${field({ name: 'phone', label: 'Mobile number', type: 'tel', required: true, attrs: 'inputmode="numeric" maxlength="10"', hint: '10 digits, starting 97 or 98' })}
        ${field({ name: 'role', label: 'Role', options: roleOptions, value: 'OFFICE', required: true })}
        ${field({ name: 'password', label: 'Temporary password', type: 'password', required: true, attrs: 'autocomplete="new-password" minlength="8" maxlength="72"', hint: 'At least 8 characters' })}
      </div>`,
      onSubmit: async (v) => {
        if (!v.name || v.name.length < 2) throw new Error('Enter the full name.');
        if (!/^9[78]\d{8}$/.test(v.phone ?? '')) throw new Error('Mobile number must be 10 digits starting with 97 or 98.');
        if (!v.password || v.password.length < 8) throw new Error('Password must be at least 8 characters.');
        await apiFetch('/users', { method: 'POST', body: JSON.stringify(v) });
        toast(`${v.name} can now log in.`, { type: 'success' });
        forget('/users');
        list.reload();
      },
    }),
  );
  list.reset();
}

function editUser(u, me, roleOptions, onDone) {
  const self = u.id === me.id;
  const ctx = formDialog({
    title: `Edit ${u.name}`,
    description: `Login: ${esc(u.phone)}`,
    body: `${field({ name: 'name', label: 'Full name', value: u.name, required: true })}
      ${field({ name: 'role', label: 'Role', options: roleOptions, value: u.role, required: true, attrs: self ? 'disabled' : '' })}
      ${self ? '' : field({ name: 'isActive', label: 'Can log in (active)', type: 'checkbox', value: u.isActive })}
      ${self ? '' : `<div><button type="button" class="btn btn-outline btn-sm" data-reset>${icon('KeyRound')} Reset password</button></div>`}`,
    onSubmit: async (v) => {
      const body = { name: v.name };
      if (!self) Object.assign(body, { role: v.role, isActive: v.isActive });
      await apiFetch(`/users/${u.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      toast(v.isActive === false && u.isActive ? `${u.name} deactivated and logged out everywhere.` : 'User saved.', { type: 'success' });
      forget('/users');
      onDone?.();
    },
  });
  ctx.root.querySelector('[data-reset]')?.addEventListener('click', () =>
    formDialog({
      title: `Reset password for ${u.name}`,
      description: 'They will be logged out on all devices and must use the new password.',
      submitLabel: 'Reset password',
      body: field({ name: 'newPassword', label: 'New password', type: 'password', required: true, attrs: 'autocomplete="new-password" minlength="8" maxlength="72"' }),
      onSubmit: async (v) => {
        if (!v.newPassword || v.newPassword.length < 8) throw new Error('Password must be at least 8 characters.');
        await apiFetch(`/users/${u.id}/reset-password`, { method: 'POST', body: JSON.stringify({ newPassword: v.newPassword }) });
        toast('Password reset. Share it with them privately.', { type: 'success' });
      },
    }),
  );
}

// ─── Price tiers ────────────────────────────────────────────────────────────

function tiersTab(panel) {
  panel.innerHTML = `<p class="hint">Price tiers group customers who pay the same prices, e.g. Retailer, Sub-dealer, Bulk. Set each product’s price per tier on the product (Stock → Products).</p>${addBtn('Add tier')}<div id="ti-list"></div>`;
  const list = createList(panel.querySelector('#ti-list'), {
    fetch: () => apiFetch('/price-tiers?includeInactive=true'),
    head: '<th>Tier</th><th>Status</th>',
    row: (t) => `<td class="font-medium">${esc(t.name)}</td><td>${activeBadge(t.isActive)}</td>`,
    empty: 'No price tiers yet.',
    onOpen: (t) => nameDialog({ title: `Edit tier ${t.name}`, value: t.name, active: t.isActive, max: 50, onSave: (body) => apiFetch(`/price-tiers/${t.id}`, { method: 'PATCH', body: JSON.stringify(body) }), done }),
  });
  const done = () => {
    forget('/price-tiers');
    list.reload();
  };
  panel.querySelector('[data-add]').addEventListener('click', () =>
    nameDialog({ title: 'Add price tier', max: 50, placeholder: 'e.g. Retailer', onSave: (body) => apiFetch('/price-tiers', { method: 'POST', body: JSON.stringify(body) }), done }),
  );
  list.reset();
}

function nameDialog({ title, value = '', active, max, placeholder = '', onSave, done }) {
  formDialog({
    title,
    body: `${field({ name: 'name', label: 'Name', value, required: true, placeholder, attrs: `maxlength="${max}"` })}
      ${active === undefined ? '' : field({ name: 'isActive', label: 'Active', type: 'checkbox', value: active })}`,
    onSubmit: async (v) => {
      if (!v.name) throw new Error('Enter a name.');
      const body = { name: v.name };
      if (active !== undefined) body.isActive = v.isActive;
      await onSave(body);
      toast('Saved.', { type: 'success' });
      done();
    },
  });
}

// ─── Godowns ────────────────────────────────────────────────────────────────

function godownsTab(panel) {
  panel.innerHTML = `${addBtn('Add godown')}<div id="gd-list"></div>`;
  const done = () => {
    forget('/godowns');
    list.reload();
  };
  const dialog = (g) =>
    formDialog({
      title: g ? `Edit ${g.name}` : 'Add godown',
      body: `${field({ name: 'name', label: 'Name', value: g?.name ?? '', required: true, attrs: 'maxlength="100"', placeholder: 'e.g. Main godown' })}
        ${field({ name: 'address', label: 'Address', value: g?.address ?? '', attrs: 'maxlength="300"' })}
        ${g ? field({ name: 'isActive', label: 'Active', type: 'checkbox', value: g.isActive }) : ''}`,
      onSubmit: async (v) => {
        if (!v.name) throw new Error('Enter the godown name.');
        if (g) {
          await apiFetch(`/godowns/${g.id}`, { method: 'PATCH', body: JSON.stringify({ name: v.name, address: v.address ?? null, isActive: v.isActive }) });
        } else {
          await apiFetch('/godowns', { method: 'POST', body: JSON.stringify({ name: v.name, address: v.address }) });
        }
        toast('Godown saved.', { type: 'success' });
        done();
      },
    });
  const list = createList(panel.querySelector('#gd-list'), {
    fetch: () => apiFetch('/godowns?includeInactive=true'),
    head: '<th>Godown</th><th>Address</th><th>Status</th>',
    row: (g) => `<td class="font-medium">${esc(g.name)}</td><td>${esc(g.address ?? '–')}</td><td>${activeBadge(g.isActive)}</td>`,
    empty: 'No godowns yet. Add at least one before entering purchases.',
    onOpen: dialog,
  });
  panel.querySelector('[data-add]').addEventListener('click', () => dialog(null));
  list.reset();
}

// ─── Categories ─────────────────────────────────────────────────────────────

function categoriesTab(panel) {
  panel.innerHTML = `${addBtn('Add category')}<div id="ca-body"></div>`;
  const body = panel.querySelector('#ca-body');
  let flat = [];
  const load = () =>
    loadInto(body, () => apiFetch('/categories?includeInactive=true'), (tree) => {
      flat = flattenCategories(tree);
      return table(
        '<th>Category</th><th>Status</th><th><span class="sr-only">Edit</span></th>',
        flat.map(
          (c, i) => `<td>${'<span class="tree-indent"></span>'.repeat(c.depth)}<span class="${c.depth ? '' : 'font-medium'}">${esc(c.name)}</span></td>
            <td>${activeBadge(c.isActive)}</td><td><button type="button" class="btn btn-ghost btn-sm" data-edit="${i}">${icon('Pencil')}<span class="sr-only">Edit ${esc(c.name)}</span></button></td>`,
        ),
        { empty: 'No categories yet. Products need a category, e.g. Biscuits, Noodles, Beverages.' },
      );
    });
  const done = () => {
    forget('/categories');
    load();
  };
  const dialog = (c) => {
    // A category can't be moved under itself or its own children.
    const blocked = new Set();
    if (c) {
      const start = flat.findIndex((x) => x.id === c.id);
      blocked.add(c.id);
      for (let i = start + 1; i < flat.length && flat[i].depth > c.depth; i++) blocked.add(flat[i].id);
    }
    const parents = [['', '– Top level –'], ...flat.filter((x) => !blocked.has(x.id) && x.isActive).map((x) => [x.id, x.path])];
    formDialog({
      title: c ? `Edit ${c.name}` : 'Add category',
      body: `${field({ name: 'name', label: 'Name', value: c?.name ?? '', required: true, attrs: 'maxlength="100"' })}
        ${field({ name: 'parentId', label: 'Inside', options: parents, value: c?.parentId ?? '' })}
        ${c ? field({ name: 'isActive', label: 'Active', type: 'checkbox', value: c.isActive }) : ''}`,
      onSubmit: async (v) => {
        if (!v.name) throw new Error('Enter the category name.');
        if (c) {
          await apiFetch(`/categories/${c.id}`, { method: 'PATCH', body: JSON.stringify({ name: v.name, parentId: v.parentId ?? null, isActive: v.isActive }) });
        } else {
          await apiFetch('/categories', { method: 'POST', body: JSON.stringify({ name: v.name, parentId: v.parentId }) });
        }
        toast('Category saved.', { type: 'success' });
        done();
      },
    });
  };
  panel.addEventListener('click', (e) => {
    if (e.target.closest('[data-add]')) dialog(null);
    const ed = e.target.closest('[data-edit]');
    if (ed) dialog(flat[Number(ed.dataset.edit)]);
  });
  load();
}
