const SITE_DEFINITIONS = [
  {
    key: 'javbus',
    label: 'JavBus',
    hosts: ['javbus.com', 'www.javbus.com']
  },
  {
    key: 'javdb',
    label: 'JavDB',
    hosts: ['javdb.com', 'www.javdb.com']
  },
  {
    key: 'sehuatang',
    label: 'Sehuatang',
    hosts: ['www.sehuatang.net']
  }
];

export function normalizeHostname(hostname) {
  return String(hostname || '').trim().toLowerCase();
}

export function detectSiteKey(hostname) {
  const normalizedHostname = normalizeHostname(hostname);
  const site = SITE_DEFINITIONS.find((definition) => definition.hosts.includes(normalizedHostname));
  return site ? site.key : null;
}

export function detectSiteLabel(hostname) {
  const normalizedHostname = normalizeHostname(hostname);
  const site = SITE_DEFINITIONS.find((definition) => definition.hosts.includes(normalizedHostname));
  return site ? site.label : normalizedHostname;
}

export function isSupportedHost(hostname) {
  return Boolean(detectSiteKey(hostname));
}

export function isJavBusHost(hostname) {
  return detectSiteKey(hostname) === 'javbus';
}

export function isJavDbHost(hostname) {
  return detectSiteKey(hostname) === 'javdb';
}

export function isSehuatangHost(hostname) {
  return detectSiteKey(hostname) === 'sehuatang';
}
