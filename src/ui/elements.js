const paths = {
  play: 'M5 5v14l12-7z M18 5l4 7-4 7',
  close: 'M6 6l12 12M6 18 18 6', check: 'M4 12l5 5L20 6',
  circle: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0',
  warn: 'M12 3 2 20h20z M12 9v4m0 3v.2',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M12 11v5m0-9v.2',
  trash: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7',
  settings: 'M3 7h4m4 0h10M3 17h10m4 0h4 M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  dock: 'M3 4h18v16H3zM15 4v16M7 9l3 3-3 3',
  down: 'm6 9 6 6 6-6', fold: 'M5 12h14', expand: 'M5 12h14M12 5v14',
  refresh: 'M20 10a8 8 0 0 0-14-4L3 9m0-6v6h6m-5 5a8 8 0 0 0 14 4l3-3m0 6v-6h-6',
  copy: 'M9 8h11v13H9zM5 16H4V3h11v2',
  scan: 'M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5M2 12h20',
  hide: 'M3 3l18 18M9 5.5Q16 4 22 12l-3 4M6 7l-4 5q6 9 14 6M10 10a3 3 0 0 0 4 4',
  eye: 'M2 12Q12-2 22 12 12 26 2 12M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  layers: 'M12 3 2 8l10 5 10-5zM2 12l10 5 10-5M2 16l10 5 10-5',
  open: 'M13 4h7v7M20 4 10 14M9 5H4v15h15v-5'
};

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  for (const [attr,value] of Object.entries({ viewBox:'0 0 24 24', width:16, height:16, fill:'none', stroke:'currentColor',
    'stroke-width':1.8, 'stroke-linecap':'round', 'stroke-linejoin':'round', 'aria-hidden':'true' })) svg.setAttribute(attr, value);
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', paths[name]);
  svg.append(path);
  return svg;
}
