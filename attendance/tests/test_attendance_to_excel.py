"""Tester för attendance_to_excel.py.

Kör med:  pytest attendance/tests
Kräver (utöver requirements.txt): reportlab, pytest — se requirements-dev.txt
"""

import sys
from pathlib import Path

import pytest
from openpyxl import Workbook, load_workbook
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import cm
from reportlab.pdfgen import canvas
from reportlab.platypus import SimpleDocTemplate, Table, TableStyle

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from attendance_to_excel import normalize_name, parse_number, parse_pdf, update_excel


# --------------------------------------------------------------------------
# Hjälpare för att bygga fixtur-filer
# --------------------------------------------------------------------------

def make_table_pdf(path: Path) -> None:
    data = [
        ["Namn", "Klass", "Giltig frånvaro (tim)", "Ogiltig frånvaro (tim)"],
        ["Andersson, Anna", "9A", "3:15", "0"],
        ["Bengtsson, Björn", "9A", "0", "2,5"],
        ["Karlsson, Karin", "9B", "1,0", "1,0"],
        ["Nilsson, Nils", "9B", "-", "0"],
    ]
    doc = SimpleDocTemplate(str(path), pagesize=A4)
    table = Table(data, colWidths=[5 * cm, 2 * cm, 4 * cm, 4 * cm])
    table.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.5, colors.black)]))
    doc.build([table])


def make_text_pdf(path: Path) -> None:
    c = canvas.Canvas(str(path), pagesize=A4)
    lines = [
        "Anna Andersson  Giltig franvaro: 3,5  Ogiltig franvaro: 1,0",
        "Bjorn Bengtsson  Ogiltig franvaro: 2  Giltig franvaro: 0",
    ]
    y = 800
    for line in lines:
        c.drawString(50, y, line)
        y -= 20
    c.save()


def make_students_xlsx(path: Path) -> None:
    wb = Workbook()
    ws = wb.active
    ws.title = "Blad1"
    ws.append(["Elev", "Klass", "Giltig frånvaro", "Ogiltig frånvaro"])
    ws.append(["Anna Andersson", "9A", 0, 0])
    ws.append(["Björn Bengtsson", "9A", 0, 0])
    ws.append(["Karin Karlsson", "9B", 0, 0])
    ws.append(["Nils Nilsson", "9B", 0, 0])
    ws.append(["Extra Elevsson", "9C", 0, 0])
    wb.save(str(path))


# --------------------------------------------------------------------------
# Enhetstester: talformat och namn
# --------------------------------------------------------------------------

@pytest.mark.parametrize(
    "raw,expected",
    [
        ("3,5", 3.5),
        ("3.5", 3.5),
        ("3:15", 3.25),
        ("-", 0.0),
        ("–", 0.0),
        ("0", 0.0),
        ("12", 12.0),
        ("50%", 50.0),
    ],
)
def test_parse_number(raw, expected):
    assert parse_number(raw) == pytest.approx(expected)


def test_normalize_name_handles_reversed_order():
    assert normalize_name("Andersson, Anna") == normalize_name("Anna Andersson")


# --------------------------------------------------------------------------
# Integrationstester: tabellbaserad PDF
# --------------------------------------------------------------------------

def test_parse_pdf_table(tmp_path: Path):
    pdf_path = tmp_path / "table.pdf"
    make_table_pdf(pdf_path)

    result = parse_pdf(pdf_path)

    assert len(result.students) == 4
    anna = result.students[normalize_name("Anna Andersson")]
    assert anna.valid_hours == pytest.approx(3.25)
    assert anna.invalid_hours == pytest.approx(0.0)

    bjorn = result.students[normalize_name("Björn Bengtsson")]
    assert bjorn.valid_hours == pytest.approx(0.0)
    assert bjorn.invalid_hours == pytest.approx(2.5)


def test_update_excel_writes_correct_rows(tmp_path: Path):
    pdf_path = tmp_path / "table.pdf"
    xlsx_path = tmp_path / "students.xlsx"
    make_table_pdf(pdf_path)
    make_students_xlsx(xlsx_path)

    result = parse_pdf(pdf_path)
    matched, unmatched = update_excel(
        excel_path=xlsx_path,
        result=result,
        sheet_name="Blad1",
        name_column="A",
        valid_column="Giltig frånvaro",
        invalid_column="Ogiltig frånvaro",
        header_row_index=1,
        mode="overwrite",
        dry_run=False,
    )

    assert not unmatched
    assert len(matched) == 4

    wb = load_workbook(xlsx_path)
    ws = wb["Blad1"]
    rows = {row[0]: row for row in ws.iter_rows(min_row=2, values_only=True)}

    assert rows["Anna Andersson"][2] == pytest.approx(3.25)
    assert rows["Anna Andersson"][3] == pytest.approx(0.0)
    assert rows["Björn Bengtsson"][2] == pytest.approx(0.0)
    assert rows["Björn Bengtsson"][3] == pytest.approx(2.5)
    assert rows["Karin Karlsson"][2] == pytest.approx(1.0)
    assert rows["Karin Karlsson"][3] == pytest.approx(1.0)
    # Elev som saknas i PDF:en ska lämnas orörd.
    assert rows["Extra Elevsson"][2] == 0
    assert rows["Extra Elevsson"][3] == 0


def test_update_excel_dry_run_does_not_save(tmp_path: Path):
    pdf_path = tmp_path / "table.pdf"
    xlsx_path = tmp_path / "students.xlsx"
    make_table_pdf(pdf_path)
    make_students_xlsx(xlsx_path)

    result = parse_pdf(pdf_path)
    update_excel(
        excel_path=xlsx_path,
        result=result,
        sheet_name="Blad1",
        name_column="A",
        valid_column="Giltig frånvaro",
        invalid_column="Ogiltig frånvaro",
        header_row_index=1,
        mode="overwrite",
        dry_run=True,
    )

    wb = load_workbook(xlsx_path)
    ws = wb["Blad1"]
    for row in ws.iter_rows(min_row=2, values_only=True):
        assert row[2] == 0
        assert row[3] == 0


def test_update_excel_add_mode_accumulates(tmp_path: Path):
    pdf_path = tmp_path / "table.pdf"
    xlsx_path = tmp_path / "students.xlsx"
    make_table_pdf(pdf_path)
    make_students_xlsx(xlsx_path)

    result = parse_pdf(pdf_path)
    for mode, expected_anna_valid in (("overwrite", 3.25), ("add", 6.5)):
        update_excel(
            excel_path=xlsx_path,
            result=result,
            sheet_name="Blad1",
            name_column="A",
            valid_column="Giltig frånvaro",
            invalid_column="Ogiltig frånvaro",
            header_row_index=1,
            mode=mode,
            dry_run=False,
        )
        wb = load_workbook(xlsx_path)
        ws = wb["Blad1"]
        anna_row = next(r for r in ws.iter_rows(min_row=2, values_only=True) if r[0] == "Anna Andersson")
        assert anna_row[2] == pytest.approx(expected_anna_valid)


# --------------------------------------------------------------------------
# Integrationstest: textbaserad fallback (ingen tabell i PDF:en)
# --------------------------------------------------------------------------

def test_parse_pdf_text_fallback(tmp_path: Path):
    pdf_path = tmp_path / "text.pdf"
    make_text_pdf(pdf_path)

    result = parse_pdf(pdf_path)

    assert len(result.students) == 2
    anna = result.students[normalize_name("Anna Andersson")]
    assert anna.valid_hours == pytest.approx(3.5)
    assert anna.invalid_hours == pytest.approx(1.0)
