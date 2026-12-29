// Small, dependency-free toast notification system.
(function () {
  const container = document.getElementById('toast-container');

  function showToast(message, type) {
    type = type || 'info';
    const toast = document.createElement('div');
    toast.className = 'toast ' + type;

    const dot = document.createElement('span');
    dot.className = 'dot';

    const text = document.createElement('span');
    text.textContent = message; // textContent — never trust message content as HTML

    toast.appendChild(dot);
    toast.appendChild(text);
    container.appendChild(toast);

    setTimeout(() => toast.remove(), 4000);
  }

  window.Toast = { show: showToast };
})();
