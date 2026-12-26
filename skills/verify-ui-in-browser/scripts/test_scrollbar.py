"""Run directly with Python and Pillow to exercise the screenshot CLI."""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image


class ScrollbarTest(unittest.TestCase):
    def run_check(self, columns, *options, dark_thumb=False, forbidden_y=None):
        thumb, track = ('#000000', '#ffffff') if dark_thumb else ('#ffffff', '#000000')
        image = Image.new('RGB', (48, 120), track)
        for x in columns:
            image.paste(thumb, (x, 65, x + 1, 66))
        if forbidden_y is not None:
            image.putpixel((40, forbidden_y), (255, 0, 0))
        with tempfile.TemporaryDirectory() as folder:
            shot = Path(folder) / 'sample.png'
            image.save(shot)
            return subprocess.run([
                sys.executable, Path(__file__).with_name('assert-scrollbar.py'), shot,
                '--y', '65', '--thumb', thumb, '--track', track, *options,
            ], capture_output=True, text=True, timeout=15)

    def test_contrast_is_independent_of_palette_order(self):
        for dark_thumb in (False, True):
            result = self.run_check(range(40, 48), dark_thumb=dark_thumb)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            self.assertIn('21.00:1', result.stdout)

    def test_disconnected_pixels_are_not_a_band(self):
        result = self.run_check(range(32, 48, 2))
        self.assertEqual(result.returncode, 1)
        self.assertIn('band', result.stdout)

    def test_truncated_band_is_not_a_width_match(self):
        result = self.run_check(range(17, 26))
        self.assertEqual(result.returncode, 1)
        self.assertIn('extends beyond', result.stdout)

    def test_full_column_is_checked(self):
        for y in (0, 119):
            result = self.run_check(range(40, 48), '--forbid=#ff0000', forbidden_y=y)
            self.assertEqual(result.returncode, 1)
            self.assertIn('forbidden palette pixel', result.stdout)

    def test_invalid_limits_are_rejected(self):
        for option, value in [('--min-contrast', 'nan'), ('--width', '0'), ('--y', '-1')]:
            result = self.run_check(range(40, 48), option, value)
            self.assertEqual(result.returncode, 2)


if __name__ == '__main__':
    unittest.main()
