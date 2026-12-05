"""Build the editable manuscript from its Markdown source and figures."""

import argparse
import re
from pathlib import Path

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt

HERE = Path(__file__).resolve().parent
ORIGINAL = HERE.parent / "when-one-worker-says-stop.docx"
INLINE = re.compile(r"\[\^(\d+)\]|`([^`]+)`|\[([^\]]+)\]\(([^)]+)\)")
PICTURE = re.compile(r"!\[([^\]]+)\]\(([^)]+)\)")


def add_inline(paragraph, text):
    start = 0
    for match in INLINE.finditer(text):
        paragraph.add_run(text[start:match.start()])
        note, code, label, target = match.groups()
        if note:
            run = paragraph.add_run()
            run.font.superscript = True
            reference = OxmlElement("w:footnoteReference")
            reference.set(qn("w:id"), note)
            run._r.append(reference)
        elif code:
            paragraph.add_run(code).italic = True
        else:
            paragraph.add_run(f"{label} ({target.removeprefix('../../')})")
        start = match.end()
    paragraph.add_run(text[start:])


def add_picture(document, alt, source):
    paragraph = document.add_paragraph()
    paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
    paragraph.paragraph_format.keep_with_next = True
    paragraph.paragraph_format.space_after = Pt(4)
    picture = paragraph.add_run().add_picture(str(source), width=Inches(6.5))
    picture._inline.docPr.set("descr", alt)


def add_table(document, data):
    widths = {2: (0.31, 0.69), 3: (0.43, 0.285, 0.285), 5: (0.25, 0.22, 0.21, 0.16, 0.16),
              7: (0.19, 0.15, 0.11, 0.13, 0.13, 0.14, 0.15)}
    proportions = widths[len(data[0])]
    table = document.add_table(rows=len(data), cols=len(proportions))
    table.autofit = False
    table.style = "Table Grid"
    for column, proportion in zip(table.columns, proportions, strict=True):
        column.width = Inches(6.5 * proportion)
    for i, (row, values) in enumerate(zip(table.rows, data, strict=True)):
        properties = row._tr.get_or_add_trPr()
        properties.append(OxmlElement("w:cantSplit"))
        if i == 0:
            properties.append(OxmlElement("w:tblHeader"))
        for j, (cell, value) in enumerate(zip(row.cells, values, strict=True)):
            cell.width = Inches(6.5 * proportions[j])
            paragraph = cell.paragraphs[0]
            paragraph.paragraph_format.space_before = Pt(3)
            paragraph.paragraph_format.space_after = Pt(3)
            paragraph.paragraph_format.line_spacing = 1.03
            paragraph.paragraph_format.keep_with_next = i == 0
            if (j > 1 and len(proportions) == 7) or (j and 2 < len(proportions) < 7):
                paragraph.alignment = WD_ALIGN_PARAGRAPH.RIGHT
            add_inline(paragraph, value)
            for run in paragraph.runs:
                run.bold = i == 0
                run.font.size = Pt(10.5)
            if i == 0:
                fill = OxmlElement("w:shd")
                fill.set(qn("w:fill"), "F0F2F2")
                cell._tc.get_or_add_tcPr().append(fill)


def build(source, output):
    markdown = source.read_text(encoding="utf-8")
    if re.search(r"\{\{[A-Z_]+\}\}", markdown):
        raise ValueError("The manuscript still has unfilled result sections")
    document = Document(ORIGINAL)
    # Retain the original page setup, typography, footer, and linked native footnotes.
    document._body.clear_content()
    document.core_properties.subject = "Selective withholding under declared and imperfect lineage"
    document.core_properties.comments = ""
    blocks = markdown.strip().split("\n\n")
    for index, block in enumerate(blocks):
        if block.startswith("# "):
            document.add_paragraph(block[2:], "Title")
        elif index == 1:
            document.add_paragraph(block, "Subtitle")
        elif block.startswith("### "):
            document.add_paragraph(block[4:], "Heading 2")
        elif block.startswith("## "):
            document.add_paragraph(block[3:], "Heading 1")
        elif match := PICTURE.fullmatch(block):
            alt, path = match.groups()
            add_picture(document, alt, (source.parent / path).resolve())
        elif block.startswith("|"):
            rows = [line.strip().strip("|").split("|") for line in block.splitlines()]
            add_table(document, [[cell.strip() for cell in row] for i, row in enumerate(rows) if i != 1])
        else:
            style = "Caption" if block.startswith(("Table ", "Figure ")) else "Normal"
            paragraph = document.add_paragraph(style=style)
            if block.startswith("Table "):
                paragraph.paragraph_format.keep_with_next = True
            if index and blocks[index - 1].startswith("|"):
                paragraph.paragraph_format.space_before = Pt(6)
            add_inline(paragraph, block)
    output.parent.mkdir(parents=True, exist_ok=True)
    document.save(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=HERE / "manuscript.md")
    parser.add_argument("--output", type=Path, default=HERE / "when-one-worker-says-stop-revised.docx")
    args = parser.parse_args()
    build(args.source, args.output)
