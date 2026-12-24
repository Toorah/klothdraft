// Help > What’s new: the build that is running and the list of changes.
import { CHANGES } from '../changes';

const formatDate = (date: Date, options: Intl.DateTimeFormatOptions) => date.toLocaleString('en-GB', options);

export function initChangeList(closeMenus: () => void): void {
  const built = new Date(__BUILD__.date);
  const name = __BUILD__.number ? `Build ${__BUILD__.number}` : 'Test build';
  const modal = document.getElementById('changes-modal')!;
  const list = document.getElementById('change-list')!;
  for (const el of document.querySelectorAll('.build-name')) {
    el.textContent = `${name}, ${formatDate(built, { day: 'numeric', month: 'short' })}`;
  }
  document.getElementById('build-details')!.textContent =
    `${name}, made ${formatDate(built, { dateStyle: 'long', timeStyle: 'short' })}, version ${__BUILD__.commit}`;

  for (const { date, items } of CHANGES) {
    const heading = document.createElement('h3');
    heading.textContent = formatDate(new Date(`${date}T00:00`), { dateStyle: 'long' });
    const ul = document.createElement('ul');
    for (const item of items) {
      const li = document.createElement('li');
      li.textContent = item;
      ul.append(li);
    }
    list.append(heading, ul);
  }

  document.getElementById('mi-changes')!.addEventListener('click', () => {
    closeMenus();
    modal.hidden = false;
    list.focus(); // so that arrow keys scroll it
  });
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.hidden = true;
  });
  document.getElementById('btn-changes-close')!.addEventListener('click', () => {
    modal.hidden = true;
  });
}
