function decode(value) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let bits = 0, buffer = 0, result = '';
  for (const char of value.replace(/=+$/, '')) {
    buffer = (buffer << 6) | alphabet.indexOf(char);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      result += String.fromCharCode((buffer >> bits) & 255);
    }
  }
  return result;
}

function address(path) {
  if (!path || path.startsWith('https://')) return path;
  return base + '/' + path.replace(/^\.?\//, '');
}

async function load(path) {
  const { status, text } = await fetch(address(path));
  if (status !== 200) throw Error(base + ' · HTTP ' + status);
  return text;
}

const first = (html, css) => select(html, css)[0];
const meta = (html, key) => first(html, 'meta[property="og:' + key + '"]')?.attrs.content?.trim();
const picture = img => address(img?.attrs['data-src'] || img?.attrs.src);

function cards(html, css) {
  return select(html, css).map(link => {
    const img = first(link.html, 'img');
    const title = first(link.html, 'h3')?.text || img?.attrs.alt;
    return { id: address(link.attrs.href), title, cover: picture(img), kind: 'anime' };
  }).filter(item => item.title);
}

function mediaCards(html) {
  return select(html, 'article').flatMap(card => {
    const link = first(card.html, 'a[href^="/media/"]');
    const title = first(card.html, 'h3')?.text;
    if (!link || !title) return [];
    return [{ id: address(link.attrs.href), title, cover: picture(first(card.html, 'img')), synopsis: first(card.html, 'p')?.text, kind: 'anime' }];
  });
}

function episodes(count, path) {
  if (!Number.isInteger(count) || count < 0 || count > 10000) throw Error(language === 'es' ? 'Número de episodios no válido' : 'Invalid episode count');
  return Array.from({ length: count }, (_, i) => ({ id: address(path(i + 1)), number: i + 1 }));
}

function links(html, css, pattern) {
  const units = [];
  for (const { attrs } of select(html, css)) {
    const match = attrs.href.match(pattern);
    if (match) units.push({ id: address(attrs.href), number: Number(match[1]) });
  }
  return units;
}

const FILTERS = { genre: ['Género', 'Genre'], status: ['Estado', 'Status'], type: ['Tipo', 'Type'], year: ['Año', 'Year'], theme: ['Tema', 'Theme'], order: ['Orden', 'Order'] };
// The app joins the ones of every source by these names. `site.orders` says what each one adds to the address
const ORDERS = { popular: ['Más populares', 'Most popular'], rating: ['Mejor valorados', 'Best rated'], newest: ['Más recientes', 'Newest'], oldest: ['Más antiguos', 'Oldest'], title: ['Título, A–Z', 'Title, A–Z'] };
const own = names => names[language === 'es' ? 0 : 1];
// Keep adult categories out of general filters.
const ADULT = /hentai|ahegao|^anal$|bondage|chikan|casadas|elenco adulto|er[oó]tico|futanari|hardcore|softcore|incest|milf|netorare|ninfoman|org[ií]as|oyakodon|^adult$|^mature$|smut|eroge|loli|paizuri|petit|sexual|shota|succubus|teacher|tent[aá]culos|tetonas|threesome|vanilla|violaci|v[ií]rgenes/i;

// `name` is how the page calls the filter in its address, or the path that holds a page for each value
function choices(html, name) {
  const options = select(html, 'select[name="' + name + '"] option');
  if (options.length) return options.map(({ attrs, text }) => ({ value: (attrs.value ?? text).split(name + '=').pop(), text }));
  if (name.startsWith('/')) return select(html, 'a[href*="' + name + '"]').map(({ attrs, text }) => ({ value: attrs.href.replace(base, ''), text }));
  return select(html, 'a[href*="?' + name + '="]').map(({ attrs, text }) => ({ value: decodeURIComponent(attrs.href.split(name + '=').pop().split('&')[0].replace(/\+/g, ' ')), text }));
}

function orders(site) {
  const options = Object.keys(ORDERS).filter(name => site.orders?.[name]).map(name => ({ value: site.orders[name], text: own(ORDERS[name]) }));
  return { id: 'order', title: own(FILTERS.order), options };
}

function groups(site, html) {
  const filters = Object.entries(site.filters || {}).map(([kind, name]) => {
    const found = (site.choices || choices)(html, name).filter(({ value, text }) => text && !['', 'false', 'todos'].includes(value) && !ADULT.test(text));
    return { id: name, title: own(FILTERS[kind]), options: [...new Map(found.map(option => [option.value, option])).values()] };
  });
  return [orders(site), ...filters].filter(group => group.options.length);
}

function narrow(path, filters) {
  const { order, ...others } = filters, chosen = Object.entries(others);
  const page = chosen.find(([, value]) => value.startsWith('/'));
  if (page) return page[1];
  const query = [...chosen.map(pair => pair.map(encodeURIComponent).join('=')), order].filter(Boolean).join('&');
  return query ? path + (path.includes('?') ? '&' : '?') + query : path;
}

// What the page says about itself is often an advert, so `site.synopsis` is where the real one is
function synopsis(site, html) {
  if (!site.synopsis) return meta(html, 'description');
  return [...new Set(select(html, site.synopsis).map(part => part.text))].join('\n').replace(/^\s*Sinopsis\s*/, '').trim() || undefined;
}

function install(site) {
  async function list(query, cursor, filters) {
    const html = await load(cursor || narrow(site.path(encodeURIComponent(query)), filters || {}));
    const items = site.items(html, query);
    const page = url => Number(url?.match(/(?:[?&](?:p|pag|page)=|\/page\/)(\d+)/)?.[1] || 1);
    const next = select(html, 'a[href]').find(link => page(link.attrs.href) === page(cursor) + 1);
    return { items: [...new Map(items.map(item => [item.id, item])).values()], next: address(next?.attrs.href), filters: query || cursor ? [] : groups(site, html) };
  }

  globalThis.source = {
    browse: (_, cursor, filters) => list('', cursor, filters),
    search: site.search || ((query, cursor) => list(query, cursor)),
    async getWork(id) {
      const html = await load(id);
      const title = first(html, site.title || 'h1')?.text;
      if (!title) throw Error(language === 'es' ? 'Ficha no disponible' : 'Title unavailable');
      return {
        id, title, kind: site.pages ? 'manga' : 'anime',
        cover: meta(html, 'image') || picture(first(html, site.cover || 'img')),
        synopsis: synopsis(site, html),
        ...site.details?.(html, id),
      };
    },
    async getUnits(id) {
      const units = await site.units(await load(id), id);
      const unique = new Map();
      for (const unit of units) {
        if (Number.isFinite(unit.number)) unique.set((unit.season || 1) + ':' + unit.number, unit);
      }
      return [...unique.values()];
    },
    ...(site.pages ? {
      async getPages(id) {
        const urls = site.pages(await load(id));
        if (!urls.length) throw Error(language === 'es' ? 'Capítulo no disponible' : 'Chapter unavailable');
        return urls.map(url => ({ url, headers: { Referer: id } }));
      },
    } : {
      getStreams: url => streams(site, url),
    }),
  };
}
function frame(url, provider, audio) {
  return { url, provider: provider || url?.split("/")[2], audio, embed: true };
}

async function streams(site, url) {
  const page = { url, provider: base.slice(8), external: true };
  const html = await load(url);
  let links;
  try {
    links = await site.streams(html, url);
  } catch (error) {
    if (error.message?.includes('HTTP 403')) throw error;
    return [page];
  }
  const unique = new Map();
  for (const link of links) {
    if (!link.url?.startsWith('https://')) continue;
    unique.set(link.url, link);
  }
  const uploads = links.filter(link => link.url?.startsWith('https://www.yourupload.com/embed/'));
  const direct = [];
  for (const upload of uploads.slice(0, 2)) {
    try {
      const file = meta(await load(upload.url), 'video');
      if (file?.startsWith('https://')) {
        direct.push({ url: file, provider: 'YourUpload', audio: upload.audio, headers: { Referer: upload.url } });
        break;
      }
    } catch {
      // The embedded version can still work.
    }
  }
  return [...direct, ...unique.values(), page];
}

async function resolvePlayers(options, resolve) {
  const links = [];
  for (const option of options) {
    try {
      const link = await resolve(option);
      if (link?.url) links.push(link);
    } catch (error) {
      if (error.message?.includes('HTTP 403')) throw error;
    }
  }
  return links;
}

function mediaStreams(html) {
  const links = [];
  for (const [, lang, list] of (html.split('embeds:')[1]?.split('downloads:')[0] || '').matchAll(/(SUB|DUB):\[(.*?)\]/g)) {
    for (const [, provider, url] of list.matchAll(/server:"([^"]+)",url:"([^"]+)"/g)) {
      links.push(frame(url, provider, lang === 'SUB' ? 'ja' : 'es'));
    }
  }
  return links;
}
const base = 'https://jkanime.net';

const upcoming = html => select(html, '.anime-tag').some(tag => tag.text === 'Por estrenar');

install({
  async streams(html, url) {
    const players = [...html.matchAll(/video\[\d+\]\s*=\s*'<iframe[^>]+src="(https:\/\/jkanime\.net\/jkplayer\/(\w+)\?[^"]+)"/g)];
    const direct = [];
    const frames = [];
    for (const [, player, name] of players) {
      frames.push(frame(player, 'JK · ' + name));
      if (!['um', 'tengu'].includes(name)) continue;
      try {
        const response = await fetch(player, { headers: { Referer: url } });
        const file = response.text.match(/url:\s*'(https:\/\/[\w.-]+\.playmudos\.com\/[^']+\.m3u8[^']*)'/)?.[1];
        if (file) direct.push({ url: file, provider: name === 'um' ? 'Nika' : 'Tengu', headers: { Referer: base + '/' } });
      } catch {
        // Other players are independent.
      }
    }
    return [...direct.reverse(), ...frames];
  },
  path: q => q ? '/buscar?q=' + q : '/directorio',
  filters: { genre: 'genero', status: 'estado', type: 'tipo', year: 'fecha' },
  orders: { popular: 'filtro=popularidad', newest: 'filtro=', oldest: 'orden=asc', title: 'filtro=nombre&orden=asc' },
  items(html, query) {
    if (!query) {
      const catalog = JSON.parse(html.match(/var animes = (.+);/)[1]);
      return catalog.data.map(({ url, title, image, synopsis }) => ({ id: url, title, cover: image, synopsis, kind: 'anime' }));
    }
    return select(html, '.anime__item').map(card => {
      const link = first(card.html, 'h5 a');
      const cover = first(card.html, '[data-setbg]')?.attrs['data-setbg'];
      return { id: link.attrs.href, title: link.text, cover, kind: 'anime' };
    });
  },
  synopsis: '.anime-synopsis',
  details: html => ({ status: upcoming(html) ? 'NOT_YET_RELEASED' : undefined }),
  units(html, id) {
    if (upcoming(html)) return [];
    const latest = first(html, '#uep')?.attrs.href.match(/\/(\d+)\/$/);
    const total = latest?.[1] || html.match(/>(\d+) episodios?</i)?.[1];
    return episodes(Number(total), n => id + n + '/');
  },
});
