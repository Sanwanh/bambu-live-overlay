export function playCamera(image, message) {
  const controller = new AbortController();
  const title = message.querySelector('strong');
  const detail = message.querySelector('span');
  let nextFrame;
  let staleTimer;
  let displayed;

  function stop() {
    controller.abort();
    clearTimeout(nextFrame);
    clearTimeout(staleTimer);
    if (displayed) URL.revokeObjectURL(displayed);
  }

  function showStatus(heading, description) {
    image.hidden = true;
    title.textContent = heading;
    detail.textContent = description;
    message.hidden = false;
  }

  async function refresh() {
    if (!image.isConnected) return stop();
    let pending;
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(11_000)]);
      const response = await fetch(image.dataset.src, { signal, cache: 'no-store' });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        const text = typeof body?.error === 'string' ? body.error.slice(0, 160) : '正在重新連線。';
        throw Error(text);
      }
      if (!/^image\/jpeg(?:;|$)/i.test(response.headers.get('content-type') || '')) {
        await response.body?.cancel();
        throw Error('相機沒有傳回影像，正在重試。');
      }
      pending = URL.createObjectURL(await response.blob());
      const frame = new Image();
      frame.src = pending;
      await frame.decode();
      signal.throwIfAborted();
      if (!image.isConnected) return stop();
      image.src = pending;
      image.hidden = false;
      message.hidden = true;
      if (displayed) URL.revokeObjectURL(displayed);
      displayed = pending;
      pending = undefined;
      clearTimeout(staleTimer);
      staleTimer = setTimeout(() => showStatus('影像更新中斷', '正在重新連線。'), 6000);
      nextFrame = setTimeout(refresh, 500);
    } catch (error) {
      if (!controller.signal.aborted) {
        clearTimeout(staleTimer);
        const description = error.name === 'TimeoutError' ? '連線逾時，正在重試。' :
          error.name === 'TypeError' ? '網路連線中斷，正在重試。' : error.message;
        showStatus('相機暫未連線', description);
        nextFrame = setTimeout(refresh, 3000);
      }
    } finally {
      if (pending) URL.revokeObjectURL(pending);
    }
  }

  void refresh();
  return stop;
}
