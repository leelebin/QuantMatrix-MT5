"""Synthetic archive/header text only; no requests, PDF files or prices."""
import importlib.util
from pathlib import Path
import unittest

MODULE = Path(__file__).resolve().parents[1] / "scripts" / "inspect-dol-claims-archive-index-20261020.py"
SPEC = importlib.util.spec_from_file_location("dol_claims_archive_parser_under_test", MODULE)
parser = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(parser)


class ArchiveTests(unittest.TestCase):
    def test_literal_pdf_links_and_relative_option_urls(self):
        result = parser.inspect_archive_html('''<a href="/press/2018/010418.pdf">First</a>
            <select name="report"><option value="../press/2024/070324.pdf">July 3</option></select>''')
        self.assertEqual([item["candidateReleaseDate"] for item in result["explicitPdfLinks"]],
                         ["2018-01-04", "2024-07-03"])
        self.assertEqual(result["explicitPdfLinks"][1]["candidateWeekday"], "Wednesday")

    def test_year_selector_does_not_imply_releases_were_enumerated(self):
        html = '<form method="post" action="claims_arch.asp"><select name="year">'
        html += ''.join(f'<option value="{year}">{year}</option>' for year in range(2018, 2026))
        html += '</select></form>'
        result = parser.inspect_archive_html(html)
        self.assertEqual(result["selectors"][0]["inScopeYearOptions"], list(range(2018, 2026)))
        self.assertEqual(result["explicitLinkCount"], 0)
        self.assertFalse(result["allReleasesEnumeratedAndCertified"])
        self.assertEqual(result["forms"][0]["method"], "post")

    def test_bare_option_ids_never_construct_guessed_pdf_paths(self):
        result = parser.inspect_archive_html('<select><option value="010424">January 4, 2024</option></select>')
        self.assertEqual(result["explicitPdfLinks"], [])

    def test_future_2026_and_pre2018_urls_excluded(self):
        for url in ("/press/2026/010826.pdf", "/press/2017/010517.pdf"):
            self.assertIsNone(parser.explicit_pdf_event(url))

    def test_official_host_path_and_calendar_date_must_all_match(self):
        for url in ("https://oui.doleta.gov.attacker.test/press/2024/010424.pdf",
                    "https://user@oui.doleta.gov/press/2024/010424.pdf",
                    "http://oui.doleta.gov/press/2024/010424.pdf",
                    "/press/2024/010425.pdf", "/press/2024/023124.pdf",
                    "/press/2024/010424.pdf?version=new", "javascript:open('010424')"):
            with self.subTest(url=url):
                self.assertIsNone(parser.explicit_pdf_event(url))

    def test_latest_overwriting_data_pdf_is_not_an_archived_release(self):
        self.assertIsNone(parser.explicit_pdf_event("https://www.dol.gov/ui/data.pdf"))

    def test_repeated_identical_link_not_double_counted(self):
        result = parser.inspect_archive_html('<a href="/press/2024/010424.pdf">A</a>' * 2)
        self.assertEqual(result["explicitLinkCount"], 1)

    def test_optional_option_end_tags_still_collect_all_years(self):
        result = parser.inspect_archive_html('<select name="years"><option value="2018">2018'
                                             '<option value="2025">2025</select>')
        self.assertEqual(result["selectors"][0]["inScopeYearOptions"], [2018, 2025])

    def test_utf8_byte_cap_is_enforced(self):
        with self.assertRaisesRegex(ValueError, "HTML_BYTE_CAP"):
            parser.inspect_archive_html("x" * (parser.HTML_BYTE_CAP + 1))


class HeaderTests(unittest.TestCase):
    def test_four_prior_validated_2024_header_shapes_without_pdf_reads(self):
        cases = [("Thursday, January 4, 2024", "2024-01-04", True),
                 ("Wednesday, July 3, 2024", "2024-07-03", False),
                 ("Wednesday, November 27, 2024", "2024-11-27", False),
                 ("Thursday, December 26, 2024", "2024-12-26", True)]
        for label, day, thursday in cases:
            with self.subTest(label=label):
                result = parser.inspect_embargo_header(f"SYNTHETIC HEADER\n8:30 A.M. (Eastern)\n{label}")
                self.assertEqual(result["releaseDate"], day)
                self.assertEqual(result["releaseTimeLocal"], "08:30")
                self.assertEqual(result["isThursday"], thursday)
                self.assertFalse(result["utcConversionPerformed"])

    def test_week_ending_date_cannot_replace_missing_release_header(self):
        with self.assertRaisesRegex(ValueError, "ONE_UNAMBIGUOUS_EASTERN_HEADER_REQUIRED"):
            parser.inspect_embargo_header("In the week ending December 30, 2023, the advance figure was synthetic.")

    def test_ambiguous_two_headers_and_wrong_weekday_fail_closed(self):
        header = "8:30 A.M. (Eastern) Thursday, January 4, 2024"
        with self.assertRaisesRegex(ValueError, "ONE_UNAMBIGUOUS_EASTERN_HEADER_REQUIRED"):
            parser.inspect_embargo_header(header + "\n" + header)
        with self.assertRaisesRegex(ValueError, "RELEASE_WEEKDAY_MISMATCH"):
            parser.inspect_embargo_header("8:30 A.M. (Eastern) Wednesday, January 4, 2024")

    def test_fixed_est_label_does_not_qualify_as_dst_verified_eastern(self):
        with self.assertRaises(ValueError):
            parser.inspect_embargo_header("8:30 A.M. EST Wednesday, July 3, 2024")

    def test_2026_header_is_explicitly_out_of_scope(self):
        with self.assertRaisesRegex(ValueError, "RELEASE_YEAR_OUT_OF_SCOPE"):
            parser.inspect_embargo_header("8:30 A.M. (Eastern) Thursday, January 8, 2026")

    def test_source_code_contains_no_market_or_pdf_network_client(self):
        source = MODULE.read_text(encoding="utf-8")
        for forbidden in ("urllib.request", "requests.get", "MetaTrader5", "copy_rates", "order_send", "pypdf"):
            self.assertNotIn(forbidden, source)


if __name__ == "__main__":
    unittest.main()
