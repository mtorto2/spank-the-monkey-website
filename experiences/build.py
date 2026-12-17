"""Generate the standalone review, T3 embed, and a split static site. No network."""
import argparse
import base64
import copy
from html import escape
import json
import mimetypes
from pathlib import Path
import re
import shutil
import sys

sys.dont_write_bytecode = True
from content import load_content
from rooms import build_room

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
BUILD = HERE / 'build'
NAMES = ['House Lights Down', 'Monkey See', 'Tear Here', 'Liner Notes', 'Barricade', 'Big Screen']
POLICY = """<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob: 'self'; font-src data:; frame-src 'self' about:; connect-src 'none'; media-src 'none'; form-action 'none'; base-uri 'none'">"""

# The public site answers on both hosts without redirecting. Match the whole origin.
ORIGINS = ['https://spankthemonkeyrocks.com', 'https://www.spankthemonkeyrocks.com']


ICONS = '<link rel="icon" href="/assets/logo-patriot.png"><link rel="apple-touch-icon" href="/assets/logo-patriot.png">'


def js(data):
    return json.dumps(data, separators=(',', ':'), ensure_ascii=False).replace('<', r'\u003c')


def live_check():
    return js(ORIGINS) + '.includes(location.origin)'


def read(name):
    return (HERE / name).read_text(encoding='utf-8')


def media(data, dest):
    data = copy.deepcopy(data)

    def asset(path):
        source = (ROOT / path).resolve(strict=True)
        assert source.is_relative_to(ROOT) and source.suffix.lower() in ('.jpg', '.png', '.webp')
        if dest:
            target = dest / 'art' / source.name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, target)
            return 'art/' + target.name
        mime = mimetypes.guess_type(source.name)[0] or 'image/webp'
        return 'data:' + mime + ';base64,' + base64.b64encode(source.read_bytes()).decode()

    for album in data['albums']:
        album['art'] = asset(album['art'])
    for photo in data['photos']:
        photo.pop('caption', None)  # Internal asset notes never go into the public data.
        photo['asset'] = Path(photo['src']).name
        photo['src'] = asset(photo['src'])
    data['video']['poster'] = asset(data['video']['poster'])
    # This portrait already lives beside the intro MP4 on the public site.
    intro = data['assistantIntro']
    if dest:
        source = ROOT / intro['poster']
        intro['poster'] = source.relative_to(ROOT / 'src').as_posix()
        (dest / 'assets').mkdir(exist_ok=True)
        shutil.copyfile(source, dest / intro['poster'])
    else:
        intro['poster'] = asset(intro['poster'])
    return data


def page(data, rooms, dest=None, candidate=False):
    entries = []
    if dest:
        (dest / 'rooms').mkdir(parents=True, exist_ok=True)
    for name, source in zip(NAMES, rooms):
        source = re.sub(r'[ \t]+$', '', source, flags=re.M)
        slug = name.lower().replace(' ', '-')
        entry = dict(title=name, slug=slug)
        if dest:
            entry['src'] = 'rooms/' + slug + '.html'
            (dest / entry['src']).write_text(source, encoding='utf-8')
        else:
            entry['html'] = source
        entries.append(entry)
    public = media(data, dest)
    # No release artifact runs live integrations on a preview domain or in file://.
    live = live_check() if candidate else 'false'
    boot = read('boot.js').replace('@@LIVE@@', live).replace('@@CONTENT@@', js(public))
    home = re.sub(r'[ \t]+$', '', read('landing.html'), flags=re.M)
    for field in ('band', 'genre'):
        home = home.replace('{{' + field + '}}', escape(data[field]))
    for key in ('next_date', 'next_venue', 'next_city'):
        home = home.replace('{{' + key + '}}', '<span data-fact="' + key + '"></span>')
    root = ORIGINS[0] + '/'
    band = {'@type': 'MusicGroup', '@id': root + '#band', 'name': data['band'], 'url': root,
            'genre': data['genre'], 'foundingDate': '1995', 'logo': root + 'assets/logo-patriot.png',
            'sameAs': [link['url'] for link in data['social']]}
    website = {'@type': 'WebSite', 'name': data['band'], 'url': root, 'publisher': {'@id': band['@id']}}
    parts = dict(BAND=escape(data['band']), EMAIL=escape(data['email']), GENRE=escape(data['genre']),
                 SCHEMA=js({'@context': 'https://schema.org', '@graph': [website, band]}),
                 POLICY='' if candidate else POLICY, ICONS=ICONS if candidate else '', BOOT=boot, HOME=home,
                 BOOKING=read('booking.html'), LIBRARY=read('library.html'),
                 ROOMS=js(entries), ROUTER=read('router.js'))
    return re.sub(r'@@([A-Z]+)@@', lambda match: parts[match[1]], read('shell.html'))


def build_booking_themes(data):
    landing = read('landing.html')
    fonts = '\n'.join(re.findall(r'@font-face\{[^}]+\}', landing))
    lite = {
        'band': data['band'],
        'genre': data['genre'],
        'email': data['email'],
        'formspree': data['formspree'],
        'agentId': data['agentId'],
        'assistantIntro': media(dict(data, photos=[], albums=[]), None)['assistantIntro'],
        'shows': data['shows'],
        'albums': [],
        'photos': [],
        'campaigns': data.get('campaigns', {}),
    }
    boot = read('boot.js').replace('@@LIVE@@', 'false').replace('@@CONTENT@@', js(lite))
    parts = dict(
        BAND=escape(data['band']),
        POLICY=POLICY,
        FONTS=fonts,
        BOOT=boot,
        BOOKING=read('booking.html'),
    )
    out = re.sub(r'@@([A-Z]+)@@', lambda match: parts[match[1]], read('booking_themes_template.html'))
    BUILD.mkdir(parents=True, exist_ok=True)
    (BUILD / 'booking-themes.html').write_text(out, encoding='utf-8')
    print(f'Booking themes comparison is {len(out.encode()):,} bytes')


def build(candidate=False):
    data = load_content()
    rooms = [build_room(i, data) for i in range(1, 7)]
    dest = BUILD / ('candidate' if candidate else 'preview')
    split = page(data, rooms, dest, candidate)
    (dest / 'index.html').write_text(split, encoding='utf-8')
    (dest / 'booking').mkdir(exist_ok=True)
    slugs = js([name.lower().replace(' ', '-') for name in NAMES])
    (dest / 'booking/index.html').write_text(
        '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="color-scheme" content="dark">'
        '<meta name="viewport" content="width=device-width, initial-scale=1">'
        '<title>Book Spank The Monkey | 90s &amp; 2000s Rock Booking</title>'
        '<meta name="description" content="Ask Spank The Monkey about availability and pricing for your event.">'
        '<link rel="canonical" href="https://spankthemonkeyrocks.com/booking/">'
        '<meta property="og:type" content="website">'
        '<meta property="og:url" content="https://spankthemonkeyrocks.com/booking/">'
        '<meta property="og:title" content="Book Spank The Monkey | 90s &amp; 2000s Rock">'
        '<meta property="og:description" content="Ask about availability and pricing for your festival, casino, venue or private event.">'
        '<meta property="og:image" content="https://spankthemonkeyrocks.com/assets/logo-patriot.png">'
        '<meta name="twitter:card" content="summary">'
        f'{ICONS if candidate else ""}<a href="../index.html#booking">Book the band</a>'
        f'<noscript> · <a href="mailto:{escape(data["email"])}">{escape(data["email"])}</a></noscript>'
        f'<script>const r={slugs},s=location.hash.slice(1).split("/")[0];'
        'location.replace((location.protocol==="file:"?"../index.html":"../")+location.search+"#"+(r.includes(s)?s+"/booking":"booking"))</script></html>',
        encoding='utf-8')
    print(f'{dest}/index.html is {len(split.encode()):,} bytes before compression')
    if not candidate:
        review = page(data, rooms)
        (HERE / 'review.html').write_text(review, encoding='utf-8')
        (BUILD / 'inline.html').write_text(read('inline.html').replace('@@PAGE@@', js(review)), encoding='utf-8')
        build_booking_themes(data)
        print(f'Standalone review is {len(review.encode()):,} bytes')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--candidate', action='store_true', help='Build for the real domain in build/candidate. Never uploads.')
    build(parser.parse_args().candidate)
