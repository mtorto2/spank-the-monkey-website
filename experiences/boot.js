(() => {
  const content = @@CONTENT@@;
  const live = @@LIVE@@;
  const localDay = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit'
  });
  const centralDate = () => localDay.format(new Date());
  const upcoming = () => {
    const today = centralDate();
    return (Array.isArray(content.shows) ? content.shows : []).filter(show => show.isoDate >= today);
  };
  // Compute at opt-in. No contact, draft, calendar, or attribution fields.
  const assistantContext = () => ({
    stm_booking_email: String(content.email || 'Booking@SpankTheMonkeyRocks.com'),
    stm_public_shows: upcoming().map(show =>
      [show.isoDate, show.venue, show.city].join(' · ')).join(' | ') || 'No public dates posted',
    stm_records: (Array.isArray(content.albums) ? content.albums : [])
      .map(album => album.title + ' (' + album.year + ')').join(', ') || 'No records listed'
  });
  // Assistant suggestions are untrusted. Keep six known, valid strings and report
  // rejected fields by name only, so no visitor detail reaches a log or a reply.
  const realDate = value => {
    const day = new Date(value + 'T12:00Z');
    return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(day.getTime()) && day.toISOString().startsWith(value);
  };
  const draftChecks = {
    contact_name: value => value,
    phone: value => /^[\d\s()+.,#ext-]+$/i.test(value) && /^\d{7,20}$/.test(value.replace(/\D/g, '')) && value,
    event_date: value => realDate(value) && value >= centralDate() && value,
    venue_city: value => value,
    event_type: (value, types) => types.find(type => type.toLowerCase() === value.toLowerCase()),
    production_notes: value => value
  };
  const hidden = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
  function cleanBookingDraft(input, limits, eventTypes) {
    const maxByField = limits && typeof limits === 'object' ? limits : {};
    const allowedTypes = Array.isArray(eventTypes) ? eventTypes : [];
    const values = {}, rejected = [];
    for (const [name, check] of Object.entries(draftChecks)) {
      const raw = input && typeof input === 'object' && Object.hasOwn(input, name) ? input[name] : null;
      if (raw === null || raw === undefined) continue;
      if (typeof raw !== 'string') { rejected.push(name); continue; }
      let text = raw.replace(/\r\n?/g, '\n').replace(hidden, ' ');
      if (name !== 'production_notes') text = text.replace(/\s+/g, ' ');
      text = text.trim();
      if (!text) continue;
      const limit = maxByField[name];
      const value = !(limit > 0 && text.length > limit) && check(text, allowedTypes); // Dates and types have no limit.
      if (value) values[name] = value;
      else rejected.push(name);
    }
    return {values, rejected};
  }
  // Only known campaign labels and fixed enums may leave the page.
  // Ignore click IDs, arbitrary query values, form fields, and free text.
  const ROOMS = ['house-lights-down', 'monkey-see', 'tear-here', 'liner-notes', 'barricade', 'big-screen'];
  const ASSISTANT_RANK = { none: 0, opened: 1, requested: 2, used: 3, draft_applied: 4 };
  const ATTR_KEY = 'stm-attribution-v2';
  const readAllowedCampaigns = source => {
    const out = {};
    if (!source) return out;
    for (const [key, options] of Object.entries(content.campaigns || {})) {
      if (!Array.isArray(options)) continue;
      const value = typeof source.get === 'function' ? source.get(key) : source[key];
      if (typeof value === 'string' && options.includes(value)) out[key] = value;
    }
    return out;
  };
  const readSavedAttribution = () => {
    try {
      if (typeof sessionStorage === 'undefined') return null;
      const raw = JSON.parse(sessionStorage.getItem(ATTR_KEY) || 'null');
      if (!raw || typeof raw !== 'object') return null;
      return {
        campaigns: readAllowedCampaigns(raw.campaigns),
        firstExperience: ROOMS.includes(raw.first_experience) ? raw.first_experience : '',
        assistantState: Object.hasOwn(ASSISTANT_RANK, raw.assistant_state) ? raw.assistant_state : 'none'
      };
    } catch { return null; }
  };
  const saved = readSavedAttribution();
  const incoming = readAllowedCampaigns(new URLSearchParams(location.search));
  const campaigns = Object.keys(incoming).length ? incoming : (saved ? saved.campaigns : {});
  let firstExperience = saved ? saved.firstExperience : '';
  let assistantState = saved ? saved.assistantState : 'none';
  const seenConversions = new Set();
  const persistAttribution = () => {
    try {
      if (typeof sessionStorage === 'undefined') return;
      if (!Object.keys(campaigns).length && !firstExperience && assistantState === 'none') return;
      sessionStorage.setItem(ATTR_KEY, JSON.stringify({
        campaigns,
        first_experience: firstExperience || 'none',
        assistant_state: assistantState
      }));
    } catch { /* Attribution stays in memory when browser storage is unavailable. */ }
  };
  if (Object.keys(incoming).length) persistAttribution();
  const activeTheme = () => (ROOMS.includes(STM.room) ? STM.room : 'neutral');
  const noteExperience = slug => {
    if (!ROOMS.includes(slug) || firstExperience) return;
    firstExperience = slug;
    persistAttribution();
  };
  const noteAssistant = stage => {
    if (!Object.hasOwn(ASSISTANT_RANK, stage)) return;
    if (ASSISTANT_RANK[stage] <= ASSISTANT_RANK[assistantState]) return;
    assistantState = stage;
    persistAttribution();
  };
  const attribution = () => ({
    ...campaigns,
    first_experience: firstExperience || 'none',
    experience: STM.room || 'home',
    booking_theme: activeTheme(),
    assistant_state: assistantState,
    assistant_opened: assistantState !== 'none',
    assistant_used: assistantState === 'used' || assistantState === 'draft_applied'
  });
  // Safe allowlisted fields appended to FormData on live inquiry submit. No PII or free text.
  const inquiryAttribution = () => ({
    ...campaigns,
    booking_theme: activeTheme(),
    first_experience: firstExperience || 'none',
    assistant_interaction: assistantState
  });
  const pixelEvents = {
    landing_view: 'BandLanding',
    experience_view: 'ChooseExperience',
    shows_view: 'SeeShows',
    booking_view: 'OpenBooking',
    booking_contact_to_review: 'ReviewBooking',
    booking_submit_success: 'Lead'
  };
  let pendingInquiry;
  function track(eventName, meta) {
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(eventName)) return false;
    if (eventName === 'booking_submit_success') {
      const id = meta && typeof meta === 'object' && typeof meta.conversionId === 'string'
        && /^[a-z0-9_-]{1,64}$/i.test(meta.conversionId) ? meta.conversionId : '';
      if (id) {
        if (seenConversions.has(id)) return false;
        seenConversions.add(id);
      }
    }
    // The visitor can change rooms while the single in-flight form awaits a response.
    const settled = eventName === 'booking_submit_success' || eventName === 'booking_submit_failure';
    const props = settled && pendingInquiry ? pendingInquiry : { ...attribution(), section: STM.panel || 'main' };
    if (eventName === 'booking_submit_attempt') pendingInquiry = { ...props };
    if (settled) pendingInquiry = undefined;
    window.dispatchEvent(new CustomEvent('spank:track', {detail: {eventName, props}}));
    // A future consent manager and approved pixel loader must both opt in.
    // Marketing code must never interfere with an inquiry or trigger a retry.
    if (!live || window.stmMarketingConsent !== true || typeof window.fbq !== 'function') return true;
    if (!Object.hasOwn(pixelEvents, eventName)) return true;
    try {
      const label = pixelEvents[eventName];
      window.fbq(label === 'Lead' ? 'track' : 'trackCustom', label, props);
    } catch { /* Measurement is optional. */ }
    return true;
  }
  window.STM = {
    content, live, centralDate, upcoming, assistantContext, cleanBookingDraft,
    track, noteExperience, noteAssistant, attribution, inquiryAttribution, activeTheme,
    room: '', panel: ''
  };
})();
