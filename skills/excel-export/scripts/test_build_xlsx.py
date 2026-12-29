"""Run with Python and xlsxwriter installed, from the skill or repository root."""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile


class ExportTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.source = Path(directory.name, 'input.json')
        self.dest = Path(directory.name, 'result.xlsx')
        self.sheet = {
            'name': 'Sales', 'title': '=Literal',
            'columns': [
                {'key': 'code', 'header': 'Code'},
                {'key': 'when', 'header': 'Date', 'type': 'datetime'},
                {'key': 'total', 'header': 'Count', 'formula': '=1+1', 'total': 'sum'},
            ],
            'rows': [{'code': '001', 'when': '2026-01-01T12:00:00.500+01:00'}],
        }

    def export(self):
        self.source.write_text(json.dumps({'sheets': [self.sheet]}), encoding='utf-8')
        return subprocess.run([
            sys.executable, '-B', str(Path(__file__).with_name('build_xlsx.py')),
            '--input', str(self.source), '--output', str(self.dest),
        ], capture_output=True, text=True, encoding='utf-8')

    def test_excel_values_in_the_saved_archive(self):
        result = self.export()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)['sheets'], [{'sheet': 'Sales', 'rows': 1}])
        with ZipFile(self.dest) as archive:
            sheet = ET.fromstring(archive.read('xl/worksheets/sheet1.xml'))
            strings = ET.fromstring(archive.read('xl/sharedStrings.xml'))
            values = [node.text for node in strings.iterfind('.//{*}t')]
            self.assertIn('=Literal', values)
            self.assertIn('001', values)
            self.assertEqual(sheet.findtext('.//{*}c[@r="C4"]/{*}f'), '1+1')
            serial = float(sheet.findtext('.//{*}c[@r="B4"]/{*}v'))
            self.assertAlmostEqual((serial % 1) * 86400, 11 * 3600 + 0.5, places=4)
            self.assertIn('xl/tables/table1.xml', archive.namelist())

    def test_rejects_duplicate_headers(self):
        self.sheet['columns'][1]['header'] = 'CODE'
        result = self.export()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('duplicate', result.stderr)
        self.assertFalse(self.dest.exists())

    def test_refuses_to_publish_truncated_cells(self):
        self.sheet['rows'][0]['code'] = 'x' * 32_768
        self.dest.write_bytes(b'previous export')
        self.assertNotEqual(self.export().returncode, 0)
        self.assertEqual(self.dest.read_bytes(), b'previous export')

    def test_rejects_truncated_dates_and_input_as_output(self):
        self.sheet['rows'][0]['when'] = '2026-01-01-invalid'
        self.assertNotEqual(self.export().returncode, 0)
        self.sheet['rows'][0]['when'] = '2026-01-01'
        self.dest = self.source
        self.assertNotEqual(self.export().returncode, 0)
        self.assertEqual(json.loads(self.source.read_text(encoding='utf-8'))['sheets'], [self.sheet])


if __name__ == '__main__':
    unittest.main()
