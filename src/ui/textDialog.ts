// The dialogs under Help that only show text: What’s new, Privacy and cookies.
export function initTextDialog(name: 'changes' | 'privacy', closeMenus: () => void): void {
  const modal = document.getElementById(`${name}-modal`)!;
  document.getElementById(`mi-${name}`)!.addEventListener('click', () => {
    closeMenus();
    modal.hidden = false;
    modal.querySelector<HTMLElement>('.long-text')!.focus(); // so that arrow keys scroll it
  });
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.hidden = true;
  });
  document.getElementById(`btn-${name}-close`)!.addEventListener('click', () => {
    modal.hidden = true;
  });
}
