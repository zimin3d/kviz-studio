export const THEMES = [
  {
    id: 'studio',
    name: 'Студия',
    description: 'Вечерний графит и тёплый янтарь',
    colorScheme: 'dark',
    themeColor: '#12151C',
    swatches: ['#12151C', '#1A1F29', '#F2A93B']
  },
  {
    id: 'newyear',
    name: 'Новогодний вечер',
    description: 'Хвойная ночь и шампанское золото',
    colorScheme: 'dark',
    themeColor: '#0D1917',
    swatches: ['#0D1917', '#152724', '#E8C170']
  },
  {
    id: 'velvet',
    name: 'Бархатный кинозал',
    description: 'Тёмный сливовый бархат и тёплая латунь',
    colorScheme: 'dark',
    themeColor: '#171018',
    swatches: ['#171018', '#231825', '#EB8A68']
  },
  {
    id: 'arctic',
    name: 'Полярная ночь',
    description: 'Глубокий фьорд и ледяная бирюза',
    colorScheme: 'dark',
    themeColor: '#0D1521',
    swatches: ['#0D1521', '#142132', '#52CBE0']
  },
  {
    id: 'paper',
    name: 'Светлая редакция',
    description: 'Тёплая бумага и кобальт для светлых залов',
    colorScheme: 'light',
    themeColor: '#F4F0E6',
    swatches: ['#F4F0E6', '#FFFFFF', '#2454D3']
  }
];

const VALID_IDS = new Set(THEMES.map((t) => t.id));
const STORAGE_KEY = 'kviz_ui_theme';

export function normalizeThemeId(id) {
  return VALID_IDS.has(id) ? id : 'studio';
}

export function getSavedTheme() {
  return normalizeThemeId(localStorage.getItem(STORAGE_KEY) || 'studio');
}

export function applyTheme(themeId, persist = false) {
  const id = normalizeThemeId(themeId);
  const meta = THEMES.find((t) => t.id === id) || THEMES[0];
  document.documentElement.dataset.theme = id;
  document.documentElement.style.colorScheme = meta.colorScheme;

  let tag = document.querySelector('meta[name="theme-color"]');
  if (!tag) {
    tag = document.createElement('meta');
    tag.setAttribute('name', 'theme-color');
    document.head.appendChild(tag);
  }
  tag.setAttribute('content', meta.themeColor);

  if (persist) {
    localStorage.setItem(STORAGE_KEY, id);
  }
  return id;
}
