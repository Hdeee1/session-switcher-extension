import type {
  CleanResult,
  PopupState,
  ProfileSummary,
  RuntimeRequest,
  RuntimeResponse,
  SessionProfile,
  SessionScope,
  SwitchResult,
} from '../core/types.js';

interface UiState {
  popupState: PopupState | null;
  isBusy: boolean;
  isGroupOpen: boolean;
  isSaveOpen: boolean;
  useGroupScope: boolean;
  renamingProfileId: string | null;
  confirmDeleteProfileId: string | null;
  banner: { readonly tone: 'ok' | 'error'; readonly text: string } | null;
}

const ui: UiState = {
  popupState: null,
  isBusy: false,
  isGroupOpen: false,
  isSaveOpen: false,
  useGroupScope: false,
  renamingProfileId: null,
  confirmDeleteProfileId: null,
  banner: null,
};

function requireElement<T extends HTMLElement>(id: string, ctor: new () => T): T {
  const el = document.getElementById(id);
  if (!(el instanceof ctor)) {
    throw new Error(`Missing or invalid DOM element #${id}`);
  }
  return el;
}

const els = {
  app: requireElement('app', HTMLDivElement),
  header: requireElement('header', HTMLElement),
  domainTitle: requireElement('domain-title', HTMLHeadingElement),
  scopeLabel: requireElement('scope-label', HTMLSpanElement),
  domainExtra: requireElement('domain-extra', HTMLSpanElement),
  btnToggleGroup: requireElement('btn-toggle-group', HTMLButtonElement),
  groupDrawer: requireElement('group-drawer', HTMLElement),
  groupDomainList: requireElement('group-domain-list', HTMLUListElement),
  formAddDomain: requireElement('form-add-domain', HTMLFormElement),
  inputDomain: requireElement('input-domain', HTMLInputElement),
  groupScopeOption: requireElement('group-scope-option', HTMLLabelElement),
  checkboxGroupScope: requireElement('checkbox-group-scope', HTMLInputElement),
  statusBanner: requireElement('status-banner', HTMLDivElement),
  stateLoading: requireElement('state-loading', HTMLDivElement),
  stateUnsupported: requireElement('state-unsupported', HTMLElement),
  unsupportedReason: requireElement('unsupported-reason', HTMLParagraphElement),
  stateEmpty: requireElement('state-empty', HTMLElement),
  profileList: requireElement('profile-list', HTMLUListElement),
  savePanel: requireElement('save-panel', HTMLElement),
  formSaveSession: requireElement('form-save-session', HTMLFormElement),
  inputProfileLabel: requireElement('input-profile-label', HTMLInputElement),
  overwriteGroup: requireElement('overwrite-group', HTMLDivElement),
  selectOverwrite: requireElement('select-overwrite', HTMLSelectElement),
  btnCancelSave: requireElement('btn-cancel-save', HTMLButtonElement),
  footer: requireElement('footer', HTMLElement),
  btnOpenSave: requireElement('btn-open-save', HTMLButtonElement),
  btnCleanSession: requireElement('btn-clean-session', HTMLButtonElement),
};

const SVG_NS = 'http://www.w3.org/2000/svg';

type IconName = 'pencil' | 'trash' | 'x';

const ICON_PATHS: Record<IconName, readonly string[]> = {
  pencil: [
    'M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z',
    'm15 5 4 4',
  ],
  trash: ['M3 6h18', 'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6', 'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2'],
  x: ['M18 6 6 18', 'm6 6 12 12'],
};

function createIcon(name: IconName, size = 16): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.5');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  for (const d of ICON_PATHS[name]) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  return svg;
}

function getEffectiveScope(): SessionScope {
  const state = ui.popupState;
  if (state?.status === 'ready' && state.group.domains.length > 1 && ui.useGroupScope) {
    return 'group';
  }
  return 'active-page';
}

async function sendRequest<T>(request: RuntimeRequest): Promise<T> {
  const response = await chrome.runtime.sendMessage<RuntimeRequest, RuntimeResponse<T> | undefined>(
    request,
  );
  if (!response) {
    throw new Error('Service worker tidak merespons. Coba buka ulang popup');
  }
  if (!response.ok) {
    throw new Error(response.error);
  }
  return response.data;
}

function setBanner(tone: 'ok' | 'error', text: string): void {
  ui.banner = { tone, text };
}

function clearBanner(): void {
  ui.banner = null;
}

async function runAction(action: () => Promise<void>): Promise<void> {
  if (ui.isBusy) {
    return;
  }
  ui.isBusy = true;
  render();
  try {
    await action();
  } catch (error) {
    setBanner('error', error instanceof Error ? error.message : 'Operasi gagal dijalankan');
  } finally {
    ui.isBusy = false;
    render();
  }
}

function renderDomainChips(groupId: string, domains: readonly string[]): void {
  els.groupDomainList.replaceChildren();
  for (const domain of domains) {
    const li = document.createElement('li');
    li.className = 'domain-chip';

    const nameSpan = document.createElement('span');
    nameSpan.textContent = domain;
    li.appendChild(nameSpan);

    if (domains.length > 1) {
      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'chip-remove';
      removeBtn.appendChild(createIcon('x', 14));
      removeBtn.setAttribute('aria-label', `Hapus domain ${domain} dari grup`);
      removeBtn.disabled = ui.isBusy;
      removeBtn.addEventListener('click', () => {
        void runAction(async () => {
          const nextState = await sendRequest<PopupState>({
            type: 'REMOVE_DOMAIN_FROM_GROUP',
            groupId,
            domain,
          });
          ui.popupState = nextState;
          if (nextState.status === 'ready' && nextState.group.domains.length <= 1) {
            ui.useGroupScope = false;
          }
          setBanner('ok', `Domain ${domain} dihapus dari grup`);
        });
      });
      li.appendChild(removeBtn);
    }

    els.groupDomainList.appendChild(li);
  }
}

function renderProfileRow(profile: ProfileSummary): HTMLLIElement {
  const li = document.createElement('li');
  li.className = 'profile-item';
  li.dataset['active'] = String(profile.isActive);

  const row = document.createElement('div');
  row.className = 'profile-row';

  const switchBtn = document.createElement('button');
  switchBtn.type = 'button';
  switchBtn.className = 'profile-switch-btn';
  switchBtn.disabled = ui.isBusy;
  switchBtn.title = `Pindah ke ${profile.label}`;
  switchBtn.addEventListener('click', () => {
    const scope = getEffectiveScope();
    void runAction(async () => {
      const payload = await sendRequest<{
        readonly result: SwitchResult;
        readonly state: PopupState;
      }>({
        type: 'SWITCH_PROFILE',
        profileId: profile.id,
        scope,
      });
      ui.popupState = payload.state;
      ui.renamingProfileId = null;
      ui.confirmDeleteProfileId = null;
      const scopeText = payload.result.scope === 'group' ? 'semua tab grup' : 'halaman aktif';
      const warnSuffix =
        payload.result.failedCookies > 0
          ? ` · ${String(payload.result.failedCookies)} cookie gagal`
          : '';
      setBanner('ok', `Beralih ke ${payload.result.profileLabel} (${scopeText})${warnSuffix}`);
    });
  });

  const dot = document.createElement('span');
  dot.className = 'status-dot';
  dot.setAttribute('aria-hidden', 'true');

  const info = document.createElement('div');
  info.className = 'profile-info';

  const heading = document.createElement('div');
  heading.className = 'profile-heading';

  const nameSpan = document.createElement('span');
  nameSpan.className = 'profile-name';
  nameSpan.textContent = profile.label;
  heading.appendChild(nameSpan);

  if (profile.isActive) {
    const activeLabel = document.createElement('span');
    activeLabel.className = 'active-label';
    activeLabel.textContent = 'Aktif';
    heading.appendChild(activeLabel);
  }

  const meta = document.createElement('span');
  meta.className = 'profile-meta';
  meta.textContent = `${String(profile.cookieCount)} cookie · ${String(profile.originCount)} origin`;

  info.append(heading, meta);
  switchBtn.append(dot, info);
  row.appendChild(switchBtn);

  if (ui.renamingProfileId !== profile.id) {
    const actions = document.createElement('div');
    actions.className = 'profile-actions';

    if (ui.confirmDeleteProfileId === profile.id) {
      const confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = 'btn-danger-inline';
      confirmBtn.textContent = 'Hapus';
      confirmBtn.disabled = ui.isBusy;
      confirmBtn.addEventListener('click', () => {
        void runAction(async () => {
          const nextState = await sendRequest<PopupState>({
            type: 'DELETE_PROFILE',
            profileId: profile.id,
          });
          ui.popupState = nextState;
          ui.confirmDeleteProfileId = null;
          setBanner('ok', `Profil ${profile.label} dihapus`);
        });
      });

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn-quiet';
      cancelBtn.textContent = 'Batal';
      cancelBtn.disabled = ui.isBusy;
      cancelBtn.addEventListener('click', () => {
        ui.confirmDeleteProfileId = null;
        render();
      });

      actions.append(confirmBtn, cancelBtn);
    } else {
      const renameBtn = document.createElement('button');
      renameBtn.type = 'button';
      renameBtn.className = 'btn-icon';
      renameBtn.setAttribute('aria-label', `Ubah nama ${profile.label}`);
      renameBtn.title = 'Ubah nama';
      renameBtn.appendChild(createIcon('pencil'));
      renameBtn.disabled = ui.isBusy;
      renameBtn.addEventListener('click', () => {
        ui.renamingProfileId = profile.id;
        ui.confirmDeleteProfileId = null;
        render();
      });

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'btn-icon btn-icon-danger';
      deleteBtn.setAttribute('aria-label', `Hapus profil ${profile.label}`);
      deleteBtn.title = 'Hapus profil';
      deleteBtn.appendChild(createIcon('trash'));
      deleteBtn.disabled = ui.isBusy;
      deleteBtn.addEventListener('click', () => {
        ui.confirmDeleteProfileId = profile.id;
        ui.renamingProfileId = null;
        render();
      });

      actions.append(renameBtn, deleteBtn);
    }

    row.appendChild(actions);
  }

  li.appendChild(row);

  if (ui.renamingProfileId === profile.id) {
    const form = document.createElement('form');
    form.className = 'inline-editor';
    form.noValidate = true;

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'field';
    input.maxLength = 60;
    input.value = profile.label;
    input.setAttribute('aria-label', 'Nama profil baru');
    input.disabled = ui.isBusy;

    const saveBtn = document.createElement('button');
    saveBtn.type = 'submit';
    saveBtn.className = 'btn-secondary';
    saveBtn.textContent = 'Simpan';
    saveBtn.disabled = ui.isBusy;

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn-quiet';
    cancelBtn.textContent = 'Batal';
    cancelBtn.disabled = ui.isBusy;
    cancelBtn.addEventListener('click', () => {
      ui.renamingProfileId = null;
      render();
    });

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void runAction(async () => {
        const nextState = await sendRequest<PopupState>({
          type: 'RENAME_PROFILE',
          profileId: profile.id,
          label: input.value,
        });
        ui.popupState = nextState;
        ui.renamingProfileId = null;
        setBanner('ok', 'Nama profil diperbarui');
      });
    });

    form.append(input, saveBtn, cancelBtn);
    li.appendChild(form);
    queueMicrotask(() => {
      input.focus();
      input.select();
    });
  }

  return li;
}

function syncOverwriteOptions(profiles: readonly ProfileSummary[]): void {
  const previousValue = els.selectOverwrite.value;
  els.selectOverwrite.replaceChildren();

  const createOption = document.createElement('option');
  createOption.value = '';
  createOption.textContent = 'Buat profil baru';
  els.selectOverwrite.appendChild(createOption);

  for (const profile of profiles) {
    const opt = document.createElement('option');
    opt.value = profile.id;
    opt.textContent = `Timpa: ${profile.label}`;
    els.selectOverwrite.appendChild(opt);
  }

  if (profiles.some((p) => p.id === previousValue)) {
    els.selectOverwrite.value = previousValue;
  } else {
    els.selectOverwrite.value = '';
  }

  els.overwriteGroup.hidden = profiles.length === 0;
}

function render(): void {
  els.app.setAttribute('aria-busy', String(ui.isBusy));
  els.btnOpenSave.disabled = ui.isBusy;
  els.btnCleanSession.disabled = ui.isBusy;
  els.btnToggleGroup.disabled = ui.isBusy;
  els.btnCancelSave.disabled = ui.isBusy;
  els.checkboxGroupScope.disabled = ui.isBusy;

  if (ui.banner) {
    els.statusBanner.hidden = false;
    els.statusBanner.dataset['tone'] = ui.banner.tone;
    els.statusBanner.textContent = ui.banner.text;
  } else {
    els.statusBanner.hidden = true;
    els.statusBanner.textContent = '';
  }

  const state = ui.popupState;
  if (!state) {
    els.stateLoading.hidden = false;
    els.stateUnsupported.hidden = true;
    els.stateEmpty.hidden = true;
    els.profileList.hidden = true;
    els.header.hidden = true;
    els.groupDrawer.hidden = true;
    els.savePanel.hidden = true;
    els.footer.hidden = true;
    return;
  }

  els.stateLoading.hidden = true;

  if (state.status === 'unsupported') {
    els.stateUnsupported.hidden = false;
    els.unsupportedReason.textContent = state.reason;
    els.stateEmpty.hidden = true;
    els.profileList.hidden = true;
    els.header.hidden = true;
    els.groupDrawer.hidden = true;
    els.savePanel.hidden = true;
    els.footer.hidden = true;
    return;
  }

  els.stateUnsupported.hidden = true;
  els.header.hidden = false;
  els.footer.hidden = false;

  els.domainTitle.textContent = state.site.hostname;
  const effectiveScope = getEffectiveScope();
  els.scopeLabel.dataset['scope'] = effectiveScope;
  els.scopeLabel.textContent = effectiveScope === 'group' ? 'Semua tab grup' : 'Halaman aktif saja';

  const extraCount = state.group.domains.length - 1;
  if (extraCount > 0) {
    els.domainExtra.hidden = false;
    els.domainExtra.textContent = `· +${String(extraCount)} domain`;
    els.groupScopeOption.hidden = false;
    els.checkboxGroupScope.checked = ui.useGroupScope;
  } else {
    els.domainExtra.hidden = true;
    els.groupScopeOption.hidden = true;
    els.checkboxGroupScope.checked = false;
  }

  els.btnToggleGroup.setAttribute('aria-expanded', String(ui.isGroupOpen));
  els.groupDrawer.hidden = !ui.isGroupOpen;
  if (ui.isGroupOpen) {
    renderDomainChips(state.group.id, state.group.domains);
  }

  if (state.profiles.length === 0) {
    els.stateEmpty.hidden = false;
    els.profileList.hidden = true;
  } else {
    els.stateEmpty.hidden = true;
    els.profileList.hidden = false;
    els.profileList.replaceChildren(...state.profiles.map((p) => renderProfileRow(p)));
  }

  els.savePanel.hidden = !ui.isSaveOpen;
  if (ui.isSaveOpen) {
    syncOverwriteOptions(state.profiles);
  }
}

els.btnToggleGroup.addEventListener('click', () => {
  ui.isGroupOpen = !ui.isGroupOpen;
  render();
  if (ui.isGroupOpen) {
    els.inputDomain.focus();
  }
});

els.checkboxGroupScope.addEventListener('change', () => {
  ui.useGroupScope = els.checkboxGroupScope.checked;
  render();
});

els.formAddDomain.addEventListener('submit', (event) => {
  event.preventDefault();
  const state = ui.popupState;
  if (state?.status !== 'ready') {
    return;
  }
  const rawDomain = els.inputDomain.value;
  void runAction(async () => {
    const nextState = await sendRequest<PopupState>({
      type: 'ADD_DOMAIN_TO_GROUP',
      groupId: state.group.id,
      domain: rawDomain,
    });
    ui.popupState = nextState;
    els.inputDomain.value = '';
    setBanner('ok', 'Domain ditambahkan ke grup');
  });
});

els.btnOpenSave.addEventListener('click', () => {
  ui.isSaveOpen = !ui.isSaveOpen;
  clearBanner();
  render();
  if (ui.isSaveOpen) {
    els.inputProfileLabel.focus();
  }
});

els.btnCancelSave.addEventListener('click', () => {
  ui.isSaveOpen = false;
  els.inputProfileLabel.value = '';
  render();
});

els.selectOverwrite.addEventListener('change', () => {
  const state = ui.popupState;
  if (state?.status !== 'ready') {
    return;
  }
  const target = state.profiles.find((p) => p.id === els.selectOverwrite.value);
  if (target) {
    els.inputProfileLabel.value = target.label;
  }
});

els.formSaveSession.addEventListener('submit', (event) => {
  event.preventDefault();
  const label = els.inputProfileLabel.value;
  const overwriteId = els.selectOverwrite.value;
  const scope = getEffectiveScope();

  void runAction(async () => {
    const payload = await sendRequest<{
      readonly profile: SessionProfile;
      readonly state: PopupState;
    }>({
      type: 'SAVE_SESSION',
      label,
      ...(overwriteId ? { overwriteProfileId: overwriteId } : {}),
      scope,
    });
    ui.popupState = payload.state;
    ui.isSaveOpen = false;
    els.inputProfileLabel.value = '';
    setBanner('ok', `Sesi tersimpan (${payload.profile.label})`);
  });
});

els.btnCleanSession.addEventListener('click', () => {
  const scope = getEffectiveScope();
  void runAction(async () => {
    const payload = await sendRequest<{
      readonly result: CleanResult;
      readonly state: PopupState;
    }>({ type: 'CLEAN_SESSION', scope });
    ui.popupState = payload.state;
    ui.isSaveOpen = false;
    const scopeText = payload.result.scope === 'group' ? 'grup' : 'halaman aktif';
    setBanner('ok', `Sesi ${scopeText} dibersihkan`);
  });
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (ui.isSaveOpen || ui.renamingProfileId || ui.confirmDeleteProfileId) {
      ui.isSaveOpen = false;
      ui.renamingProfileId = null;
      ui.confirmDeleteProfileId = null;
      render();
    }
  }
});

void runAction(async () => {
  ui.popupState = await sendRequest<PopupState>({ type: 'GET_POPUP_STATE' });
});
