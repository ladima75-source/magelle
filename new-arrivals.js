(() => {
  'use strict';
  const skus = {
    '/novynka-hai.html': 'MG-OF-HAI-ONE',
    '/novynka-vykhor.html': 'MG-OF-VYK-ONE',
    '/novynka-dialog.html': 'MG-AS-DIA-ONE',
    '/novynka-polumia.html': 'MG-SF-POL-ONE',
    '/novynka-mandrivka.html': 'MG-OF-MAN-ONE',
    '/novynka-tysha.html': 'MG-SF-TYSH-ONE'
  };
  const store = window.MaGelleStore;
  if (!store) return;

  function price(el, product) {
    if (!el) return;
    el.replaceChildren();
    el.classList.remove('magelle-promo-price');
    if (!product || !(Number(product.price_uah) > 0)) {
      el.textContent = 'Ціну та наявність уточнюйте';
      return;
    }
    if (product.bf_promo && Number(product.old_price_uah) > Number(product.price_uah)) {
      const before = document.createElement('del');
      before.className = 'magelle-price-before';
      before.textContent = store.money(product.old_price_uah);
      const after = document.createElement('span');
      after.className = 'magelle-price-after';
      after.textContent = store.money(product.price_uah);
      const rebate = document.createElement('span');
      rebate.className = 'magelle-price-rebate';
      rebate.textContent = '−15%';
      el.classList.add('magelle-promo-price');
      el.append(before, after, rebate);
    } else {
      el.textContent = store.money(product.price_uah);
    }
  }

  function refresh() {
    const products = store.getProducts();
    document.querySelectorAll('.new-arrival-card').forEach(card => {
      const status = card.querySelector('[data-card-stock]');
      const product = products.get(card.dataset.sku);
      if (status) status.textContent = product?.status === 'stock' ? 'В наявності'
        : product?.status === 'preorder' ? 'Під замовлення' : '';
      // Support pages cached before standalone cards gained data-sku.
      if (!card.dataset.sku) {
        const path = card.querySelector('a[href]')?.pathname;
        if (skus[path]) price(card.querySelector('.product-meta b'), products.get(skus[path]));
      }
    });
    const sku = skus[location.pathname];
    const info = document.querySelector('.new-product-info');
    if (!sku || !info) return;
    const product = products.get(sku);
    price(info.querySelector('.new-product-price'), product);
    const contact = info.querySelector('a.new-product-contact');
    if (!contact) return;
    let button = info.querySelector('[data-new-add]');
    let availability = info.querySelector('[data-new-availability]');
    const canBuy = product && Number(product.price_uah) > 0 && ['stock', 'preorder'].includes(product.status);
    if (!canBuy) {
      button?.remove();
      availability?.remove();
      contact.textContent = 'Уточнити ціну та наявність';
      return;
    }
    if (!availability) {
      availability = document.createElement('p');
      availability.dataset.newAvailability = '';
      info.querySelector('.new-product-price').after(availability);
    }
    availability.textContent = product.status === 'stock' ? 'В наявності' : 'Під замовлення';
    if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn dark';
      button.dataset.newAdd = '';
      availability.after(button);
      button.addEventListener('click', () => {
        const current = store.getProducts().get(sku);
        if (!current || !(Number(current.price_uah) > 0) || !['stock', 'preorder'].includes(current.status)) return;
        const cart = store.getCart();
        const line = cart.find(item => item.sku === sku);
        if (line) line.qty = Math.min(20, Number(line.qty || 0) + 1);
        else cart.push({ sku, base_sku: sku, qty: 1 });
        store.saveCart(cart);
        if (typeof window.gtag === 'function') window.gtag('event', 'add_to_cart', {
          send_to: 'G-1RM1S55BZW', currency: 'UAH', value: Number(current.price_uah),
          items: [{ item_id: sku, item_name: current.title_ua || sku, item_brand: 'MaGelle',
            item_category: current.series || 'Інтер’єрні композиції', item_variant: current.color || '',
            price: Number(current.price_uah), quantity: 1 }]
        });
        document.querySelector('.cart-button')?.click();
      });
    }
    button.textContent = 'Додати до кошика';
    contact.textContent = 'Уточнити деталі';
  }
  document.addEventListener('magelle:cart-change', refresh);
  refresh();
})();
