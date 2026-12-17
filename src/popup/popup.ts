import type {
  CleanResult,
  EncryptedBackupEnvelope,
  ImportMode,
  ImportResult,
  PopupState,
  ProfileSummary,
  RuntimeRequest,
  RuntimeResponse,
  SessionProfile,
  SwitchResult,
} from '../core/types.js';

interface UiState {
  popupState: PopupState | null;
  isBusy: boolean;
  isGroupOpen: boolean;
  isBackupOpen: boolean;
  isSaveOpen: boolean;
  renamingProfileId: string | null;
  confirmDeleteProfileId: string | null;
  banner: { readonly tone: 'ok' | 'error'; readonly text: string } | null;
}

const ui: UiState = {
  popupState: null,
  isBusy: false,
  isGroupOpen: false,
  isBackupOpen: false,
  isSaveOpen: false,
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
  domainExtra: requireElement('domain-extra', HTMLSpanElement),
  btnToggleGroup: requireElement('btn-toggle-group', HTMLButtonElement),
  btnToggleBackup: requireElement('btn-toggle-backup', HTMLButtonElement),
  groupDrawer: requireElement('group-drawer', HTMLElement),
  backupDrawer: requireElement('backup-drawer', HTMLElement),
  formExportBackup: requireElement('form-export-backup', HTMLFormElement),
  inputExportPass: requireElement('input-export-pass', HTMLInputElement),
  formImportBackup: requireElement('form-import-backup', HTMLFormElement),
  inputImportFile: requireElement('input-import-file', HTMLInputElement),
  inputImportPass: requireElement('input-import-pass', HTMLInputElement),
  selectImportMode: requireElement('select-import-mode', HTMLSelectElement),
  groupDomainList: requireElement('group-domain-list', HTMLUListElement),
  formAddDomain: requireElement('form-add-domain', HTMLFormElement),
  inputDomain: requireElement('input-domain', HTMLInputElement),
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

async function sendRequest<T>(request: RuntimeRequest): Promise<T> {
  const response = await chrome.runtime.sendMessage<RuntimeRequest, RuntimeResponse<T> | undefined>(
    request,
  );
  if (!response) {
    throw new Error('Service worker tidak merespons. Coba buka ulang popup.');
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
    setBanner('error', error instanceof Error ? error.message : 'Operasi gagal dijalankan.');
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
      removeBtn.textContent = '×';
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
          setBanner('ok', `Domain ${domain} dihapus dari grup.`);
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

  const top = document.createElement('div');
  top.className = 'profile-top';

  const switchBtn = document.createElement('button');
  switchBtn.type = 'button';
  switchBtn.className = 'profile-switch-btn';
  switchBtn.textContent = profile.label;
  switchBtn.disabled = ui.isBusy;
  switchBtn.title = `Pindah ke ${profile.label}`;
  switchBtn.addEventListener('click', () => {
    void runAction(async () => {
      const payload = await sendRequest<{
        readonly result: SwitchResult;
        readonly state: PopupState;
      }>({
        type: 'SWITCH_PROFILE',
        profileId: profile.id,
      });
      ui.popupState = payload.state;
      ui.renamingProfileId = null;
      ui.confirmDeleteProfileId = null;
      const autoSaveSuffix = payload.result.autoSavedProfileLabel
        ? ` (${payload.result.autoSavedProfileLabel} diperbarui otomatis)`
        : '';
      const warnSuffix =
        payload.result.failedCookies > 0
          ? ` — ${String(payload.result.failedCookies)} cookie gagal dipulihkan`
          : '';
      setBanner('ok', `Beralih ke ${payload.result.profileLabel}${autoSaveSuffix}.${warnSuffix}`);
    });
  });
  top.appendChild(switchBtn);

  if (profile.isActive) {
    const badge = document.createElement('span');
    badge.className = 'active-badge';
    badge.textContent = 'Aktif';
    top.appendChild(badge);
  }

  li.appendChild(top);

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
        setBanner('ok', 'Nama profil diperbarui.');
      });
    });

    form.append(input, saveBtn, cancelBtn);
    li.appendChild(form);
    queueMicrotask(() => {
      input.focus();
      input.select();
    });
    return li;
  }

  const bottom = document.createElement('div');
  bottom.className = 'profile-bottom';

  const meta = document.createElement('span');
  meta.className = 'profile-meta';
  meta.textContent = `${String(profile.cookieCount)} cookie, ${String(profile.originCount)} origin`;
  bottom.appendChild(meta);

  const actions = document.createElement('div');
  actions.className = 'profile-actions';

  if (ui.confirmDeleteProfileId === profile.id) {
    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = 'btn-danger-link';
    confirmBtn.textContent = 'Konfirmasi hapus';
    confirmBtn.disabled = ui.isBusy;
    confirmBtn.addEventListener('click', () => {
      void runAction(async () => {
        const nextState = await sendRequest<PopupState>({
          type: 'DELETE_PROFILE',
          profileId: profile.id,
        });
        ui.popupState = nextState;
        ui.confirmDeleteProfileId = null;
        setBanner('ok', `Profil ${profile.label} dihapus.`);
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
    renameBtn.className = 'btn-quiet';
    renameBtn.textContent = 'Ubah';
    renameBtn.disabled = ui.isBusy;
    renameBtn.addEventListener('click', () => {
      ui.renamingProfileId = profile.id;
      ui.confirmDeleteProfileId = null;
      render();
    });

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'btn-danger-link';
    deleteBtn.textContent = 'Hapus';
    deleteBtn.disabled = ui.isBusy;
    deleteBtn.addEventListener('click', () => {
      ui.confirmDeleteProfileId = profile.id;
      ui.renamingProfileId = null;
      render();
    });

    actions.append(renameBtn, deleteBtn);
  }

  bottom.appendChild(actions);
  li.appendChild(bottom);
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
  els.btnToggleBackup.disabled = ui.isBusy;
  els.btnCancelSave.disabled = ui.isBusy;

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
    els.backupDrawer.hidden = true;
    els.savePanel.hidden = true;
    els.footer.hidden = true;
    return;
  }

  els.stateLoading.hidden = true;
  els.header.hidden = false;
  els.btnToggleBackup.setAttribute('aria-expanded', String(ui.isBackupOpen));
  els.backupDrawer.hidden = !ui.isBackupOpen;

  if (state.status === 'unsupported') {
    els.domainTitle.textContent = 'Session Switcher';
    els.domainExtra.hidden = true;
    els.btnToggleGroup.hidden = true;
    els.groupDrawer.hidden = true;
    els.stateUnsupported.hidden = false;
    els.unsupportedReason.textContent = state.reason;
    els.stateEmpty.hidden = true;
    els.profileList.hidden = true;
    els.savePanel.hidden = true;
    els.footer.hidden = true;
    return;
  }

  els.btnToggleGroup.hidden = false;
  els.stateUnsupported.hidden = true;
  els.footer.hidden = false;

  els.domainTitle.textContent = state.group.name;
  const extraCount = state.group.domains.length - 1;
  if (extraCount > 0) {
    els.domainExtra.hidden = false;
    els.domainExtra.textContent = `+${String(extraCount)} domain`;
  } else {
    els.domainExtra.hidden = true;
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
  if (ui.isGroupOpen) {
    ui.isBackupOpen = false;
  }
  render();
  if (ui.isGroupOpen) {
    els.inputDomain.focus();
  }
});

els.btnToggleBackup.addEventListener('click', () => {
  ui.isBackupOpen = !ui.isBackupOpen;
  if (ui.isBackupOpen) {
    ui.isGroupOpen = false;
  }
  render();
  if (ui.isBackupOpen) {
    els.inputExportPass.focus();
  }
});

function downloadJsonFile(filename: string, payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

els.formExportBackup.addEventListener('submit', (event) => {
  event.preventDefault();
  const passphrase = els.inputExportPass.value;
  void runAction(async () => {
    const payload = await sendRequest<{
      readonly envelope: EncryptedBackupEnvelope;
      readonly filename: string;
    }>({
      type: 'EXPORT_BACKUP',
      passphrase,
    });
    downloadJsonFile(payload.filename, payload.envelope);
    els.inputExportPass.value = '';
    setBanner('ok', `Cadangan terenkripsi diunduh (${payload.filename}).`);
  });
});

els.formImportBackup.addEventListener('submit', (event) => {
  event.preventDefault();
  const file = els.inputImportFile.files?.[0];
  if (!file) {
    setBanner('error', 'Pilih file cadangan .json terlebih dahulu.');
    render();
    return;
  }
  const passphrase = els.inputImportPass.value;
  const mode: ImportMode = els.selectImportMode.value === 'replace' ? 'replace' : 'merge';

  void runAction(async () => {
    const rawJson = await file.text();
    const payload = await sendRequest<{
      readonly result: ImportResult;
      readonly state: PopupState;
    }>({
      type: 'IMPORT_BACKUP',
      rawJson,
      passphrase,
      mode,
    });
    ui.popupState = payload.state;
    els.inputImportPass.value = '';
    els.inputImportFile.value = '';
    setBanner(
      'ok',
      `Cadangan dipulihkan (${String(payload.result.profileCount)} profil, ${String(payload.result.groupCount)} grup).`,
    );
  });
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
    setBanner('ok', 'Domain ditambahkan ke grup.');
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

  void runAction(async () => {
    const payload = await sendRequest<{
      readonly profile: SessionProfile;
      readonly state: PopupState;
    }>(
      overwriteId
        ? { type: 'SAVE_SESSION', label, overwriteProfileId: overwriteId }
        : { type: 'SAVE_SESSION', label },
    );
    ui.popupState = payload.state;
    ui.isSaveOpen = false;
    els.inputProfileLabel.value = '';
    setBanner('ok', `Sesi tersimpan (${payload.profile.label}).`);
  });
});

els.btnCleanSession.addEventListener('click', () => {
  void runAction(async () => {
    const payload = await sendRequest<{
      readonly result: CleanResult;
      readonly state: PopupState;
    }>({ type: 'CLEAN_SESSION' });
    ui.popupState = payload.state;
    ui.isSaveOpen = false;
    setBanner('ok', 'Sesi dibersihkan. Silakan login akun baru.');
  });
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (ui.isSaveOpen || ui.isBackupOpen || ui.renamingProfileId || ui.confirmDeleteProfileId) {
      ui.isSaveOpen = false;
      ui.isBackupOpen = false;
      ui.renamingProfileId = null;
      ui.confirmDeleteProfileId = null;
      render();
    }
  }
});

void runAction(async () => {
  ui.popupState = await sendRequest<PopupState>({ type: 'GET_POPUP_STATE' });
});
