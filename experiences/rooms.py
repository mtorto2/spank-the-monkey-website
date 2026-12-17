"""Turn the six review prototypes into rooms for the shared site.

build_room(number, content) reads prototypes/rethink/<number>.html, which is never
written to, and returns one self-contained page for a sandboxed allow-scripts iframe.
Every edit must match its source exactly once, so a changed prototype stops the build
instead of shipping a half-converted room. See rooms.md for the choices behind this.
"""
from __future__ import annotations

import base64
from datetime import date
from html import escape
import json
from pathlib import Path
import re
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
DESIGNS = ROOT / 'prototypes' / 'rethink'
GENRE = '90s & 2000s rock'  # as printed in the prototypes
MIME = {'.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png'}
COUNT = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine']
# Design 2 already carries 420px copies of these covers, about a quarter of the weight.
SMALL_COVERS = {'3-2001.webp': '3', 'white-trash-lullabies-1999.webp': 'White Trash Lullabies',
                'spank-the-monkey-1996.webp': 'Spank The Monkey'}

# Photo finish, the same values as landing.html and library.html. CSS on plain photos only: halftones,
# two-tones, LED copies, the lit stage and album art keep their own treatment. See photo-review.md.
NIGHT = 'filter:saturate(.85) brightness(.98) contrast(1.05)'
LAMPS = 'filter:saturate(.9)'  # blue stage light that already has deep blacks
HAZE = 'filter:saturate(.95) brightness(.96) contrast(1.08)'

# The page around the room owns booking, music, photos and video. A room only asks for
# them, and hands the keyboard back to the same button when the panel closes.
BRIDGE = """<script>
(() => {
  document.addEventListener('DOMContentLoaded', () => parent.postMessage({ stm: 'ready' }, '*'), { once: true });
  let asked = null;
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-panel]');
    if (b) { asked = b; parent.postMessage({ stm: 'panel', panel: b.dataset.panel }, '*'); }
  });
  addEventListener('focus', () => { if (asked) { asked.focus({ preventScroll: true }); asked = null; } });
})();
</script>
"""


class Design:
    """One prototype's source, plus the only two edits a room may make to it."""

    def __init__(self, number: int):
        self.name = f'prototypes/rethink/{number}.html'
        self.html = (DESIGNS / f'{number}.html').read_text(encoding='utf-8')

    def _find(self, text: str, start: int = 0) -> int:
        at = self.html.find(text, start)
        if at < 0:
            raise ValueError(f'{self.name} changed. Not found: {text[:90]!r}')
        return at

    def swap(self, old: str, new: str, times: int = 1) -> None:
        found = self.html.count(old)
        if found != times:
            raise ValueError(f'{self.name} changed. Expected {times}, found {found}: {old[:90]!r}')
        self.html = self.html.replace(old, new)

    def cut(self, start: str, end: str, new: str = '') -> None:
        """Replace from start up to, but not including, the next end."""
        if self.html.count(start) != 1:
            raise ValueError(f'{self.name} changed. Expected one: {start[:90]!r}')
        at = self._find(start)
        self.html = self.html[:at] + new + self.html[self._find(end, at):]

    def finish(self, css: str) -> None:
        """Add the photo finish after the prototype's own styles."""
        self.swap('</style>', f'\n/* photo finish */\n{css}\n</style>')


class Facts:
    """Shared content, checked and reduced to what a room may print."""

    def __init__(self, content: dict[str, Any]):
        # Only these three fields go in, so a private calendar note can never reach a page.
        self.shows = sorted(
            ({'isoDate': date.fromisoformat(s['isoDate']).isoformat(), 'venue': s['venue'], 'city': s['city']}
             for s in content['shows']), key=lambda s: s['isoDate'])
        self.genre = content['genre']
        self.email = content['email']
        self.albums = sorted(content['albums'], key=lambda a: a['year'])
        # The live site shows one cover on two records. Do not let that back in.
        arts = [(ROOT / a['art']).read_bytes() for a in self.albums]
        if len(set(arts)) != len(arts):
            raise ValueError('Two albums point at the same cover art')

    @property
    def email_html(self) -> str:
        return escape(self.email).replace('@', '@<wbr>')

    @property
    def records(self) -> str:
        n = len(self.albums)
        return f'{COUNT[n] if n < len(COUNT) else n} record{"" if n == 1 else "s"}'

    def cover(self, album: dict[str, Any], small: bool = True) -> str:
        path = ROOT / album['art']
        if small and path.name in SMALL_COVERS:
            source = (DESIGNS / '2.html').read_text(encoding='utf-8')
            found = re.search(r'<img src="(data:[^"]+)" alt="Cover of ' + re.escape(SMALL_COVERS[path.name]) + ':', source)
            if not found:
                raise ValueError(f'prototypes/rethink/2.html changed. No cover for {path.name}')
            return found[1]
        return f'data:{MIME[path.suffix.lower()]};base64,' + base64.b64encode(path.read_bytes()).decode()

    def by_year(self, pattern: str) -> str:
        """'one in 1996, one in 1999 and one in 2001', with any per-album wording."""
        parts = [pattern.format(title=escape(a['title']), year=a['year']) for a in self.albums]
        return ' and '.join(filter(None, [', '.join(parts[:-1]), *parts[-1:]]))


def js(data: Any) -> str:
    """JSON that is safe inside a script element."""
    return json.dumps(data).replace('<', '\\u003c')


def button(label: str, panel: str, cls: str) -> str:
    track = ' data-track="booking_cta_click"' if panel == 'booking' else ''
    return f'<button type="button" class="{cls}" data-panel="{panel}"{track}>{label}</button>'


def build_room(number: int, content: dict[str, Any]) -> str:
    """Return room 1 to 6 as a complete HTML page."""
    if number not in ROOMS:
        raise ValueError(f'Rooms are 1 to 6, not {number!r}')
    design, facts = Design(number), Facts(content)
    ROOMS[number](design, facts)
    markup, script = design.html.split('<script>', 1)
    # Keep descriptions for screen readers. Never print photo credits or badges on the art.
    markup = re.sub(r'<figcaption[^>]*>.*?</figcaption>', '', markup)
    markup = re.sub(r'<p class="(?:tag(?: at)?|plate ui|credit)">.*?</p>', '', markup)
    markup = markup.replace('<span class="tag">Archive photo</span>', '')
    markup = markup.replace('Guitarist Joel Cooper', 'Guitarist')
    script = script.replace("""${b ? '<p class="arch">Archive<br>photo</p>' : ''}""", '')
    markup = markup.replace(escape(GENRE), escape(facts.genre))
    markup = markup.replace(GENRE.replace('&', 'and'), escape(facts.genre.replace('&', 'and')))
    return markup + BRIDGE + '<script>' + script


def house_lights_down(d: Design, f: Facts) -> None:
    d.cut('/* ---------- shows: same rows', 'const today = ',
          f'/* ---------- shows: shared content, past days retire at midnight Central ---------- */\nconst SHOWS = {js(f.shows)};\n')
    d.swap("$('#f-date').min = t;\n", '\n')

    # The site bar above already has Book us, so this bar only carries the name.
    d.swap('\n  <button type="button" class="book" data-book data-track="booking_cta_click">Book us</button>', '')
    d.swap("document.querySelectorAll('[data-book]').forEach(b => b.addEventListener('click', () => jump('#book')));\n", '')

    # On the booking cue, the button under the date books.
    d.swap('class="ghost" data-shows data-track', 'class="ghost" id="act" data-shows data-track')
    d.swap("v: 'Festivals, casinos, venues, private events.', look", "v: 'Festivals, casinos, venues, private events.', book: 1, look")
    d.swap("v: 'A Louisiana band. 90s and 2000s rock.'", 'v: ' + js(f'A Louisiana band. {f.genre.replace("&", "and")}.'))
    d.swap("  $('[data-shows]').textContent = shows.length ? 'See the shows' : 'Show dates';\n", '')
    d.swap("  $('#nx').textContent = 'Next: ' + nx.d;\n", """  $('#nx').textContent = 'Next: ' + nx.d;
  const act = $('#act');
  act.textContent = c.book ? 'Book the band' : shows.length ? 'See the shows' : 'Show dates';
  if (c.book) act.dataset.panel = 'booking'; else delete act.dataset.panel;
""")
    d.swap("b.addEventListener('click', () => jump('#shows'))", "b.addEventListener('click', () => b.dataset.panel || jump('#shows'))")

    d.swap('for festivals, casinos, venues and private events.</p></div>',
           'for festivals, casinos, venues and private events.</p>' + button('More photos', 'photos', 'ghost') + '</div>')
    d.swap('<h2 class="t">Three records</h2>', f'<h2 class="t">{f.records}</h2>')
    d.cut('<ul class="recs">', '\n  </section>', '<ul class="recs">\n' + ''.join(
        f'      <li><img class="art" src="{f.cover(a)}" alt="{escape(a["title"])} cover"><div><h3>{escape(a["title"])}</h3><p>{a["year"]}</p></div></li>\n'
        for a in f.albums) + '    </ul>\n    ' + button('Hear the records', 'music', 'ghost'))

    d.swap('<p class="lead">Start with the event, then tell us who to answer.</p>',
           '<p class="lead">For festivals, casinos, venues and private events. Start with a date and a city.</p>')
    d.cut('<div class="sheet" id="form">', '\n  </section>\n</main>',
          button('Book the band', 'booking', 'lit') + f'\n    <p class="mail">Or write to the band directly<b>{f.email_html}</b></p>')
    d.cut('/* ---------- booking draft: lives only', 'refresh(); setInterval(refresh, 60000);')

    # Your own light mix falls on the booking section too.
    d.swap('#shows{z-index:0}', '#shows,#book{z-index:0}')
    d.cut('/* --- booking --- */', '@media(max-width:359px)', """/* --- booking --- */
#book{margin-top:40px;padding-bottom:calc(72px + env(safe-area-inset-bottom,0px))}
#book::before{content:"";position:absolute;z-index:-1;left:50%;top:0;width:100vw;height:100%;margin-left:-50vw;background:radial-gradient(60% 46% at 50% 54%,rgb(var(--wash)/.55),transparent);pointer-events:none}
#book .lit{display:block;width:100%;min-height:76px;margin-top:28px;font:900 34px/1 Gobo,Impact,sans-serif;box-shadow:0 0 60px rgb(var(--wash)/.8)}
.mail{font-size:19px;line-height:1.4;margin-top:30px}
.mail b{display:block;font-weight:600;font-size:clamp(20px,6vw,28px);user-select:all;-webkit-user-select:all;overflow-wrap:anywhere}
.copy .ghost,.recs+.ghost{margin-top:22px}

""")
    d.cut(' .sheet{grid-template-columns:1fr 1fr', '}\n@media(min-width:900px) and (max-width:1199px)',
          ' #book{margin-top:60px;padding-bottom:110px}#book .lit{width:auto;padding:0 64px;min-height:92px;font-size:44px}'
          '.copy .ghost{grid-column:2;justify-self:start;margin:-30px 0 0}\n')
    # The site hides this frame while a panel is open. Keep the last picture until it is back.
    d.swap('function layout() {\n', 'function layout() {\n  if (!stage.clientWidth || !stage.clientHeight) return;\n')
    d.finish(f'.room img{{{NIGHT}}}')


def monkey_see(d: Design, f: Facts) -> None:
    # On a short phone the date sits beside the face. Measure the space left
    # for the lenses so the SVG and its tap targets share the same coordinates.
    d.swap('</style>', """@media (min-width:480px) and (max-height:519px) and (min-aspect-ratio:4/3){
  .top-in{height:46px}
  .brand{min-height:44px}.brand img{width:38px;height:38px}
  .brand h1{font-size:21px}.brand small{display:none}
  main{margin-top:calc(46px + env(safe-area-inset-top,0px))}
  nav{padding-block:4px}nav button{display:flex;align-items:center;justify-content:center;min-height:44px}
  nav svg{width:34px;height:22px}
  .slab{left:auto;top:0;width:45%;display:flex;flex-direction:column;justify-content:center;align-items:flex-start;gap:8px;padding:8px 2vw}
  .slab .when{font-size:min(5.3vw,13vh)}
  .slab .yr{order:-1;display:flex;gap:.4em;font:800 15px/1 Archivo,sans-serif}
  .slab .yr b{margin:0;font:inherit}
  .slab .where{font-size:clamp(15px,2.4vw,20px);overflow-wrap:anywhere}
  .slab.none .when{font-size:min(4vw,10vh)}
  /* Sideways, the Dynamic Island covers about 60px of one edge. Color runs under it, words and buttons stay clear. */
  :root{--l:max(16px,env(safe-area-inset-left,0px));--r:max(16px,env(safe-area-inset-right,0px))}
  .top-in,.foot,.empty,.recs,.since,.pair,.book .pane{padding-left:var(--l);padding-right:var(--r)}
  nav{padding-left:max(6px,env(safe-area-inset-left,0px));padding-right:max(6px,env(safe-area-inset-right,0px))}
  .slab{padding-right:max(2vw,env(safe-area-inset-right,0px))}
  .view h2{padding-left:var(--l)}
  .row{padding-left:var(--l);padding-right:env(safe-area-inset-right,0px)}
  .lenses{padding-left:env(safe-area-inset-left,0px);padding-right:env(safe-area-inset-right,0px)}
  .x{right:max(10px,env(safe-area-inset-right,0px))}
}
</style>""")
    d.swap('    if (wide) {\n      k = Math.max', """    const faceWidth = $('#slab').offsetLeft;
    const sideBySide = !wide && faceWidth > 0;
    if (sideBySide) {
      k = Math.min(faceWidth / 300, h / 224);
      x = 523 - faceWidth / k / 2; y = 514 - h / k / 2;
    } else if (wide) {
      k = Math.max""")
    d.swap(" - 40 && !wide);", " - 40 && !wide && !sideBySide);")
    # Frame the lenses and fit the three title lines between the toolbar and horizon.
    d.swap('k = Math.max(h / 407, w / 760);', 'k = Math.min(h / 370, w / 620, Math.max(h / 407, w / 760));')
    d.swap('40px)/4.95),13vh)', '40px)/4.95),13vh,calc((var(--hz) - 4vh - 55px)/2.7))')
    d.swap('5))),18vh)', '5))),16vh)')
    wide = '(min-width:900px) and (min-height:520px)'
    d.swap('@media ' + wide, '@media ' + wide + ' and (min-aspect-ratio: 4/3)')
    d.swap("matchMedia('" + wide, "matchMedia('" + wide + ' and (min-aspect-ratio: 4/3)')
    d.cut('  const SHOWS = [', '  const $ = ', f'  const SHOWS = {js(f.shows)};\n')
    d.swap("    $('#f-date').min = today;\n", '')

    # Anything that says Book opens booking. The grin still dives.
    d.swap('class="go" data-go="book" data-book', 'class="go" data-panel="booking" data-track="booking_cta_click"')
    d.swap('class="btn" data-go="book">Book your own date', 'class="btn" data-panel="booking" data-track="booking_cta_click">Book your own date')
    d.swap("    slab.dataset.go = next ? 'shows' : 'book';\n", """    if (next) { slab.dataset.go = 'shows'; delete slab.dataset.panel; }
    else { slab.dataset.panel = 'booking'; delete slab.dataset.go; }
""")
    d.swap("(was === 'book' ? $('nav [data-go=book]') : $(`nav [data-go=${was}]`)).focus", '($(`nav [data-go=${was}]`) || $(`.hot[data-go=${was}]`)).focus')
    d.swap('aria-label="Grin: book the band"', 'aria-label="Grin: how to book the band"')

    d.swap('aria-label="The guitarist, bald with a long white beard, plays under purple light"',
           'aria-label="Guitarist Joel Cooper, bald with a long white beard, plays under purple light"')
    d.swap('Behind the kit <span class="tag">Archive</span></figcaption></figure>\n      </div>',
           'Behind the kit <span class="tag">Archive</span></figcaption></figure>\n      </div>\n      <div class="pair">'
           + button('More photos', 'photos', 'btn alt') + button('Watch video', 'video', 'btn alt') + '</div>')

    d.cut('<ul class="recs">', '\n    </section>', '<ul class="recs">\n' + ''.join(
        f'        <li class="rec"><img src="{f.cover(a)}" alt="Cover of {escape(a["title"])}" width="420" height="420"><div><h3 class="d">{escape(a["title"])}</h3><p>{a["year"]}</p></div></li>\n'
        for a in reversed(f.albums)) + f'      </ul>\n      <p class="since">{f.records} of our own. Formed in Louisiana in 1995.</p>\n      <div class="pair">'
        + button('Hear the records', 'music', 'btn') + '</div>')

    d.cut('<div id="form" role="group"', '\n        </div>\n      </div>\n    </section>',
          button('Book the band', 'booking', 'btn') + f'\n          <p class="mail">Rather write? Email the band at <b>{f.email_html}</b></p>')
    d.cut('  /* ---- booking draft:', '  dates(); frame(); setWipe(0);')

    d.cut('.lead{margin:8px 0 18px}', '@media (max-width:359px){.teeth', """.book .pane:not([hidden]){min-height:100%;display:flex;flex-direction:column;justify-content:center}
.lead{margin:20px 0;font:800 21px/1.25 Archivo,sans-serif}
.book .btn{min-height:68px;font-size:25px}
.mail{margin-top:22px;font-size:16px}
.mail b{display:block;font:800 min(17px,4.4vw)/1.4 Archivo,sans-serif;-webkit-user-select:all;user-select:all;overflow-wrap:anywhere;color:var(--orange)}
.pair{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:10px;padding:0 16px 24px;max-width:620px}
.pair .btn{font-size:18px;padding:0 8px}

""")
    d.swap('.teeth{grid-template-columns:1fr}', '')
    d.swap('.grin{display:none;width:min(34vw,460px);margin-top:3vh}', '.grin{display:block;width:100%;max-height:26vh}')
    d.swap('  .book .grin{display:block}\n', """  .book .pane:not([hidden]){display:grid;align-content:center;grid-template-columns:minmax(0,1fr) minmax(0,1fr)}
  .book .intro{display:contents}.book .work{grid-column:1;padding:0}
  .book .grin{grid-area:1/2/4;align-self:center;width:100%;max-height:74vh}
  .book .btn{min-height:88px;font-size:34px}
  .pair{padding:0 28px 34px}.live .pair{margin:0 auto;padding-inline:0}
""")


def tear_here(d: Design, f: Facts) -> None:
    d.cut('  const SHOWS = [', '  const $ = ', f'  const SHOWS = {js(f.shows)};\n')
    d.swap("    $('#f-date').min = today;\n", '')

    # The site bar already has the badge's job, Shows and Book us. The bill gets that space.
    d.cut('<header class="top">', '<main id="main">')
    d.cut('.top{position:fixed', 'main{position:fixed')
    d.swap('  .top div{padding:0 24px}\n  .top button{padding-inline:22px}\n', '')
    d.swap('.top button{padding-inline:13px}', '')
    d.swap('--chrome:56px', '--chrome:0px')

    d.swap('data-to="book"', 'data-panel="booking" data-track="booking_cta_click"', times=3)
    d.cut('  /* ---- ways in ---- */', "  /* tabs: take one")
    d.cut('  function edges() {', '  function day() {')
    d.swap('aria-label="Take a tab with the booking email"><span aria-hidden="true">Booking@<br>SpankTheMonkeyRocks.com</span>',
           'aria-label="Take a tab with the booking email"><span aria-hidden="true">${MAIL}</span>')
    d.swap("  const tabs = $('#tabs');\n", f"  const tabs = $('#tabs'), MAIL = {js(escape(f.email).replace('@', '@<br>'))};\n")

    # A tall phone makes a tall poster, where the guitarist grows over the weekday. Give the date its own line there.
    d.swap('<p class="wd an">${d.dow}<br>${d.mon}<small>', '<p class="wd an"><span>${d.dow}</span> <span>${d.mon}</span> <small>')
    d.swap('.photo{position:absolute;left:27cqw', """.wd span{display:block}
@container art (max-aspect-ratio:8/5){
  .a .wd{left:12px;right:auto;top:3cqh;font-size:min(17cqh,15cqw);text-align:left;white-space:nowrap}
  .a .wd :is(span,small){display:inline}
  .a .num{top:28cqh;font-size:90cqh}
  .a .cut{top:20cqh;height:126cqh}
}
.photo{position:absolute;left:27cqw""")

    # A long season makes a tall sheet: ease the tilt so it stays on the wall, and keep the creases their own size.
    d.swap("    $('#rows').innerHTML = up.length ?", "    $('#dates').style.setProperty('--ease', Math.min(1, 3 / (up.length || 1)));\n    $('#rows').innerHTML = up.length ?")
    d.swap('margin:26px 8px 0;transform:rotate(.5deg)}', 'margin:26px 8px 0;transform:rotate(calc(.5deg*var(--ease,1)))}')
    d.swap('margin:34px 0 0 -46px;transform:rotate(1.3deg);', 'margin:34px 0 0 -46px;transform:rotate(calc(1.3deg*var(--ease,1)));')
    d.swap('.s-book .tex{', '.s-dates .tex,.s-book .tex{')

    d.swap('<h2 class="an fit" id="rec-h">Three records</h2>', f'<h2 class="an fit" id="rec-h">{f.records}</h2>')
    d.cut('<ul class="recs">', '\n  </div></section>', '<ul class="recs">\n' + ''.join(
        f'      <li class="rec"><img src="{f.cover(a)}" alt="Cover of {escape(a["title"])}" width="460" height="460"><div><h3 class="al">{escape(a["title"])}</h3><p>{a["year"]}</p></div></li>\n'
        for a in reversed(f.albums)) + '    </ul>\n    ' + button('Hear the records', 'music', 'btn alt'))

    d.swap('<p class="lead">Start with the date. We will need a place and a name to write back to.</p>',
           '<p class="lead">For festivals, casinos, venues and private events. Start with the date.</p>')
    d.cut('<div id="form" role="group"', '<div class="tabs" id="tabs">',
          button('Start with your date', 'booking', 'btn')
          + f'\n    <p class="mail">Or take a tab and email us <b id="mail">{f.email_html}</b></p>\n    ')
    d.cut('fieldset{border:0', '.mail{margin:24px', '.recs+.btn{margin-top:20px}\n')
    d.swap('.grid{grid-template-columns:1fr}', '')
    d.cut('  .work{display:grid', '  .s-book .bill{padding-inline', '  .s-rec .bill{padding-bottom:130px}\n')

    d.cut("  addEventListener('resize',", "  document.addEventListener('visibilitychange'", """  addEventListener('resize', () => { clearTimeout(later); later = setTimeout(() => {
    const s = innerWidth + 'x' + main.clientHeight;
    if (!innerWidth || !main.clientHeight || s === size || moving) return;  /* hidden behind a panel, or nothing moved */
    size = s; paste();
  }, 120); });
""")


def liner_notes(d: Design, f: Facts) -> None:
    d.cut('  // Public dates only.', '  const TITLES = ',
          f'  // Public dates only, from the shared content.\n  const SHOWS = {js(f.shows)}.map(s => ({{ ...s, iso: s.isoDate }}));\n')
    d.swap("    $('#event_date').min = today;\n", '    day = today;\n')
    d.swap("  function shows() {\n", "  let day = '';\n  function shows() {\n")
    d.swap("if (!document.hidden) shows(); });\n",
           "if (!document.hidden) shows(); });\n  setInterval(() => { if (todayInChicago() !== day) shows(); }, 60000);\n")

    # The site bar books. The way back to the cover moves into the track list.
    d.cut('<header class="head">', '<main class="table">')
    d.cut('.head{position:fixed', '.cta{display:inline-flex')
    d.swap('--head:calc(56px + env(safe-area-inset-top,0px))', '--head:0px')
    d.swap('--head:calc(60px + env(safe-area-inset-top,0px))', '--head:0px')
    d.swap('  .head{padding-inline:28px}\n  .mark{font-size:25px}\n', '')
    d.swap('.head{padding-left:12px;gap:6px}.mark{font-size:18px}', '')
    d.swap("(h || $('.mark')).focus", "(h || $('.next')).focus")
    d.swap('  <ol>\n    <li><button type="button" data-go="1"',
           '  <ol>\n    <li><button type="button" data-go="0"><b><i class="cd"></i></b><span class="short">Cover</span><span class="long">Front cover</span><small>Spank The Monkey</small></button></li>\n    <li><button type="button" data-go="1"')
    d.swap("$$('.tracks button').forEach((b, i) => i + 1 === cur ?", "$$('.tracks button').forEach(b => +b.dataset.go === cur ?")
    d.swap('.tracks ol{display:grid;grid-template-columns:repeat(5,1fr)', '.tracks ol{display:grid;grid-template-columns:repeat(6,1fr)')
    d.swap('.tracks .long,.tracks small{display:none}',
           '.tracks .long,.tracks small{display:none}\n.cd{display:block;width:17px;height:17px;margin:3px 0;border:5px solid currentColor;border-radius:50%}')
    d.swap('  .tracks ol{gap:26px}', '  .tracks ol{gap:20px}')
    # Safari's bars leave the sideways cover about 140px tall. Shorten the tagline so the band name stays in view.
    d.swap('rock. Louisiana and the Gulf South, since 1995.</p>', 'rock.<span class="since"> Louisiana and the Gulf South, since 1995.</span></p>')
    d.swap('@media (prefers-reduced-motion:reduce){.sleeve>*,.tab{transition:none}}',
           '@container (max-height:190px){.genre .since{display:none}}\n@container (max-height:125px){.genre{display:none}}\n@container (max-width:600px) and (max-height:230px){.genre .since{display:none}.row{font-size:17px}.next{margin-top:5px;padding:6px 0 0}.next .n{width:16px}.next .where{padding-left:16px;font-size:15px}}\n@media (prefers-reduced-motion:reduce){.sleeve>*,.tab{transition:none}}')
    # Sideways, keep the spine and pages out from under the Dynamic Island. The open desktop case sets its own inset.
    d.swap('.case{position:absolute;inset:0}', '.case{position:absolute;inset:0 env(safe-area-inset-right,0px) 0 env(safe-area-inset-left,0px)}')
    d.swap('padding-bottom:env(safe-area-inset-bottom,0px);background:#000}',
           'padding:0 env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px);background:#000}')

    d.swap('class="cta" data-book>Book the band</button>\n        </div>\n      </article>',
           'class="cta" data-panel="booking" data-track="booking_cta_click">Book the band</button>\n        </div>\n      </article>')
    d.swap('class="line" data-book>', 'class="line" data-panel="booking" data-track="booking_cta_click">')
    d.swap("  $$('[data-book]:not([data-go])').forEach(b => b.addEventListener('click', () => go(LAST)));\n", '')

    # Records: the real 1996 cover replaces the typed stand-in.
    d.cut('<div class="typed"', '\n        </div></div></div>', '\n          '.join(
        f'<img src="{f.cover(a, small=False)}" alt="{escape(a["title"])} cover">' for a in f.albums))
    d.cut('<li><button type="button" aria-pressed="false"><cite>Spank', '\n          </ul>', '\n            '.join(
        f'<li><button type="button" aria-pressed="false"><cite>{escape(a["title"])}</cite><i class="dots"></i><span class="y">{a["year"]}</span></button></li>'
        for a in f.albums))
    d.swap('<p class="note">Original songs, all three. On Spotify and Apple Music.</p>',
           '<p class="note">Original songs on every one.</p>\n          ' + button('Hear the records', 'music', 'line'))
    d.swap('<small>1996, 1999, 2001</small>', f'<small>{", ".join(str(a["year"]) for a in f.albums)}</small>')
    notes = {'Spank The Monkey': 'The first record, out a year after the band formed.',
             'White Trash Lullabies': 'The second record, three years on from the first.',
             '3': 'The third record. The same 3 is stuck to the singer’s red guitar; it’s in the plates.'}
    d.cut('  const NOTES = [', '  const albums = ', f'  const NOTES = {js([notes.get(a["title"], "") for a in f.albums])};\n')
    d.swap('  shows(); pick(2); rest();', '  shows(); pick(albums.length - 1); rest();')
    d.swap('started making records: one in 1996, one in 1999, one in 2001.</p>', f'started making records: {f.by_year("one in {year}")}.</p>')
    d.swap('across the Gulf South.</p>\n          </div>', 'across the Gulf South.</p>\n          </div>\n          <div class="ways">'
           + button('More photos', 'photos', 'line') + button('Watch the band', 'video', 'line') + '</div>')
    d.swap('alt="The guitarist at the mic, arm out to the room, hands reaching in from the crowd"><figcaption>Fat Cat Saloon, Prairieville',
           'alt="Guitarist Joel Cooper at the mic, arm out to the room, hands reaching in from the crowd"><figcaption>Joel Cooper, guitar. Fat Cat Saloon, Prairieville')

    # The last page is the card that used to fall out of every CD case.
    d.swap("'Plates', 'Book the band'];", "'Plates', 'The reply card'];")
    d.swap('aria-label="Track 5, book the band"', 'aria-label="Track 5, the reply card"')
    d.swap('data-go="5" data-book><b>5</b><span class="short">Book</span><span class="long">Book the band</span><small>Start an inquiry</small>',
           'data-go="5"><b>5</b><span class="short">Card</span><span class="long">The reply card</span><small>For your event</small>')
    d.cut('<h2 tabindex="-1">Book the band</h2>', '\n        </div><img class="band"',
          '<h2 tabindex="-1">The reply card</h2>\n          <p class="lede">Every CD used to come with one. This one brings the band to you.</p>')
    d.cut('<form novalidate>', '\n        </div></div>\n      </article>\n\n      <div class="shade">', f"""<div class="card">
            <dl>
              <div><dt>For</dt><dd>Festivals, casinos, venues, private events</dd></div>
              <div><dt>Music</dt><dd>{escape(GENRE)}</dd></div>
              <div><dt>From</dt><dd>Louisiana and the Gulf South</dd></div>
              <div><dt>Write to</dt><dd class="to-mail">{f.email_html}</dd></div>
            </dl>
            {button('Book the band', 'booking', 'cta wide-cta')}
          </div>""")
    d.cut('  // ---- inquiry, kept on this page ----', '  shows(); pick(')
    d.cut('.mail{margin-top:18px', '.band{display:none}')
    d.cut('fieldset{border:0;padding:0', '.wide-cta{width:100%', """.ask h2{font-size:min(52px,13.8cqw);padding-right:0}
.ask .l .pad{padding-bottom:8px}
.ask .r .pad{padding-top:8px}
.card{padding:18px 16px 16px;background:var(--bone);color:var(--slate);transform:rotate(-.7deg);box-shadow:0 12px 26px rgba(0,0,0,.5)}
.card dl div{display:grid;grid-template-columns:4.4em 1fr;align-items:baseline;padding:11px 0 8px;border-bottom:1px solid rgba(16,20,26,.45)}
.card dl div:last-child{grid-template-columns:1fr}
.card dt{font-size:16px;color:#46525d}
.card dd{font-size:21px;line-height:1.2}
.card .to-mail{font-size:min(19px,4.5cqw);user-select:all;-webkit-user-select:all;overflow-wrap:anywhere}
.card .cta{background:var(--slate);color:#fff}
.card :focus-visible{outline-color:var(--slate)}
.ways{display:flex;gap:26px;margin-top:14px}
""")
    d.cut('.summary{padding-top:22px}', '/* track list */')
    d.cut('  .mail-m{display:none}', '  .wide-cta{margin-top', """  .ask .r .pad{min-height:100%;display:grid;align-items:center}
  .card{padding:calc(6*var(--mm))}
  .card dl div{padding:calc(3.4*var(--mm)) 0 calc(2*var(--mm))}
  .card dt{font-size:max(16px,calc(3.4*var(--mm)))}
  .card dd{font-size:calc(5.2*var(--mm));line-height:1.1}
  .card dl div:last-child{grid-template-columns:4.4em 1fr}
  .card .to-mail{font-size:calc(4.3*var(--mm))}
  .ask h2{font-size:calc(12.5*var(--mm))}
""")
    d.cut('  .summary{padding-top:calc(3*var(--mm))}', '\n  .tracks{padding-inline:28px}')
    d.swap('new ResizeObserver(() => { if (!busy) {', 'new ResizeObserver(() => { if (!busy && book.clientWidth) {')

    d.finish(f""".cover .art img{{{HAZE}}}""")


def barricade(d: Design, f: Facts) -> None:
    d.cut('  // Public dates only.', '  const $ = ',
          f'  // Public dates only, from the shared content.\n  const SHOWS = {js(f.shows)}.map(s => ({{ ...s, iso: s.isoDate }}));\n')
    d.swap("    $('#event_date').min = today;\n", '    day = today;\n')
    d.swap("  function renderShows() {\n", "  let day = '';\n  function renderShows() {\n")
    d.swap("if (!document.hidden) renderShows(); });\n",
           "if (!document.hidden) renderShows(); });\n  setInterval(() => { if (chicagoToday() !== day) renderShows(); }, 60000);\n")

    # The rail is the only navigation this room needs under the site bar.
    d.cut('<header class="chrome">', '<main class="floor"', '<h1 class="vh">Spank The Monkey</h1>\n')
    d.cut('/* top bar */', '/* the floor:')
    d.swap('--chrome:calc(56px + env(safe-area-inset-top,0px))', '--chrome:0px')
    d.swap('  :root{--chrome:calc(60px + env(safe-area-inset-top,0px))}\n  .chrome{padding-inline:max(16px,env(safe-area-inset-left,0px))}\n', '')
    d.swap('  .chrome nav button{padding-inline:18px;font-size:17px}\n  .home{font-size:15px}\n', '')
    d.cut('@media (max-width:350px){.home>span', '@media (prefers-reduced-motion:reduce)', '@media (max-width:350px){.what{font-size:15px}}\n')
    d.cut("    $$('.chrome [data-shows]')", "    if (side !== 'stage')")
    d.swap("  $('[data-home]').addEventListener('click', () => settle('split'));\n", '')

    # The halves stay navigation, so this one says where it goes. Booking is the first thing there.
    d.swap('<span class="what">Festivals, casinos, venues, private events</span>',
           f'<span class="what">{escape(GENRE)} for festivals, casinos, venues and private events</span>')
    d.swap('.crowd .what{max-width:11.5em}', '.crowd .what{max-width:13.5em}')
    d.swap('<span class="go">Book us <svg', '<span class="go">See the crowd <svg')

    d.cut('<p>The set is 90s and 2000s rock. Behind it', '\n      </div>\n    </div>\n  </section>',
          f'<p>The set is 90s and 2000s rock. Behind it: {f.records.lower()} of original songs, {f.by_year("<cite>{title}</cite> in {year}")}.</p>\n        <div class="two">'
          + button('Hear the records', 'music', 'plain') + button('Watch video', 'video', 'plain') + '</div>')
    d.cut('<form novalidate autocomplete="on">', '\n        <div class="about">\n          <h3>The view', f"""<h2 tabindex="-1">Book the band</h2>
        <p class="lede">Put this in front of your crowd. Start with the night.</p>
        {button('Book us', 'booking', 'big')}
        <p class="mail">Rather write? <b>{f.email_html}</b></p>""")
    # Keep the packed street. Omit the daytime shot here as well as in Photos.
    d.cut('<figcaption>Archive. Rice Festival, Crowley, 2023</figcaption>\n        </figure>\n        <figure>',
          '\n      </div>\n    </section>',
          '</figure>\n        <div class="two">' + button('More photos', 'photos', 'plain') + '</div>')
    d.cut('  // ---- inquiry, kept on this page ----', '  renderShows();\n')
    d.cut('/* inquiry */', '.big{display:flex', '/* ways out of the room */\n.lede{margin-top:12px;max-width:30em}\n')
    d.swap('min-height:58px;margin-top:26px', 'min-height:68px;margin-top:22px')
    d.swap('font-size:18px;text-align:center}\n.plain', 'font:800 34px/1 Say,Impact,sans-serif;text-transform:uppercase;text-align:center}\n.plain')
    d.cut('.draft{display:grid', '.two{display:flex')
    d.swap('.status{min-height:1.5em;margin-top:12px;font-size:16px}\n', '')
    d.swap('  .fields{display:grid;grid-template-columns:1fr 1fr;gap:0 18px}\n  .fields .wide{grid-column:1/-1}\n', '  .big{min-height:88px;font-size:48px}\n  .two{max-width:520px}\n')
    d.swap('  function measure() {\n', '  function measure() {\n    if (!floor.clientWidth) return;  // hidden behind a panel\n')

    d.finish(f""".stage .hero img{{{LAMPS}}}
.stage .more img,.crowd .hero img,.crowd .more figure:first-of-type img{{{NIGHT}}}""")


def big_screen(d: Design, f: Facts) -> None:
    d.cut('/* ---------- dates: same rows', 'const today = ',
          f'/* ---------- dates: shared content, each retires at midnight Central ---------- */\nconst SHOWS = {js(f.shows)};\n')
    d.swap('  F.date.min = t;\n', '')

    # Key 4 books. The wall keeps a booking picture at the end of the swipe order.
    d.swap('class="key go" data-book data-track', 'class="key go" data-panel="booking" data-track')
    d.swap('if (view.ch !== i) go(i); }));', 'if (i < 3 && view.ch !== i) go(i); }));')
    d.swap('{ go(e.key - 1); e.preventDefault(); }', "{ all('.key')[e.key - 1].click(); e.preventDefault(); }")
    d.swap("'#c2 h2', $('#out').hidden ? '#top' : '#out-h'][ch]", "'#c2 h2', '#top'][ch]")
    d.swap('[{ kind: \'show\', ch: 2 }])];', "[{ kind: 'show', ch: 2 }]), BOOK];")
    d.swap('function step(n) { if (view.ch === 3) return; ', 'function step(n) { ')
    d.swap('const moved = view.ch !== v.ch, size = (view.ch === 3) !== (v.ch === 3);', 'const moved = view.ch !== v.ch;')
    d.swap('if (ready && !same(v, view) && !size) {', 'if (ready && !same(v, view)) {')
    d.swap("$('#app').classList.toggle('book', v.ch === 3); ", "$('.id').hidden = v.ch === 3; ")
    d.swap('  if (size && ready) layout(); else poke();\n', '  poke();\n')
    d.swap("v.ch === 3 ? 'your booking as you fill it in'", "v.ch === 3 ? 'your date goes here'")

    d.cut('function bookLines() {', '/* The date and the plain lines', """const KINDS = ['FESTIVALS', 'CASINOS', 'VENUES', 'PRIVATE EVENTS'];
let reel = 0;                                     // which kind of event is up
const bookLines = () => wide ? [['YOUR DATE', PINK, 1], [KINDS[reel], CYAN]] : [[KINDS[reel], CYAN], ['YOUR DATE', PINK, 1], ['GOES HERE', '#fff']];
""")
    d.swap('  const a0 = performance.now();\n  if (at < n)', """  if (view.kind === 'book' && !calm.matches && flip === 1 && Math.floor(t / 2.8) % KINDS.length !== reel) {
    const c = sheet(C, R); c.drawImage(levels[0].L.canvas, 0, 0); prev = c.canvas; flip = 0; reel = Math.floor(t / 2.8) % KINDS.length;
  }
  const a0 = performance.now();
  if (at < n)""")
    d.cut('/* ---------- booking draft: it lives', '/* ---------- today ---------- */')

    d.swap("sub: 'Prairieville, Louisiana', alt: 'A guitarist with a long white beard at the microphone, pointing out over the crowd'",
           "sub: 'Joel Cooper, guitar. Prairieville, Louisiana', alt: 'Guitarist Joel Cooper at the microphone, pointing out over the crowd'")
    d.swap('<p>Three records: Spank The Monkey (1996), White Trash Lullabies (1999) and 3 (2001).</p></div>',
           f'<p>{f.records}: {f.by_year("{title} ({year})")}.</p></div>')
    d.swap('<p class="wide">On stage since 1995. Festivals, casinos, venues, private events.</p>',
           '<div class="row more">' + ''.join(button(label, panel, 'btn') for label, panel in (('Photos', 'photos'), ('Video', 'video'), ('Music', 'music'))) + '</div>')
    d.cut('<div class="form" id="form">', '\n    </section>\n  </main>', f"""<h2 id="top" tabindex="-1">Book Spank The Monkey</h2>
      <p class="sub">{escape(GENRE)} for festivals, casinos, venues and private events.</p>
      {button('Book us', 'booking', 'btn main')}
      <p class="mail">Rather write? This reaches the band.<b>{f.email_html}</b></p>""")

    d.cut('/* booking */', '.hush{position:absolute', """/* booking */
#c3{padding-top:10px}#c3 .main{display:block;width:100%;min-height:60px;margin-top:14px;font-size:21px}
.mail{margin:16px 0 8px;color:var(--mute)}
.mail b{display:block;font-size:clamp(17px,4.9vw,24px);color:#fff;user-select:all;-webkit-user-select:all;overflow-wrap:anywhere}
.more{grid-template-columns:repeat(3,minmax(0,1fr))}.more .btn{padding:0 6px}
""")
    d.cut(' .app.book{grid-template:34%', '}\n@media(min-width:900px) and (max-width:1199px)',
          ' #c1{display:grid;grid-template-columns:auto auto;justify-content:start;gap:0 20px}#c1 .more{grid-template-columns:repeat(3,auto)}#c1 .more .btn{padding:0 15px}\n'
          ' #c1 h2,#c1 .sub{grid-column:1/-1}#c3 .main{width:auto;padding:0 56px}\n')
    d.swap('.app.book{grid-template-columns:minmax(0,1fr) 38%}.app.book .mail{left:62%}.app.book .mail b{font-size:19px}',
           '#c1{grid-template-columns:minmax(0,1fr)}#c1 .row{margin:6px 0}#c1 .btn{min-height:46px}#c1 .more{margin:0}')
    d.swap('.app.book{--cw:60vw}', '.id .ask,.gig em{display:none}.gigs .tip{display:block}')
    d.swap('.wide{display:none}\n', '')
    d.swap('font-size:20px;line-height:1.25;white-space:nowrap}.next b span', 'font-size:20px;line-height:1.25}.next b span')
    d.swap('#c1 .body{display:none}#c1 .wide{display:block}', '#c1 .body{display:none}')

    d.swap('<p class="cap" id="cap">Rice Festival, Crowley, 2023</p>', '')
    d.swap("$('#cap').classList.toggle('on', view.kind === 'mark' && k > .6);", '')
    d.swap('<h2 id="shot" tabindex="-1"></h2><p class="sub" id="sub"></p>',
           '<h2 id="shot" class="hush" tabindex="-1">Photos</h2>')
    d.swap("if (v.kind === 'photo') { $('#shot').textContent = v.cap; $('#sub').textContent = v.sub; }", '')
    d.html = re.sub(r"cap: '[^']*', sub: '[^']*', alt: ", 'alt: ', d.html)
    d.html = d.html.replace('Guitarist Joel Cooper at the microphone', 'Guitarist at the microphone')

    # Redraw on the way back from a panel, in case the date changed while the frame was hidden.
    d.cut('  new ResizeObserver(() => { if (Math.abs(wall.clientWidth', '  if (!calm.matches) { prev', """  let away = false;
  new ResizeObserver(() => {
    if (!wall.clientWidth) { away = true; return; }
    const dpr = Math.min(devicePixelRatio || 1, 3);
    if (away || Math.abs(wall.clientWidth * dpr / P - C) > 1 || Math.abs(wall.clientHeight * dpr / P - R) > 1) { away = false; layout(); }
  }).observe(wall);
""")


ROOMS = {1: house_lights_down, 2: monkey_see, 3: tear_here, 4: liner_notes, 5: barricade, 6: big_screen}
