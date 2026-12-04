(() => {
  const titleSelector = [
    '.song-card-name', '.hot-card-title', '.row-title', '.candidate-title',
    '.suggest-title', '.player-track-title', '.mini-player-title',
    '.now-playing-title', '#queueCurrentTitle', '.queue-item-title'
  ].join(', ');
  const contentClass = 'song-title-text';
  const visible = new WeakSet();
  const previousDistance = new WeakMap();
  const pending = new Set();
  let measureFrame = 0;

  function measureTitles() {
    measureFrame = 0;
    const measurements = [];
    for (const title of pending) {
      const content = title.firstElementChild;
      if (!title.isConnected || !visible.has(title) || !content?.classList.contains(contentClass)) continue;
      const width = title.clientWidth;
      const distance = width > 0 ? Math.max(0, Math.ceil(content.getBoundingClientRect().width - width)) : 0;
      if (distance !== previousDistance.get(title)) measurements.push({ title, distance });
    }
    pending.clear();

    for (const { title, distance } of measurements) {
      previousDistance.set(title, distance);
      title.classList.toggle('song-title-overflowing', distance > 1);
      if (distance <= 1) continue;
      title.style.setProperty('--title-travel', `${-distance}px`);
      title.style.setProperty('--title-duration', `${Math.max(4, distance / 36 + 2)}s`);
    }
  }

  const resizeObserver = new ResizeObserver(entries => {
    for (const { target } of entries) {
      const title = target.classList.contains(contentClass) ? target.parentElement : target;
      if (title && visible.has(title)) pending.add(title);
    }
    if (pending.size && !measureFrame) measureFrame = requestAnimationFrame(measureTitles);
  });

  const intersectionObserver = new IntersectionObserver(entries => {
    for (const { target: title, isIntersecting } of entries) {
      if (isIntersecting && title.isConnected) {
        visible.add(title);
        title.classList.add('song-title-visible');
        observeTitle(title);
      } else {
        stopMeasuring(title);
      }
    }
  });

  function stopMeasuring(title) {
    if (!visible.delete(title)) return;
    pending.delete(title);
    title.classList.remove('song-title-visible');
    resizeObserver.unobserve(title);
    if (title.firstElementChild?.classList.contains(contentClass)) resizeObserver.unobserve(title.firstElementChild);
  }

  function observeTitle(title) {
    intersectionObserver.observe(title);
    if (!visible.has(title)) return;

    let content = title.firstElementChild;
    if (title.childNodes.length !== 1 || !content?.classList.contains(contentClass)) {
      content = document.createElement('span');
      content.className = contentClass;
      content.append(...title.childNodes);
      title.append(content);
      title.classList.add('song-title-viewport');
    }
    resizeObserver.observe(title);
    resizeObserver.observe(content);
  }

  function visitTitles(node, visit) {
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (node.matches(titleSelector)) visit(node);
    node.querySelectorAll(titleSelector).forEach(visit);
  }

  visitTitles(document.body, observeTitle);
  new MutationObserver(records => {
    for (const { target, addedNodes, removedNodes } of records) {
      for (const node of removedNodes) {
        if (node.isConnected || node.nodeType !== Node.ELEMENT_NODE) continue;
        if (node.classList.contains(contentClass)) resizeObserver.unobserve(node);
        visitTitles(node, title => {
          intersectionObserver.unobserve(title);
          stopMeasuring(title);
        });
      }
      if (target.matches(titleSelector)) observeTitle(target);
      for (const node of addedNodes) {
        if (node.isConnected) visitTitles(node, observeTitle);
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
})();
