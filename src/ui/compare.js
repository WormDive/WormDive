// The Compare page: every model of a company with its price and rating.
const CATEGORIES = ['Free', 'Best value', 'Smartest', 'Other models', 'Cannot see the screen'];
const priceText = ({ price, free }) => free ? 'Free' : '$' + price.input + ' in, $' + price.output + ' out per million tokens';

const comparePage = (() => {
  const { call } = window.wormdive;
  const byId = (id) => document.getElementById(id);
  const ink = '#f0eaea', muted = '#b4a9aa', line = '#3b3538', SEES = '#338ced', TEXT_ONLY = '#e76624';
  // As many names as fit side by side.
  const MOST = 12;
  const average = ({ price }) => (3 * price.input + price.output) / 4;
  const money = (value) => value === 0 ? 'Free' : '$' + (value < 0.1 ? value.toFixed(3) : value.toFixed(2));
  const charts = {};
  let all = [], sort = { by: 'rating', down: true }, everything = false;
  // The company stands above the list already.
  const shortName = ({ name }) => name.replace(/^[^:]+: /, '');

  const isCurrent = ({ company, id }) => byId('family').value === company && chosenModel() === id;

  function shown() {
    const company = byId('compare-company').value, category = byId('compare-category').value;
    const words = byId('compare-find').value.toLowerCase().split(/\s+/).filter(Boolean);
    const value = { name: ({ name }) => name.toLowerCase(), rating: ({ rating }) => rating, input: ({ price }) => price?.input, output: ({ price }) => price?.output }[sort.by];
    return all.filter((model) => model.company === company && (!category || model.category === category) &&
      words.every((word) => (model.name + ' ' + model.id).toLowerCase().includes(word)))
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
    cell(shortName(model)).append(...(model.category === 'Other models' ? [] : [Object.assign(document.createElement('small'), { textContent: model.category })]));
    cell(model.rating ?? '–', 'number');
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

  // Two rows of bars over the same names, because a rating and a price cannot share a scale.
  function draw(models) {
    const priced = models.filter(({ price }) => price), rated = priced.filter(({ rating }) => rating);
    // Unrated models only fill the chart when there is little else to compare.
    const known = rated.length > 2 ? rated : priced;
    const picked = known.slice(0, MOST);
    const mine = known.find(isCurrent);
    if (mine && !picked.includes(mine)) picked[picked.length - 1] = mine;
    byId('compare-card').hidden = !picked.length;
    if (!picked.length) return;
    byId('compare-count').textContent = known.length > picked.length ? 'The first ' + picked.length + ' of ' + known.length + ' models, in the order of the table.' : '';
    byId('compare-legend').hidden = !picked.some(({ images }) => images === false);
    const names = picked.map((model) => (shortName(model) + (isCurrent(model) ? ' (yours)' : '')).split(' '));
    bars('compare-rating', picked, names.map(() => ''), ({ rating }) => rating ?? 0, (rating) => rating || 'Not rated');
    bars('compare-price', picked, names, (model) => +average(model).toFixed(4), money);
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
                const { rating, price, free, category } = models[dataIndex];
                return [rating ? 'Rating ' + rating : 'Not rated', free ? 'Free' : money(price.input) + ' in, ' + money(price.output) + ' out', category];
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
    for (const button of document.querySelectorAll('[data-sort]'))
      button.parentElement.setAttribute('aria-sort', button.dataset.sort !== sort.by ? 'none' : sort.down ? 'descending' : 'ascending');
    draw(models);
  }

  async function load() {
    const note = byId('compare-note');
    const company = byId('family').value;
    note.textContent = all.length ? note.textContent : 'Loading prices and ratings…';
    try {
      const guide = await call('compare');
      all = guide.models;
      const companies = [...new Set(all.map((model) => model.company))];
      byId('compare-company').replaceChildren(...companies.map((name) => new Option(name)));
      byId('compare-company').value = companies.includes(company) ? company : companies[0];
      byId('compare-category').replaceChildren(new Option('All models', ''), ...CATEGORIES.map((name) => new Option(name)));
      note.textContent = 'Prices are for API keys, per million tokens. A plan has no price per task. Ratings are the Artificial Analysis intelligence index, from OpenRouter. Best value means nothing cheaper rates as high. Checked ' +
        new Date(guide.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) + '.';
      render();
    } catch (error) { note.textContent = errorText(error); }
  }

  byId('compare-more').addEventListener('click', () => { everything = true; render(); });
  byId('compare-company').addEventListener('input', () => { everything = false; });
  for (const id of ['compare-company', 'compare-category', 'compare-find']) byId(id).addEventListener('input', render);
  for (const button of document.querySelectorAll('[data-sort]')) button.addEventListener('click', () => {
    sort = { by: button.dataset.sort, down: sort.by === button.dataset.sort ? !sort.down : button.dataset.sort === 'rating' };
    render();
  });
  return { load };
})();
