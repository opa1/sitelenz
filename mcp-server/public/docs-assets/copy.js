const button = document.querySelector('#copy-endpoint');
const endpoint = document.querySelector('#server-url');
const status = document.querySelector('#copy-status');

if (button && endpoint && status && navigator.clipboard?.writeText) {
  button.hidden = false;
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(endpoint.textContent.trim());
      button.textContent = 'Copied';
      status.textContent = 'MCP endpoint copied.';
    } catch {
      button.textContent = 'Copy manually';
      status.textContent = 'Clipboard unavailable. Select the endpoint and copy it.';
      const range = document.createRange();
      range.selectNodeContents(endpoint);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
  });
}
