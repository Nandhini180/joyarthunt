document.addEventListener('DOMContentLoaded', async () => {
  const token = localStorage.getItem('joy-staff-token');
  const message = document.querySelector('#admin-message');
  const loading = document.querySelector('#admin-loading');
  const panel = document.querySelector('#admin-panel');
  const list = document.querySelector('#inventory-list');
  const authHeaders = () => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('joy-staff-token') || ''}` });
  const leave = text => { message.textContent = text; loading.textContent = 'Returning to the store…'; setTimeout(() => location.href = 'index.html', 1400); };
  const render = inventory => {
    const entries = Object.entries(joyProducts);
    document.querySelector('#product-total').textContent = entries.length;
    document.querySelector('#in-stock-total').textContent = entries.filter(([id]) => inventory[id] > 0).length;
    document.querySelector('#sold-out-total').textContent = entries.filter(([id]) => inventory[id] === 0).length;
    list.innerHTML = entries.map(([id, product]) => `<article class="inventory-row" data-product="${id}"><img src="${product.images[0]}" alt=""><div class="inventory-product"><h2>${product.title}</h2><p>${product.edition}</p></div><div class="inventory-control"><span class="${inventory[id] === 0 ? 'stock-status is-out' : 'stock-status'}">${inventory[id] === 0 ? 'Sold out' : 'Available'}</span><div><button type="button" data-adjust="-1" aria-label="Decrease stock for ${product.title}">−</button><input aria-label="Stock quantity for ${product.title}" type="number" min="0" value="${inventory[id]}"><button type="button" data-adjust="1" aria-label="Increase stock for ${product.title}">+</button></div><button class="save-stock" type="button">Save</button></div></article>`).join('');
  };
  async function load() {
    if (!token) return leave('Please sign in with an authorised owner or marketing account.');
    try {
      const response = await fetch('/api/admin/inventory', { headers: authHeaders() });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Staff access is required.');
      document.querySelector('#staff-role').textContent = `${data.role} access`;
      loading.hidden = true; panel.hidden = false; render(data.inventory);
    } catch (error) { localStorage.removeItem('joy-staff-token'); leave(error.message); }
  }
  list.addEventListener('click', async event => {
    const row = event.target.closest('.inventory-row'); if (!row) return;
    const input = row.querySelector('input');
    const adjust = event.target.closest('[data-adjust]');
    if (adjust) { input.value = Math.max(0, Number(input.value || 0) + Number(adjust.dataset.adjust)); return; }
    if (!event.target.closest('.save-stock')) return;
    const stock = Number(input.value);
    if (!Number.isInteger(stock) || stock < 0) { message.textContent = 'Enter a whole number of zero or more.'; return; }
    const save = row.querySelector('.save-stock'); save.disabled = true; save.textContent = 'Saving…';
    try {
      const response = await fetch(`/api/admin/inventory/${row.dataset.product}`, { method: 'PATCH', headers: authHeaders(), body: JSON.stringify({ stock }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.message || 'Unable to update stock.');
      message.textContent = `${joyProducts[data.productId].title}: stock saved.`;
      await load();
    } catch (error) { message.textContent = error.message; save.disabled = false; save.textContent = 'Save'; }
  });
  document.querySelector('#staff-sign-out').addEventListener('click', () => { localStorage.removeItem('joy-staff-token'); });
  load();
});
