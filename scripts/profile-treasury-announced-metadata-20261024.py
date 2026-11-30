"""Frozen offline 13-key source metadata projection; no network/economic reads."""
from collections import Counter
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import socket
import stat
import urllib.request
from unittest.mock import patch

PROJECT = Path(__file__).resolve().parents[1]
ROOT = PROJECT / "reports/treasury-announced-metadata-profile-20261024"
PREREG = PROJECT / "reports/treasury-announced-metadata-profile-20261024-prereg.md"
PREREG_SHA = "cbaefd1c0d50778e95cf481ddd12d7af786c6bbb8f8e2972565692405b489d26"
IDENTITY = "TREASURY_ANNOUNCED_METADATA_PROFILE_20261024_SOURCE_METADATA_ONLY_V1"
ANNUAL = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\research_capture\treasury-auction-history-2018-2025-20261023")
JS = Path(r"F:\sata for codex\QuantMatrix_MT5_Data_Lake\research_capture\treasury-auction-query-js-20261022\auction-query-js.response.raw")
RAW_HASHES = (
    "e803a38257411f58ba228efe5f4df065aa9611ad1819ee5481a477837d2a2f81",
    "3ccf11d7218b6c49fb66dd16119c1d6434dc46d6dcaed210753506a40d147881",
    "e813aab17d3bc1111e69f71c1eda28b307d5c35ab6d865fa17921e32c29a8262",
    "8a21ffbc67a8f24c05e01d0165ecb975cee9ce5c7ea7958e9b0d01074d485653",
    "ad4492aaa71c783d8fba3200009fdd603eb05989a346ba44917930f68f4d53fb",
    "b56b3c34e320fade93c168b381ba96c072388026143dea0b2fef050f3baef7e2",
    "616c06dc8f76df584251019a4e02bb2e0f7b01872888727b7cb74157deeedbeb",
    "b6bda7a8775e5cac79c3301ea49789855a8d6245a1aea70619745704aa316054")
COUNTS = (284, 325, 503, 445, 384, 428, 440, 444)
ALLOWED = ("securityType", "type", "floatingRate", "inflationProtected", "securityTerm",
           "originalSecurityTerm", "reopening", "announcedAsSecurityDescription",
           "announcedAsSecurityType", "announcedAsReopening", "announcedAsCusip",
           "cusip", "competitiveAuctionCloseDate")
PROFILE = ("announcedAsSecurityDescription", "announcedAsSecurityType", "announcedAsReopening")
SHARED = ("securityType", "type", "floatingRate", "inflationProtected", "originalSecurityTerm",
          "reopening", "cusip", "competitiveAuctionCloseDate")
FIXED = (6, 8, 9, 17, 20, 21, 31, 32, 357, 359, 382, 412, 426, 436, 556, 1580, 2874)
PIN_DATA = {
    "annualReceipt": (ANNUAL / "receipt.json", "e0273ca1d6db3585605a0bbbdcc4a6227f9884c4124e04af4b1e0e103845fa4f"),
    "annualIntent": (ANNUAL / "intent.json", "fb432a39a7a53d6aeae806be967a0daeacff60367cf5561f1a024011798cb238"),
    "metadataProjection": (PROJECT / "reports/treasury-nominal-metadata-support-20261023/metadata-projection.json", "2f5e52de78ac81816c263a13f8745686a64b2651910dad1ab51e96bb954c7852"),
    "metadataDiagnostic": (PROJECT / "reports/treasury-nominal-metadata-support-20261023/diagnostic.json", "6c51b5689615edbe8c6df75ca0420eaf6d065a522b47dec84d660a26a0672a08"),
    "targetManifest": (PROJECT / "reports/treasury-auction-target-document-manifest-20261024.json", "4bf5ac7ca197a57dd86e59a66193e42fae3e20a0ee075aa1d58740c6a5a2a124"),
    "applicationJsRaw": (JS, "dd16386f22f7114604513ea9fa07adfbf94d3ccee2b05683619e0e13c1d7dd95"),
    "applicationJsAudit": (PROJECT / "reports/treasury-auction-query-js-source-audit-20261022.md", "df373273d7f28661d7ed6497f61b8ffe4526e75222fd0240066d34ff63470aba"),
    "annualParser": (PROJECT / "scripts/capture-treasury-auction-history-2018-2025-20261023.py", "322328896201018cf632d4f1565b8fdef428667928b5a6e1a8a874296789f449"),
    "januaryDependency": (PROJECT / "scripts/capture-treasury-january2018-shape-20261022.py", "8f8d2eb941125d9735ec27a33ec8c9d352cc76f1ba5dc45851831240b544a474"),
    "wireDependency": (PROJECT / "scripts/capture-treasury-jqx-wire-source-20261022.py", "cac882f093cc8591d20b55089848468cb539ddc284a49e8b5d15715ff2053edd"),
    "jsHelperDependency": (PROJECT / "scripts/capture-treasury-auction-query-js-20261022.py", "8697a2865bcfc655c82896ea7ee118fb7d9dee9e8baa0efc064aa7832e994e14"),
    "preregistration": (PREREG, PREREG_SHA),
    **{"annualRaw" + str(year): (ANNUAL / ("treasury-" + str(year) + ".response.raw"), sha)
       for year, sha in zip(range(2018, 2026), RAW_HASHES)}}


def require(condition, code):
    if not condition:
        raise ValueError(code)


def now():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def boundary(path):
    require(path.is_absolute(), "ABSOLUTE_PATH")
    for item in (path, *path.parents):
        info = item.lstat()
        require(not item.is_symlink() and not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT,
                "REPARSE_BOUNDARY")
    require(path.is_file(), "REGULAR_FILE")


def hash_file(path):
    boundary(path)
    before = path.stat()
    require(before.st_size <= 8388608, "INPUT_CAP")
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1048576), b""):
            digest.update(chunk)
    after = path.stat()
    require((before.st_size, before.st_mtime_ns, before.st_ino) ==
            (after.st_size, after.st_mtime_ns, after.st_ino), "INPUT_CHANGED_DURING_HASH")
    return {"path": str(path), "bytes": before.st_size, "sha256": digest.hexdigest()}


def sources():
    result = {}
    for key, (path, expected) in PIN_DATA.items():
        result[key] = hash_file(path)
        require(result[key]["sha256"] == expected, "SOURCE_DRIFT:" + key)
    result["offlineScript"] = hash_file(Path(__file__).resolve())
    return result


def save_json(name, value):
    raw = json.dumps(value, ensure_ascii=True, allow_nan=False, indent=2).encode()
    require(len(raw) <= 4194304, "DERIVED_OUTPUT_CAP")
    with (ROOT / name).open("xb") as handle:
        handle.write(raw)
        handle.flush()
        os.fsync(handle.fileno())


def blank():
    return {field: {"rowCount": 0, "present": 0, "missing": 0, "null": 0,
                    "emptyString": 0, "nonemptyString": 0, "types": Counter(), "lexicalValues": Counter()}
            for field in PROFILE}


def update(profiles, row):
    for field in PROFILE:
        p = profiles[field]
        p["rowCount"] += 1
        if field not in row:
            p["missing"] += 1
            continue
        p["present"] += 1
        value = row[field]
        p["types"][type(value).__name__] += 1
        if value is None:
            p["null"] += 1
        elif type(value) is str:
            p["emptyString" if value == "" else "nonemptyString"] += 1
            p["lexicalValues"][value] += 1


def verify_profiles(groups):
    for profiles in groups.values():
        for p in profiles.values():
            require(p["present"] + p["missing"] == p["rowCount"], "COVERAGE_SUM")
            require(sum(p["types"].values()) == p["present"], "TYPE_SUM")
            require(sum(p["lexicalValues"].values()) == p["types"].get("str", 0) ==
                    p["emptyString"] + p["nonemptyString"], "LEXICAL_SUM")
            p["types"] = dict(sorted(p["types"].items()))
            p["lexicalValues"] = dict(sorted(p["lexicalValues"].items()))
    for field in PROFILE:
        for key in ("rowCount", "present", "missing", "null", "emptyString", "nonemptyString"):
            require(groups["all"][field][key] == sum(groups[str(y)][field][key] for y in range(2018, 2026)), "YEAR_SUM")
            require(groups["all"][field][key] == sum(groups["oldInScope=" + str(flag).lower()][field][key] for flag in (False, True)), "OLD_LABEL_SUM")
            for year in range(2018, 2026):
                require(groups[str(year)][field][key] == sum(groups[str(year) + "/oldInScope=" + str(flag).lower()][field][key]
                        for flag in (False, True)), "YEAR_LABEL_SUM")


def report(result):
    groups = result["profiles"]
    lines = ["# Treasury announced metadata profile — 2026-10-24", "", "**PASS_SOURCE_METADATA_PROFILE_ONLY / DIAGNOSTIC_ONLY.**",
             "This describes current saved source metadata only. Field names and populated values do not certify announced-family semantics, first-public availability or PIT.", "",
             "All3253 rows retain their saved old inScope label; no classifier, N/funnel, Q, amount, market or return calculation ran. The old577/545/510/506 result is untouched.", "",
             "| Field | Present | Missing | Null | Empty string | Nonempty string | Types |",
             "|---|---:|---:|---:|---:|---:|---|"]
    for field in PROFILE:
        p = groups["all"][field]
        lines.append("|" + "|".join(map(str, [field, p["present"], p["missing"], p["null"], p["emptyString"], p["nonemptyString"], json.dumps(p["types"], sort_keys=True)])) + "|")
    lines += ["", "## Exact global lexical values", "", "Counts include the empty string if present. No trimming, regrouping or inferred type.", ""]
    for field in PROFILE:
        lines += ["### " + field, "", "| Exact JSON string literal | Source-row count |", "|---|---:|"]
        for value, count in groups["all"][field]["lexicalValues"].items():
            lines.append("|`" + json.dumps(value, ensure_ascii=True).replace("|", "\\|") + "`|" + str(count) + "|")
        lines.append("")
    lines += ["## Year and saved-label coverage", "", "Each field cell is nonempty / empty / missing; full null/type/lexical-frequency profiles for all27 groups are in profile.json.", "",
              "| Source year | Saved old inScope | Source rows | Description | Type | Reopening |", "|---|---|---:|---|---|---|"]
    for year in range(2018, 2026):
        for flag in (False, True):
            label = str(flag).lower()
            ps = groups[str(year) + "/oldInScope=" + label]
            cells = [str(year), label, str(ps[PROFILE[0]]["rowCount"])]
            cells += [" / ".join(str(ps[f][k]) for k in ("nonemptyString", "emptyString", "missing")) for f in PROFILE]
            lines.append("|" + "|".join(cells) + "|")
    lines += ["", "## Fixed17 side-by-side13-key source projection", "", "Only the preregistered17 indices from the existing manifest are shown. MISSING is a presence marker, not an inferred empty string; JSON preserves original spelling.", "",
              "|recordIndex|" + "|".join(ALLOWED) + "|", "|" + "|".join(["---"] * 14) + "|"]
    for item in result["fixedProjections"]:
        cells = [str(item["recordIndex"])] + ["MISSING" if key in item["missingFields"] else "`" + json.dumps(item["fields"][key], ensure_ascii=True).replace("|", "\\|") + "`" for key in ALLOWED]
        lines.append("|" + "|".join(cells) + "|")
    lines += ["", "## Validation and limits", "", "All8 exact callbacks/counts, saved eight-field joins and17 fixed manifest identities match. Coverage/type/lexical/year/old-label sums pass; all21 input hashes are unchanged before/after. Intent was saved before the first raw decode.", "",
              "The annual JSONP parser is reused only for strict inert syntax, followed immediately by the13-key whitelist. Saved JS is hashed only. No HTTP, F write, PDF access, source reclassification, taxonomy choice, sample funnel, amount/Q, market/risk/return, MT5/account/order, Wiki or doctor action occurred. Zero predictor/return variants. Conservative download balance1063949154bytes is unchanged.", "",
              "PreregSHA `" + PREREG_SHA + "`; scriptSHA `" + result["sourceFiles"]["offlineScript"]["sha256"] + "`. Full exact input paths/bytes/hashes and per-group values are in intent.json/profile.json. This is not a source-vintage or strategy acceptance result.", "",
              "Wiki read: `wiki/sources/government-funding-operation-data-sources-20261022.md`, `wiki/research/us30-treasury-auction-allocation-20261023.md`, `wiki/data/ohlcv-tick-data-policy.md`; NOT READY used as navigation only.", ""]
    with (ROOT / "report.md").open("x", encoding="utf-8", newline="\n") as handle:
        handle.write("\n".join(lines))


def main():
    before = sources()
    require(not ROOT.exists(), "EXCLUSIVE_OUTPUT_REQUIRED")
    ROOT.mkdir(exist_ok=False)
    save_json("intent.json", {"identity": IDENTITY, "startedAtUtc": now(), "sourceFiles": before,
                             "allowedKeys": ALLOWED, "profileFields": PROFILE, "fixedRecordIndices": FIXED,
                             "annualCounts": COUNTS, "rawDecodeStarted": False, "networkRequestsAllowed": 0,
                             "predictorVariants": 0, "returnVariants": 0})
    with patch.object(urllib.request.OpenerDirector, "open", side_effect=RuntimeError("NETWORK_FORBIDDEN")), \
         patch.object(socket, "create_connection", side_effect=RuntimeError("NETWORK_FORBIDDEN")):
        spec = importlib.util.spec_from_file_location("frozen_announced_profile_parser", PIN_DATA["annualParser"][0])
        parser = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(parser)
        old = json.loads(PIN_DATA["metadataProjection"][0].read_text(encoding="utf-8"))
        decisions = json.loads(PIN_DATA["metadataDiagnostic"][0].read_text(encoding="utf-8"))["sourceDecisions"]
        manifest = json.loads(PIN_DATA["targetManifest"][0].read_text(encoding="utf-8"))
        require(tuple(r["recordIndex"] for r in manifest["records"]) == FIXED, "FIXED_MANIFEST_INDICES")
        fixed_metadata = {r["recordIndex"]: r["metadata"] for r in manifest["records"]}
        require(len(old) == len(decisions) == sum(COUNTS) == 3253, "SAVED_ROW_COUNT")
        groups = {"all": blank(), **{"oldInScope=" + str(flag).lower(): blank() for flag in (False, True)}}
        selected = []
        offset = 0
        for year, expected_count in zip(range(2018, 2026), COUNTS):
            annual = parser.parse_jsonp(parser.bounded_read(PIN_DATA["annualRaw" + str(year)][0], 8388608), "QuantMatrixTreasury" + str(year))
            require(type(annual) is dict and type(annual.get("totalResultsCount")) is int and
                    annual["totalResultsCount"] == expected_count and type(annual.get("securityList")) is list and
                    len(annual["securityList"]) == expected_count, "FIXED_ANNUAL_COUNT")
            require(all(type(row) is dict for row in annual["securityList"]), "ROW_OBJECT_REQUIRED")
            projected = [{key: row[key] for key in ALLOWED if key in row} for row in annual["securityList"]]
            del annual
            groups[str(year)] = blank()
            for flag in (False, True): groups[str(year) + "/oldInScope=" + str(flag).lower()] = blank()
            for local_index, row in enumerate(projected):
                index = offset + local_index
                decision = decisions[index]
                require(decision["recordIndex"] == index and type(decision["inScope"]) is bool, "SAVED_LABEL_IDENTITY")
                require(all(key in row and row[key] == old[index][key] for key in SHARED), "SAVED_PROJECTION_JOIN")
                require(type(row["competitiveAuctionCloseDate"]) is str and row["competitiveAuctionCloseDate"][:10] == decision["date"]
                        and row["competitiveAuctionCloseDate"][:4] == str(year), "YEAR_DATE_JOIN")
                label = "oldInScope=" + str(decision["inScope"]).lower()
                for group in ("all", str(year), label, str(year) + "/" + label): update(groups[group], row)
                if index in FIXED:
                    require(all(row[key] == fixed_metadata[index][key] for key in (*SHARED, "securityTerm")), "FIXED_MANIFEST_JOIN")
                    selected.append({"recordIndex": index, "annualYear": year,
                                     "fields": {key: row.get(key) for key in ALLOWED},
                                     "missingFields": [key for key in ALLOWED if key not in row]})
            offset += len(projected)
            del projected
        require(offset == 3253 and tuple(row["recordIndex"] for row in selected) == FIXED, "TOTAL_OR_FIXED_ORDER")
        verify_profiles(groups)
        after = sources()
        require(before == after, "INPUT_CHANGED_DURING_PROFILE")
        result = {"identity": IDENTITY, "status": "PASS_SOURCE_METADATA_PROFILE_ONLY", "sourceFiles": before,
                  "sourceHashesUnchanged": True, "sourceRows": offset, "annualCounts": dict(zip(range(2018, 2026), COUNTS)),
                  "allowedKeys": ALLOWED, "profileFields": PROFILE, "profiles": groups, "fixedProjections": selected,
                  "networkRequests": 0, "amountFieldsAccessed": False, "qComputed": False, "marketDataRead": False,
                  "sourceReclassificationRun": False, "predictorVariants": 0, "returnVariants": 0,
                  "finishedAtUtc": now(), "remainingConservativeBytes": 1063949154}
        save_json("profile.json", result)
        report(result)
        require(sources() == before, "INPUT_CHANGED_DURING_OUTPUT")
        print(json.dumps({"status": result["status"], "sourceRows": offset, "fixedRows": len(selected),
                          "sourceLocks": len(before), "globalProfiles": groups["all"], "output": str(ROOT)}))


if __name__ == "__main__":
    main()
