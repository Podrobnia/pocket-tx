(function initializePreferences() {
  'use strict';
  const themeKey = 'pocket-tx:theme';
  const langKey = 'pocket-tx:language';
  const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');
  const systemLanguage = () => (navigator.languages?.[0] || navigator.language || '').toLowerCase().startsWith('bg') ? 'bg' : 'en';
  const read = key => { try { return localStorage.getItem(key); } catch { return null; } };
  const write = (key, value) => { try { localStorage.setItem(key, value); } catch {} };
  const validTheme = value => ['light', 'dark'].includes(value);
  const validLang = value => ['en', 'bg'].includes(value);
  let themeChoice = read(themeKey);
  let langChoice = read(langKey);
  let theme, lang;

  function apply() {
    const nextTheme = validTheme(themeChoice) ? themeChoice : systemTheme.matches ? 'dark' : 'light';
    const nextLang = validLang(langChoice) ? langChoice : systemLanguage();
    const detail = {theme:nextTheme, lang:nextLang, themeChanged:theme !== nextTheme, languageChanged:lang !== nextLang};
    theme = nextTheme;
    lang = nextLang;
    document.documentElement.dataset.theme = theme;
    document.documentElement.lang = lang;
    document.documentElement.style.colorScheme = theme;
    document.querySelector('meta[name="theme-color"]').content = theme === 'dark' ? '#18151e' : '#faf9f7';
    document.title = lang === 'bg' ? 'POCKET TX · Пътеводител за Добрич' : 'POCKET TX · Dobrich city guide';
    document.querySelector('meta[name="description"]').content = lang === 'bg'
      ? 'Карта на Добрич с интересни места, събития, градски транспорт и трафик в реално време.'
      : 'Explore places, events, public transport and live traffic in Dobrich, Bulgaria.';
    if (detail.themeChanged || detail.languageChanged) window.dispatchEvent(new CustomEvent('pocket-preferences', {detail}));
  }

  window.PocketI18n = {
    get lang() { return lang; },
    get theme() { return theme; },
    t: (en, bg) => lang === 'bg' ? bg : en,
    locale: () => lang === 'bg' ? 'bg-BG' : 'en-GB',
    setLanguage(value) {
      if (validLang(value)) { langChoice = value; write(langKey, value); apply(); }
    },
    setTheme(value) {
      if (validTheme(value)) { themeChoice = value; write(themeKey, value); apply(); }
    }
  };
  window.addEventListener('storage', e => {
    if (e.key === langKey || e.key === themeKey || e.key === null) {
      langChoice = read(langKey); themeChoice = read(themeKey); apply();
    }
  });
  systemTheme.addEventListener('change', apply);
  window.addEventListener('languagechange', apply);
  apply();
})();
