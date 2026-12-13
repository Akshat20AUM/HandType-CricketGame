const SCREENS_WITHOUT_CORNER_PROPS = new Set(['toss', 'game', 'result']);

export class ScreenManager {
  constructor(screenIds) {
    this.screens = {};
    screenIds.forEach((id) => {
      const el = document.getElementById(`screen-${id}`);
      if (el) this.screens[id] = el;
    });
    this.currentScreen = 'start';
    this.stageEl = document.getElementById('stage');
  }

  show(targetId) {
    const nextScreen = this.screens[targetId];
    if (!nextScreen) return;

    Object.entries(this.screens).forEach(([id, el]) => {
      if (id === targetId) {
        el.hidden = false;
        el.classList.add('active', 'screen-entering');
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            el.classList.remove('screen-entering');
          });
        });
      } else {
        el.hidden = true;
        el.classList.remove('active', 'screen-entering');
      }
    });

    if (this.stageEl) {
      this.stageEl.classList.toggle(
        'hide-corner-props',
        SCREENS_WITHOUT_CORNER_PROPS.has(targetId)
      );
    }

    this.currentScreen = targetId;
  }

  openModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) modal.hidden = false;
  }

  closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) modal.hidden = true;
  }

  closeAllModals() {
    document.querySelectorAll('.modal-backdrop').forEach((modal) => {
      modal.hidden = true;
    });
  }
}