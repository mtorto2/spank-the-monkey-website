(() => {
  const get = id => document.getElementById(id);
  const rooms = JSON.parse(get('rooms').textContent);
  const titles = {menu:'Explore', shows:'Shows', booking:'Booking', photos:'Photos', video:'Video', music:'Music'};
  const home = get('home'), room = get('room'), drawer = get('drawer');
  const lookup = slug => rooms.find(item => item.slug === slug);
  const isPanel = name => Object.hasOwn(titles, name);
  let frame, previous, previousRoom = 0, homeOffset = 0;
  // Both films stay local to their panel. No media request before a visitor taps.
  let player;
  function closePlayer() {
    if (!player) return;
    const {video, button} = player;
    player = null;
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.remove();
    button.hidden = false;
  }
  if (STM.live) for (const button of drawer.querySelectorAll('[data-play]')) {
    button.addEventListener('click', () => {
      closePlayer();
      const key = button.dataset.play;
      const clip = STM.content[key];
      const video = document.createElement('video');
      video.controls = true;
      video.playsInline = true;
      video.preload = 'none';
      video.poster = clip.poster;
      video.setAttribute('aria-label', button.getAttribute('aria-label'));
      video.src = clip.src;
      player = {button, video};
      button.hidden = true;
      button.after(video);
      video.addEventListener('play', () => STM.track(key === 'video' ? 'experience_video_play' : 'booking_agent_intro_video'), {once:true});
      video.addEventListener('error', () => {
        if (player?.video !== video) return;
        closePlayer();
        button.querySelector('span').textContent = 'Retry';
        button.setAttribute('aria-label', 'Video unavailable. Retry playback');
        button.focus({preventScroll:true});
      });
      // Native controls remain available if the browser requires another gesture.
      video.play().catch(() => {});
      video.focus({preventScroll:true});
      video.scrollIntoView({block:'center'});
    });
  }
  get('booking').querySelector('[data-open-agent]').addEventListener('click', closePlayer, true);
  window.addEventListener('pagehide', closePlayer);
  if (location.protocol !== 'about:') history.scrollRestoration = 'manual';
  const inlineStack = [];
  const day = new Intl.DateTimeFormat('en-US', {month:'short',day:'numeric',timeZone:'UTC'});
  function refreshDate() {
    const show = STM.upcoming()[0];
    const values = {
      next_date: show ? day.format(new Date(show.isoDate + 'T12:00Z')) : 'Shows',
      next_venue: show ? show.venue : 'Dates coming soon',
      next_city: show ? show.city : ''
    };
    for (const node of home.querySelectorAll('[data-fact]')) node.textContent = values[node.dataset.fact];
  }
  const wait = get('roomWait'), retry = get('roomRetry'), status = get('roomStatus');
  let waitTimer;
  function clearRoom() {
    clearTimeout(waitTimer);
    frame?.remove();
    frame = null;
    wait.hidden = true;
  }
  function openRoom(entry) {
    wait.hidden = false;
    retry.hidden = true;
    status.textContent = 'Loading ' + entry.title + '…';
    frame = document.createElement('iframe');
    frame.title = entry.title;
    frame.setAttribute('sandbox','allow-scripts');
    // Avoid cached rooms that predate the ready message.
    if (entry.src) frame.src = entry.src + (location.protocol.startsWith('http') ? '?ready=1' : '');
    else frame.srcdoc = entry.html;
    get('roomStage').append(frame);
    waitTimer = setTimeout(() => {
      status.textContent = entry.title + ' is taking longer than usual. Check your connection or try again.';
      retry.hidden = false;
    }, 4000);
  }
  retry.addEventListener('click', () => {
    clearRoom();
    openRoom(lookup(STM.room));
  });
  function display(slug, panel) {
    const entry = lookup(slug);
    const changed = STM.room !== slug;
    const wasPanel = STM.panel;
    if (changed || panel !== wasPanel) closePlayer();
    if (panel && !wasPanel) previous = document.activeElement;
    STM.room = slug;
    STM.panel = panel;
    if (entry && typeof STM.noteExperience === 'function') STM.noteExperience(slug);
    // Room navigation and every shared panel inherit the same design tokens.
    if (entry) get('app').dataset.theme = slug;
    else delete get('app').dataset.theme;
    get('menuRoom').textContent = entry ? entry.title : '';
    const bookingTheme = entry ? slug : 'neutral';
    const bookingRoot = get('booking')?.querySelector('.stm-booking');
    if (bookingRoot) bookingRoot.dataset.theme = bookingTheme;
    if (panel === 'booking') drawer.dataset.bookingTheme = bookingTheme;
    else delete drawer.dataset.bookingTheme;
    document.dispatchEvent(new CustomEvent('stm:theme', {detail: {theme: bookingTheme, room: slug, title: entry ? entry.title : ''}}));
    if (!home.hidden) homeOffset = home.scrollTop;
    home.hidden = !!(entry || panel);
    drawer.hidden = !panel;
    room.hidden = !entry || !!panel;
    if (changed) clearRoom();
    if (entry) get('roomTitle').textContent = entry.title;
    if (entry && !panel && !frame) openRoom(entry);
    get('booking').hidden = panel !== 'booking';
    get('menu').hidden = panel !== 'menu';
    for (const block of drawer.querySelectorAll('[data-library]')) block.hidden = block.dataset.library !== panel;
    if (panel) {
      get('panelTitle').textContent = titles[panel];
      drawer.scrollTop = 0;
      get('panelTitle').focus({preventScroll:true});
    } else if (wasPanel && !changed && previous?.isConnected && previous !== document.body) {
      previous.focus({preventScroll:true});
    } else if (changed) {
      (entry ? room.querySelector('[data-home]') : home.querySelector('[data-room="' + previousRoom + '"]'))?.focus({preventScroll:true});
    }
    if (!entry && !panel) {
      refreshDate();
      home.scrollTop = homeOffset;
    }
    if (panel === 'shows') document.dispatchEvent(new Event('stm:refresh'));
    if (entry) previousRoom = rooms.indexOf(entry)+1;
    document.title = [titles[panel] || entry?.title, STM.content.band].filter(Boolean).join(' | ');
    if (panel) STM.track(panel + '_view');
    else if (entry && changed) STM.track('experience_view');
    else if (!entry) STM.track('landing_view');
  }
  function route() {
    const [first, second] = location.hash.slice(1).split('/');
    const slug = lookup(first) ? first : '';
    const panel = slug ? second : (first === 'gallery' ? 'photos' : first);
    display(slug, isPanel(panel) ? panel : '');
  }
  function go(slug, panel = '', replace = false) {
    if (panel === STM.panel && slug === STM.room) return;
    const url = '#' + [slug, panel].filter(Boolean).join('/');
    // A srcdoc has no address bar and may be hosted in an opaque sandbox.
    if (location.protocol === 'about:') {
      if (panel && !replace) inlineStack.push(STM.panel);
      if (!panel) inlineStack.length = 0;
    } else {
      try {
        history[replace ? 'replaceState' : 'pushState']({fromSite: !!panel && !replace}, '', url);
      } catch { /* In-app browsers can disable history. */ }
    }
    display(slug, panel);
  }
  function back() {
    if (location.protocol !== 'about:' && history.state?.fromSite) history.back();
    else go(STM.room, inlineStack.pop() || '', true);
  }
  document.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-home')) go('');
    else if (button.hasAttribute('data-close-panel')) back();
    else if (button.dataset.room) go(rooms[Number(button.dataset.room)-1].slug);
    else if (isPanel(button.dataset.panel)) go(STM.room, button.dataset.panel);
  });
  window.addEventListener('message', event => {
    const data = event.data;
    if (!frame || event.source !== frame.contentWindow) return;
    // Browsers fire iframe load even on network failure. Wait for the room itself.
    if (data?.stm === 'ready') {
      clearTimeout(waitTimer);
      wait.hidden = true;
    } else if (!STM.panel && data?.stm === 'panel' && isPanel(data.panel)) {
      go(STM.room, data.panel);
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && STM.panel) back();
  });
  window.addEventListener('hashchange', route);
  // iOS pans the layout viewport above the keyboard. Keep the booking bar
  // and the edited field inside the visible area, without overriding zoom.
  const viewport = window.visualViewport;
  if (viewport) {
    const app = get('app');
    const fitKeyboard = () => {
      const active = document.activeElement;
      const editing = STM.panel === 'booking' && viewport.scale === 1 &&
        active?.matches('input, textarea') && viewport.height < window.innerHeight - 80;
      app.style.setProperty('--keyboard-top', editing ? viewport.offsetTop + 'px' : '');
      app.style.setProperty('--keyboard-height', editing ? viewport.height + 'px' : '');
      if (editing) {
        const box = active.getBoundingClientRect();
        if (box.top < get('panelBar').getBoundingClientRect().bottom || box.bottom > viewport.offsetTop + viewport.height)
          active.scrollIntoView({block:'center'});
      }
    };
    viewport.addEventListener('resize', fitKeyboard);
    viewport.addEventListener('scroll', fitKeyboard);
    drawer.addEventListener('focusout', () => requestAnimationFrame(fitKeyboard));
  }
  let lastDay = STM.centralDate();
  function refreshIfNewDay() {
    const now = STM.centralDate();
    if (document.hidden || now === lastDay) return;
    lastDay = now;
    refreshDate();
    document.dispatchEvent(new Event('stm:refresh'));
  }
  document.addEventListener('visibilitychange', refreshIfNewDay);
  setInterval(refreshIfNewDay, 60000);
  route();
})();
