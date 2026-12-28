// Asks before Auto arrange: when its button is pressed, and when the pattern gets another mannequin.
const TEXT = 'Moves made by hand in the 3D viewport will be replaced.';

export function initArrangeDialog(onArrange: () => void): (newMannequin: boolean) => void {
  const byId = (id: string) => document.getElementById(id)!;
  const modal = byId('arrange-modal');
  const cancel = byId('btn-arrange-cancel');
  const ok = byId('btn-arrange-ok');
  const close = () => (modal.hidden = true);
  cancel.addEventListener('click', close);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });
  ok.addEventListener('click', () => {
    close();
    onArrange();
  });
  return (newMannequin) => {
    byId('arrange-title').textContent = newMannequin ? 'Auto arrange for this mannequin?' : 'Auto arrange all pieces?';
    byId('arrange-text').textContent = TEXT;
    cancel.textContent = newMannequin ? 'Keep as is' : 'Cancel';
    modal.hidden = false;
    ok.focus();
  };
}
