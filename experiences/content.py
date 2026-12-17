"""Combine the site settings and the existing public gig export. No Calendar access."""
from datetime import date
import json
from pathlib import Path
import re

HERE = Path(__file__).resolve().parent


def public_shows(source):
    match = re.fullmatch(r'\s*window\.SPANK_SHOWS\s*=\s*(\[.*\])\s*;?\s*', source, re.S)
    if not match:
        raise ValueError('Invalid public show export')
    shows = []
    for row in json.loads(match[1]):
        day = date.fromisoformat(row['isoDate'])
        location = row['location'].strip()
        venue, sep, city = location.partition(' — ')
        if not sep:
            parts = location.rsplit(', ', 2)
            if len(parts) != 3:
                raise ValueError(f'Review the public venue and city on {day}')
            venue, city = parts[0], ', '.join(parts[1:])
        if not venue or not city or re.search(r'\bprivate\b|@|https?://', location, re.I):
            raise ValueError(f'Review the public venue and city on {day}')
        shows.append(dict(isoDate=day.isoformat(), venue=venue, city=city))
    return sorted(shows, key=lambda show: show['isoDate'])


def load_content():
    data = json.loads((HERE / 'content.json').read_text(encoding='utf-8'))
    data['shows'] = public_shows((HERE.parent / 'src/gigs-data.js').read_text(encoding='utf-8'))
    return data
