"""Offline DOL release-index/header parsing only: no HTTP, prices or P/L."""
import argparse
from collections import Counter, defaultdict
from datetime import date, datetime
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import stat
from urllib.parse import urljoin, urlsplit

ARCHIVE_URL = "https://oui.doleta.gov/unemploy/claims_arch.asp"
FIRST_YEAR = 2018
LAST_YEAR = 2025
HTML_BYTE_CAP = 1_048_576
PDF_PATTERN = re.compile(r"^/press/(20\d{2})/(\d{6})\.pdf$", re.IGNORECASE)


def require(condition, code):
    if not condition:
        raise ValueError(code)


def explicit_pdf_event(href, base_url=ARCHIVE_URL):
    """Use only a PDF URL literally present in an anchor/option; never invent it."""
    absolute = urljoin(base_url, href.strip())
    parts = urlsplit(absolute)
    if (parts.scheme != "https" or parts.netloc.lower() != "oui.doleta.gov"
            or parts.query or parts.fragment):
        return None
    match = PDF_PATTERN.fullmatch(parts.path)
    if not match:
        return None
    year, stamp = int(match[1]), match[2]
    if not FIRST_YEAR <= year <= LAST_YEAR or int(stamp[4:]) != year % 100:
        return None
    try:
        candidate_date = date(year, int(stamp[:2]), int(stamp[2:4]))
    except ValueError:
        return None
    return {"candidateReleaseDate": candidate_date.isoformat(),
            "candidateWeekday": candidate_date.strftime("%A"),
            "pdfUrl": absolute, "releaseHeaderVerified": False,
            "dateBasis": "literal_archive_pdf_filename_requires_embargo_crosscheck"}


class ArchiveParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.literal_targets = []
        self.forms = []
        self.selectors = []
        self.current_select = None
        self.current_option = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "a" and "href" in attrs:
            self.literal_targets.append(attrs["href"])
        elif tag == "form":
            self.forms.append({"method": attrs.get("method", "get").lower(),
                               "action": attrs.get("action", ""),
                               "name": attrs.get("name"), "id": attrs.get("id")})
        elif tag == "select":
            self.current_select = {"name": attrs.get("name"), "id": attrs.get("id"), "options": []}
            self.selectors.append(self.current_select)
        elif tag == "option" and self.current_select is not None:
            # HTML option end tags can be omitted; close the previous one first.
            self.finish_option()
            self.current_option = {"value": attrs.get("value", ""), "label": ""}

    def handle_data(self, data):
        if self.current_option is not None:
            self.current_option["label"] += data

    def finish_option(self):
        if self.current_option is not None:
            self.current_option["label"] = " ".join(self.current_option["label"].split())
            self.current_select["options"].append(self.current_option)
            if self.current_option["value"]:
                self.literal_targets.append(self.current_option["value"])
            self.current_option = None

    def handle_endtag(self, tag):
        if tag in ("option", "select"):
            self.finish_option()
        if tag == "select":
            self.current_select = None


def inspect_archive_html(html):
    require(isinstance(html, str), "HTML_TEXT_REQUIRED")
    require(len(html.encode("utf-8")) <= HTML_BYTE_CAP, "HTML_BYTE_CAP")
    parser = ArchiveParser()
    parser.feed(html)
    parser.close()
    parser.finish_option()
    events = {}
    for target in parser.literal_targets:
        event = explicit_pdf_event(target)
        if event:
            events[event["pdfUrl"]] = event
    ordered = sorted(events.values(), key=lambda item: (item["candidateReleaseDate"], item["pdfUrl"]))
    year_counts = Counter(item["candidateReleaseDate"][:4] for item in ordered)
    date_urls = defaultdict(list)
    for item in ordered:
        date_urls[item["candidateReleaseDate"]].append(item["pdfUrl"])
    selector_metadata = []
    for selector in parser.selectors:
        years = set()
        for option in selector["options"]:
            for value in (option["value"], option["label"]):
                if re.fullmatch(r"20\d{2}", value) and FIRST_YEAR <= int(value) <= LAST_YEAR:
                    years.add(int(value))
        selector_metadata.append({"name": selector["name"], "id": selector["id"],
                                  "optionCount": len(selector["options"]),
                                  "inScopeYearOptions": sorted(years)})
    return {"archiveUrl": ARCHIVE_URL, "scope": {"firstYear": FIRST_YEAR, "lastYear": LAST_YEAR},
            "forms": parser.forms, "selectors": selector_metadata,
            "explicitPdfLinks": ordered, "explicitLinkCount": len(ordered),
            "explicitLinkCountByYear": dict(sorted(year_counts.items())),
            "missingYearsInLiteralLinks": [year for year in range(FIRST_YEAR, LAST_YEAR + 1)
                                           if str(year) not in year_counts],
            "multipleLiteralUrlsForOneDate": {key: value for key, value in date_urls.items() if len(value) > 1},
            "allReleasesEnumeratedAndCertified": False,
            "publicationTimesCertified": False, "pdfBodiesRead": 0,
            "marketDataRead": False, "pnlComputed": False,
            "limitation": "Year options/filename dates do not certify historical releases, embargo or missing exceptions."}


HEADER_PATTERN = re.compile(
    r"(?P<hour>\d{1,2}):(?P<minute>\d{2})\s*(?P<ampm>A\.?M\.?|P\.?M\.?)"
    r"\s*\(\s*Eastern\s*\)\s*"
    r"(?P<weekday>Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\s+"
    r"(?P<month>January|February|March|April|May|June|July|August|September|October|November|December)"
    r"\s+(?P<day>\d{1,2}),?\s+(?P<year>20\d{2})", re.IGNORECASE)


def inspect_embargo_header(text):
    """Parse supplied PDF header text only; this function does not open a PDF."""
    require(isinstance(text, str), "HEADER_TEXT_REQUIRED")
    matches = list(HEADER_PATTERN.finditer(text[:4096]))
    require(len(matches) == 1, "ONE_UNAMBIGUOUS_EASTERN_HEADER_REQUIRED")
    item = matches[0].groupdict()
    year = int(item["year"])
    require(FIRST_YEAR <= year <= LAST_YEAR, "RELEASE_YEAR_OUT_OF_SCOPE")
    value = datetime.strptime(f'{item["month"]} {item["day"]} {year}', "%B %d %Y")
    require(value.strftime("%A").lower() == item["weekday"].lower(), "RELEASE_WEEKDAY_MISMATCH")
    hour = int(item["hour"])
    minute = int(item["minute"])
    require(1 <= hour <= 12 and 0 <= minute <= 59, "RELEASE_CLOCK_INVALID")
    hour = hour % 12 + (12 if item["ampm"].lower().replace(".", "") == "pm" else 0)
    return {"releaseDate": value.date().isoformat(), "releaseWeekday": value.strftime("%A"),
            "releaseTimeLocal": f"{hour:02}:{minute:02}", "sourceZoneLabel": "Eastern",
            "canonicalZoneRequired": "America/New_York", "utcConversionPerformed": False,
            "isThursday": value.weekday() == 3,
            "timingEvidence": "supplied_pdf_header_only_not_actual_historical_arrival"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--html", type=Path, required=True, help="Existing local HTML only; no URL requests")
    args = parser.parse_args()
    info = args.html.lstat()
    require(args.html.suffix.lower() in (".html", ".htm") and stat.S_ISREG(info.st_mode)
            and not args.html.is_symlink() and not getattr(info, "st_file_attributes", 0)
            & stat.FILE_ATTRIBUTE_REPARSE_POINT and 0 < info.st_size <= HTML_BYTE_CAP, "HTML_INPUT_BOUNDARY")
    print(json.dumps(inspect_archive_html(args.html.read_text(encoding="utf-8")), ensure_ascii=True))


if __name__ == "__main__":
    main()
