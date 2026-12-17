document.addEventListener('DOMContentLoaded', async () => {
  const token = localStorage.getItem('joy-staff-token');
  const message = document.querySelector('#admin-message');
  const loading = document.querySelector('#admin-loading');
  const panel = document.querySelector('#admin-panel');
  const list = document.querySelector('#inventory-list');
  const authHeaders = () => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('joy-staff-token') || ''}` });
  const leave = text => { message.textContent = text; loading.textContent = 'Returning to the store…'; setTimeout(() => location.href = 'index.html', 1400); };
  const esc = value => String(value || '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]));
  const formatDate = value => value ? new Date(value).toLocaleString('en-IN') : 'Not recorded';
  const renderInventory = inventory => {
    const entries = Object.entries(joyProducts);
    document.querySelector('#product-total').textContent = entries.length;
    document.querySelector('#in-stock-total').textContent = entries.filter(([id]) => inventory[id] > 0).length;
    document.querySelector('#sold-out-total').textContent = entries.filter(([id]) => inventory[id] === 0).length;
    list.innerHTML = entries.map(([id, product]) => `<article class="inventory-row" data-product="${id}"><img src="${product.images[0]}" alt=""><div class="inventory-product"><h2>${product.title}</h2><p>${product.edition}</p></div><div class="inventory-control"><span class="${inventory[id] === 0 ? 'stock-status is-out' : 'stock-status'}">${inventory[id] === 0 ? 'Sold out' : 'Available'}</span><div><button type="button" data-adjust="-1" aria-label="Decrease stock for ${product.title}">−</button><input aria-label="Stock quantity for ${product.title}" type="number" min="0" value="${inventory[id]}"><button type="button" data-adjust="1" aria-label="Increase stock for ${product.title}">+</button></div><button class="save-stock" type="button">Save</button></div></article>`).join('');
  };
  const formatAddress = address => {
    const parts = [address.house, address.street, address.landmark && `Near ${address.landmark}`, address.city, address.state, address.pinCode, address.country].filter(Boolean);
    return parts.length ? parts.map(esc).join(', ') : 'No delivery address saved.';
  };
  const showOrderDetails = order => {
    if (!order) return;
    const dialog = document.querySelector('#order-details-dialog');
    const customer = order.customer || {}, address = order.address || {}, items = order.items || [];
    const outcome = order.status === 'cancelled' ? { label: 'Cancellation', date: order.cancelledAt, reason: order.cancellationReason || order.cancelReason } : order.status === 'returned' ? { label: 'Return', date: order.returnedAt, reason: order.returnReason } : null;
    dialog.innerHTML = `<form method="dialog" class="order-details-header"><div><p class="eyebrow">ORDER DETAILS</p><h2>${esc(order.id)}</h2></div><button type="submit" class="order-details-close" aria-label="Close order details">×</button></form><div class="order-details-content"><section><h3>Customer & delivery</h3><p><b>${esc(customer.name) || 'Not recorded'}</b><br>${esc(customer.mobile) || 'No mobile number'}${customer.email ? `<br>${esc(customer.email)}` : ''}</p><p>${formatAddress(address)}</p>${address.instructions ? `<p class="detail-note"><b>Delivery instructions:</b> ${esc(address.instructions)}</p>` : ''}</section><section><h3>Order summary</h3><dl class="order-meta"><div><dt>Status</dt><dd>${esc(String(order.status || 'placed').replace('_', ' '))}</dd></div><div><dt>Created</dt><dd>${formatDate(order.createdAt)}</dd></div>${order.paidAt ? `<div><dt>Paid</dt><dd>${formatDate(order.paidAt)}</dd></div>` : ''}<div><dt>Subtotal</dt><dd>${order.subtotal != null ? money(order.subtotal) : 'Not recorded'}</dd></div><div><dt>Delivery</dt><dd>${order.delivery != null ? money(order.delivery) : 'Not recorded'}</dd></div><div><dt>Total</dt><dd>${order.total != null ? money(order.total) : 'Not recorded'}</dd></div></dl></section><section class="order-items-detail"><h3>Items ordered</h3>${items.length ? items.map(item => `<article><div><b>${esc(joyProducts[item.id]?.title || item.id)}</b>${item.variant ? `<span>Variant: ${esc(item.variant)}</span>` : ''}${item.customizationMessage ? `<p class="customization-detail"><b>Customization message</b>${esc(item.customizationMessage)}</p>` : ''}</div><span>${item.quantity} × ${item.price != null ? money(item.price) : '—'}</span></article>`).join('') : '<p>No item details saved.</p>'}</section>${outcome ? `<section class="order-outcome"><h3>${outcome.label} details</h3><p><b>Recorded:</b> ${formatDate(outcome.date)}</p><p><b>Reason:</b> ${esc(outcome.reason) || 'No reason recorded.'}</p></section>` : ''}</div>`;
    dialog.showModal();
  };
  const renderOrders = orders => {
    let section = document.querySelector('#orders-panel');
    if (!section) { section = document.createElement('section'); section.id = 'orders-panel'; section.className = 'orders-panel'; panel.append(section); }
    const ordered = [...orders].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    section.innerHTML = `<div class="orders-heading"><div><p class="eyebrow">CUSTOMER RECORDS</p><h2>Orders, cancellations & returns</h2></div><span>${ordered.length} saved</span></div>${ordered.length ? `<div class="order-list">${ordered.map(order => { const customer = order.customer || {}; const itemCount = (order.items || []).reduce((total, item) => total + Number(item.quantity || 0), 0); return `<article class="order-row" data-order="${esc(order.id)}"><div><h3>${esc(order.id)}</h3><p><b>${esc(customer.name) || 'Customer details unavailable'}</b> · ${esc(customer.mobile)} · ${esc(customer.email)}</p><p>${itemCount} item${itemCount === 1 ? '' : 's'} · Created ${formatDate(order.createdAt)} · Total ${order.total ? money(order.total) : '—'}</p><button class="order-details-button" type="button" data-order-details="${esc(order.id)}">View details</button></div><label>Status<select data-status><option value="payment_pending">Payment pending</option><option value="paid">Paid</option><option value="placed">Placed</option><option value="cancelled">Cancelled</option><option value="returned">Returned</option></select></label></article>`; }).join('')}</div>` : '<p class="admin-loading">No customer orders have been saved yet.</p>'}<dialog id="order-details-dialog" class="order-details-dialog"></dialog>`;
    ordered.forEach(order => { const select = section.querySelector(`[data-order="${CSS.escape(order.id)}"] [data-status]`); if (select) select.value = order.status || 'placed'; });
    section.querySelectorAll('[data-order-details]').forEach(button => button.addEventListener('click', () => showOrderDetails(ordered.find(order => order.id === button.dataset.orderDetails))));
  };
  async function load() {
    if (!token) return leave('Please sign in with an authorised owner or marketing account.');
    try {
      const response = await fetch('/api/admin/inventory', { headers: authHeaders() }); const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Staff access is required.');
      document.querySelector('#staff-role').textContent = `${data.role} access`; loading.hidden = true; panel.hidden = false; renderInventory(data.inventory);
      const ordersResponse = await fetch('/api/admin/orders', { headers: authHeaders() }); const ordersData = await ordersResponse.json(); if (!ordersResponse.ok) throw new Error(ordersData.message || 'Unable to load customer orders.'); renderOrders(ordersData.orders);
    } catch (error) { localStorage.removeItem('joy-staff-token'); leave(error.message); }
  }
  list.addEventListener('click', async event => { const row = event.target.closest('.inventory-row'); if (!row) return; const input = row.querySelector('input'), adjust = event.target.closest('[data-adjust]'); if (adjust) { input.value = Math.max(0, Number(input.value || 0) + Number(adjust.dataset.adjust)); return; } if (!event.target.closest('.save-stock')) return; const stock = Number(input.value); if (!Number.isInteger(stock) || stock < 0) { message.textContent = 'Enter a whole number of zero or more.'; return; } const save = row.querySelector('.save-stock'); save.disabled = true; save.textContent = 'Saving…'; try { const response = await fetch(`/api/admin/inventory/${row.dataset.product}`, { method: 'PATCH', headers: authHeaders(), body: JSON.stringify({ stock }) }); const data = await response.json(); if (!response.ok) throw new Error(data.message || 'Unable to update stock.'); message.textContent = `${joyProducts[data.productId].title}: stock saved.`; await load(); } catch (error) { message.textContent = error.message; save.disabled = false; save.textContent = 'Save'; } });
  panel.addEventListener('change', async event => { const select = event.target.closest('[data-status]'); if (!select) return; const needsReason = ['cancelled', 'returned'].includes(select.value); const reason = needsReason ? prompt(`Add an optional ${select.value === 'cancelled' ? 'cancellation' : 'return'} reason for this record:`) : ''; try { const response = await fetch(`/api/admin/orders/${encodeURIComponent(select.closest('.order-row').dataset.order)}/status`, { method: 'PATCH', headers: authHeaders(), body: JSON.stringify({ status: select.value, reason: reason || '' }) }); const data = await response.json(); if (!response.ok) throw new Error(data.message || 'Unable to update order.'); message.textContent = `${data.order.id} marked ${data.order.status}.`; } catch (error) { message.textContent = error.message; await load(); } });
  document.querySelector('#staff-sign-out').addEventListener('click', () => localStorage.removeItem('joy-staff-token'));
  load();
});
