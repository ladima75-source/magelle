// Track the intentional website-to-Direct click, not a message, lead, or purchase.
document.addEventListener('click', function(event) {
  const link = event.target.closest?.('a[data-instagram-direct]');
  if (!link || link.getAttribute('href') !== 'https://ig.me/m/magelle_flowers') return;
  if (typeof window.gtag === 'function') {
    window.gtag('event', 'instagram_direct_click', {
      send_to: 'G-1RM1S55BZW',
      contact_channel: 'instagram',
      page_path: window.location.pathname
    });
  }
});
