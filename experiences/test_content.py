"""Offline contract tests for the public data, without touching Calendar."""
import json
import re
import unittest
from pathlib import Path
from content import load_content, public_shows

ROOT = Path(__file__).resolve().parents[1]


class SharedContent(unittest.TestCase):
    def test_booking_matches_public_site(self):
        self.assertIn('location.replace', (ROOT / 'src/booking/index.html').read_text())
        source = (ROOT / 'src/index.html').read_text()
        settings = load_content()
        for value in ('agentId', 'email', 'formspree'):
            self.assertIn(settings[value].lower(), source.lower())
        names = lambda html: set(re.findall(r'<(?:input|select|textarea)\b[^>]* name="([^"]+)"', html))
        self.assertEqual(names(source), names((ROOT / 'experiences/booking.html').read_text()))

    def test_public_fields_only(self):
        payload = [
            dict(isoDate='2028-02-02', location='Club, Town, LA', notes='internal'),
            dict(isoDate='2028-02-01', location='Hall — Town, LA', pay=100),
        ]
        shows = public_shows('window.SPANK_SHOWS = ' + json.dumps(payload) + ';')
        self.assertEqual(shows, [dict(isoDate='2028-02-01',venue='Hall',city='Town, LA'),
                                 dict(isoDate='2028-02-02',venue='Club',city='Town, LA')])
        self.assertEqual(public_shows('window.SPANK_SHOWS = [];'), [])
        with self.assertRaises(ValueError):
            public_shows('window.SPANK_SHOWS = ' + json.dumps([dict(isoDate='2028-02-01',location='Private — Town, LA')]))

    def test_all_rooms_follow_one_change(self):
        from rooms import build_room
        data = load_content()
        data.update(email='Inquiry@example.invalid',
                    shows=[dict(isoDate='2028-03-01',venue='Example Hall',city='Town, LA')])
        for number in range(1, 7):
            with self.subTest(room=number):
                page = build_room(number, data)
                self.assertIn('Example Hall', page)
                self.assertIn('Inquiry', page)
                self.assertNotIn('2027-01-08', page)
                self.assertNotIn('2027-01-16', page)
                self.assertIn('data-panel="booking"', page)
                self.assertNotRegex(page, r'<(?:form|video|audio|elevenlabs-convai)\b')

    def test_public_assets(self):
        content = load_content()
        for photo in content['photos']:
            self.assertTrue((ROOT / photo['src']).is_file())
            self.assertTrue(photo['caption'])
        for album in content['albums']:
            self.assertTrue((ROOT / album['art']).is_file())
            self.assertTrue(all(link['url'].startswith('https://') for link in album['links']))
        video = content['video']
        self.assertTrue((ROOT / video['poster']).is_file())
        self.assertIn(video['src'], (ROOT / 'src/index.html').read_text())


if __name__ == '__main__':
    unittest.main()
