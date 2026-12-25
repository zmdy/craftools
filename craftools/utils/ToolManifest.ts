/**
 * ToolManifest.ts — Lightweight, import-free catalog of all CrafTools tools
 * and sidebar actions.
 *
 * Why this exists:
 *   Previously, the desktop sidebar tool list was hardcoded in `index.html`,
 *   while `MobileToolbar.showToolMode()` read from `ToolRegistry.all()` — which
 *   stays mostly empty at boot because `main.ts` intentionally lazy-loads tool
 *   modules on demand (avoiding ~300 eager requests / heavy icon bundles).
 *
 *   Keeping pure metadata here lets ANY UI driver (`ClassicPwaUI`,
 *   `SplitSidebarUI`, `FloatingCanvasUI`, `MobileToolbar`) build its tool
 *   sidebar/rail/dock dynamically from a single source of truth WITHOUT
 *   importing a single heavy tool module.
 */

export type ToolCategoryId = 'pages' | 'text' | 'media' | 'utilities' | 'settings';

export type ToolManifestKind =
  | 'element'     // Creates a canvas element (click centers, drag places at drop)
  | 'picker'      // Opens a picker panel (emoji, shape, icon, table)
  | 'panel'       // Panel-only wizard/settings tool (generator, album, calendar, etc.)
  | 'interactive' // Starts an interactive canvas mode (e.g. line drawing)
  | 'action';     // One-shot shell action (new page, import project)

export interface ToolManifestCategory {
  id: ToolCategoryId;
  /** i18n key resolved via I18n.t() when available. */
  labelKey: string;
  /** Static fallback label used before/if i18n returns a value. */
  fallbackLabel: string;
  /** Material Symbols icon used by compact/tabbed tool pickers. */
  icon: string;
}

export interface ToolManifestItem {
  /** Canonical tool/action key (matches ToolRegistry key for tools). */
  key: string;
  /** Stable DOM id used by classic sidebar proxies and MobileToolbar. */
  id: string;
  /** Category bucket for grouped sidebars and tabbed pickers. */
  category: ToolCategoryId;
  /** Interaction model for UI drivers. */
  kind: ToolManifestKind;
  /** i18n key for the full label. */
  labelKey?: string;
  /** Static fallback label (also used when a tool's own translations aren't loaded yet). */
  fallbackLabel: string;
  /** Compact label for narrow icon rails (e.g. 64px SplitSidebarUI). */
  shortLabel?: string;
  /** Material Symbols icon name (always present as fallback). */
  icon: string;
  /** Optional literal emoji glyph rendered instead of `icon`. */
  emojiIcon?: string;
  /** Optional image URL rendered instead of `icon`/`emojiIcon`. */
  iconImg?: string;
  /** Whether the item can be dragged from a sidebar/rail onto the canvas. */
  draggable?: boolean;
  /** `data-tool` attribute value; null/omitted for pure actions. */
  dataTool?: string | null;
  /** Whether this item appears in the mobile bottom tool list. Default: true for non-action items. */
  showInMobileFooter?: boolean;
}

export const TOOL_CATEGORIES: readonly ToolManifestCategory[] = [
  { id: 'pages',     labelKey: 'editor.sectionPagesFiles',  fallbackLabel: 'Páginas e Arquivos',        icon: 'description' },
  { id: 'text',      labelKey: 'editor.sectionTextTables',  fallbackLabel: 'Textos & Tabelas',          icon: 'title' },
  { id: 'media',     labelKey: 'editor.sectionMediaVisual', fallbackLabel: 'Mídia & Elementos Visuais', icon: 'image' },
  { id: 'utilities', labelKey: 'editor.sectionUtilities',   fallbackLabel: 'Utilitários & Geradores',   icon: 'widgets' },
  { id: 'settings',  labelKey: 'editor.sectionSettings',    fallbackLabel: 'Configurações',             icon: 'settings' },
];

const EMOJI_KITCHEN_ICON_URL =
  'https://www.gstatic.com/android/keyboard/emojikitchen/20241023/u1f614/u1f614_u1f614.png';

export const TOOL_MANIFEST: readonly ToolManifestItem[] = [
  // ── Pages & Files ──────────────────────────────────────────────────────────
  {
    key: 'newpage',
    id: 'pwa-sidebar-newpage',
    category: 'pages',
    kind: 'action',
    labelKey: 'editor.newPageSidebar',
    fallbackLabel: 'Nova Página',
    shortLabel: 'Página',
    icon: 'note_add',
    dataTool: null,
    showInMobileFooter: false,
  },
  {
    key: 'generator',
    id: 'pwa-sidebar-generator',
    category: 'pages',
    kind: 'panel',
    labelKey: 'editor.generator',
    fallbackLabel: 'Gerador',
    shortLabel: 'Gerar',
    icon: 'dashboard_customize',
    draggable: true,
    dataTool: 'generator',
  },
  {
    key: 'export',
    id: 'pwa-sidebar-export',
    category: 'pages',
    kind: 'panel',
    labelKey: 'exportTool.title',
    fallbackLabel: 'Exportar & Salvar',
    shortLabel: 'Exportar',
    icon: 'download',
    dataTool: 'export',
    showInMobileFooter: false,
  },
  {
    key: 'import-project',
    id: 'pwa-sidebar-import-project',
    category: 'pages',
    kind: 'action',
    labelKey: 'editor.importProject',
    fallbackLabel: 'Importar Projeto (.craftools)',
    shortLabel: 'Importar',
    icon: 'upload',
    dataTool: null,
    showInMobileFooter: false,
  },

  // ── Text & Tables ──────────────────────────────────────────────────────────
  {
    key: 'title',
    id: 'pwa-sidebar-title',
    category: 'text',
    kind: 'element',
    labelKey: 'editor.toolTitle',
    fallbackLabel: 'Título',
    shortLabel: 'Título',
    icon: 'title',
    draggable: true,
    dataTool: 'title',
  },
  {
    key: 'paragraph',
    id: 'pwa-sidebar-paragraph',
    category: 'text',
    kind: 'element',
    labelKey: 'editor.text',
    fallbackLabel: 'Texto',
    shortLabel: 'Texto',
    icon: 'notes',
    draggable: true,
    dataTool: 'paragraph',
  },
  {
    key: 'curvedtext',
    id: 'pwa-sidebar-curvedtext',
    category: 'text',
    kind: 'element',
    labelKey: 'editor.curvedText',
    fallbackLabel: 'Texto em Curva',
    shortLabel: 'Curva',
    icon: 'change_history',
    draggable: true,
    dataTool: 'curvedtext',
  },
  {
    key: 'lettering',
    id: 'pwa-sidebar-lettering',
    category: 'text',
    kind: 'element',
    labelKey: 'letteringTool.panelTitle',
    fallbackLabel: 'Lettering',
    shortLabel: 'Letter',
    icon: 'auto_awesome',
    draggable: true,
    dataTool: 'lettering',
  },
  {
    key: 'variablecontent',
    id: 'pwa-sidebar-variablecontent',
    category: 'text',
    kind: 'element',
    labelKey: 'editor.variableContent',
    fallbackLabel: 'Conteúdo Variável',
    shortLabel: 'Var',
    icon: 'data_object',
    draggable: true,
    dataTool: 'variablecontent',
  },
  {
    key: 'table',
    id: 'pwa-sidebar-table',
    category: 'text',
    kind: 'picker',
    labelKey: 'editor.table',
    fallbackLabel: 'Tabela',
    shortLabel: 'Tabela',
    icon: 'table',
    dataTool: 'table',
  },

  // ── Media & Visual Elements ────────────────────────────────────────────────
  {
    key: 'image',
    id: 'pwa-sidebar-image',
    category: 'media',
    kind: 'element',
    labelKey: 'editor.image',
    fallbackLabel: 'Imagem',
    shortLabel: 'Imagem',
    icon: 'image',
    draggable: true,
    dataTool: 'image',
  },
  {
    key: 'album',
    id: 'pwa-sidebar-album',
    category: 'media',
    kind: 'panel',
    labelKey: 'editor.album',
    fallbackLabel: 'Álbum',
    shortLabel: 'Álbum',
    icon: 'photo_library',
    draggable: true,
    dataTool: 'album',
  },
  {
    key: 'imageslicer',
    id: 'pwa-sidebar-imageslicer',
    category: 'media',
    kind: 'panel',
    labelKey: 'editor.imageSlicer',
    fallbackLabel: 'Fatiador de Imagem',
    shortLabel: 'Fatiar',
    icon: 'content_cut',
    draggable: true,
    dataTool: 'imageslicer',
  },
  {
    key: 'photomask',
    id: 'pwa-sidebar-photomask',
    category: 'media',
    kind: 'element',
    labelKey: 'editor.photoMask',
    fallbackLabel: 'Foto em Forma',
    shortLabel: 'Recorte',
    icon: 'frame_person',
    draggable: true,
    dataTool: 'photomask',
  },
  {
    key: 'shape',
    id: 'pwa-sidebar-shape',
    category: 'media',
    kind: 'picker',
    labelKey: 'shapeTool.panelTitle',
    fallbackLabel: 'Forma',
    shortLabel: 'Forma',
    icon: 'category',
    dataTool: 'shape',
  },
  {
    key: 'line',
    id: 'pwa-sidebar-line',
    category: 'media',
    kind: 'interactive',
    labelKey: 'lineTool.panelTitle',
    fallbackLabel: 'Linha',
    shortLabel: 'Linha',
    icon: 'polyline',
    dataTool: 'line',
  },
  {
    key: 'icon',
    id: 'pwa-sidebar-icon',
    category: 'media',
    kind: 'picker',
    labelKey: 'editor.icons',
    fallbackLabel: 'Ícones',
    shortLabel: 'Ícone',
    icon: 'grid_view',
    dataTool: 'icon',
  },
  {
    key: 'stamp',
    id: 'pwa-sidebar-stamp',
    category: 'media',
    kind: 'element',
    labelKey: 'editor.stamp',
    fallbackLabel: 'Carimbo / Selo',
    shortLabel: 'Selo',
    icon: 'verified',
    draggable: true,
    dataTool: 'stamp',
  },
  {
    key: 'emoji',
    id: 'pwa-sidebar-emoji',
    category: 'media',
    kind: 'picker',
    fallbackLabel: 'Emojis',
    shortLabel: 'Emoji',
    icon: 'emoji_emotions',
    emojiIcon: '😊',
    dataTool: 'emoji',
  },
  {
    key: 'emojikitchen',
    id: 'pwa-sidebar-emojikitchen',
    category: 'media',
    kind: 'element',
    labelKey: 'editor.emojiKitchen',
    fallbackLabel: 'Emoji Kitchen',
    shortLabel: 'Mix',
    icon: 'sentiment_satisfied',
    iconImg: EMOJI_KITCHEN_ICON_URL,
    draggable: true,
    dataTool: 'emojikitchen',
  },

  // ── Utilities & Generators ─────────────────────────────────────────────────
  {
    key: 'calendar',
    id: 'pwa-sidebar-calendar',
    category: 'utilities',
    kind: 'panel',
    labelKey: 'editor.calendarTool',
    fallbackLabel: 'Calendário',
    shortLabel: 'Cal',
    icon: 'calendar_month',
    draggable: true,
    dataTool: 'calendar',
  },
  {
    key: 'minicalendar',
    id: 'pwa-sidebar-minicalendar',
    category: 'utilities',
    kind: 'element',
    labelKey: 'editor.miniCalendar',
    fallbackLabel: 'Mini Calendário',
    shortLabel: 'MiniCal',
    icon: 'today',
    draggable: true,
    dataTool: 'minicalendar',
  },
  {
    key: 'qrcode',
    id: 'pwa-sidebar-qrcode',
    category: 'utilities',
    kind: 'element',
    labelKey: 'editor.qrcode',
    fallbackLabel: 'QR Code',
    shortLabel: 'QR',
    icon: 'qr_code_2',
    draggable: true,
    dataTool: 'qrcode',
  },
  {
    key: 'barcode',
    id: 'pwa-sidebar-barcode',
    category: 'utilities',
    kind: 'element',
    labelKey: 'editor.barcode',
    fallbackLabel: 'Código de Barras',
    shortLabel: 'Bar',
    icon: 'barcode_reader',
    draggable: true,
    dataTool: 'barcode',
  },

  // ── Settings ───────────────────────────────────────────────────────────────
  {
    key: 'projectinfo',
    id: 'pwa-sidebar-projectinfo',
    category: 'settings',
    kind: 'panel',
    labelKey: 'editor.projectInfoTool',
    fallbackLabel: 'Informações do projeto',
    shortLabel: 'Info',
    icon: 'info',
    dataTool: 'projectinfo',
  },
  {
    key: 'settings',
    id: 'pwa-sidebar-settings',
    category: 'settings',
    kind: 'panel',
    labelKey: 'editor.settingsTool',
    fallbackLabel: 'Configurações',
    shortLabel: 'Config',
    icon: 'settings',
    dataTool: 'settings',
  },
];

// ── Lookup & rendering helpers ────────────────────────────────────────────────

export function getToolManifestItem(key: string): ToolManifestItem | undefined {
  return TOOL_MANIFEST.find(item => item.key === key);
}

export function getToolsByCategory(categoryId: ToolCategoryId): ToolManifestItem[] {
  return TOOL_MANIFEST.filter(item => item.category === categoryId);
}

export function getMobileFooterTools(): ToolManifestItem[] {
  return TOOL_MANIFEST.filter(item => item.showInMobileFooter ?? (item.kind !== 'action'));
}

export function resolveManifestLabel(
  item: { labelKey?: string; fallbackLabel: string },
  translate: (key: string) => string,
): string {
  if (!item.labelKey) return item.fallbackLabel;
  const translated = translate(item.labelKey);
  return translated && translated !== item.labelKey ? translated : item.fallbackLabel;
}

export function renderManifestIconHtml(
  item: Pick<ToolManifestItem, 'icon' | 'emojiIcon' | 'iconImg'>,
  opts: { imgSize?: number; emojiSize?: number } = {},
): string {
  const imgSize = opts.imgSize ?? 20;
  const emojiSize = opts.emojiSize ?? 16;
  if (item.iconImg) {
    return `<img src="${item.iconImg}" alt="" style="width:${imgSize}px; height:${imgSize}px; object-fit:contain; flex-shrink:0;">`;
  }
  if (item.emojiIcon) {
    return `<span style="font-family:var(--font-emoji);font-size:${emojiSize}px;line-height:1;">${item.emojiIcon}</span>`;
  }
  return `<span class="material-symbols-outlined">${item.icon}</span>`;
}

/**
 * Renders the classic grouped sidebar list (`#sidenav-nav-list`) from
 * `TOOL_CATEGORIES` and `TOOL_MANIFEST`, preserving exact markup, IDs,
 * `data-tool`, `draggable`, and `data-i18n` attributes so existing CSS,
 * search filtering, and `initPwaProxies()` continue to work unchanged.
 */
export function renderClassicSidebarList(
  listEl: HTMLElement,
  translate: (key: string) => string,
): void {
  const chunks: string[] = [];

  TOOL_CATEGORIES.forEach((cat, idx) => {
    const items = getToolsByCategory(cat.id);
    if (items.length === 0) return;

    const topStyle = idx === 0
      ? 'padding: 12px 15px 5px; font-size: 10px; font-weight: 700; color: var(--text, #71717a); text-transform: uppercase; letter-spacing: 0.5px;'
      : 'padding: 15px 15px 5px; font-size: 10px; font-weight: 700; color: var(--text, #71717a); text-transform: uppercase; letter-spacing: 0.5px; border-top: 1px solid var(--border, #e4e4e7); margin-top: 10px;';

    const catLabel = resolveManifestLabel(cat, translate);
    chunks.push(
      `<li class="ct-sec-label" style="${topStyle}"><span data-i18n="${cat.labelKey}">${catLabel}</span></li>`,
    );

    items.forEach(item => {
      const label = resolveManifestLabel(item, translate);
      const attrs = [
        `href="#"`,
        `id="${item.id}"`,
        item.draggable ? 'draggable="true"' : '',
        item.dataTool ? `data-tool="${item.dataTool}"` : '',
      ].filter(Boolean).join(' ');

      const iconHtml = renderManifestIconHtml(item);
      const labelHtml = item.labelKey
        ? `<span data-i18n="${item.labelKey}">${label}</span>`
        : `<span>${label}</span>`;

      chunks.push(`<li><a ${attrs}>${iconHtml} ${labelHtml}</a></li>`);
    });
  });

  listEl.innerHTML = chunks.join('\n');
}
