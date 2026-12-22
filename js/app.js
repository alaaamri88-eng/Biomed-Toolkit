// نقطة الدخول. لإضافة وحدة جديدة: أنشئ ملفًا في js/modules/ يصدّر كائنًا بالشكل
// { id, title, icon, render(container), destroy?() } ثم أضفه إلى المصفوفة أدناه.
import { assetsModule } from './modules/assets.js';
import { ppgModule } from './modules/ppg.js';
import { tremorModule } from './modules/tremor.js';
import { indicatorsModule } from './modules/indicators.js';
import { requestsModule } from './modules/requests.js';

const modules = [assetsModule, indicatorsModule, requestsModule, ppgModule, tremorModule];

const view = document.getElementById('view');
const tabs = document.getElementById('tabs');
let current = null;

function show(id) {
  if (current?.destroy) current.destroy();
  current = modules.find(m => m.id === id) || modules[0];
  view.replaceChildren();
  current.render(view);
  [...tabs.children].forEach(b => b.classList.toggle('active', b.dataset.id === current.id));
  history.replaceState(null, '', '#' + current.id);
  window.scrollTo(0, 0);
}

for (const m of modules) {
  const b = document.createElement('button');
  b.dataset.id = m.id;
  b.innerHTML = `<span>${m.icon}</span>${m.title}`;
  b.onclick = () => show(m.id);
  tabs.append(b);
}

show(location.hash.slice(1));

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
