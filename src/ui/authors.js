// "by Sam and Kim": who made something that can be downloaded. A name with a GitHub account opens it.
function authorLine(authors, unchecked) {
  const line = Object.assign(document.createElement('span'), { className: 'muted authors' });
  if (!authors.length) { line.textContent = 'No author named'; return line; }
  line.append('by ');
  authors.forEach(({ name, github }, index) => {
    if (index) line.append(index === authors.length - 1 ? ' and ' : ', ');
    if (!github) return line.append(name);
    const link = Object.assign(document.createElement('button'), { type: 'button', className: 'link', textContent: name, title: 'github.com/' + github });
    link.addEventListener('click', () => window.wormdive.call('author', github).catch(() => {}));
    line.append(link);
  });
  // Anybody can write any name into a file of their own.
  if (unchecked) line.append(' (name not checked)');
  return line;
}
