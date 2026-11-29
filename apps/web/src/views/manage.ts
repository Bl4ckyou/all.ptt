import {
  cacheTypeBytes,
  estimateMemory,
  formatBytes,
  isTranslationModel,
  type GgufModelInfo,
} from '@ptt/core';
import type { Actions } from '../actions.js';
import { openAddBackendModal } from './add-backend-modal.js';
import { el, option } from '../dom.js';
import { currentLocale, t, tDefault } from '../i18n.js';
import { descriptionNodes } from '../links.js';
import { icon, type IconName } from '../icons.js';
import { draftCategory, draftMatchScore, mmprojMatchScore } from '../matching.js';
import { state } from '../state.js';
import type {
  BackendInfo,
  LocalModelInfo,
  ResolvedSettingInfo,
  SettingValue,
  TranslationStatus,
} from '../types.js';

const FAVORITES_KEY = 'ptt.favorites';
const OPTION_PINS_KEY = 'ptt.option-pins';
const SORT_MODES = ['favorites', 'name-asc', 'name-desc', 'size-asc', 'size-desc'] as const;
type SortMode = (typeof SORT_MODES)[number];
type ManageTab = 'models' | 'backends';

export interface Manage {
  element: HTMLElement;
  update(): void;
}

function variantLabel(variant: string): string {
  return variant === 'auto' ? t('backend-auto') : t(`variant-${variant}`);
}

function loadFavorites(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(FAVORITES_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

function saveFavorites(favorites: Set<string>): void {
  localStorage.setItem(FAVORITES_KEY, JSON.stringify([...favorites]));
}

function loadOptionPins(): Record<string, string[]> {
  try {
    const parsed = JSON.parse(localStorage.getItem(OPTION_PINS_KEY) ?? '{}') as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string[]>) : {};
  } catch {
    return {};
  }
}

function saveOptionPins(pins: Record<string, string[]>): void {
  localStorage.setItem(OPTION_PINS_KEY, JSON.stringify(pins));
}

export function createManage(actions: Actions): Manage {
  const element = el('section', { class: 'manage' });
  const variantChoices = new Map<string, string>();
  const favorites = loadFavorites();
  let launchBackend: string | null = null;
  let search = '';
  let sortMode: SortMode = 'favorites';
  let activeTab: ManageTab = 'models';
  let modelPage = 0;
  let modelPageSize = 0;

  let configModel: LocalModelInfo | null = null;
  let configBackend: string | null = null;
  let configSettings: ResolvedSettingInfo[] = [];
  let configCoverage: { translated: number; total: number } | null = null;
  let configValues: Record<string, SettingValue> = {};
  let configInfo: GgufModelInfo | null = null;
  let configSpecTypes: Record<string, string> = {};
  let configAvailableSpecTypes = new Set<string>();
  let configIgnored: { id: string; flags: string[] }[] = [];
  let configPins = new Set<string>();
  let configRows = new Map<string, { setting: ResolvedSettingInfo; element: HTMLElement }>();
  let configSections: HTMLElement[] = [];
  let configSearch = '';
  let configTab: 'core' | 'binary' = 'core';
  let translateDescriptions = localStorage.getItem('ptt.translate-descriptions') !== '0';
  let configSaving = false;
  let configError: string | null = null;
  let configNode: HTMLElement | null = null;
  let settingsHost: HTMLElement | null = null;
  let estimateEl: HTMLElement | null = null;
  let backendSelectEl: HTMLSelectElement | null = null;
  let saveButtonEl: HTMLButtonElement | null = null;

  function button(
    iconName: IconName,
    label: string,
    onClick: () => void,
    variant: 'default' | 'primary' | 'danger' = 'default',
  ): HTMLButtonElement {
    return el(
      'button',
      { class: `button${variant === 'default' ? '' : ` ${variant}`}`, on: { click: onClick } },
      [icon(iconName), label],
    );
  }

  function iconButton(
    iconName: IconName,
    label: string,
    onClick: () => void,
    active = false,
  ): HTMLButtonElement {
    return el(
      'button',
      {
        class: `icon-button${active ? ' active' : ''}`,
        attrs: { title: label, 'aria-label': label },
        on: { click: onClick },
      },
      [icon(iconName)],
    );
  }

  function installedBackends(): { id: string; label: string; shortLabel: string }[] {
    return state.backends
      .filter((backend) => backend.installed.length > 0)
      .map((backend) => ({
        id: backend.id,
        label: backend.label,
        shortLabel: backend.shortLabel,
      }));
  }

  function dependsOnSatisfied(
    setting: ResolvedSettingInfo,
    values: Record<string, SettingValue>,
  ): boolean {
    if (!setting.dependsOn) return true;
    const current = values[setting.dependsOn.setting];
    if (current === undefined) return false;
    const text = String(current);
    if (text === 'none') return false;
    if (setting.dependsOn.values && !setting.dependsOn.values.includes(text)) return false;
    if (setting.dependsOn.includes && !text.includes(setting.dependsOn.includes)) return false;
    return true;
  }

  function shortPath(path: string): string {
    return path.split(/[/\\]/).slice(-2).join('/');
  }

  function hardwareCard(): HTMLElement {
    const hw = state.hardware;
    const parts: string[] = [];
    if (hw) {
      parts.push(`${hw.os}/${hw.arch}`);
      if (hw.cpu) parts.push(hw.cpu.toUpperCase());
      parts.push(hw.gpu.vendor);
    }
    return el('div', { class: 'status-block status-hardware' }, [
      el('h3', { class: 'status-label' }, [icon('cpu', 'icon small'), t('manage-hardware')]),
      el('p', { class: 'status-value', text: parts.join(' · ') || '—' }),
      el('p', {
        class: 'status-hint',
        text: `${t('manage-recommended')}: ${state.recommended ?? '—'}`,
      }),
    ]);
  }

  function backendChoice(backend: BackendInfo, choice: string) {
    const current = backend.installed.find((entry) => entry.variant === choice);
    const latestTag = current ? state.backendLatest[backend.id]?.[current.target] : undefined;
    const upToDate = Boolean(current && latestTag && latestTag === current.tag);
    const updateTag = current && latestTag && latestTag !== current.tag ? latestTag : null;
    return { current, latestTag, upToDate, updateTag };
  }

  function selectedChoice(backend: BackendInfo): string {
    return variantChoices.get(backend.id) ?? backend.defaultVariant;
  }

  function hasBackendUpdate(backend: BackendInfo): boolean {
    return (
      backend.kind !== 'local' && backendChoice(backend, selectedChoice(backend)).updateTag !== null
    );
  }

  function backendCard(backend: BackendInfo): HTMLElement {
    const choice = selectedChoice(backend);
    const installed = backend.installed.length > 0;
    const isLocal = backend.kind === 'local';

    const select = el(
      'select',
      {
        class: 'control',
        on: {
          change: (event) => {
            variantChoices.set(backend.id, (event.target as HTMLSelectElement).value);
          },
        },
      },
      backend.variants.map((variant) => option(variant, variantLabel(variant), variant === choice)),
    );

    const { current, upToDate, updateTag } = backendChoice(backend, choice);

    const action = isLocal
      ? el('span', { class: 'status-pill good', text: t('backend-external') })
      : button(
          current ? 'refresh' : 'download',
          upToDate ? t('backend-up-to-date') : current ? t('manage-update') : t('manage-install'),
          () => void actions.installBackend(backend.id, choice),
        );
    if (action instanceof HTMLButtonElement) action.disabled = upToDate;

    const remove = backend.custom
      ? button('x', t('backend-remove'), () => void actions.removeBackend(backend.id), 'danger')
      : null;

    const status = installed
      ? el('div', { class: 'backend-status' }, [
          el('span', {
            class: 'manage-line muted',
            text: backend.installed.map((entry) => `${entry.variant} · ${entry.tag}`).join(', '),
          }),
          upToDate
            ? el('span', { class: 'status-pill good', text: t('backend-up-to-date') })
            : updateTag
              ? el('span', {
                  class: 'status-pill update',
                  text: t('backend-update-available', { tag: updateTag }),
                })
              : el('span'),
        ])
      : el('p', { class: 'manage-line muted', text: t('manage-not-installed') });

    return el('div', { class: 'backend-card notched' }, [
      el('div', { class: 'manage-head' }, [
        el('span', { class: 'manage-name' }, [icon('server', 'icon small'), backend.label]),
        el('span', { class: 'manage-line muted', text: backend.repo }),
      ]),
      el('div', { class: 'manage-row' }, [select, action, ...(remove ? [remove] : [])]),
      status,
    ]);
  }

  function numberValue(value: SettingValue | undefined): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  }

  function updateEstimate(): void {
    if (!estimateEl) return;
    if (!configInfo) {
      estimateEl.textContent = '';
      return;
    }

    const estimate = estimateMemory(configInfo, {
      gpuLayers: numberValue(configValues['gpu-layers']),
      contextSize: numberValue(configValues['context-size']) ?? configInfo.contextLength ?? 0,
      cacheTypeKBytes: cacheTypeBytes(configValues['cache-type-k']),
      cacheTypeVBytes: cacheTypeBytes(configValues['cache-type-v']),
    });

    estimateEl.textContent = t('manage-memory-estimate', {
      ram: formatBytes(estimate.ramBytes) || t('manage-unknown'),
      vram: formatBytes(estimate.vramBytes) || t('manage-unknown'),
    });
  }

  const categoryOf = (file: LocalModelInfo): string =>
    file.category ?? draftCategory(file.name);

  interface FilePickerOptions {
    pool: LocalModelInfo[];
    current?: SettingValue;
    fileKind?: 'model' | 'mmproj' | 'mtp' | 'file';
    specTypes?: Record<string, string>;
    excludePath?: string;
    placeholder?: string;
    onPick: (file: LocalModelInfo) => void;
    onInput?: (value: string) => void;
    onClear?: () => void;
  }

  function filePickerElement(options: FilePickerOptions): HTMLElement {
    const seenPaths = new Set<string>();
    const candidates: LocalModelInfo[] = [];
    for (const file of options.pool) {
      if (file.path === options.excludePath || seenPaths.has(file.path)) continue;
      seenPaths.add(file.path);
      candidates.push(file);
    }

    const CATEGORY_RANK: Record<string, number> = {
      assistant: 0,
      dflash: 0,
      dflash2: 0,
      dspark: 0,
      eagle3: 0,
      lilicorr: 0,
      mtp: 0,
      other: 1,
    };

    const generic = options.fileKind === 'file';
    const base = options.fileKind
      ? candidates
          .map((file) => ({
            file,
            score: generic
              ? 1
              : options.fileKind === 'mmproj'
                ? mmprojMatchScore(file, configModel)
                : draftMatchScore(file, configModel),
          }))
          .filter((entry) => generic || entry.score > 0)
          .sort(
            (a, b) =>
              b.score - a.score ||
              (options.fileKind === 'model'
                ? (CATEGORY_RANK[categoryOf(a.file)] ?? 1) -
                  (CATEGORY_RANK[categoryOf(b.file)] ?? 1)
                : 0) ||
              a.file.name.localeCompare(b.file.name),
          )
          .map((entry) => entry.file)
      : [...candidates].sort((a, b) => a.name.localeCompare(b.name));

    const supportedCategories = Object.keys(options.specTypes ?? {});
    const categories =
      options.fileKind === 'model'
        ? (
            ['assistant', 'dflash', 'dflash2', 'dspark', 'eagle3', 'lilicorr', 'mtp', 'other'] as const
          ).filter(
            (category) =>
              base.some((file) => categoryOf(file) === category) &&
              (supportedCategories.length === 0 || supportedCategories.includes(category)),
          )
        : [];
    let activeCategory: string = 'all';

    const input = el('input', {
      class: 'control file-value',
      value: options.current === undefined ? '' : String(options.current),
      attrs: {
        type: 'text',
        placeholder: options.placeholder ?? t('manage-path-placeholder'),
      },
      on: {
        input: (event) => {
          const raw = (event.target as HTMLInputElement).value;
          options.onInput?.(raw);
          refresh();
        },
      },
    });

    const tabs = el('div', { class: 'file-tabs' });
    const suggestions = el('div', { class: 'file-suggestions' });

    function renderTabs(): void {
      if (categories.length < 2) {
        tabs.replaceChildren();
        return;
      }

      const makeTab = (value: string, label: string): HTMLButtonElement =>
        el(
          'button',
          {
            class: `file-tab${activeCategory === value ? ' active' : ''}`,
            attrs: { type: 'button' },
            on: {
              click: () => {
                activeCategory = value;
                renderTabs();
                refresh();
              },
            },
          },
          [label],
        );

      tabs.replaceChildren(
        makeTab('all', t('file-category-all')),
        ...categories.map((category) => makeTab(category, t(`file-category-${category}`))),
      );
    }

    function refresh(): void {
      const term = input.value.trim().toLowerCase();
      let pool = base;

      if (activeCategory !== 'all') {
        pool = pool.filter((file) => categoryOf(file) === activeCategory);
      }
      if (term.length > 0) {
        pool = pool.filter(
          (file) =>
            file.name.toLowerCase().includes(term) || file.path.toLowerCase().includes(term),
        );
      }

      const items = pool.slice(0, 30);

      if (items.length === 0) {
        suggestions.replaceChildren(
          el('p', {
            class: 'manage-line muted',
            text: base.length === 0 ? t('manage-no-matching-file') : t('manage-no-results'),
          }),
        );
        return;
      }

      suggestions.replaceChildren(
        ...items.map((file) =>
          el(
            'button',
            {
              class: 'file-option',
              attrs: { type: 'button' },
              on: {
                click: () => {
                  options.onPick(file);
                  input.value = file.path;
                  refresh();
                },
              },
            },
            [
              el('span', { class: 'file-option-name', text: file.name }),
              el('span', { class: 'file-option-path', text: shortPath(file.path) }),
            ],
          ),
        ),
      );
    }

    const clear = options.onClear
      ? iconButton('x', t('manage-config-clear'), () => {
          options.onClear?.();
          input.value = '';
          refresh();
        })
      : null;

    renderTabs();
    refresh();

    const nodes: Node[] = [
      el('div', { class: 'file-picker-row' }, clear ? [input, clear] : [input]),
    ];
    if (categories.length >= 2) nodes.push(tabs);
    nodes.push(suggestions);

    return el('div', { class: 'file-picker' }, nodes);
  }

  function filePicker(
    setting: ResolvedSettingInfo,
    current: SettingValue | undefined,
  ): HTMLElement {
    const pool: LocalModelInfo[] =
      setting.fileKind === 'mmproj'
        ? state.auxiliary.filter((file) => file.kind === 'mmproj')
        : setting.fileKind === 'mtp'
          ? state.drafts.filter((file) => (file.category ?? 'other') === 'mtp')
          : setting.fileKind === 'file'
            ? [...state.drafts, ...state.localModels, ...state.auxiliary]
            : [...state.drafts, ...state.localModels];

    return filePickerElement({
      pool,
      current,
      fileKind: setting.fileKind,
      specTypes: configSpecTypes,
      excludePath: configModel?.path,
      onPick: (file) => {
        configValues[setting.id] = file.path;
        if (setting.fileKind === 'model') {
          const specType = configSpecTypes[categoryOf(file)];
          if (specType) {
            configValues['spec-type'] = specType;
            setSelectValue('spec-type', specType);
          }
        }
        refreshSettingsVisibility();
      },
      onInput: (raw) => {
        if (raw === '') delete configValues[setting.id];
        else configValues[setting.id] = raw;
      },
      onClear: () => {
        delete configValues[setting.id];
      },
    });
  }

  function settingControl(setting: ResolvedSettingInfo): HTMLElement {
    const current = configValues[setting.id] ?? setting.default;

    if (setting.type === 'path') {
      return filePicker(setting, current);
    }

    if (setting.type === 'boolean') {
      const checkbox = el('input', {
        class: 'toggle',
        attrs: { type: 'checkbox', ...(current === true ? { checked: '' } : {}) },
        on: {
          change: (event) => {
            configValues[setting.id] = (event.target as HTMLInputElement).checked;
            updateEstimate();
            refreshSettingsVisibility();
          },
        },
      });
      return el('label', { class: 'switch' }, [checkbox, el('span', { class: 'switch-track' })]);
    }

    if (setting.type === 'enum') {
      let choices = setting.choices ?? [];
      if (setting.id === 'spec-type' && configAvailableSpecTypes.size > 0) {
        choices = choices.filter((choice) => configAvailableSpecTypes.has(choice));
        if (
          typeof current === 'string' &&
          current !== '' &&
          current !== 'none' &&
          !choices.includes(current)
        ) {
          choices = [current, ...choices];
        }
      }

      const listId = `enum-choices-${setting.id}`;
      const input = el('input', {
        class: 'control',
        value: current === undefined ? '' : String(current),
        attrs: { list: listId, autocomplete: 'off' },
        on: {
          input: (event) => {
            const raw = (event.target as HTMLInputElement).value;
            if (raw === '') delete configValues[setting.id];
            else configValues[setting.id] = raw;
            updateEstimate();
            refreshSettingsVisibility();
          },
        },
      });
      const datalist = el(
        'datalist',
        { attrs: { id: listId } },
        choices.map((choice) => option(choice, choice, false)),
      );

      return el('div', { class: 'enum-control' }, [input, datalist]);
    }

    const attrs: Record<string, string> = { type: setting.type === 'number' ? 'number' : 'text' };
    if (setting.min !== undefined) attrs.min = String(setting.min);
    if (setting.max !== undefined) attrs.max = String(setting.max);

    return el('input', {
      class: 'control',
      value: current === undefined ? '' : String(current),
      attrs,
      on: {
        input: (event) => {
          const raw = (event.target as HTMLInputElement).value;
          if (raw === '') {
            delete configValues[setting.id];
          } else {
            configValues[setting.id] = setting.type === 'number' ? Number(raw) : raw;
          }
          updateEstimate();
          refreshSettingsVisibility();
        },
      },
    });
  }

  function pinButton(setting: ResolvedSettingInfo): HTMLElement {
    const pinned = configPins.has(setting.id);
    const label = t(pinned ? 'manage-unpin-option' : 'manage-pin-option');
    return el(
      'button',
      {
        class: `setting-pin${pinned ? ' active' : ''}`,
        attrs: {
          type: 'button',
          title: label,
          'aria-label': label,
          'aria-pressed': pinned ? 'true' : 'false',
        },
        on: {
          click: () => {
            if (!configBackend) return;
            if (configPins.has(setting.id)) configPins.delete(setting.id);
            else configPins.add(setting.id);
            const pins = loadOptionPins();
            pins[configBackend] = [...configPins];
            saveOptionPins(pins);
            renderSettings();
          },
        },
      },
      [icon(pinned ? 'starFilled' : 'star')],
    );
  }

  function settingRow(
    setting: ResolvedSettingInfo,
    mode: 'core' | 'binary' | 'result' = 'core',
  ): HTMLElement {
    const binary = !setting.descriptionKey;
    const description = setting.descriptionKey
      ? t(setting.descriptionKey)
      : (setting.descriptionLocale || setting.description || '');
    const title: Node[] = binary
      ? [
          el('code', { class: 'setting-flag', text: setting.flag ?? `--${setting.id}` }),
          ...(setting.label ? [el('span', { class: 'setting-label muted', text: setting.label })] : []),
          pinButton(setting),
        ]
      : [
          el('span', {
            class: 'setting-name',
            text: setting.label ?? t(`setting-${setting.id}`),
          }),
          ...(setting.flag ? [el('code', { class: 'setting-flag', text: setting.flag })] : []),
        ];
    if (mode === 'result') {
      title.push(
        el('span', {
          class: `setting-kind ${binary ? 'binary' : 'core'}`,
          text: t(binary ? 'manage-result-binary' : 'manage-result-core'),
        }),
      );
    }

    return el('div', { class: `setting-row${setting.type === 'path' ? ' path-row' : ''}` }, [
      el('div', { class: 'setting-info' }, [
        el('div', { class: 'setting-title-row' }, title),
        el('span', { class: 'setting-desc muted' }, descriptionNodes(description)),
      ]),
      settingControl(setting),
    ]);
  }

  function defaultValues(
    settings: ResolvedSettingInfo[],
    saved: Record<string, SettingValue>,
  ): Record<string, SettingValue> {
    const values: Record<string, SettingValue> = { ...saved };
    for (const setting of settings) {
      if (!(setting.id in values) && setting.default !== undefined) {
        values[setting.id] = setting.default;
      }
    }
    return values;
  }

  const CATEGORY_ORDER = [
    'model',
    'performance',
    'cpu',
    'gpu',
    'sampling',
    'speculative',
    'multimodal',
  ];

  function categoryGroups(
    settings: ResolvedSettingInfo[],
  ): [string, ResolvedSettingInfo[]][] {
    const groups = new Map<string, ResolvedSettingInfo[]>();
    for (const setting of settings) {
      const list = groups.get(setting.category) ?? [];
      list.push(setting);
      groups.set(setting.category, list);
    }
    return [...groups.entries()].sort(
      (a, b) => CATEGORY_ORDER.indexOf(a[0]) - CATEGORY_ORDER.indexOf(b[0]),
    );
  }

  function renderGroup(
    settings: ResolvedSettingInfo[],
    mode: 'core' | 'binary' | 'result' = 'core',
  ): HTMLElement {
    const wrapper = el('div', { class: 'setting-groups' });
    for (const [category, items] of categoryGroups(settings)) {
      const section = el('section', { class: 'setting-group' });
      section.append(el('h4', { class: 'setting-group-title', text: t(`category-${category}`) }));

      const list = el('div', { class: 'setting-list' });
      for (const item of items) {
        const row = settingRow(item, mode);
        configRows.set(item.id, { setting: item, element: row });
        list.append(row);
      }

      section.append(list);
      wrapper.append(section);
      configSections.push(section);
    }
    return wrapper;
  }

  function pinnedGroup(settings: ResolvedSettingInfo[]): HTMLElement {
    const wrapper = el('div', { class: 'setting-groups pinned-group' });
    const section = el('section', { class: 'setting-group' });
    section.append(el('h4', { class: 'setting-group-title', text: t('manage-pinned') }));
    const list = el('div', { class: 'setting-list' });
    for (const item of settings) {
      const row = settingRow(item, 'binary');
      configRows.set(item.id, { setting: item, element: row });
      list.append(row);
    }
    section.append(list);
    wrapper.append(section);
    configSections.push(section);
    return wrapper;
  }

  function diagnosticsBlock(): HTMLElement {
    const details = el('details', { class: 'advanced diagnostics' });
    details.append(
      el('summary', { class: 'advanced-summary', text: t('manage-diagnostics') }),
    );
    const list = el('div', { class: 'diagnostics-list' });
    for (const entry of configIgnored) {
      list.append(
        el('p', {
          class: 'manage-line muted',
          text: t('manage-ignored-setting', {
            id: entry.id,
            flags: entry.flags.join(', '),
          }),
        }),
      );
    }
    details.append(list);
    return details;
  }

  function refreshSettingsVisibility(): void {
    for (const { setting, element } of configRows.values()) {
      element.hidden = !dependsOnSatisfied(setting, configValues);
    }

    for (const section of configSections) {
      const rows = [...section.querySelectorAll<HTMLElement>('.setting-row')];
      section.hidden = rows.length > 0 && rows.every((row) => row.hidden);
    }
  }

  function settingSearchText(setting: ResolvedSettingInfo): string {
    const parts = [
      setting.id,
      setting.flag ?? '',
      setting.label ?? '',
      setting.description ?? '',
    ];
    if (setting.descriptionKey) {
      parts.push(t(setting.descriptionKey), tDefault(setting.descriptionKey));
    }
    if (setting.descriptionLocale) parts.push(setting.descriptionLocale);
    return parts.join(' ').toLowerCase();
  }

  function setSelectValue(id: string, value: string): void {
    const control = configRows
      .get(id)
      ?.element.querySelector<HTMLInputElement | HTMLSelectElement>('input.control, select.control');
    if (!control) return;
    control.value = value;
  }

  function plamoPanel(): HTMLElement {
          const statusBadge = el('span', {
            class: 'translation-badge',
            text: t('manage-translate-off'),
          });
          const translateStatus = el('span', { class: 'translation-message muted' });
          const translateButton = el('button', {
            class: 'button',
            on: {
              click: () => {
                if (!configBackend) return;
                translateButton.disabled = true;
                translateStatus.textContent = '';
                const progressPoll = window.setInterval(() => {
                  void actions.translationStatus().then((status) => {
                    if (!status.translating) return;
                    translateStatus.textContent = t('manage-translate-progress-count', {
                      done: String(status.translating.done),
                      total: String(status.translating.total),
                    });
                  });
                }, 700);
                void actions
                  .getBackendSettings(configBackend, currentLocale())
                  .then((info) => {
                    for (const fresh of info.settings) {
                      const row = configRows.get(fresh.id);
                      if (!row || fresh.descriptionKey) continue;
                      const desc = row.element.querySelector('.setting-desc');
                      const text = fresh.descriptionLocale || fresh.description || '';
                      if (desc && text && desc.textContent !== text) {
                        desc.replaceChildren(...descriptionNodes(text));
                        row.setting.descriptionLocale = fresh.descriptionLocale;
                        row.setting.description = fresh.description;
                      }
                    }
                    configCoverage = info.translation ?? null;
                    translateStatus.textContent = configCoverage
                      ? t('manage-translate-coverage', {
                          translated: String(configCoverage.translated),
                          total: String(configCoverage.total),
                        })
                      : t('manage-translate-none');
                    refreshSettingsVisibility();
                  })
                  .catch(() => {
                    translateStatus.textContent = t('manage-translate-error');
                  })
                  .finally(() => {
                    window.clearInterval(progressPoll);
                    translateButton.disabled = false;
                  });
              },
            },
          }, [icon('refresh'), t('manage-translate')]);

          const disableButton = el('button', {
            class: 'button',
            on: {
              click: () => {
                void actions.disableTranslation().then(renderTranslationStatus);
              },
            },
          }, [icon('x'), t('manage-translate-disable')]);

          const pathInput = el('input', {
            class: 'control',
            attrs: { placeholder: '/path/to/translation-model.gguf' },
          });
          const downloadButton = el('button', {
            class: 'button',
            on: {
              click: () => {
                downloadButton.disabled = true;
                void actions.downloadTranslation().then(renderTranslationStatus);
              },
            },
          }, [icon('download'), t('manage-translate-download')]);
          const enableButton = el('button', {
            class: 'button',
            on: {
              click: () => {
                const path = pathInput.value.trim();
                if (!path) return;
                enableButton.disabled = true;
                void actions.enableTranslation(path).then(renderTranslationStatus);
              },
            },
          }, [icon('play'), t('manage-translate-enable')]);

          const candidateList = el('div', { class: 'translation-candidates' });
          const translationPool = [...state.localModels, ...state.drafts]
            .filter((file) => isTranslationModel(file.tags, file.chatTemplate))
            .sort(
              (a, b) =>
                Number(/target_lang/.test(b.chatTemplate ?? '')) -
                Number(/target_lang/.test(a.chatTemplate ?? '')),
            );

          const translationPicker = filePickerElement({
            pool: translationPool,
            placeholder: t('manage-translate-local-search'),
            onPick: (file) => {
              void actions.enableTranslation(file.path).then(renderTranslationStatus);
            },
          });

          const plamoHint = el('p', {
            class: 'translation-hint muted',
            text: t('manage-translate-recommended'),
          });
          const more = el('details', { class: 'translation-more' }, [
            el('summary', { text: t('manage-translate-other') }),
            el('p', {
              class: 'translation-hint muted',
              text: t('manage-translate-scan'),
            }),
            translationPicker,
            el('details', { class: 'translation-manual' }, [
              el('summary', { text: t('manage-translate-manual') }),
              el('div', { class: 'translation-path' }, [pathInput, enableButton]),
            ]),
            plamoHint,
            el('div', { class: 'translation-actions' }, [downloadButton]),
          ]);

          const speedButtons = el('div', { class: 'segmented' });
          const speedMeta = el('span', { class: 'translation-speed-meta muted' });
          const speedRow = el('div', { class: 'translation-speed' }, [
            el('span', {
              class: 'translation-speed-label',
              text: t('manage-translate-speed'),
            }),
            speedButtons,
            speedMeta,
          ]);

          const panel = el('section', { class: 'translation-panel' }, [
            el('div', { class: 'translation-head' }, [
              el('div', { class: 'translation-copy' }, [
                el('span', { class: 'translation-title' }, [
                  icon('globe', 'icon small'),
                  t('manage-translate-title'),
                ]),
                el('p', {
                  class: 'translation-desc',
                  text: t('manage-translate-desc'),
                }),
              ]),
              statusBadge,
            ]),
            el('div', { class: 'translation-actions' }, [
              translateButton,
              disableButton,
              translateStatus,
            ]),
            speedRow,
            candidateList,
            more,
          ]);

          let poll: number | null = null;
          function renderTranslationStatus(status: TranslationStatus): void {
            const active = status.status === 'downloading' || status.status === 'starting';
            if (poll !== null && !active) {
              window.clearInterval(poll);
              poll = null;
            }
            if (active && poll === null) {
              poll = window.setInterval(() => {
                if (!panel.isConnected) {
                  if (poll !== null) window.clearInterval(poll);
                  poll = null;
                  return;
                }
                void actions.translationStatus().then(renderTranslationStatus);
              }, 1000);
            }

            const ready = status.status === 'ready';
            candidateList.replaceChildren();
            candidateList.hidden = ready || active;
            if (!ready && !active && status.candidates && status.candidates.length > 0) {
              candidateList.append(
                el('p', {
                  class: 'translation-hint muted',
                  text: t('manage-translate-found'),
                }),
              );
              for (const candidate of status.candidates) {
                candidateList.append(
                  el('div', { class: 'translation-candidate' }, [
                    el('div', { class: 'translation-candidate-copy' }, [
                      el('span', {
                        class: 'translation-candidate-name',
                        text: candidate.name,
                      }),
                      el('span', {
                        class: 'translation-candidate-meta muted',
                        text: [
                          candidate.quant,
                          candidate.targetLang ? t('manage-translate-native') : null,
                        ]
                          .filter(Boolean)
                          .join(' · '),
                      }),
                    ]),
                    el('button', {
                      class: 'button',
                      on: {
                        click: () => {
                          void actions
                            .enableTranslation(candidate.path)
                            .then(renderTranslationStatus);
                        },
                      },
                    }, [icon('play'), t('manage-translate-enable')]),
                  ]),
                );
              }
            }

            speedButtons.replaceChildren();
            for (const option of status.speeds ?? []) {
              speedButtons.append(
                el('button', {
                  class: `segmented-option${option.id === status.speed ? ' active' : ''}`,
                  text: `${t(`manage-translate-speed-${option.id}`)} (${option.concurrency})`,
                  on: {
                    click: () => {
                      void actions
                        .setTranslationSpeed(option.id)
                        .then(renderTranslationStatus);
                    },
                  },
                }),
              );
            }
            speedRow.hidden = !status.speeds || status.speeds.length === 0;
            speedMeta.textContent = status.memoryGb
              ? t('manage-translate-memory', {
                  gb: String(status.memoryGb),
                  max: String(status.maxConcurrency ?? 1),
                })
              : '';

            translateButton.hidden = !ready;
            disableButton.hidden = !ready;
            translateButton.disabled = !ready;
            const hasPlamo =
              status.model?.path?.toLowerCase().includes('plamo') ||
              status.candidates?.some(
                (candidate) =>
                  candidate.path.toLowerCase().includes('plamo') ||
                  candidate.name.toLowerCase().includes('plamo'),
              ) ||
              false;
            downloadButton.hidden = hasPlamo;
            plamoHint.hidden = hasPlamo;
            downloadButton.disabled = active;
            enableButton.disabled = active;

            statusBadge.className = 'translation-badge';
            if (ready) {
              statusBadge.textContent = t('manage-translate-ready-badge');
              statusBadge.classList.add('ready');
              translateStatus.textContent = configCoverage
                ? t('manage-translate-coverage', {
                    translated: String(configCoverage.translated),
                    total: String(configCoverage.total),
                  })
                : status.model
                  ? t('manage-translate-ready', {
                      model: status.model.name,
                      quant: status.model.quant ?? '',
                    })
                  : t('manage-translate-ready', { model: 'provider', quant: '' });
            } else if (status.status === 'downloading') {
              statusBadge.textContent = t('manage-translate-downloading-badge');
              statusBadge.classList.add('busy');
              translateStatus.textContent = status.total
                ? t('manage-translate-progress', {
                    percent: String(Math.round((status.progress / status.total) * 100)),
                  })
                : '';
            } else if (status.status === 'starting') {
              statusBadge.textContent = t('manage-translate-starting-badge');
              statusBadge.classList.add('busy');
              translateStatus.textContent = t('manage-translate-starting');
            } else if (status.status === 'error') {
              statusBadge.textContent = t('manage-translate-error-badge');
              statusBadge.classList.add('error');
              translateStatus.textContent = status.error ?? t('manage-translate-error');
            } else {
              statusBadge.textContent = t('manage-translate-off');
              translateStatus.textContent = configCoverage
                ? t('manage-translate-coverage', {
                    translated: String(configCoverage.translated),
                    total: String(configCoverage.total),
                  })
                : '';
            }
          }

          void actions.translationStatus().then(renderTranslationStatus);
    return panel;
  }

  function translationBar(): HTMLElement {
    const toggle = el('input', {
      attrs: { type: 'checkbox' },
      on: {
        change: (event) => {
          translateDescriptions = (event.target as HTMLInputElement).checked;
          localStorage.setItem(
            'ptt.translate-descriptions',
            translateDescriptions ? '1' : '0',
          );
          void loadConfigBody();
        },
      },
    });
    if (translateDescriptions) toggle.checked = true;

    return el('div', { class: 'plamo-bar' }, [
      el('label', { class: 'plamo-toggle' }, [
        toggle,
        el('span', { text: t('manage-translate-descriptions') }),
      ]),
      el('details', { class: 'plamo-setup' }, [
        el('summary', { class: 'plamo-summary', text: t('manage-translate-setup') }),
        plamoPanel(),
      ]),
    ]);
  }

  function resultList(settings: ResolvedSettingInfo[]): HTMLElement {
    const wrapper = el('div', { class: 'setting-groups' });
    const section = el('section', { class: 'setting-group' });
    section.append(
      el('h4', { class: 'setting-group-title', text: t('manage-search-results') }),
    );
    const list = el('div', { class: 'setting-list' });
    for (const item of settings) {
      const row = settingRow(item, 'result');
      configRows.set(item.id, { setting: item, element: row });
      list.append(row);
    }
    section.append(list);
    wrapper.append(section);
    configSections.push(section);
    return wrapper;
  }

  function renderSettings(): void {
    if (!settingsHost) return;
    settingsHost.replaceChildren();
    configRows = new Map();
    configSections = [];

    if (configError) {
      settingsHost.append(el('p', { class: 'error' }, [icon('x'), t(configError)]));
    } else if (configSettings.length === 0) {
      settingsHost.append(el('p', { class: 'manage-line muted', text: t('manage-config-none') }));
    } else {
      const query = configSearch.trim().toLowerCase();
      if (query) {
        const matches = configSettings
          .filter((setting) => settingSearchText(setting).includes(query))
          .sort((a, b) => {
            const pinned =
              Number(configPins.has(b.id)) - Number(configPins.has(a.id));
            if (pinned !== 0) return pinned;
            const core =
              Number(Boolean(b.descriptionKey)) - Number(Boolean(a.descriptionKey));
            if (core !== 0) return core;
            return (a.flag ?? a.id).localeCompare(b.flag ?? b.id);
          });
        if (matches.length === 0) {
          settingsHost.append(
            el('p', { class: 'manage-empty', text: t('manage-search-empty') }),
          );
        } else {
          settingsHost.append(resultList(matches));
        }
      } else {
        const core = configSettings.filter((setting) => setting.descriptionKey);
        const binary = configSettings.filter((setting) => !setting.descriptionKey);
        const pinned = binary.filter((setting) => configPins.has(setting.id));
        const rest = binary.filter((setting) => !configPins.has(setting.id));

        if (configTab === 'core') {
          if (core.length > 0) settingsHost.append(renderGroup(core, 'core'));
          else settingsHost.append(
            el('p', { class: 'manage-line muted', text: t('manage-config-none') }),
          );
        } else {
          settingsHost.append(translationBar());
          if (pinned.length > 0) settingsHost.append(pinnedGroup(pinned));
          if (rest.length > 0) settingsHost.append(renderGroup(rest, 'binary'));
          if (configIgnored.length > 0) settingsHost.append(diagnosticsBlock());
        }
      }
    }

    refreshSettingsVisibility();

    settingsHost.classList.remove('fade-in');
    void settingsHost.offsetWidth;
    settingsHost.classList.add('fade-in');
  }

  async function loadConfigBody(): Promise<void> {
    if (!configModel) return;
    const model = configModel;

    if (!configBackend) {
      configError = 'manage-not-installed';
      renderSettings();
      updateEstimate();
      return;
    }

    if (backendSelectEl) backendSelectEl.value = configBackend;
    configError = null;
    const hadContent = (settingsHost?.childElementCount ?? 0) > 0;
    if (hadContent) {
      settingsHost?.classList.add('loading');
    } else {
      settingsHost?.replaceChildren(
        el('p', { class: 'manage-busy' }, [icon('sparkles', 'icon small'), t('status-loading')]),
      );
    }
    updateEstimate();

    try {
      const [settingsInfo, config, info] = await Promise.all([
        actions.getBackendSettings(configBackend, currentLocale(), translateDescriptions),
        actions.getModelConfig(model.path),
        actions.getModelInfo(model.path),
      ]);
      configSettings = settingsInfo.settings;
      configSpecTypes = settingsInfo.categorySpecTypes ?? {};
      configIgnored = settingsInfo.ignored ?? [];
      configPins = new Set(configBackend ? (loadOptionPins()[configBackend] ?? []) : []);
      // Optional auxiliary files (mmproj, draft, …) stay empty unless the user
      // picks one: nothing implicit is ever passed to the backend.
      configValues = defaultValues(configSettings, config?.settings ?? {});

      // A secondary speculative stage composed with another backend's name
      // would produce an invalid --spec-type. Other enum values are kept so a
      // new value unknown to an older catalog can still be typed.
      const secondarySetting = configSettings.find((entry) => entry.id === 'spec-type-secondary');
      const secondaryValue = configValues['spec-type-secondary'];
      if (
        secondarySetting?.choices &&
        typeof secondaryValue === 'string' &&
        secondaryValue !== '' &&
        !secondarySetting.choices.includes(secondaryValue)
      ) {
        delete configValues['spec-type-secondary'];
      }

      const specSetting = configSettings.find((entry) => entry.id === 'spec-type');
      const draftPath = configValues['draft-model'];
      const currentSpec = configValues['spec-type'];
      if (
        typeof draftPath === 'string' &&
        specSetting?.choices &&
        (!currentSpec || !specSetting.choices.includes(String(currentSpec)))
      ) {
        const name = draftPath.split(/[/\\]/).pop() ?? draftPath;
        const file = [...state.drafts, ...state.localModels].find(
          (entry) => entry.path === draftPath,
        );
        const category = file?.category ?? draftCategory(name);
        const inferred = configSpecTypes[category];
        if (inferred) configValues['spec-type'] = inferred;
      }

      configInfo = info;

      const availableSpecTypes = new Set<string>();
      for (const file of [...state.drafts, ...state.localModels]) {
        if (draftMatchScore(file, model) <= 0) continue;
        const category = file.category ?? draftCategory(file.name);
        const specType = configSpecTypes[category];
        if (specType) availableSpecTypes.add(specType);
      }
      if (model.hasMtp) {
        const mtpType = configSpecTypes.mtp;
        if (mtpType) availableSpecTypes.add(mtpType);
      }
      availableSpecTypes.add('none');
      const savedType = config?.settings?.['spec-type'];
      if (typeof savedType === 'string') availableSpecTypes.add(savedType);
      configAvailableSpecTypes = availableSpecTypes;
    } catch {
      configError = 'error-config';
    }

    settingsHost?.classList.remove('loading');
    renderSettings();
    updateEstimate();
  }

  function closeConfig(): void {
    const node = configNode;
    configNode = null;
    configModel = null;
    settingsHost = null;
    estimateEl = null;
    backendSelectEl = null;
    saveButtonEl = null;

    if (node) {
      node.classList.add('closing');
      setTimeout(() => node.remove(), 170);
    }
  }

  function buildConfigModal(model: LocalModelInfo): HTMLElement {
    settingsHost = el('div', { class: 'settings-host' });
    estimateEl = el('p', { class: 'memory-estimate' });

    backendSelectEl = el(
      'select',
      {
        class: 'control',
        on: {
          change: (event) => {
            configBackend = (event.target as HTMLSelectElement).value;
            void loadConfigBody();
          },
        },
      },
      installedBackends().map((backend) => option(backend.id, backend.label, backend.id === configBackend)),
    );

    saveButtonEl = button('check', t('manage-config-save'), () => void saveConfig());

    const searchInput = el('input', {
      class: 'control',
      value: configSearch,
      attrs: { type: 'search', placeholder: t('manage-options-search') },
      on: {
        input: () => {
          configSearch = searchInput.value;
          renderSettings();
        },
      },
    });

    const tabButtons = new Map<'core' | 'binary', HTMLButtonElement>();
    const tabs = el('div', { class: 'segmented setting-tabs' });
    const syncTabs = (): void => {
      for (const [tab, buttonEl] of tabButtons) {
        buttonEl.className = `segmented-option${configTab === tab ? ' active' : ''}`;
      }
    };
    for (const tab of ['core', 'binary'] as const) {
      const buttonEl = el('button', {
        class: 'segmented-option',
        attrs: { type: 'button' },
        text: t(tab === 'core' ? 'manage-tab-core' : 'manage-tab-binary'),
        on: {
          click: () => {
            configTab = tab;
            configSearch = '';
            searchInput.value = '';
            syncTabs();
            renderSettings();
          },
        },
      });
      tabButtons.set(tab, buttonEl);
      tabs.append(buttonEl);
    }
    syncTabs();

    const modal = el(
      'div',
      {
        class: 'modal config-modal',
        on: { click: (event) => event.stopPropagation() },
      },
      [
        el('div', { class: 'modal-head' }, [
          el('div', { class: 'modal-heading' }, [
            el('h3', { class: 'modal-title', text: model.name }),
            el('span', { class: 'modal-subtitle' }, [
              icon('model', 'icon small'),
              t('manage-model-config'),
            ]),
          ]),
          iconButton('x', t('manage-config-cancel'), closeConfig),
        ]),
        estimateEl,
        el('label', { class: 'field config-backend' }, [
          el('span', { class: 'field-label' }, [icon('server', 'icon small'), t('manage-launch-with')]),
          backendSelectEl,
        ]),
        el('div', { class: 'settings-toolbar' }, [
          el('div', { class: 'search config-search' }, [icon('search'), searchInput]),
          tabs,
        ]),
        settingsHost,
        el('div', { class: 'modal-foot' }, [
          button('x', t('manage-config-cancel'), closeConfig),
          saveButtonEl,
        ]),
      ],
    );

    return el('div', { class: 'modal-backdrop', on: { click: closeConfig } }, [modal]);
  }

  async function openConfig(model: LocalModelInfo): Promise<void> {
    closeConfig();
    configModel = model;
    configBackend = launchBackend ?? installedBackends()[0]?.id ?? null;
    configSettings = [];
    configValues = {};
    configSearch = '';
    configTab = 'core';
    configInfo = null;
    configSpecTypes = {};
    configAvailableSpecTypes = new Set<string>();
    configError = null;
    configSaving = false;

    configNode = buildConfigModal(model);
    document.body.append(configNode);
    await loadConfigBody();
  }

  async function saveConfig(): Promise<void> {
    if (!configModel || configSaving) return;
    const path = configModel.path;
    configSaving = true;
    saveButtonEl?.replaceChildren(icon('sparkles'), t('status-loading'));

    try {
      await actions.saveModelConfig(path, configValues);
      closeConfig();
    } catch {
      configError = 'error-config';
      configSaving = false;
      saveButtonEl?.replaceChildren(icon('check'), t('manage-config-save'));
      renderSettings();
    }
  }

  function modelCard(model: LocalModelInfo): HTMLElement {
    const favorite = favorites.has(model.path);

    return el('div', { class: 'model-card notched' }, [
      el('div', { class: 'model-card-head' }, [
        el('span', { class: 'model-name', attrs: { title: model.path } }, [
          icon('model', 'icon small'),
          model.name,
        ]),
        ...(model.format === 'hf'
          ? [el('span', { class: 'model-quant', text: t('manage-format-hf') })]
          : model.quantization
            ? [el('span', { class: 'model-quant', text: model.quantization })]
            : []),
      ]),
      el('span', { class: 'manage-line muted', text: formatBytes(model.size) }),
      el('div', { class: 'model-card-actions' }, [
        button('play', t('manage-launch'), () => {
          if (launchBackend) void actions.launchModel(model, launchBackend);
        }),
        el('div', { class: 'model-actions' }, [
          iconButton(
            favorite ? 'starFilled' : 'star',
            favorite ? t('manage-unfavorite') : t('manage-favorite'),
            () => {
              if (favorite) favorites.delete(model.path);
              else favorites.add(model.path);
              saveFavorites(favorites);
              update();
            },
            favorite,
          ),
          iconButton('manage', t('manage-model-config'), () => void openConfig(model)),
          iconButton('folderOpen', t('manage-open-folder'), () => void actions.revealPath(model.path)),
        ]),
      ]),
    ]);
  }

  function computeModelPageSize(): number {
    const style = getComputedStyle(element);
    const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    const available = Math.max(0, element.clientWidth - padding);
    const minWidth = parseFloat(style.getPropertyValue('--model-column-min')) || 280;
    const gap = parseFloat(style.getPropertyValue('--model-column-gap')) || 10;
    const rows = parseFloat(style.getPropertyValue('--model-rows')) || 3;
    const columns = Math.max(1, Math.floor((available + gap) / (minWidth + gap)));
    return columns * rows;
  }

  function visibleModels(): LocalModelInfo[] {
    const term = search.trim().toLowerCase();
    const models = state.localModels.filter(
      (model) =>
        term.length === 0 ||
        model.name.toLowerCase().includes(term) ||
        model.path.toLowerCase().includes(term),
    );

    const sorted = [...models];
    sorted.sort((a, b) => {
      if (sortMode === 'favorites') {
        const rank = Number(favorites.has(b.path)) - Number(favorites.has(a.path));
        return rank || a.name.localeCompare(b.name);
      }
      if (sortMode === 'name-asc') return a.name.localeCompare(b.name);
      if (sortMode === 'name-desc') return b.name.localeCompare(a.name);
      if (sortMode === 'size-asc') return a.size - b.size;
      return b.size - a.size;
    });
    return sorted;
  }

  function modelsPanel(): HTMLElement {
    const installed = installedBackends();
    if (!launchBackend || !installed.some((backend) => backend.id === launchBackend)) {
      launchBackend = installed[0]?.id ?? null;
    }

    const backendSwitch =
      installed.length > 0
        ? el(
            'div',
            { class: 'segmented', attrs: { role: 'group', 'aria-label': t('manage-launch-with') } },
            installed.map((backend) =>
              el(
                'button',
                {
                  class: `segmented-option${backend.id === launchBackend ? ' active' : ''}`,
                  attrs: { type: 'button', title: backend.label },
                  on: {
                    click: () => {
                      launchBackend = backend.id;
                      update();
                    },
                  },
                },
                [backend.shortLabel],
              ),
            ),
          )
        : null;

    const tools: Node[] = [];
    const openDirectory = state.modelDirs[0];
    if (openDirectory) {
      tools.push(
        iconButton('folderOpen', t('manage-open-folder'), () => void actions.revealPath(openDirectory)),
      );
    }
    tools.push(iconButton('scan', t('manage-scan'), () => void actions.scanModels()));

    const visible = visibleModels();
    const term = search.trim();
    const pageSize = computeModelPageSize();
    modelPageSize = pageSize;
    const pageCount = Math.max(1, Math.ceil(visible.length / pageSize));
    modelPage = Math.min(Math.max(modelPage, 0), pageCount - 1);
    const pageModels = visible.slice(modelPage * pageSize, modelPage * pageSize + pageSize);

    const searchInput = el('input', {
      class: 'control model-search',
      value: search,
      attrs: { type: 'search', placeholder: t('manage-search') },
      on: {
        input: (event) => {
          search = (event.target as HTMLInputElement).value;
          modelPage = 0;
          update();
        },
      },
    });

    const sortSelect = el(
      'select',
      {
        class: 'control model-sort',
        attrs: { 'aria-label': t('manage-sort') },
        on: {
          change: (event) => {
            sortMode = (event.target as HTMLSelectElement).value as SortMode;
            modelPage = 0;
            update();
          },
        },
      },
      SORT_MODES.map((mode) => option(mode, t(`sort-${mode}`), mode === sortMode)),
    );

    const grid =
      visible.length === 0
        ? el('p', {
            class: 'manage-empty',
            text: term.length > 0 ? t('manage-no-results') : t('manage-no-models'),
          })
        : el('div', { class: 'model-grid' }, pageModels.map(modelCard));

    const nodes: Node[] = [];

    if (state.localModels.length > 0) {
      nodes.push(
        el('div', { class: 'manage-toolbar' }, [
          el('label', { class: 'search' }, [icon('search', 'icon small'), searchInput]),
          sortSelect,
          ...(backendSwitch ? [backendSwitch] : []),
          el('div', { class: 'model-actions' }, tools),
        ]),
      );
    }

    nodes.push(
      el('div', { class: 'manage-meta' }, [
        el('span', { text: t('manage-model-count', { count: visible.length }) }),
        ...(installed.length === 0
          ? [el('span', { class: 'manage-note', text: t('manage-not-installed') })]
          : []),
      ]),
    );
    nodes.push(grid);

    if (pageCount > 1) {
      const previous = iconButton('chevronLeft', t('manage-page-prev'), () => {
        modelPage = Math.max(0, modelPage - 1);
        update();
      });
      previous.disabled = modelPage === 0;
      const next = iconButton('chevronRight', t('manage-page-next'), () => {
        modelPage = Math.min(pageCount - 1, modelPage + 1);
        update();
      });
      next.disabled = modelPage >= pageCount - 1;
      nodes.push(
        el('nav', {
          class: 'manage-pager',
          attrs: {
            'aria-label': t('manage-page-status', { page: modelPage + 1, pages: pageCount }),
          },
        }, [
          previous,
          el('span', {
            class: 'manage-page-label',
            text: t('manage-page-status', { page: modelPage + 1, pages: pageCount }),
          }),
          next,
        ]),
      );
    }

    return el('div', {
      class: 'manage-panel',
      attrs: { role: 'tabpanel', id: 'manage-panel-models', 'aria-labelledby': 'manage-tab-models' },
    }, nodes);
  }

  function backendsPanel(): HTMLElement {
    return el('div', {
      class: 'manage-panel',
      attrs: { role: 'tabpanel', id: 'manage-panel-backends', 'aria-labelledby': 'manage-tab-backends' },
    }, [
      el('div', { class: 'backend-grid' }, state.backends.map(backendCard)),
    ]);
  }

  function manageTab(
    tab: ManageTab,
    label: string,
    count: number,
    iconName: IconName,
    alert = false,
  ): HTMLElement {
    const selected = activeTab === tab;
    return el('button', {
      class: `manage-tab${selected ? ' active' : ''}`,
      attrs: {
        type: 'button',
        role: 'tab',
        id: `manage-tab-${tab}`,
        'aria-controls': `manage-panel-${tab}`,
        'aria-selected': String(selected),
        tabindex: selected ? '0' : '-1',
      },
      on: {
        click: () => {
          activeTab = tab;
          update();
        },
      },
    }, [
      icon(iconName, 'icon small'),
      el('span', { text: label }),
      el('span', { class: 'manage-tab-count', text: String(count) }),
      ...(alert
        ? [el('span', { class: 'manage-tab-alert', attrs: { 'aria-hidden': 'true' } })]
        : []),
    ]);
  }

  function manageTabs(): HTMLElement {
    const order: ManageTab[] = ['models', 'backends'];
    return el('div', {
      class: 'manage-tabs',
      attrs: { role: 'tablist', 'aria-label': t('manage-sections') },
      on: {
        keydown: (event) => {
          const key = (event as KeyboardEvent).key;
          if (key !== 'ArrowLeft' && key !== 'ArrowRight') return;
          event.preventDefault();
          const direction = key === 'ArrowRight' ? 1 : -1;
          const index = order.indexOf(activeTab);
          activeTab = order[(index + direction + order.length) % order.length];
          update();
          element.querySelector<HTMLElement>(`#manage-tab-${activeTab}`)?.focus();
        },
      },
    }, [
      manageTab('models', t('sidebar-models'), state.localModels.length, 'model'),
      manageTab(
        'backends',
        t('backends-title'),
        state.backends.length,
        'server',
        state.backends.some(hasBackendUpdate),
      ),
    ]);
  }

  function runningCard(): HTMLElement {
    const rows = state.running.map((run) =>
      el('div', { class: 'run-row' }, [
        el('div', { class: 'run-info' }, [
          el('span', { class: 'run-name' }, [icon('server', 'icon small'), `${run.providerId} · :${run.port}`]),
          el('span', {
            class: 'run-model',
            text: run.modelPath.split(/[/\\]/).pop() ?? run.modelPath,
          }),
        ]),
        el('div', { class: 'run-actions' }, [
          button('terminal', t('console-open'), () => actions.openBackendConsole(run.providerId)),
          button('stop', t('manage-stop'), () => void actions.stopBackend(run.providerId), 'danger'),
        ]),
      ]),
    );

    return el('div', { class: `status-block status-running${rows.length > 0 ? ' is-active' : ''}` }, [
      el('h3', { class: 'status-label' }, [icon('server', 'icon small'), t('manage-running')]),
      rows.length === 0
        ? el('p', { class: 'status-hint', text: t('manage-none-running') })
        : el('div', { class: 'run-list' }, rows),
    ]);
  }

  function update(): void {
    const active = document.activeElement;
    const activeId = active instanceof HTMLElement && element.contains(active) ? active.id : '';
    const restoring =
      active instanceof HTMLInputElement && active.classList.contains('model-search');
    const caret = restoring ? active.selectionStart : null;

    const nodes: Node[] = [
      el('div', { class: 'manage-top' }, [
        el('h2', { class: 'manage-heading' }, [icon('manage', 'icon heading'), t('nav-manage')]),
        el('div', { class: 'manage-actions' }, [
          button(
            'plus',
            t('backend-add'),
            () => openAddBackendModal(actions, () => void actions.refreshBackends()),
            'primary',
          ),
          button('terminal', t('console-open'), () => actions.openBackendConsole()),
          ...(state.system?.git
            ? [button('download', t('manage-update-project'), () => void actions.updateProject())]
            : []),
          button('refresh', t('manage-update-all'), () => void actions.updateBackends()),
        ]),
      ]),
    ];

    if (state.busy) nodes.push(el('p', { class: 'manage-busy' }, [icon('sparkles', 'icon small'), t(state.busy)]));
    if (state.error) nodes.push(el('p', { class: 'manage-error' }, [icon('x'), t(state.error)]));
    if (state.error === 'error-launch' && state.errorDetail) {
      nodes.push(
        el('div', { class: 'manage-error-detail' }, [
          el('pre', { class: 'manage-error-log', text: state.errorDetail }),
          button('terminal', t('console-open'), () => actions.openBackendConsole()),
        ]),
      );
    }
    if (state.updateReady) {
      nodes.push(
        el('div', { class: 'manage-notice' }, [
          el('p', { class: 'manage-line' }, [icon('check', 'icon small'), t('manage-update-ready')]),
          button('refresh', t('manage-restart'), () => void actions.restartProject()),
        ]),
      );
    }
    if (state.system?.binary && state.update?.available) {
      nodes.push(
        el('div', { class: 'manage-notice' }, [
          el('p', { class: 'manage-line' }, [
            icon('download', 'icon small'),
            t('manage-update-app-available', { version: state.update.latest ?? '' }),
          ]),
          button('download', t('manage-update-app'), () => void actions.updateBinary(), 'primary'),
        ]),
      );
    }

    nodes.push(el('div', { class: 'manage-status' }, [hardwareCard(), runningCard()]));
    nodes.push(manageTabs());
    nodes.push(activeTab === 'models' ? modelsPanel() : backendsPanel());

    element.replaceChildren(...nodes);

    if (activeId) {
      element.querySelector<HTMLElement>(`#${CSS.escape(activeId)}`)?.focus();
    }
    if (restoring) {
      const input = element.querySelector<HTMLInputElement>('.model-search');
      input?.focus();
      if (caret !== null) input?.setSelectionRange(caret, caret);
    }
  }

  const resizeObserver = new ResizeObserver(() => {
    if (element.hidden || computeModelPageSize() === modelPageSize) return;
    update();
  });
  resizeObserver.observe(element);

  return { element, update };
}
