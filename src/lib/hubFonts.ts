export interface HubFontOption {
  id: string;
  label: string;
  family: string;
  /** Trecho `family=` do CSS do Google Fonts. Vazio usa uma fonte do sistema. */
  google?: string;
}

export const HUB_FONT_OPTIONS: HubFontOption[] = [
  { id: 'padrao', label: 'Padrão', family: '' },
  { id: 'Inter', label: 'Inter', family: 'Inter', google: 'Inter:wght@400;600;700' },
  { id: 'Poppins', label: 'Poppins', family: 'Poppins', google: 'Poppins:wght@400;600;700' },
  { id: 'Montserrat', label: 'Montserrat', family: 'Montserrat', google: 'Montserrat:wght@500;600;700' },
  { id: 'Nunito', label: 'Nunito', family: 'Nunito', google: 'Nunito:wght@400;600;700' },
  { id: 'Outfit', label: 'Outfit', family: 'Outfit', google: 'Outfit:wght@400;600;700' },
  { id: 'Manrope', label: 'Manrope', family: 'Manrope', google: 'Manrope:wght@400;600;700' },
  { id: 'DM Sans', label: 'DM Sans', family: 'DM Sans', google: 'DM+Sans:wght@400;600;700' },
  { id: 'Raleway', label: 'Raleway', family: 'Raleway', google: 'Raleway:wght@400;600;700' },
  { id: 'Oswald', label: 'Oswald', family: 'Oswald', google: 'Oswald:wght@400;600;700' },
  { id: 'Bebas Neue', label: 'Bebas Neue', family: 'Bebas Neue', google: 'Bebas+Neue' },
  { id: 'Playfair Display', label: 'Playfair Display', family: 'Playfair Display', google: 'Playfair+Display:wght@500;700' },
  { id: 'Lora', label: 'Lora', family: 'Lora', google: 'Lora:wght@400;600;700' },
  { id: 'Merriweather', label: 'Merriweather', family: 'Merriweather', google: 'Merriweather:wght@400;700' },
  { id: 'Roboto', label: 'Roboto', family: 'Roboto', google: 'Roboto:wght@400;500;700' },
  { id: 'Georgia', label: 'Georgia', family: 'Georgia' },
];

const requested = new Set<string>();

export function hubFontOption(id: string | null | undefined): HubFontOption {
  return HUB_FONT_OPTIONS.find((font) => font.id === id) || HUB_FONT_OPTIONS[0];
}

/** Valor pronto para `font-family`. Vazio quando a opção é a fonte padrão da página. */
export function hubFontFamily(id: string | null | undefined): string | undefined {
  const option = hubFontOption(id);
  if (!option.family) return undefined;
  return `'${option.family}', system-ui, sans-serif`;
}

/** Carrega só as fontes pedidas e mantém as que já foram pedidas nesta visita. */
export function ensureHubFonts(ids: Array<string | null | undefined>) {
  if (typeof document === 'undefined') return;
  let changed = false;
  for (const id of ids) {
    const google = hubFontOption(id).google;
    if (!google || requested.has(google)) continue;
    requested.add(google);
    changed = true;
  }
  if (!changed && document.getElementById('smarthub-fonts')) return;
  if (requested.size === 0) return;

  const href = `https://fonts.googleapis.com/css2?${[...requested].map((family) => `family=${family}`).join('&')}&display=swap`;
  let link = document.getElementById('smarthub-fonts') as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement('link');
    link.id = 'smarthub-fonts';
    link.rel = 'stylesheet';
    document.head.appendChild(link);
  }
  if (link.href !== href) link.href = href;
}
