// The Compare page: the models of all companies, or of one, with what they cost and how good they are.
const CATEGORIES = ['Free', 'Best value', 'Smartest', 'Other models', 'Cannot see the screen'];
const BEST_OF_EACH = 'Best of each company';
const priceText = ({ price, free }) => free ? 'Free' : '$' + price.input + ' in, $' + price.output + ' out per million tokens';

const comparePage = (() => {
  const { call } = window.wormdive;
  const byId = (id) => document.getElementById(id);
  const ink = '#f0eaea', muted = '#b4a9aa', line = '#3b3538', SEES = '#338ced', TEXT_ONLY = '#e76624';
  // As many names as fit side by side.
  const MOST = 12, SIDE_BY_SIDE = 6;
  const average = ({ price }) => +((3 * price.input + price.output) / 4).toFixed(4);
  const money = (value) => value === 0 ? 'Free' : '$' + (value < 0.1 ? value.toFixed(3) : value.toFixed(2));
  const charts = {};
  const ticked = new Set();
  let all = [], sort = { by: 'rating', down: true }, everything = false;
  // The company has its own column, or stands above the list.
  const shortName = ({ name }) => name.replace(/^[^:]+: /, '');

  const isCurrent = ({ company, id }) => byId('family').value === company && chosenModel() === id;

  const everyCompany = () => !byId('compare-company').value;
  const categoryOf = (model) => everyCompany() ? model.overall ?? model.category : model.category;
  const companyText = ({ company, maker }) => company === 'Nous Portal' && maker !== company ? maker + ', from Nous Portal' : company;
  const length = (tokens) => tokens >= 950_000 ? Math.round(tokens / 500_000) / 2 + ' million' : Math.round(tokens / 1000) + ' thousand';

  function shown() {
    const company = byId('compare-company').value, category = byId('compare-category').value;
    const words = byId('compare-find').value.toLowerCase().split(/\s+/).filter(Boolean);
    const value = { name: (model) => shortName(model).toLowerCase(), company: (model) => companyText(model).toLowerCase(), rating: ({ rating }) => rating, coding: ({ coding }) => coding, input: ({ price }) => price?.input, output: ({ price }) => price?.output }[sort.by];
    let models = all.filter((model) => company ? model.company === company : !model.repeated || isCurrent(model) || ticked.has(model));
    if (category === BEST_OF_EACH) {
      const best = new Map();
      for (const model of models) {
        const other = best.get(model.maker);
        if (model.rating && model.images !== false && (!other || model.rating > other.rating || model.rating === other.rating && average(model) < average(other))) best.set(model.maker, model);
      }
      models = [...best.values()];
    } else if (category) models = models.filter((model) => categoryOf(model) === category);
    return models.filter((model) => words.every((word) => (model.name + ' ' + model.id + ' ' + model.company).toLowerCase().includes(word)))
      .sort((left, right) => {
        const [a, b] = [value(left), value(right)];
        // Models without a value stay at the end either way.
        if (a == null || b == null) return (a == null) - (b == null);
        return (a < b ? -1 : a > b ? 1 : 0) * (sort.down ? -1 : 1);
      });
  }

  function row(model) {
    const element = document.createElement('tr');
    const cell = (text, className = '') => { const td = Object.assign(document.createElement('td'), { textContent: text, className }); element.append(td); return td; };
    const tick = Object.assign(document.createElement('input'), { type: 'checkbox', checked: ticked.has(model), disabled: !ticked.has(model) && ticked.size >= SIDE_BY_SIDE });
    tick.setAttribute('aria-label', 'Compare ' + model.name + ' side by side');
    tick.addEventListener('change', (event) => {
      // Nothing to save. The row is made anew, so the page could not tell where this came from.
      event.stopPropagation();
      if (tick.checked) ticked.add(model); else ticked.delete(model);
      render();
      [...document.querySelectorAll('#compare-table tbody input')].find((other) => other.getAttribute('aria-label') === tick.getAttribute('aria-label'))?.focus({ preventScroll: true });
    });
    cell('').append(tick);
    const category = categoryOf(model);
    cell(shortName(model)).append(...(category === 'Other models' ? [] : [Object.assign(document.createElement('small'), { textContent: category })]));
    cell(companyText(model), 'company');
    cell(model.rating ?? '–', 'number');
    cell(model.coding ?? '–', 'number');
    cell(model.price ? money(model.price.input) : '–', 'number');
    cell(model.price ? money(model.price.output) : '–', 'number');
    cell(model.images === false ? 'No' : model.images ? 'Yes' : '–');
    const current = isCurrent(model);
    element.classList.toggle('current', current);
    const use = Object.assign(document.createElement('button'), { type: 'button', textContent: current ? 'Chosen' : 'Use', disabled: current });
    use.setAttribute('aria-label', (current ? 'Chosen: ' : 'Use ') + model.name);
    use.addEventListener('click', () => chooseModel(model.company, model.id));
    cell('').append(use);
    return element;
  }

  // What is best in a row is marked, unless all are the same.
  const FACTS = [
    ['Company', companyText],
    ['Intelligence', ({ rating }) => rating, String, Math.max],
    ['Coding', ({ coding }) => coding, String, Math.max],
    ['Input price', ({ price }) => price?.input, money, Math.min],
    ['Repeated input price', ({ cached }) => cached, money, Math.min],
    ['Output price', ({ price }) => price?.output, money, Math.min],
    ['Average price', (model) => model.price && average(model), money, Math.min],
    ['Can keep in mind', ({ context }) => context, (tokens) => length(tokens) + ' tokens', Math.max],
    ['Sees screen', ({ images }) => images == null ? null : images ? 'Yes' : 'No'],
    ['Good for', (model) => categoryOf(model) === 'Other models' ? null : categoryOf(model)],
  ];

  function sideBySide() {
    const models = [...ticked];
    byId('compare-side').hidden = !models.length;
    const make = (tag, text, className = '') => Object.assign(document.createElement(tag), { textContent: text, className });
    const line = (...cells) => { const tr = document.createElement('tr'); tr.append(...cells); return tr; };
    const head = document.createElement('thead'), body = document.createElement('tbody');
    head.append(line(make('td', models.length === 1 ? 'Tick another model to compare it with this one.' : ''), ...models.map((model) => make('th', shortName(model) + (isCurrent(model) ? ' (yours)' : '')))));
    for (const [name, valueOf, show = String, better] of FACTS) {
      const values = models.map(valueOf), known = values.filter((value) => value != null);
      if (!known.length) continue;
      const best = better && new Set(known.map(show)).size > 1 ? show(better(...known)) : null;
      body.append(line(make('th', name), ...values.map((value) => {
        const cell = make('td', value == null ? '–' : show(value), best !== null && value != null && show(value) === best ? 'best' : '');
        if (cell.className) cell.title = 'Best of these';
        return cell;
      })));
    }
    const use = models.map((model) => {
      const cell = make('td', ''), button = Object.assign(make('button', isCurrent(model) ? 'Chosen' : 'Use'), { type: 'button', disabled: isCurrent(model) });
      button.setAttribute('aria-label', 'Use ' + model.name);
      button.addEventListener('click', () => chooseModel(model.company, model.id));
      cell.append(button);
      return cell;
    });
    body.append(line(make('th', ''), ...use));
    byId('compare-facts').replaceChildren(head, body);
  }

  // Two rows of bars over the same names, because a rating and a price cannot share a scale.
  function draw(models) {
    // Two or more ticked models are what somebody wants to see.
    const chosen = ticked.size > 1;
    const priced = (chosen ? [...ticked] : models).filter(({ price }) => price), rated = priced.filter(({ rating }) => rating);
    // Unrated models only fill the chart when there is little else to compare.
    const known = !chosen && rated.length > 2 ? rated : priced;
    const picked = known.slice(0, MOST);
    const mine = known.find(isCurrent);
    if (!chosen && mine && !picked.includes(mine)) picked[picked.length - 1] = mine;
    byId('compare-card').hidden = !picked.length;
    if (!picked.length) return;
    byId('compare-count').textContent = chosen ? 'The models you ticked.' : known.length > picked.length ? 'The first ' + picked.length + ' of ' + known.length + ' models, in the order of the table.' : '';
    byId('compare-legend').hidden = !picked.some(({ images }) => images === false);
    const names = picked.map((model) => (shortName(model) + (isCurrent(model) ? ' (yours)' : '')).split(' '));
    bars('compare-rating', picked, names.map(() => ''), ({ rating }) => rating ?? 0, (rating) => rating || 'Not rated');
    bars('compare-price', picked, names, average, money);
  }

  function bars(id, models, labels, valueOf, show) {
    charts[id]?.destroy();
    const values = models.map(valueOf);
    const font = { family: '"Segoe UI", system-ui, sans-serif', size: 11 };
    charts[id] = new Chart(byId(id), {
      type: 'bar',
      data: { labels, datasets: [{
        data: values, backgroundColor: models.map(({ images }) => images === false ? TEXT_ONLY : SEES), hoverBackgroundColor: models.map(({ images }) => images === false ? '#f28a55' : '#66a9f3'),
        borderRadius: { topLeft: 4, topRight: 4 }, borderSkipped: 'bottom', maxBarThickness: 34, minBarLength: 2,
      }] },
      options: {
        maintainAspectRatio: false, animation: false, layout: { padding: { top: 18 } },
        interaction: { mode: 'index', intersect: false },
        onClick: (_event, [hit]) => { if (hit) { byId('compare-find').value = models[hit.index].name; render(); } },
        // Every bar has its value on it, so there is no scale to read.
        scales: {
          x: { grid: { display: false }, border: { color: line }, ticks: { color: muted, font, autoSkip: false, maxRotation: 0 } },
          y: { display: false, beginAtZero: true },
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: '#100f11', borderColor: line, borderWidth: 1, titleColor: ink, bodyColor: muted, padding: 10, displayColors: false,
            callbacks: {
              title: ([{ dataIndex }]) => models[dataIndex].name,
              label: ({ dataIndex }) => {
                const model = models[dataIndex], { rating, price, free } = model;
                return [companyText(model), rating ? 'Intelligence ' + rating : 'Not rated', free ? 'Free' : money(price.input) + ' in, ' + money(price.output) + ' out', categoryOf(model)];
              },
            },
          },
        },
      },
      plugins: [{
        id: 'values',
        afterDatasetsDraw(plot) {
          const { ctx } = plot;
          ctx.save();
          Object.assign(ctx, { font: '600 11px "Segoe UI", system-ui, sans-serif', fillStyle: ink, textAlign: 'center' });
          for (const [index, bar] of plot.getDatasetMeta(0).data.entries()) ctx.fillText(show(values[index]), bar.x, bar.y - 5);
          ctx.restore();
        },
      }],
    });
  }

  function render() {
    const models = shown();
    // Models without a rating wait behind a button, unless somebody looks for something.
    const looking = everything || byId('compare-category').value || byId('compare-find').value.trim() || !models.some(({ rating }) => rating);
    const listed = looking ? models : models.filter((model) => model.rating || isCurrent(model)), more = models.length - listed.length;
    byId('compare-table').querySelector('tbody').replaceChildren(...listed.map(row));
    byId('compare-more').hidden = !more;
    byId('compare-more').textContent = 'Show ' + more + (more === 1 ? ' model' : ' models') + ' without a rating';
    byId('compare-table').hidden = !models.length;
    byId('compare-table').classList.toggle('one', !everyCompany());
    sideBySide();
    for (const button of document.querySelectorAll('[data-sort]'))
      button.parentElement.setAttribute('aria-sort', button.dataset.sort !== sort.by ? 'none' : sort.down ? 'descending' : 'ascending');
    draw(models);
  }

  async function load() {
    const note = byId('compare-note');
    note.textContent = all.length ? note.textContent : 'Loading prices and ratings…';
    try {
      const guide = await call('compare');
      const before = [...ticked], company = byId('compare-company').value, category = byId('compare-category').value;
      all = guide.models;
      ticked.clear();
      for (const old of before) { const model = all.find(({ company, id }) => company === old.company && id === old.id); if (model) ticked.add(model); }
      const companies = [...new Set(all.map((model) => model.company))];
      byId('compare-company').replaceChildren(new Option('All companies', ''), ...companies.map((name) => new Option(name)));
      byId('compare-company').value = companies.includes(company) ? company : '';
      byId('compare-category').replaceChildren(new Option('All models', ''), ...[BEST_OF_EACH, ...CATEGORIES].map((name) => new Option(name)));
      byId('compare-category').value = category;
      note.textContent = 'Prices are for API keys, per million tokens. A plan has no price per task. Intelligence and coding are ratings by Artificial Analysis, from OpenRouter. Best value means nothing cheaper rates as high. Checked ' +
        new Date(guide.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) + '.';
      render();
    } catch (error) { note.textContent = errorText(error); }
  }

  byId('compare-clear').addEventListener('click', () => { ticked.clear(); render(); });
  byId('compare-more').addEventListener('click', () => { everything = true; render(); });
  byId('compare-company').addEventListener('input', () => { everything = false; });
  for (const id of ['compare-company', 'compare-category', 'compare-find']) byId(id).addEventListener('input', render);
  for (const button of document.querySelectorAll('[data-sort]')) button.addEventListener('click', () => {
    sort = { by: button.dataset.sort, down: sort.by === button.dataset.sort ? !sort.down : ['rating', 'coding'].includes(button.dataset.sort) };
    render();
  });
  return { load };
})();
