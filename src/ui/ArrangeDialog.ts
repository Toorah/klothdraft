// Asks before Auto arrange: when its button is pressed, and when the pattern gets another mannequin.
const TEXT = 'Each piece goes back to its place on the body, in the order of the Layers tab, and sleeves and trouser legs go onto the arms and legs of this mannequin. Moves and turns made by hand in 3D are lost. Locked pieces stay. Undo brings the old arrangement back.';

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
    byId('arrange-title').textContent = newMannequin ? 'Arrange the pieces for this mannequin?' : 'Arrange all pieces again?';
    byId('arrange-text').textContent = TEXT;
    cancel.textContent = newMannequin ? 'Keep as they are' : 'Cancel';
    modal.hidden = false;
    ok.focus();
  };
}
