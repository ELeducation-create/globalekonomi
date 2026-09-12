#!/usr/bin/env python3
"""
attendance_to_excel.py
=======================

Läser av närvaro (giltig och ogiltig frånvaro) per elev från en PDF-fil
(t.ex. en Skola24-frånvarorapport) och för över värdena till rätt rad i
en befintlig Excel-fil, där raden identifieras genom elevens namn.

Användning
----------
    python attendance_to_excel.py \
        --pdf narvarorapport.pdf \
        --excel elever.xlsx \
        --sheet Blad1 \
        --name-column A \
        --valid-column "Giltig frånvaro" \
        --invalid-column "Ogiltig frånvaro"

De flesta argument har rimliga standardvärden (se --help), men eftersom
skolsystemens PDF-format skiljer sig åt är det klokt att köra med
--dry-run först och kontrollera att elevnamn och timmar tolkas rätt
innan filen skrivs.

Hur PDF:en tolkas
-----------------
Skriptet försöker i tur och ordning:

1. Hitta tabeller i PDF:en (pdfplumber.extract_tables) och läsa av
   kolumner vars rubrik innehåller "giltig" / "ogiltig".
2. Om inga användbara tabeller hittas, falla tillbaka på att läsa
   den fria texten rad för rad och leta efter mönstret:

       <Elevnamn> ... Giltig: <tal>  Ogiltig: <tal>

   samt vanliga Skola24-varianter som "Giltig frånvaro (tim)" och
   tidsformat som "3:15" (tim:min), vilket tolkas som decimaltimmar.

Namnmatchning mot Excel
------------------------
Namn jämförs normaliserat (gemener, extra mellanslag borttagna) och
klarar både "Förnamn Efternamn" och "Efternamn, Förnamn". Om ett namn
i PDF:en inte hittas exakt i Excel-filen provas en enkel matchning på
för- och efternamn var för sig innan raden rapporteras som saknad.

Om samma elev förekommer flera gånger i PDF:en (t.ex. en rad per
lektion/tillfälle) summeras giltig och ogiltig frånvaro per elev innan
värdena skrivs till Excel.
"""

from __future__ import annotations

import argparse
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path

try:
    import pdfplumber
except ImportError:  # pragma: no cover
    print("Saknar paketet 'pdfplumber'. Installera med: pip install pdfplumber", file=sys.stderr)
    raise

try:
    from openpyxl import load_workbook
    from openpyxl.utils import column_index_from_string, get_column_letter
except ImportError:  # pragma: no cover
    print("Saknar paketet 'openpyxl'. Installera med: pip install openpyxl", file=sys.stderr)
    raise


# --------------------------------------------------------------------------
# Datamodell
# --------------------------------------------------------------------------

@dataclass
class StudentAttendance:
    name: str
    valid_hours: float = 0.0
    invalid_hours: float = 0.0
    occurrences: int = 0


@dataclass
class ParseResult:
    students: dict[str, StudentAttendance] = field(default_factory=dict)

    def add(self, name: str, valid: float, invalid: float) -> None:
        key = normalize_name(name)
        if not key:
            return
        rec = self.students.setdefault(key, StudentAttendance(name=name.strip()))
        rec.valid_hours += valid
        rec.invalid_hours += invalid
        rec.occurrences += 1


# --------------------------------------------------------------------------
# Namn-normalisering / matchning
# --------------------------------------------------------------------------

def normalize_name(name: str) -> str:
    """Normaliserar ett namn för jämförelse: gemener, enkla mellanslag,
    och "Efternamn, Förnamn" omvänt till "förnamn efternamn"."""
    if not name:
        return ""
    n = name.strip()
    if "," in n:
        # "Efternamn, Förnamn" -> "Förnamn Efternamn"
        parts = [p.strip() for p in n.split(",", 1)]
        if len(parts) == 2 and parts[0] and parts[1]:
            n = f"{parts[1]} {parts[0]}"
    n = re.sub(r"\s+", " ", n).strip().lower()
    return n


def name_parts(normalized: str) -> tuple[str, ...]:
    return tuple(p for p in normalized.split(" ") if p)


# --------------------------------------------------------------------------
# Talformat: "3,5" / "3.5" / "3:15" (tim:min) -> float (decimaltimmar)
# --------------------------------------------------------------------------

_TIME_RE = re.compile(r"^(\d{1,3}):([0-5]\d)$")


def parse_number(raw: str) -> float | None:
    if raw is None:
        return None
    s = raw.strip().replace("\xa0", "")
    if not s or s in {"-", "–", "—"}:
        return 0.0
    m = _TIME_RE.match(s)
    if m:
        hours, minutes = int(m.group(1)), int(m.group(2))
        return hours + minutes / 60.0
    s = s.replace(" ", "")
    s = s.rstrip("%")
    s = s.replace(",", ".")
    try:
        return float(s)
    except ValueError:
        return None


# --------------------------------------------------------------------------
# PDF-tolkning: tabellbaserad
# --------------------------------------------------------------------------

_HEADER_HINTS_NAME = ("namn", "elev")
_HEADER_HINTS_VALID = ("giltig",)
_HEADER_HINTS_INVALID = ("ogiltig",)


def _find_header_indices(header_row: list[str | None]) -> dict[str, int]:
    idx: dict[str, int] = {}
    for i, cell in enumerate(header_row):
        if not cell:
            continue
        low = cell.strip().lower()
        if idx.get("name") is None and any(h in low for h in _HEADER_HINTS_NAME):
            idx["name"] = i
        if idx.get("invalid") is None and any(h in low for h in _HEADER_HINTS_INVALID):
            idx["invalid"] = i
        elif idx.get("valid") is None and any(h in low for h in _HEADER_HINTS_VALID):
            # OBS: kolla "ogiltig" innan "giltig" ovan, eftersom "giltig" är
            # en delsträng av "ogiltig".
            idx["valid"] = i
    return idx


def parse_tables(pdf: "pdfplumber.PDF") -> ParseResult:
    result = ParseResult()
    for page in pdf.pages:
        for table in page.extract_tables():
            if not table or len(table) < 2:
                continue
            header = table[0]
            idx = _find_header_indices(header)
            if "name" not in idx or ("valid" not in idx and "invalid" not in idx):
                continue
            for row in table[1:]:
                if not row or idx["name"] >= len(row):
                    continue
                name = (row[idx["name"]] or "").strip()
                if not name or name.lower() in _HEADER_HINTS_NAME:
                    continue
                valid = parse_number(row[idx["valid"]]) if "valid" in idx and idx["valid"] < len(row) else None
                invalid = parse_number(row[idx["invalid"]]) if "invalid" in idx and idx["invalid"] < len(row) else None
                if valid is None and invalid is None:
                    continue
                result.add(name, valid or 0.0, invalid or 0.0)
    return result


# --------------------------------------------------------------------------
# PDF-tolkning: textbaserad fallback (radvis regex)
# --------------------------------------------------------------------------

# Matchar t.ex.:
#   "Andersson, Anna   Giltig: 3,5  Ogiltig: 1"
#   "Anna Andersson  Giltig frånvaro (tim): 3:15  Ogiltig frånvaro (tim): 0"
#   "Anna Andersson  Giltig 3.5 Ogiltig 1.0"
_LINE_RE = re.compile(
    r"""
    ^(?P<name>[A-ZÅÄÖ][\wÅÄÖåäö'’\-]+(?:,\s*[A-ZÅÄÖ][\wÅÄÖåäö'’\-]+|\s+[A-ZÅÄÖ][\wÅÄÖåäö'’\-]+)+)
    .*?
    (?:o\.?\s*giltig(?:\s*fr[åa]nvaro)?[^0-9%:\-–]*[:=]?\s*)
    (?P<invalid>[\d.,:%\-–]+)
    .*?
    (?<!o)(?<!O)giltig(?:\s*fr[åa]nvaro)?[^0-9%:\-–]*[:=]?\s*
    (?P<valid>[\d.,:%\-–]+)
    """,
    re.IGNORECASE | re.VERBOSE,
)

# Enklare variant där giltig kommer före ogiltig i raden.
_LINE_RE_ALT = re.compile(
    r"""
    ^(?P<name>[A-ZÅÄÖ][\wÅÄÖåäö'’\-]+(?:,\s*[A-ZÅÄÖ][\wÅÄÖåäö'’\-]+|\s+[A-ZÅÄÖ][\wÅÄÖåäö'’\-]+)+)
    .*?
    (?<!o)(?<!O)giltig(?:\s*fr[åa]nvaro)?[^0-9%:\-–]*[:=]?\s*
    (?P<valid>[\d.,:%\-–]+)
    .*?
    (?:o\.?\s*giltig(?:\s*fr[åa]nvaro)?[^0-9%:\-–]*[:=]?\s*)
    (?P<invalid>[\d.,:%\-–]+)
    """,
    re.IGNORECASE | re.VERBOSE,
)


def parse_text(pdf: "pdfplumber.PDF") -> ParseResult:
    result = ParseResult()
    for page in pdf.pages:
        text = page.extract_text() or ""
        for line in text.splitlines():
            line = line.strip()
            if not line:
                continue
            m = _LINE_RE.search(line) or _LINE_RE_ALT.search(line)
            if not m:
                continue
            name = m.group("name")
            valid = parse_number(m.group("valid")) or 0.0
            invalid = parse_number(m.group("invalid")) or 0.0
            result.add(name, valid, invalid)
    return result


def parse_pdf(pdf_path: Path) -> ParseResult:
    with pdfplumber.open(str(pdf_path)) as pdf:
        result = parse_tables(pdf)
        if result.students:
            return result
        # Ingen tabell gick att tolka -> försök med fri text.
        return parse_text(pdf)


# --------------------------------------------------------------------------
# Excel-uppdatering
# --------------------------------------------------------------------------

def resolve_column(header_row, wanted: str, cell_by_letter: bool) -> int | None:
    """Hittar kolumnindex (1-baserat) för `wanted`, antingen som
    kolumnbokstav (t.ex. "C") eller som rubriktext (t.ex. "Giltig frånvaro")."""
    if cell_by_letter:
        try:
            return column_index_from_string(wanted.upper())
        except ValueError:
            pass
    wanted_low = wanted.strip().lower()
    for i, cell in enumerate(header_row, start=1):
        if cell is not None and str(cell).strip().lower() == wanted_low:
            return i
    # delsträngsmatchning som sista utväg
    for i, cell in enumerate(header_row, start=1):
        if cell is not None and wanted_low in str(cell).strip().lower():
            return i
    return None


def update_excel(
    excel_path: Path,
    result: ParseResult,
    sheet_name: str | None,
    name_column: str,
    valid_column: str,
    invalid_column: str,
    header_row_index: int,
    mode: str,
    dry_run: bool,
) -> tuple[list[str], list[str]]:
    wb = load_workbook(str(excel_path))
    ws = wb[sheet_name] if sheet_name else wb.active

    header_row = [c.value for c in ws[header_row_index]]

    name_col_idx = resolve_column(header_row, name_column, cell_by_letter=True)
    if name_col_idx is None:
        raise SystemExit(f"Hittade inte namnkolumnen '{name_column}' i '{ws.title}'.")

    valid_col_idx = resolve_column(header_row, valid_column, cell_by_letter=False)
    invalid_col_idx = resolve_column(header_row, invalid_column, cell_by_letter=False)
    if valid_col_idx is None:
        raise SystemExit(
            f"Hittade inte kolumnen '{valid_column}' i '{ws.title}'. "
            f"Rubriker på rad {header_row_index}: {header_row}"
        )
    if invalid_col_idx is None:
        raise SystemExit(
            f"Hittade inte kolumnen '{invalid_column}' i '{ws.title}'. "
            f"Rubriker på rad {header_row_index}: {header_row}"
        )

    # Bygg index över namn -> radnummer i Excel-filen.
    excel_rows_by_name: dict[str, int] = {}
    excel_rows_by_parts: dict[frozenset[str], int] = {}
    for row_idx in range(header_row_index + 1, ws.max_row + 1):
        raw_name = ws.cell(row=row_idx, column=name_col_idx).value
        if not raw_name:
            continue
        key = normalize_name(str(raw_name))
        if not key:
            continue
        excel_rows_by_name[key] = row_idx
        excel_rows_by_parts[frozenset(name_parts(key))] = row_idx

    matched: list[str] = []
    unmatched: list[str] = []

    for key, rec in result.students.items():
        row_idx = excel_rows_by_name.get(key)
        if row_idx is None:
            row_idx = excel_rows_by_parts.get(frozenset(name_parts(key)))
        if row_idx is None:
            unmatched.append(rec.name)
            continue

        valid_cell = ws.cell(row=row_idx, column=valid_col_idx)
        invalid_cell = ws.cell(row=row_idx, column=invalid_col_idx)

        if mode == "add":
            existing_valid = valid_cell.value if isinstance(valid_cell.value, (int, float)) else 0
            existing_invalid = invalid_cell.value if isinstance(invalid_cell.value, (int, float)) else 0
            new_valid = existing_valid + rec.valid_hours
            new_invalid = existing_invalid + rec.invalid_hours
        else:  # "overwrite"
            new_valid = rec.valid_hours
            new_invalid = rec.invalid_hours

        matched.append(
            f"{rec.name} (rad {row_idx}): giltig={new_valid}, ogiltig={new_invalid}"
            f" [{rec.occurrences} poster i PDF]"
        )

        if not dry_run:
            valid_cell.value = new_valid
            invalid_cell.value = new_invalid

    if not dry_run:
        wb.save(str(excel_path))

    return matched, unmatched


# --------------------------------------------------------------------------
# CLI
# --------------------------------------------------------------------------

def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Läs av giltig/ogiltig frånvaro från en PDF och skriv till rätt elevrad i Excel.",
    )
    parser.add_argument("--pdf", required=True, type=Path, help="Sökväg till PDF-filen med närvarodata.")
    parser.add_argument("--excel", required=True, type=Path, help="Sökväg till Excel-filen som ska uppdateras.")
    parser.add_argument("--sheet", default=None, help="Namn på Excel-bladet (standard: det aktiva bladet).")
    parser.add_argument(
        "--header-row", type=int, default=1, help="Radnummer där kolumnrubrikerna står (standard: 1)."
    )
    parser.add_argument(
        "--name-column", default="A", help="Kolumn med elevnamn i Excel, t.ex. 'A' (standard: A)."
    )
    parser.add_argument(
        "--valid-column",
        default="Giltig frånvaro",
        help="Rubrik (eller bokstav) för kolumnen med giltig frånvaro (standard: 'Giltig frånvaro').",
    )
    parser.add_argument(
        "--invalid-column",
        default="Ogiltig frånvaro",
        help="Rubrik (eller bokstav) för kolumnen med ogiltig frånvaro (standard: 'Ogiltig frånvaro').",
    )
    parser.add_argument(
        "--mode",
        choices=["overwrite", "add"],
        default="overwrite",
        help="'overwrite' ersätter befintligt värde, 'add' lägger till PDF-värdet till det som redan står (standard: overwrite).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Visa vad som skulle skrivas utan att spara Excel-filen.",
    )
    args = parser.parse_args(argv)

    if not args.pdf.exists():
        parser.error(f"PDF-filen hittades inte: {args.pdf}")
    if not args.excel.exists():
        parser.error(f"Excel-filen hittades inte: {args.excel}")

    result = parse_pdf(args.pdf)
    if not result.students:
        print("Hittade ingen elevdata i PDF:en. Kontrollera formatet eller anpassa tolkningsreglerna.", file=sys.stderr)
        return 1

    print(f"Tolkade {len(result.students)} elever från PDF:en:")
    for rec in result.students.values():
        print(f"  - {rec.name}: giltig={rec.valid_hours}, ogiltig={rec.invalid_hours} ({rec.occurrences} poster)")

    matched, unmatched = update_excel(
        excel_path=args.excel,
        result=result,
        sheet_name=args.sheet,
        name_column=args.name_column,
        valid_column=args.valid_column,
        invalid_column=args.invalid_column,
        header_row_index=args.header_row,
        mode=args.mode,
        dry_run=args.dry_run,
    )

    print()
    print("Matchade rader i Excel:" if not args.dry_run else "Matchade rader (dry-run, inget sparat):")
    for line in matched:
        print(f"  ✓ {line}")

    if unmatched:
        print()
        print("Kunde INTE matcha följande elever mot en rad i Excel-filen:")
        for name in unmatched:
            print(f"  ✗ {name}")

    if not args.dry_run:
        print(f"\nExcel-filen har uppdaterats: {args.excel}")

    return 0 if not unmatched else 2


if __name__ == "__main__":
    raise SystemExit(main())
